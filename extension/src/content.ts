/**
 * Script de contenu : tourne dans les pages des plateformes (et dans leurs iframes).
 *
 * Il réutilise tel quel le cœur du site :
 *   MellonClient (protocole) + SyncEngine (synchronisation) + un Player (l'adaptateur).
 * Seule différence : le WebSocket passe par le service worker (PortSocket), qui partage
 * la connexion avec la page du salon si elle est ouverte (même place, voir hub.ts).
 *
 * Déroulé :
 *  1. on demande au service worker si cet onglet est relié à un salon ;
 *  2. si oui, on cherche la vidéo chaque seconde ; dès qu'on la trouve, on demande à
 *     porter la session (un seul cadre par onglet) ;
 *  3. la session se connecte au salon, affiche le panneau, et ne branche le lecteur sur
 *     le moteur que si l'on regarde LE MÊME contenu que le salon. Sinon elle affiche
 *     « le salon regarde autre chose » avec un lien pour y aller.
 */
import { contentIdFromUrl, sourceKey, PLATFORM_LABEL } from '../../shared/platforms.ts';
import type { MediaSource, RoomChangeCause } from '../../shared/protocol.ts';
import { MellonClient } from '../../web/src/core/client.ts';
import type { Player } from '../../web/src/core/player.ts';
import { SyncEngine } from '../../web/src/core/sync-engine.ts';
import { adapterFor } from './adapters/index.ts';
import type { Adapter } from './adapters/base.ts';
import { ext } from './api.ts';
import { Lobby, type LobbyActions } from './lobby.ts';
import type { Binding, CtlDown, CtlUp, LobbyState, Request, UpdateInfo } from './messages.ts';
import { getNick, onNickChange, setNick } from './nickname.ts';
import { Overlay, type Notice } from './overlay.ts';
import { PortSocket } from './port-socket.ts';
import { parseRoom } from './room-link.ts';

const FLAG = '__mellonContent';
/** Délai avant de suivre le salon sur un nouvel épisode (le lecteur y passe peut-être seul). */
const FOLLOW_DELAY_MS = 6000;
const w = window as unknown as Record<string, unknown>;
// Le script peut être injecté deux fois (manifeste + popup) : une seule instance.
if (!w[FLAG]) {
  w[FLAG] = true;
  start(adapterFor(location));
}

function start(adapter: Adapter): void {
  const isTop = window === window.top;
  let binding: Binding | null = null;
  let tabUrl = isTop ? location.href : '';
  let tabTitle = isTop ? document.title : '';
  let session: Session | null = null;
  let claiming = false;
  let ctl: chrome.runtime.Port | null = null;
  let dead = false;

  const post = (m: CtlUp) => { try { ctl?.postMessage(m); } catch { /* reconnexion en cours */ } };

  function connect(): void {
    try {
      ctl = ext.runtime.connect({ name: 'ctl' });
    } catch {
      // Extension rechargée ou désinstallée : ce script est orphelin, on range tout.
      dead = true;
      session?.stop();
      session = null;
      return;
    }
    ctl.onMessage.addListener((m: CtlDown) => {
      if (m.t === 'binding') {
        if (!isTop) { tabUrl = m.tabUrl; tabTitle = m.tabTitle; }
        if (!sameBinding(binding, m.binding)) {
          const had = !!session || claiming;
          session?.stop();
          session = null;
          if (had) post({ t: 'release' });
          claiming = false;
          binding = m.binding;
        } else if (session) {
          post({ t: 'claim', adapter: adapter.name }); // service worker redémarré : on se réannonce
        }
      } else if (m.t === 'tabUrl') {
        if (!isTop) { tabUrl = m.url; tabTitle = m.title; }
      } else if (m.t === 'granted') {
        claiming = false;
        if (m.ok && binding && !session) {
          session = new Session(binding, adapter, () => post({ t: 'leave' }));
        }
      }
    });
    // Service worker arrêté (Chrome le fait au bout de 30 s d'inactivité) : on se reconnecte.
    ctl.onDisconnect.addListener(() => { ctl = null; claiming = false; if (!dead) setTimeout(connect, 1000); });
  }
  connect();

  // ---- pas de salon dans cet onglet : panneau « créer / rejoindre » (lobby.ts)
  // YouTube, où l'on regarde surtout seul : panneau réduit (bouton rond) à chaque arrivée
  // sur une vidéo, et jamais de rattachement automatique à la place ouverte ailleurs. On
  // rejoint depuis le salon (« Ouvrir sur YouTube et synchroniser ») ou par « Synchroniser
  // cet onglet » dans le panneau.
  const quiet = adapter.kind === 'youtube';
  let lobby: Lobby | null = null;
  let lobbyAsking = false;
  let lobbyCheckedAt = 0;
  let noVideoTicks = 0;
  let lobbyCid: string | null = null;

  const request = async <T>(m: Request): Promise<T> => {
    const r = (await ext.runtime.sendMessage(m)) as (T & { error?: string }) | undefined;
    if (r && typeof r === 'object' && 'error' in r && r.error) throw new Error(r.error);
    return r as T;
  };
  const lobbyActions: LobbyActions = {
    create: async (name) => { await request({ t: 'create', name }); },
    join: async (input, name) => {
      const parsed = parseRoom(input);
      if (!parsed) throw new Error('Code de salon invalide (6 caractères, ou le lien complet).');
      await request({ t: 'join', ...parsed, name });
    },
    rejoin: async (x) => { await request({ t: 'join', server: x.server, room: x.room, name: x.name }); },
    // YouTube : toujours réduit à l'arrivée, sans toucher au réglage des autres plateformes.
    collapse: (collapsed) => { if (!quiet) void ext.storage.local.set({ lobbyCollapsed: collapsed }).catch(() => {}); },
  };
  const closeLobby = () => { lobby?.destroy(); lobby = null; };

  /**
   * Onglet non relié qui montre une vidéo. Déjà connecté à un salon dans ce navigateur
   * (sur le site, dans un autre onglet) ? On le rejoint tout seul — sauf si l'on vient
   * d'en sortir dans cet onglet. Sinon on propose d'en créer un.
   */
  async function lobbyTick(video: HTMLVideoElement | null): Promise<void> {
    // Pas de vidéo pendant quelques secondes (retour au catalogue) : on range le panneau.
    noVideoTicks = video ? 0 : noVideoTicks + 1;
    if (noVideoTicks >= 3) return closeLobby();
    // YouTube : une autre vidéo (même sans rechargement) est une nouvelle arrivée, panneau réduit.
    const cid = adapter.contentId(tabUrl);
    if (quiet && cid !== lobbyCid) closeLobby();
    lobbyCid = cid;
    if (!video && !lobby) return;
    if (lobbyAsking || Date.now() - lobbyCheckedAt < 3000) return;
    lobbyAsking = true;
    lobbyCheckedAt = Date.now();
    try {
      const st = await request<LobbyState>({ t: 'lobby' });
      if (binding || dead) return;
      const live = quiet ? undefined : st.sessions.find((x) => `${x.server}|${x.room}` !== st.left);
      if (live) {
        await request({ t: 'join', server: live.server, room: live.room, name: live.name, auto: true });
        return; // la liaison arrive par le port « ctl »
      }
      lobby ??= new Lobby(lobbyActions, quiet || st.collapsed);
      lobby.render({ sessions: st.sessions, name: st.name, title: adapter.source(tabUrl, tabTitle)?.title ?? null });
    } catch { /* service worker en redémarrage : on réessaiera */ } finally {
      lobbyAsking = false;
    }
  }

  setInterval(() => {
    if (dead) return closeLobby();
    if (isTop) { tabUrl = location.href; tabTitle = document.title; }
    if (!binding) {
      // Sites génériques : le script n'est là que si on l'a demandé depuis le popup.
      if (adapter.kind !== 'generic') void lobbyTick(adapter.detectVideo());
      return;
    }
    closeLobby();
    const video = adapter.detectVideo();
    if (!session) {
      if (video && !claiming && ctl) {
        claiming = true;
        post({ t: 'claim', adapter: adapter.name });
      }
      return;
    }
    session.update(video, tabUrl, tabTitle);
  }, 1000);
}

function sameBinding(a: Binding | null, b: Binding | null): boolean {
  return a === b || (!!a && !!b && a.server === b.server && a.room === b.room && a.clientId === b.clientId && a.name === b.name);
}

// ------------------------------------------------------------------ session

class Session {
  private readonly client: MellonClient;
  private readonly engine: SyncEngine;
  private readonly overlay: Overlay;
  private player: Player | null = null;
  private video: HTMLVideoElement | null = null;
  private cid: string | null = null;
  /** Contenu vu au tour précédent (undefined : pas encore observé). Sert à repérer une navigation. */
  private lastCid: string | null | undefined = undefined;
  private pendingCid: string | null | undefined = undefined;
  /** Contenu du salon au dernier état reçu (pour voir d'où l'on vient quand il change). */
  private roomKey: string | null = null;
  /** Le salon vient de changer d'épisode alors qu'on regardait le précédent : on le suivra. */
  private follow: { key: string; at: number } | null = null;
  /** Version plus récente annoncée par le serveur (null : à jour, ou « plus tard »). */
  private newVersion: UpdateInfo | null = null;
  private tabUrl = '';
  private tabTitle = '';
  private autoplayBlocked = false;
  private fatal: { message: string; code: string } | null = null;
  private readonly roomUrl: string;
  /** Relié tout seul : on ne prend pas son arrivée sur une vidéo pour un choix de vidéo. */
  private readonly auto: boolean;
  /**
   * Contenu du salon vers lequel on emmène l'onglet (voir goToRoomContent) : quand quelqu'un
   * d'autre change la vidéo pendant la session, ou à l'arrivée pour qui ne contrôle pas.
   */
  private followKey: string | null = null;
  private arriving = true;
  /** Dernière vidéo que CET onglet a donnée au salon (le site, même membre, a le même `you`). */
  private ownSourceKey: string | null = null;
  /** Dernier contenu reconnu (non nul), pour ignorer un passage éclair par « rien ». */
  private lastRealCid: string | null = null;
  /** Quelqu'un d'autre a été vu dans le salon : plus besoin d'aider à inviter. */
  private seenOther = false;
  private readonly offNick: () => void;

  constructor(binding: Binding, private readonly adapter: Adapter, private readonly onLeave: () => void) {
    this.roomUrl = `${binding.server}/r/${binding.room}`;
    this.auto = !!binding.auto;
    this.client = new MellonClient({
      url: `${binding.server.replace(/^http/, 'ws')}/ws`,
      socket: (url) => new PortSocket(url, binding.room, binding.clientId),
      room: binding.room,
      name: binding.name,
      clientId: binding.clientId,
      hostToken: binding.hostToken,
      client: 'extension',
    });
    // Ordre important : ce gestionnaire passe AVANT celui du moteur (enregistré dans son
    // constructeur), pour débrancher le lecteur avant qu'un nouvel état ne lui soit appliqué.
    this.client.on('welcome', () => { this.arriving = true; });
    this.client.on('room', (_room, cause, by) => this.onRoom(cause, by));
    this.engine = new SyncEngine(this.client, {
      onAutoplayBlocked: (b) => { this.autoplayBlocked = b; this.render(); },
      onRefused: (msg) => this.overlay.toast(msg),
    });
    this.overlay = new Overlay({
      roomCode: binding.room,
      roomUrl: this.roomUrl,
      onChat: (text) => this.client.chat(text),
      // Passe par le stockage de l'extension : le site, le popup et les autres onglets suivent,
      // et cette session-ci se renomme via onNickChange ci-dessous.
      onRename: (name) => void setNick(name),
      onLeave: () => this.onLeave(),
    });
    this.client.on('history', (msgs) => this.overlay.setHistory(msgs));
    this.client.on('chat', (msg) => this.overlay.addMessage(msg));
    this.client.on('notice', (msg) => this.overlay.toast(msg));
    this.client.on('connection', () => this.render());
    this.client.on('fatal', (message, code) => {
      this.fatal = { message, code };
      this.engine.detach();
      // Place reprise ailleurs (le site, « Revenir au lecteur du site ») : on se tait ici.
      if (code === 'replaced') this.player?.pause();
      this.render();
    });
    // Un seul pseudo partout : celui de l'extension prime sur celui de la liaison (qui
    // date de l'ouverture de l'onglet), et on suit ses changements.
    this.offNick = onNickChange((n) => this.client.rename(n.name));
    void getNick().then((n) => { if (n) this.client.rename(n.name); });
    this.client.connect();
    void (ext.runtime.sendMessage({ t: 'updateInfo', server: binding.server }) as Promise<UpdateInfo | null>)
      .then((info) => { this.newVersion = info ?? null; this.render(); }, () => {});
  }

  /** Appelé chaque seconde : vidéo actuelle et URL de l'onglet. */
  update(video: HTMLVideoElement | null, tabUrl: string, tabTitle: string): void {
    this.tabUrl = tabUrl;
    this.tabTitle = tabTitle;
    // Netflix & co remplacent la balise <video> à chaque épisode : on suit.
    if (video !== this.video) {
      this.engine.detach(this.cid);
      this.player?.destroy();
      this.video = video;
      this.player = video ? this.adapter.createPlayer(video) : null;
    }
    // Le contenu doit être stable deux secondes de suite avant qu'on y réagisse : pendant
    // un changement d'épisode, le lecteur affiche parfois un instant l'ancien titre.
    const cid = this.adapter.contentId(tabUrl);
    if (cid === this.pendingCid) this.cid = cid;
    this.pendingCid = cid;
    if (this.lastCid === undefined) this.cid = cid; // première observation : pas d'attente
    this.followNavigation();
    this.goToRoomContent();
    this.followRoom();
    this.sync();
    this.render();
  }

  /** Dernière fois qu'on a proposé une source au salon (on attend son retour avant de juger). */
  private sourceSentAt = 0;
  private navAskedFor: string | null = null;

  private setSource(src: MediaSource): void {
    this.sourceSentAt = Date.now();
    this.ownSourceKey = sourceKey(src);
    this.client.setSource(src);
  }

  /**
   * Le salon regarde autre chose sur CETTE plateforme (l'hôte est passé à l'épisode
   * suivant, on arrive sur un autre épisode…) : on emmène l'onglet sur la bonne page.
   * Une fois par contenu (le service worker y veille aussi, par onglet).
   */
  private goToRoomContent(): void {
    const room = this.client.room;
    const s = room?.source;
    if (!s?.url || this.fatal || this.client.state !== 'open' || s.kind !== this.adapter.kind) return;
    // Seulement depuis une page de lecture stable, et pas juste après avoir soi-même
    // changé la vidéo du salon (le serveur n'a peut-être pas encore répondu).
    if (!this.cid || this.cid !== this.pendingCid || Date.now() - this.sourceSentAt < 5000) return;
    const key = sourceKey(s);
    if (!key || key === this.cid || key !== this.followKey || this.navAskedFor === key) return;
    // L'adaptateur sait aller lui-même à l'épisode (Prime, voir followRoom) ; sinon même
    // page pour toute la série, l'épisode se choisit à la main (voir elsewhere()).
    const series = (id: string) => id.split(':').slice(0, 2).join(':');
    if (this.adapter.goTo || series(this.cid) === series(key)) return;
    this.navAskedFor = key;
    void ext.runtime.sendMessage({ t: 'navigate', url: s.url, key } satisfies Request)
      .then((r: { ok?: boolean; error?: string } | undefined) => {
        if (r?.ok) this.overlay.toast('Mellon t’emmène sur la vidéo du salon…');
        else if (r?.error) this.overlay.toast('Mellon n’a pas pu t’emmener sur la vidéo du salon : utilise « Y aller ».');
      })
      .catch(() => {});
  }

  private onRoom(cause: RoomChangeCause, by: string | null): void {
    const key = sourceKey(this.client.room?.source);
    if (this.arriving) {
      this.arriving = false;
      // Qui ne contrôle pas la lecture suit le salon dès l'arrivée ; l'hôte (qui a pu
      // recharger sa page sur l'épisode suivant) n'est jamais ramené en arrière.
      if (!this.client.canControl) this.followKey = key;
    }
    // Une vidéo choisie ailleurs (un autre membre, ou la page du site, qui est le même membre
    // que cet onglet) : on la suit. Seul l'écho de notre propre choix est ignoré.
    const own = by === this.client.you && key === this.ownSourceKey;
    if (cause === 'source' && !own) this.followKey = key;
    if (cause === 'source') {
      // Nouvelle source choisie : le serveur a remis tout le monde en « chargement ».
      this.engine.detach(this.cid);
      // On regardait ce que regardait le salon, et il passe à autre chose (épisode suivant,
      // épisode choisi par l'hôte) : on le suivra dans quelques secondes, si notre lecteur
      // n'y est pas passé tout seul d'ici là (lecture automatique de l'épisode suivant).
      if (key && this.adapter.goTo && this.cid && this.cid === this.roomKey && key !== this.roomKey) {
        this.follow = { key, at: Date.now() + FOLLOW_DELAY_MS };
      }
    }
    this.roomKey = key;
    this.sync();
    this.render();
  }

  private followRoom(): void {
    if (!this.follow || Date.now() < this.follow.at) return;
    const { key } = this.follow;
    this.follow = null;
    const s = this.client.room?.source;
    if (!s || sourceKey(s) !== key || this.cid === key || s.kind !== this.adapter.kind || this.fatal) return;
    this.overlay.toast(`Le salon passe à « ${s.title || 'un autre épisode'} » : on y va.`);
    this.adapter.goTo?.(s);
  }

  /** Je suis sur la page (série, saison) que le salon a choisie, sans être sur son contenu. */
  private onRoomPage(key: string | null): boolean {
    return !!key && !!this.cid && this.cid !== key
      && (this.cid.startsWith(`${key}:`) || contentIdFromUrl(this.adapter.kind, this.tabUrl) === key);
  }

  /**
   * L'hôte (ou n'importe qui en mode « tout le monde ») passe à l'épisode suivant ou
   * lance autre chose sur la plateforme : ça devient la vidéo du salon. On ne réagit
   * qu'à une vraie navigation pendant la session (pas à l'arrivée dans le salon,
   * sinon un invité pourrait écraser le choix de l'hôte en rejoignant).
   */
  private followNavigation(): void {
    const room = this.client.room;
    // Hors connexion, la source envoyée serait perdue : on attend d'être reconnecté.
    if (!room || this.fatal || this.client.state !== 'open' || this.cid === this.lastCid) return;
    // Un onglet relié tout seul qui passe du catalogue à une vidéo n'impose pas ce choix
    // au salon (on n'a peut-être pas voulu regarder ça ensemble) : bouton « Regarder ceci ».
    // Retour éclair sur la même vidéo après un instant sans rien (lecteur qui se recharge) :
    // ce n'est pas une navigation.
    const prev = this.lastCid;
    const prevReal = this.lastRealCid;
    const navigated = prev !== undefined && !(this.auto && prev === null) && !(prev === null && this.cid === this.lastRealCid);
    this.lastCid = this.cid;
    if (this.cid) this.lastRealCid = this.cid;
    const key = sourceKey(room.source);
    if (!this.cid || this.cid === key || !this.client.canControl) return;
    // Prime : l'épisode n'est momentanément plus reconnu et l'on ne voit que la page (la
    // série) de la vidéo du salon. Ce n'est pas un choix de vidéo.
    const pageOnly = this.adapter.kind === 'prime' && this.cid === contentIdFromUrl('prime', this.tabUrl);
    if (key?.startsWith(`${this.cid}:`) || (pageOnly && prevReal === key)) return;
    // Le salon a choisi une série (lien Prime collé sur le site) et je lance un épisode
    // depuis cette page : on précise la source avec l'épisode.
    const refines = this.onRoomPage(key);
    // Salon sans vidéo : la première venue devient la sienne, sauf dans un onglet relié
    // tout seul (bouton « Regarder ceci » à la place, voir render()).
    if (navigated || (!room.source && !this.auto) || refines) {
      const src = this.adapter.source(this.tabUrl, this.tabTitle);
      if (src) this.setSource(src);
    }
  }

  /** Branche le lecteur sur le moteur seulement si l'on regarde le contenu du salon. */
  private sync(): void {
    const room = this.client.room;
    const same = !!this.player && !!this.cid && !!room && !this.fatal && sourceKey(room.source) === this.cid;
    if (same) {
      if (this.engine.attached !== this.player) this.engine.attach(this.player!, this.cid);
      this.offerTitle();
    } else {
      this.engine.detach(this.cid);
    }
  }

  private titleSentFor: string | null = null;

  /** Le salon ne connaît pas le titre (lien Netflix collé sur le site) : on le lui donne. */
  private offerTitle(): void {
    const s = this.client.room?.source;
    if (!s || s.title || this.titleSentFor === this.cid) return;
    const title = this.adapter.source(this.tabUrl, this.tabTitle)?.title;
    if (!title) return;
    this.titleSentFor = this.cid;
    this.client.sendTitle(title);
  }

  private render(): void {
    const room = this.client.room;
    const notices: Notice[] = [];
    const key = sourceKey(room?.source);

    if (this.fatal) {
      notices.push(this.fatal.code === 'replaced'
        ? { text: 'Ta place dans le salon a été reprise depuis un autre onglet.', tone: 'warn', actions: [
            { label: 'Reprendre ici', primary: true, run: () => { this.fatal = null; this.client.connect(); this.render(); } },
            { label: 'Quitter', run: () => this.onLeave() }] }
        : { text: this.fatal.message, tone: 'error', actions: [{ label: 'Quitter', run: () => this.onLeave() }] });
    } else if (this.client.state !== 'open') {
      notices.push({ text: 'Connexion au salon…', tone: 'warn' });
    } else if (room) {
      if (this.autoplayBlocked) {
        notices.push({ text: 'Le navigateur a bloqué la lecture automatique.', actions: [
          { label: 'Rejoindre la lecture', primary: true, run: () => this.engine.userResume() }] });
      }
      const mine = !room.source && this.auto && this.cid && this.client.canControl ? this.adapter.source(this.tabUrl, this.tabTitle) : null;
      if (mine) {
        notices.push({ text: 'Le salon n’a pas encore de vidéo.', actions: [
          { label: 'Regarder ceci ensemble', primary: true, run: () => this.setSource(mine) }] });
      } else if (!room.source) {
        notices.push({ text: this.client.canControl
          ? 'Lance une vidéo : elle deviendra celle du salon.'
          : 'L’hôte n’a pas encore choisi quoi regarder.' });
      } else if (key !== this.cid) {
        notices.push(this.elsewhere());
      } else if (!this.player) {
        notices.push({ text: 'Lance la lecture : Mellon se calera sur le salon.' });
      }
      if (room.waiting) {
        const names = room.waiting.blockers
          .map((id) => room.members.find((m) => m.id === id))
          .map((m) => (m ? (m.id === this.client.you ? 'toi' : m.name) : '…'));
        const left = Math.max(0, Math.ceil((room.waiting.deadline - this.client.clock.now()) / 1000));
        notices.push({
          text: `En attente de ${names.join(', ')} — reprise dans ${left} s.`,
          actions: this.client.canControl ? [{ label: 'Continuer sans attendre', run: () => this.client.forceResume() }] : [],
        });
      }
      // Salon tout neuf (personne d'autre n'est encore venu) : on aide à inviter du monde.
      if (room.members.some((m) => m.connected && m.id !== this.client.you)) this.seenOther = true;
      if (!this.seenOther && room.members.filter((m) => m.connected).length === 1) {
        notices.push({ text: 'Tu es seul dans le salon. Envoie le lien à tes amis :', actions: [
          { label: 'Copier le lien d’invitation', primary: true, run: () => {
            void navigator.clipboard.writeText(this.roomUrl)
              .then(() => this.overlay.toast('Lien copié !'), () => this.overlay.toast(this.roomUrl));
          } }] });
      }
      const off = room.members.filter((m) => m.connected && m.id !== this.client.you && m.contentId && key && m.contentId !== key);
      if (off.length && key === this.cid) {
        notices.push({ text: `⚠ ${off.map((m) => m.name).join(', ')} ne regarde pas la même chose.`, tone: 'warn' });
      }
    }
    if (this.newVersion && !this.fatal) {
      const u = this.newVersion;
      notices.push({ text: `Mellon ${u.latest} est disponible (tu as la ${u.installed}).`, actions: [
        { label: 'Mettre à jour', primary: true, run: () => window.open(u.page, '_blank', 'noopener') },
        { label: 'Plus tard', run: () => { this.newVersion = null; this.render(); } }] });
    }
    this.overlay.render({ room, you: this.client.you, connection: this.client.state, notices, detected: this.describe() });
  }

  /** « Reconnu : prime:… » — pour vérifier d'un coup d'œil ce que voit l'extension. */
  private describe(): string {
    if (!this.player) return `${this.adapter.name} · aucune vidéo trouvée`;
    if (!this.cid) return `${this.adapter.name} · contenu non reconnu`;
    // Prime : seule la page est connue (ni requête de lecture vue, ni épisode affiché).
    const pageOnly = this.adapter.kind === 'prime' && this.cid === contentIdFromUrl('prime', this.tabUrl);
    return `Reconnu : ${this.cid}${pageOnly ? ' · épisode NON détecté' : ''}`;
  }

  /** Le salon regarde autre chose que cet onglet. */
  private elsewhere(): Notice {
    const s = this.client.room!.source!;
    const title = s.title || s.id;
    const actions: Notice['actions'] = [];
    let text: string;
    const key = sourceKey(s)!;
    const series = (id: string) => id.split(':').slice(0, 2).join(':'); // « prime:<page> »
    if (this.onRoomPage(key) && !this.client.canControl) {
      // Le salon n'a choisi que la série ; c'est l'hôte qui lancera l'épisode.
      return { text: 'Le salon n’a pas encore lancé d’épisode de cette série : attends l’hôte.', tone: 'info' };
    }
    const goTo = this.adapter.goTo && s.kind === this.adapter.kind ? () => this.adapter.goTo!(s) : null;
    const sameSeries = !!this.cid && series(this.cid) === series(key); // plan B Prime : <page>:s1e11
    if (this.player && this.cid && (goTo || sameSeries)) {
      // Même plateforme, autre épisode : on peut y aller en un clic.
      const mine = this.adapter.source(this.tabUrl, this.tabTitle)?.title;
      const go: Notice['actions'] = goTo ? [{ label: 'Aller à l’épisode', primary: true, run: goTo }] : [];
      return {
        text: `Tu n’es pas sur le même épisode. Le salon regarde « ${title} »${mine ? ` ; toi : « ${mine} »` : ''}.${goTo ? '' : ' Choisis cet épisode dans la liste.'}`,
        tone: 'warn',
        actions: this.client.canControl && mine
          ? [...go, { label: 'Regarder mon épisode à la place', run: () => { const src = this.adapter.source(this.tabUrl, this.tabTitle); if (src) this.setSource(src); } }]
          : go,
      };
    }
    if (s.kind === 'file' || (s.kind === 'youtube' && this.adapter.kind !== 'youtube')) {
      text = `Le salon regarde « ${title} » sur le site Mellon.`;
      actions.push({ label: 'Ouvrir le salon', primary: true, href: this.roomUrl });
    } else if (s.kind !== this.adapter.kind && s.kind !== 'generic') {
      text = `Le salon regarde « ${title} » sur ${PLATFORM_LABEL[s.kind] ?? s.kind}.`;
      if (s.url) actions.push({ label: 'Y aller', primary: true, href: s.url });
    } else {
      text = `Le salon regarde « ${title} ».`;
      if (s.url) actions.push({ label: 'Y aller', primary: true, href: s.url });
    }
    // Celui qui contrôle peut aussi imposer ce qu'il regarde.
    const mine = this.cid ? this.adapter.source(this.tabUrl, this.tabTitle) : null;
    if (mine && this.client.canControl) actions.push({ label: 'Regarder ceci à la place', run: () => this.setSource(mine) });
    return { text, tone: 'warn', actions };
  }

  stop(): void {
    this.offNick();
    this.client.close();
    this.engine.destroy();
    this.player?.destroy();
    this.overlay.destroy();
  }
}
