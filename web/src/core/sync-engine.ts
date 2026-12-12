/**
 * Moteur de synchronisation : relie un lecteur (Player) au salon (MellonClient).
 *
 * Deux sens :
 *  - serveur → lecteur : on applique l'état de référence (play/pause/position/vitesse),
 *    et toutes les 500 ms on corrige la dérive si elle dépasse 1 s ;
 *  - lecteur → serveur : quand l'utilisateur agit sur le lecteur, on l'envoie.
 *
 * Comment on évite les boucles (un événement reçu renvoyé au serveur, qui le rediffuse…) :
 *  1. Règle principale : un événement du lecteur n'est envoyé que s'il CONTREDIT l'état
 *     partagé. Quand on applique « play » reçu du serveur, le lecteur émet « play »,
 *     mais l'état partagé dit déjà « en lecture » : rien n'est envoyé. Cette règle ne
 *     dépend d'aucun minutage, donc elle est robuste.
 *  2. Filet de sécurité : pendant 1 s après avoir appliqué une commande, les événements
 *     transitoires du lecteur (YouTube en émet beaucoup pendant un saut) sont ignorés ;
 *     on se contente de réappliquer l'état un peu plus tard.
 */
import { expectedPosition } from '../../../shared/playback.ts';
import { SYNC, type ControlAction, type MemberStatus, type RoomSnapshot } from '../../../shared/protocol.ts';
import type { MellonClient } from './client.ts';
import type { Player, PlayerEvent } from './player.ts';

export interface EngineHooks {
  /** Le navigateur a bloqué la lecture automatique : il faut un clic de l'utilisateur. */
  onAutoplayBlocked?(blocked: boolean): void;
  /** Une action locale a été annulée (pas le droit de contrôler). */
  onRefused?(message: string): void;
  /** Pour le débogage : chaque correction appliquée. */
  onCorrection?(info: { kind: string; drift: number }): void;
}

const TICK_MS = 500;
const SUPPRESS_MS = 1000;
const PENDING_MS = 1500;

export class SyncEngine {
  private player: Player | null = null;
  private contentId: string | null = null;
  private status: MemberStatus = 'loading';
  private lastSeq = -1;
  /** Dernière vitesse demandée au lecteur (s'il en refuse une, ex. YouTube > 2×, on n'insiste pas). */
  private rateApplied = 1;
  private bufferingSince: number | null = null;
  /** Jusqu'à quand on ignore les événements du lecteur (on vient de lui donner un ordre). */
  private suppressUntil = 0;
  /** Jusqu'à quand on ne corrige pas (on a envoyé une action et on attend l'écho du serveur). */
  private pendingUntil = 0;
  private playMismatchSince: number | null = null;
  /** Dernière position observée, pour repérer les sauts faits par l'utilisateur. */
  private lastObs: { t: number; at: number } | null = null;
  private autoplayBlocked = false;
  private reapplyTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval>;
  private readonly client: MellonClient;
  private readonly hooks: EngineHooks;

  constructor(client: MellonClient, hooks: EngineHooks = {}) {
    this.client = client;
    this.hooks = hooks;
    client.on('room', (room) => this.onRoom(room));
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  /** Branche un lecteur prêt à jouer. `contentId` identifie ce qu'il affiche. */
  attach(player: Player, contentId: string | null): void {
    this.player = player;
    this.contentId = contentId;
    this.lastSeq = -1;
    this.rateApplied = player.getRate();
    this.bufferingSince = null;
    this.playMismatchSince = null;
    this.lastObs = null;
    this.setAutoplayBlocked(false);
    player.onEvent((e) => { if (player === this.player) this.onPlayerEvent(e); });
    this.setStatus('ready');
    this.apply(true);
  }

  /**
   * Plus de lecteur (changement de vidéo en cours). `contentId` : ce que l'on regarde
   * malgré tout (extension sur un autre épisode), pour que les autres le voient.
   */
  detach(contentId: string | null = null): void {
    this.player = null;
    this.contentId = contentId;
    this.setStatus('loading');
    this.setAutoplayBlocked(false);
  }

  /** Appelé quand l'utilisateur clique sur « Rejoindre la lecture » (lecture auto bloquée). */
  userResume(): void {
    this.setAutoplayBlocked(false);
    this.playMismatchSince = null;
    if (this.player) void Promise.resolve(this.player.play()).catch(() => {});
  }

  destroy(): void {
    clearInterval(this.tickTimer);
    if (this.reapplyTimer) clearTimeout(this.reapplyTimer);
    this.player = null;
  }

  // ------------------------------------------------------------------ serveur → lecteur

  private onRoom(room: RoomSnapshot): void {
    if (!this.player) return;
    if (room.playback.seq !== this.lastSeq) {
      this.lastSeq = room.playback.seq;
      this.pendingUntil = 0; // l'écho (ou une autre commande) est arrivé
      this.apply(true);
    }
  }

  /**
   * Aligne le lecteur sur l'état de référence.
   * `command` : true pour une nouvelle commande (seuil serré), false pour la
   * correction périodique de dérive (seuil de 1 s).
   */
  private apply(command: boolean): void {
    const p = this.player;
    const room = this.client.room;
    if (!p || !room?.source || this.status === 'ad') return;
    const target = room.playback;
    const expected = expectedPosition(target, this.client.clock.now());
    const duration = p.getDuration();

    // Après la fin de la vidéo, on ne relance rien (YouTube recommencerait au début).
    if (Number.isFinite(duration) && duration > 0 && expected >= duration - 0.5) return;

    if (p.setRate && target.rate !== this.rateApplied) {
      this.rateApplied = target.rate;
      this.suppress();
      p.setRate(target.rate);
    }
    // En pause : on met en pause d'abord, puis on se place (position exacte).
    if (!target.playing && !p.isPaused()) {
      this.suppress();
      p.pause();
    }
    const drift = p.getTime() - expected;
    const threshold = command ? SYNC.commandThreshold : SYNC.driftThreshold;
    if (Math.abs(drift) > threshold) {
      this.suppress();
      p.seek(expected);
      this.lastObs = { t: expected, at: Date.now() };
      this.hooks.onCorrection?.({ kind: command ? 'command' : 'drift', drift });
    }
    // En lecture : on se place d'abord, puis on lance.
    if (target.playing && p.isPaused()) {
      this.suppress();
      void Promise.resolve(p.play()).catch(() => {});
    }
  }

  private suppress(): void { this.suppressUntil = Date.now() + SUPPRESS_MS; }

  // ------------------------------------------------------------------ lecteur → serveur

  private onPlayerEvent(e: PlayerEvent): void {
    switch (e.type) {
      case 'buffering': return this.updateBuffering();
      case 'ad': return this.setStatus(e.active ? 'ad' : 'ready');
      case 'ended': return this.onLocalAction('pause');
      case 'seeked': return this.onLocalAction('seek');
      case 'ratechange': return this.onLocalAction('rate');
      case 'play': return this.onLocalAction('play');
      case 'pause': return this.onLocalAction('pause');
    }
  }

  private onLocalAction(kind: ControlAction): void {
    const p = this.player;
    const room = this.client.room;
    if (!p || !room?.source || this.status === 'loading' || this.status === 'ad') return;

    if (Date.now() < this.suppressUntil) {
      // Probablement une conséquence de notre propre ordre : on revérifie plus tard.
      if (this.reapplyTimer) clearTimeout(this.reapplyTimer);
      this.reapplyTimer = setTimeout(() => this.apply(false), 300);
      return;
    }

    const target = room.playback;
    const time = p.getTime();
    // L'événement contredit-il l'état partagé ? Sinon c'est un écho : on n'envoie rien.
    let contradicts = false;
    switch (kind) {
      case 'play': contradicts = !room.intentPlaying; break;
      case 'pause': contradicts = room.intentPlaying; break;
      case 'seek': contradicts = Math.abs(time - expectedPosition(target, this.client.clock.now())) > SYNC.driftThreshold; break;
      case 'rate': contradicts = Math.abs(p.getRate() - target.rate) > 0.01 && Math.abs(p.getRate() - this.rateApplied) > 0.01; break;
    }
    if (!contradicts) return;

    if (!this.client.canControl) {
      this.hooks.onRefused?.("Seul l'hôte contrôle la lecture dans ce salon.");
      this.apply(true); // on annule l'action locale
      return;
    }
    this.pendingUntil = Date.now() + PENDING_MS;
    this.client.control(kind, time, kind === 'rate' ? p.getRate() : undefined);
  }

  // ------------------------------------------------------------------ boucle périodique

  private tick(): void {
    const p = this.player;
    const room = this.client.room;
    if (!p || !room?.source) return;
    const now = Date.now();

    // 1. Mise en mémoire tampon.
    this.updateBuffering();

    // Pas de correction pendant un chargement, juste après un ordre, ou en attendant
    // l'écho d'une action envoyée.
    if (this.status !== 'ready' || now < this.pendingUntil || now < this.suppressUntil || p.isBuffering()) {
      this.lastObs = null;
      return;
    }

    // 2. L'utilisateur a-t-il sauté ailleurs ? Si la position a bougé bien plus (ou moins)
    //    que le temps écoulé, oui : on le traite comme une action au lieu de le « corriger ».
    //    (Certains lecteurs, comme YouTube, n'ont pas d'événement fiable pour ça.)
    const t = p.getTime();
    const last = this.lastObs;
    this.lastObs = { t, at: now };
    if (last) {
      const predicted = last.t + (p.isPaused() ? 0 : ((now - last.at) / 1000) * p.getRate());
      if (Math.abs(t - predicted) > 1.5) return this.onLocalAction('seek');
    }

    // 3. Lecture automatique bloquée par le navigateur ? (on devrait jouer, mais on reste en pause)
    const expected = expectedPosition(room.playback, this.client.clock.now());
    const duration = p.getDuration();
    const ended = Number.isFinite(duration) && duration > 0 && expected >= duration - 0.5;
    if (room.playback.playing && p.isPaused() && !ended) {
      this.playMismatchSince ??= now;
      if (now - this.playMismatchSince > 2500) this.setAutoplayBlocked(true);
    } else {
      this.playMismatchSince = null;
      this.setAutoplayBlocked(false);
    }
    if (this.autoplayBlocked) return;

    // 4. Correction de la dérive.
    this.apply(false);
  }

  /**
   * Mise en mémoire tampon : signalée seulement si elle dure (> 1 s), pour ne pas
   * mettre tout le monde en pause à chaque micro-coupure.
   */
  private updateBuffering(): void {
    const p = this.player;
    if (!p || (this.status !== 'ready' && this.status !== 'buffering')) return;
    const now = Date.now();
    if (p.isBuffering()) {
      this.bufferingSince ??= now;
      if (this.status === 'ready' && now - this.bufferingSince >= SYNC.bufferDebounceMs) this.setStatus('buffering');
    } else {
      this.bufferingSince = null;
      if (this.status === 'buffering') {
        // On ne se déclare prêt qu'avec un peu d'avance chargée, sinon on oscillerait
        // entre « prêt » et « bufferise » sur une connexion lente.
        const left = p.getDuration() - p.getTime();
        const need = Number.isFinite(left) ? Math.min(2, Math.max(0, left)) : 2;
        if ((p.bufferedAhead?.() ?? Infinity) >= need) this.setStatus('ready');
      }
    }
  }

  private sent: { status: MemberStatus; contentId: string | null } | null = null;

  private setStatus(s: MemberStatus): void {
    this.status = s;
    if (this.sent?.status === s && this.sent.contentId === this.contentId) return;
    this.sent = { status: s, contentId: this.contentId };
    this.client.status(s, this.contentId);
  }

  get attached(): Player | null { return this.player; }

  private setAutoplayBlocked(b: boolean): void {
    if (this.autoplayBlocked === b) return;
    this.autoplayBlocked = b;
    this.hooks.onAutoplayBlocked?.(b);
  }
}
