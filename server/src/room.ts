/**
 * Un salon : participants, état de lecture de référence, attente des retardataires, chat.
 *
 * La classe ne connaît pas le réseau : elle parle à des « Sink » (n'importe quel objet
 * avec send/close). Ça la rend facile à tester et à lire.
 */
import { randomBytes } from 'node:crypto';
import {
  LIMITS,
  type ChatMessage, type ClientKind, type ClientMessage, type ControlMode, type MemberInfo, type MemberStatus,
  type MediaSource, type NoticeCode, type PlaybackState, type RoomChangeCause, type RoomSnapshot,
  type ServerMessage, type WaitingInfo,
} from '../../shared/protocol.ts';
import { expectedPosition } from '../../shared/playback.ts';
import { TokenBucket } from './limits.ts';

/** « Aragorn a choisi un contenu Netflix » when there is no title (yet). Never the raw id. */
const SOURCE_NOUN: Record<MediaSource['kind'], string> = {
  youtube: 'une vidéo YouTube', file: 'une vidéo du serveur', netflix: 'un contenu Netflix', prime: 'un contenu Prime Video', crunchyroll: 'un épisode Crunchyroll',
  disney: 'un contenu Disney+', generic: 'une vidéo sur un autre site',
};
import { cleanName } from './validate.ts';

export interface Sink {
  send(msg: ServerMessage): void;
  close(code: number, reason: string): void;
}

export interface RoomOptions {
  /** Attente max d'un membre qui bufferise (ms). */
  waitTimeoutMs: number;
  /** Délai de grâce après une déconnexion avant de retirer le membre (ms). */
  graceMs: number;
  /** Trouve le titre d'une vidéo (ex. via oEmbed pour YouTube). Optionnel. */
  resolveTitle?: (source: MediaSource) => Promise<string | undefined>;
}

interface Member {
  id: string;
  clientId: string;
  name: string;
  client: ClientKind;
  status: MemberStatus;
  contentId: string | null;
  sink: Sink | null;
  /** Mis à true quand on a fini par repartir sans lui ; remis à false dès qu'il est prêt. */
  waitExempt: boolean;
  graceTimer: NodeJS.Timeout | null;
  chatBucket: TokenBucket;
}

/** États qui bloquent la lecture des autres. */
const BLOCKING: MemberStatus[] = ['loading', 'buffering', 'ad'];

const newId = () => randomBytes(6).toString('base64url');

export class Room {
  readonly code: string;
  /** Secret remis au créateur : il lui permet de redevenir hôte après une reconnexion. */
  readonly hostToken = randomBytes(18).toString('base64url');
  readonly createdAt = Date.now();
  /** Depuis quand plus personne n'est connecté (null si quelqu'un l'est). */
  emptySince: number | null = Date.now();

  private mode: ControlMode;
  private source: MediaSource | null = null;
  private playback: PlaybackState = { playing: false, position: 0, rate: 1, updatedAt: Date.now(), seq: 0 };
  private intentPlaying = false;
  private waiting: WaitingInfo | null = null;
  private waitTimer: NodeJS.Timeout | null = null;
  private hostId: string | null = null;
  private members = new Map<string, Member>();
  private chat: ChatMessage[] = [];
  private chatSeq = 0;
  /** Dernière commande de lecture : qui et quand (pour détecter les conflits). */
  private lastChange: { by: string | null; at: number } = { by: null, at: 0 };
  private readonly opts: RoomOptions;

  constructor(code: string, mode: ControlMode, opts: RoomOptions) {
    this.code = code;
    this.mode = mode;
    this.opts = opts;
  }

  // ------------------------------------------------------------------ arrivées / départs

  connectedCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.sink) n++;
    return n;
  }

  /** Retourne l'id du membre, ou un code d'erreur. `hello` est déjà validé. */
  join(hello: Extract<ClientMessage, { t: 'hello' }>, sink: Sink): { memberId: string } | { error: 'room_full' | 'bad_hello' } {
    const name = cleanName(hello.name, LIMITS.nameMax);
    if (!name) return { error: 'bad_hello' };

    // Même onglet qui revient (rechargement, coupure réseau) : on réutilise le membre.
    let member = [...this.members.values()].find((m) => m.clientId === hello.clientId);
    const isReturning = !!member;
    /** Pseudo changé entre-temps (par ex. depuis un autre onglet, pendant une coupure). */
    let renamedFrom: string | null = null;

    if (member) {
      if (member.graceTimer) clearTimeout(member.graceTimer);
      member.graceTimer = null;
      if (member.sink && member.sink !== sink) {
        member.sink.send({ t: 'error', code: 'replaced', message: 'Connexion reprise depuis un autre endroit.' });
        member.sink.close(4000, 'replaced');
      }
      member.sink = sink;
      if (member.name !== name) renamedFrom = member.name;
      member.name = name;
      member.client = hello.client;
    } else {
      if (this.members.size >= LIMITS.roomMembersMax) return { error: 'room_full' };
      member = {
        id: newId(), clientId: hello.clientId, name, client: hello.client,
        status: 'loading', contentId: null, sink, waitExempt: false, graceTimer: null,
        chatBucket: new TokenBucket(5, 1),
      };
      this.members.set(member.id, member);
    }
    this.emptySince = null;

    // Qui est l'hôte ? Le détenteur du jeton reprend toujours la main ;
    // sinon, si le salon n'a pas d'hôte, le premier arrivé le devient.
    if (hello.hostToken && hello.hostToken === this.hostToken) this.hostId = member.id;
    else if (!this.hostId || !this.members.has(this.hostId)) this.hostId = member.id;

    sink.send({ t: 'welcome', you: member.id, room: this.snapshot(), chat: this.chat });
    if (!isReturning) this.system(`${name} a rejoint le salon.`);
    else if (renamedFrom) this.system(`${renamedFrom} s’appelle maintenant ${name}.`);
    this.evaluateWaiting();
    this.broadcast('join', member.id);
    return { memberId: member.id };
  }

  /** Socket fermée. On garde le membre un moment au cas où il revienne. */
  disconnect(memberId: string, sink: Sink): void {
    const m = this.members.get(memberId);
    if (!m || m.sink !== sink) return; // déjà remplacé par une nouvelle connexion
    m.sink = null;
    if (this.connectedCount() === 0) this.emptySince = Date.now();
    m.graceTimer = setTimeout(() => this.remove(m.id), this.opts.graceMs);
    this.evaluateWaiting(); // un absent ne bloque plus personne
    this.broadcast('members', m.id);
  }

  private remove(memberId: string): void {
    const m = this.members.get(memberId);
    if (!m || m.sink) return;
    this.members.delete(memberId);
    if (this.hostId === memberId) {
      // L'hôte est parti : on passe la main au plus ancien membre encore là.
      const next = [...this.members.values()].find((x) => x.sink);
      this.hostId = next?.id ?? null;
      if (next) this.system(`${m.name} est parti, ${next.name} devient hôte.`);
      else this.system(`${m.name} est parti.`);
    } else {
      this.system(`${m.name} est parti.`);
    }
    this.evaluateWaiting();
    this.broadcast('leave', memberId);
  }

  // ------------------------------------------------------------------ messages

  handle(memberId: string, msg: ClientMessage): void {
    const m = this.members.get(memberId);
    if (!m || !m.sink) return;
    switch (msg.t) {
      case 'control': return this.onControl(m, msg);
      case 'status': return this.onStatus(m, msg.status, msg.contentId);
      case 'source': return this.onSource(m, msg.source);
      case 'title': return this.onTitle(m, msg.title);
      case 'chat': return this.onChat(m, msg.text);
      case 'rename': return this.onRename(m, msg.name);
      case 'mode': return this.onMode(m, msg.mode);
      case 'forceResume': return this.onForceResume(m);
      case 'transferHost': return this.onTransferHost(m, msg.to);
      default: return; // hello / ping sont gérés par la couche réseau
    }
  }

  private canControl(m: Member): boolean {
    return this.mode === 'all' || m.id === this.hostId;
  }

  private refuse(m: Member, code: NoticeCode, message: string): void {
    m.sink?.send({ t: 'notice', code, message });
    // On lui renvoie l'état pour que son lecteur revienne en arrière.
    m.sink?.send({ t: 'room', room: this.snapshot(), cause: 'control', by: null });
  }

  private onControl(m: Member, msg: Extract<ClientMessage, { t: 'control' }>): void {
    if (!this.canControl(m)) return this.refuse(m, 'not_allowed', 'Seul l’hôte contrôle la lecture dans ce salon.');
    if (!this.source) return;
    const now = Date.now();

    // Conflit : deux personnes agissent en même temps. Si quelqu'un d'autre vient de
    // changer l'état (< 500 ms) et que ce client ne l'avait pas encore vu, on garde le premier.
    if (msg.baseSeq < this.playback.seq && this.lastChange.by && this.lastChange.by !== m.id && now - this.lastChange.at < 500) {
      return this.refuse(m, 'conflict', 'Quelqu’un d’autre vient d’agir au même moment.');
    }

    // Compensation de latence : l'action a eu lieu à `at` (horloge serveur), pas à la
    // réception. On borne pour ne pas croire un client à l'horloge fantaisiste.
    const at = Math.min(now, Math.max(now - 5000, msg.at));
    const p = this.playback;
    switch (msg.action) {
      case 'play':
        this.intentPlaying = true;
        this.setPlayback({ playing: true, position: msg.position, rate: p.rate, updatedAt: at });
        break;
      case 'pause':
        this.intentPlaying = false;
        this.clearWaiting();
        this.setPlayback({ playing: false, position: msg.position, rate: p.rate, updatedAt: now });
        break;
      case 'seek':
        this.setPlayback({ playing: p.playing, position: msg.position, rate: p.rate, updatedAt: p.playing ? at : now });
        break;
      case 'rate': {
        const rate = Math.min(4, Math.max(0.25, msg.rate ?? 1));
        this.setPlayback({ playing: p.playing, position: msg.position, rate, updatedAt: p.playing ? at : now });
        break;
      }
    }
    this.lastChange = { by: m.id, at: now };
    this.evaluateWaiting();
    this.broadcast('control', m.id);
  }

  private onStatus(m: Member, status: MemberStatus, contentId: string | null): void {
    if (m.status === status && m.contentId === contentId) return;
    m.status = status;
    m.contentId = contentId;
    if (status === 'ready') m.waitExempt = false;
    const change = this.evaluateWaiting();
    this.broadcast(change ?? 'status', m.id);
  }

  private onSource(m: Member, source: MediaSource): void {
    if (!this.canControl(m)) return this.refuse(m, 'not_allowed', 'Seul l’hôte peut changer de vidéo.');
    this.source = source;
    this.intentPlaying = false;
    this.clearWaiting();
    this.setPlayback({ playing: false, position: 0, rate: 1, updatedAt: Date.now() });
    for (const x of this.members.values()) {
      x.status = 'loading';
      x.contentId = null;
      x.waitExempt = false;
    }
    this.broadcast('source', m.id);

    // Titre manquant (lien YouTube) : on le cherche, puis on complète l'annonce.
    // Pour Netflix & co, impossible côté serveur : l'extension l'enverra (onTitle).
    const announce = (title: string | undefined) =>
      this.system(title ? `${m.name} a choisi : ${title}` : `${m.name} a choisi ${SOURCE_NOUN[source.kind]}`);
    if (source.title || !this.opts.resolveTitle) return announce(source.title);
    void this.opts.resolveTitle(source).catch(() => undefined).then((title) => {
      if (this.source !== source) return; // une autre vidéo a été choisie entre-temps
      if (title) {
        this.source = { ...source, title: title.slice(0, 200) };
        this.broadcast('meta', null);
      }
      announce(title);
    });
  }

  private onTitle(m: Member, raw: string): void {
    const s = this.source;
    const title = cleanName(raw, 200);
    if (!s || s.title || !title || m.contentId !== `${s.kind}:${s.id}`) return;
    this.source = { ...s, title };
    this.broadcast('meta', m.id);
    this.system(`On regarde : ${title}`);
  }

  private onChat(m: Member, raw: string): void {
    const text = raw.trim().slice(0, LIMITS.chatMax);
    if (!text) return;
    if (!m.chatBucket.take()) {
      m.sink?.send({ t: 'notice', code: 'rate_limited', message: 'Doucement : trop de messages d’un coup.' });
      return;
    }
    this.pushChat({ id: String(++this.chatSeq), at: Date.now(), from: m.id, name: m.name, text });
  }

  private onRename(m: Member, raw: string): void {
    const name = cleanName(raw, LIMITS.nameMax);
    if (!name || name === m.name) return;
    if (!m.chatBucket.take()) {
      m.sink?.send({ t: 'notice', code: 'rate_limited', message: 'Doucement : trop de changements d’un coup.' });
      return;
    }
    const old = m.name;
    m.name = name;
    this.broadcast('members', m.id);
    this.system(`${old} s’appelle maintenant ${name}.`);
  }

  private onMode(m: Member, mode: ControlMode): void {
    if (m.id !== this.hostId) return this.refuse(m, 'not_allowed', 'Seul l’hôte peut changer ce réglage.');
    if (this.mode === mode) return;
    this.mode = mode;
    this.system(mode === 'host' ? 'Désormais, seul l’hôte contrôle la lecture.' : 'Désormais, tout le monde contrôle la lecture.');
    this.broadcast('mode', m.id);
  }

  private onForceResume(m: Member): void {
    if (!this.canControl(m)) return this.refuse(m, 'not_allowed', 'Seul l’hôte peut relancer sans attendre.');
    if (this.waiting) this.giveUpWaiting();
  }

  private onTransferHost(m: Member, to: string): void {
    if (m.id !== this.hostId) return this.refuse(m, 'not_allowed', 'Seul l’hôte peut passer la main.');
    const target = this.members.get(to);
    if (!target || !target.sink) return;
    this.hostId = target.id;
    this.system(`${m.name} passe la main à ${target.name}.`);
    this.broadcast('host', m.id);
  }

  // ------------------------------------------------------------------ attente (buffering / pub)

  /**
   * Règle unique, appelée après chaque changement :
   * - si on veut lire et que quelqu'un bloque → pause générale (« attente ») ;
   * - si on attendait et que plus personne ne bloque → reprise.
   */
  private evaluateWaiting(): 'wait' | 'resume' | null {
    const now = Date.now();
    if (!this.intentPlaying) {
      this.clearWaiting();
      return null;
    }
    const blockers = [...this.members.values()]
      .filter((m) => m.sink && !m.waitExempt && BLOCKING.includes(m.status))
      .map((m) => m.id);

    if (blockers.length) {
      if (this.waiting) {
        this.waiting.blockers = blockers;
        return null;
      }
      // On fige la lecture à la position atteinte maintenant.
      this.setPlayback({ playing: false, position: expectedPosition(this.playback, now), rate: this.playback.rate, updatedAt: now });
      this.waiting = { since: now, deadline: now + this.opts.waitTimeoutMs, blockers };
      this.waitTimer = setTimeout(() => this.giveUpWaiting(), this.opts.waitTimeoutMs);
      return 'wait';
    }
    if (this.waiting) {
      this.clearWaiting();
      this.setPlayback({ playing: true, position: this.playback.position, rate: this.playback.rate, updatedAt: now });
      return 'resume';
    }
    return null;
  }

  /** On repart sans ceux qu'on attendait (délai dépassé, ou l'hôte a décidé). */
  private giveUpWaiting(): void {
    if (!this.waiting) return;
    const names: string[] = [];
    for (const id of this.waiting.blockers) {
      const m = this.members.get(id);
      if (m) { m.waitExempt = true; names.push(m.name); }
    }
    if (names.length) this.system(`On continue sans attendre ${names.join(', ')}.`);
    this.evaluateWaiting();
    this.broadcast('resume', null);
  }

  private clearWaiting(): void {
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = null;
    this.waiting = null;
  }

  // ------------------------------------------------------------------ utilitaires

  private setPlayback(p: Omit<PlaybackState, 'seq'>): void {
    this.playback = { ...p, position: Math.max(0, p.position), seq: this.playback.seq + 1 };
  }

  private system(text: string): void {
    this.pushChat({ id: String(++this.chatSeq), at: Date.now(), from: null, name: 'Mellon', text, system: true });
  }

  private pushChat(msg: ChatMessage): void {
    this.chat.push(msg);
    if (this.chat.length > LIMITS.chatHistory) this.chat.shift();
    for (const m of this.members.values()) m.sink?.send({ t: 'chat', msg });
  }

  private broadcast(cause: RoomChangeCause, by: string | null): void {
    const msg: ServerMessage = { t: 'room', room: this.snapshot(), cause, by };
    for (const m of this.members.values()) m.sink?.send(msg);
  }

  snapshot(): RoomSnapshot {
    const members: MemberInfo[] = [...this.members.values()].map((m) => ({
      id: m.id, name: m.name, isHost: m.id === this.hostId, status: m.status,
      contentId: m.contentId, client: m.client, connected: !!m.sink,
    }));
    return {
      code: this.code, mode: this.mode, source: this.source, playback: this.playback,
      intentPlaying: this.intentPlaying, waiting: this.waiting, hostId: this.hostId, members,
    };
  }

  /** Infos publiques (page « rejoindre ») : pas de détails sur les participants. */
  publicInfo() {
    return { code: this.code, members: this.connectedCount(), source: this.source?.kind ?? null };
  }

  destroy(): void {
    this.clearWaiting();
    for (const m of this.members.values()) {
      if (m.graceTimer) clearTimeout(m.graceTimer);
      m.sink?.close(1001, 'room closed');
    }
    this.members.clear();
  }
}
