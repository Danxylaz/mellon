/**
 * Une place dans un salon, partagée par plusieurs onglets.
 *
 * Le service worker garde UNE connexion WebSocket par (serveur, salon, clientId), et
 * chaque onglet qui participe (la page du salon sur le site, l'onglet Netflix…) y
 * branche un « socket virtuel ». Pour le serveur il n'y a qu'un membre ; pour chaque
 * onglet, tout se passe comme s'il avait sa propre connexion (MellonClient ne voit pas
 * la différence). Résultat : connecté sur le site = connecté dans l'extension, et
 * ouvrir Netflix depuis le salon ne « vole » plus la place de l'onglet du site.
 *
 * Ce que le hub doit arbitrer, puisque plusieurs onglets parlent au nom d'un membre :
 *  - hello : seul le premier part au serveur ; les suivants reçoivent un « welcome »
 *    reconstitué (état du salon et chat tenus à jour ici). Le pseudo est celui de la
 *    place ; seul un renommage explicite (✎ sur le site) le change ;
 *  - ping/pong : chaque pong revient à l'onglet qui a envoyé le ping (sinon les
 *    horloges des autres seraient faussées) ;
 *  - status : on envoie celui de l'onglet qui a vraiment un lecteur (« prêt » bat
 *    « chargement ») — le site affiche « regardez sur Netflix » et n'a pas de lecteur ;
 *  - notice (« seul l'hôte contrôle… ») : à l'onglet qui a agi, pas à tous ;
 *  - un seul lecteur par place : quand un onglet de plateforme lit la vidéo du salon
 *    (YouTube ouvert depuis le salon), on le dit aux pages du site (« elsewhere »), qui
 *    retirent leur lecteur intégré (pas de son en double). « Revenir au lecteur du site »
 *    (takeover) fait l'inverse : les onglets de plateforme rendent la place, comme si elle
 *    avait été reprise ailleurs, et peuvent la « Reprendre ici ».
 *
 * Aucune API d'extension ici (testable dans Node, voir test/hub.test.ts).
 */
import { sourceKey } from '../../shared/platforms.ts';
import { LIMITS, type ChatMessage, type ClientKind, type ClientMessage, type MemberStatus, type RoomSnapshot, type ServerMessage } from '../../shared/protocol.ts';
import type { SocketLike } from '../../web/src/core/client.ts';
import type { WsDown } from './messages.ts';

type Hello = Extract<ClientMessage, { t: 'hello' }>;

/** Un onglet branché sur le hub (un port, côté service worker). */
export interface HubPeer {
  post(m: WsDown): void;
  /** Ferme le port : l'onglet verra une coupure et se reconnectera. */
  close(): void;
}

interface PeerState {
  /** L'onglet a reçu « open » (il ne doit pas le recevoir deux fois). */
  opened: boolean;
  /** L'onglet a envoyé son hello : il reçoit les messages du salon. */
  joined: boolean;
  /** Nouveau pseudo choisi explicitement (bouton ✎ du site), à appliquer à son hello. */
  rename?: string;
  status: { status: MemberStatus; contentId: string | null; rank: number; seq: number } | null;
  /** Le site ou un onglet de plateforme (d'après son hello). */
  client?: ClientKind;
  /** Dernier « elsewhere » envoyé à cette page du site. */
  elsewhere?: string | null;
}

export interface HubHooks {
  socket(url: string): SocketLike;
  /** Connecté / déconnecté / nom changé : pour la pastille et le popup. */
  onChange(): void;
  /** Le hub est fermé : à retirer du registre. */
  onClose(): void;
  /** Pseudo à utiliser pour ce clientId (le dernier choisi sur le site), s'il y en a un. */
  preferredName(clientId: string): string | undefined;
  /** Le site a changé de pseudo (bouton ✎) : on le retient avant de se reconnecter avec. */
  rename(clientId: string, name: string): void;
  /** Délai avant de couper quand plus aucun onglet n'est branché (rechargement de page). */
  lingerMs: number;
}

export interface HubInfo {
  url: string;
  room: string;
  clientId: string;
  name: string;
  hostToken?: string;
  connected: boolean;
}

const OPEN = 1;

/** « prêt » / « mise en mémoire tampon » / « pub » : un lecteur tourne vraiment dans cet onglet. */
const rankOf = (status: MemberStatus, contentId: string | null) => (status !== 'loading' ? 2 : contentId ? 1 : 0);

export class Hub {
  private ws!: SocketLike;
  private opened = false;
  private closed = false;
  private hello: Hello | null = null;
  private welcome: { you: string; room: RoomSnapshot; chat: ChatMessage[] } | null = null;
  private readonly peers = new Map<HubPeer, PeerState>();
  private readonly pings = new Map<number, HubPeer[]>();
  private lastActor: HubPeer | null = null;
  private sentStatus = '';
  private statusSeq = 0;
  private lingerTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly url: string, readonly room: string, readonly clientId: string, private readonly hooks: HubHooks) {
    this.connect();
  }

  private connect(): void {
    const ws = this.hooks.socket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.opened = true;
      // Reconnexion (jeton d'hôte arrivé après coup) : on se présente à nouveau nous-mêmes.
      if (this.hello) ws.send(JSON.stringify(this.hello));
      for (const [p, s] of this.peers) if (!s.opened) { s.opened = true; p.post({ t: 'open' }); }
    };
    ws.onmessage = (ev) => this.fromServer(String(ev.data));
    ws.onclose = () => this.close();
  }

  /**
   * Nouvelle connexion au serveur pour la même place, sans déranger les onglets : le
   * serveur remplace l'ancienne (même clientId) et renvoie un welcome, distribué à tous.
   * L'ancienne socket est muette : son « replaced » ne doit atteindre personne.
   */
  private reconnect(): void {
    const old = this.ws;
    old.onopen = old.onmessage = old.onclose = null;
    this.opened = false;
    this.welcome = null;
    this.pings.clear();
    this.connect();
    try { old.close(); } catch { /* déjà fermé */ }
  }

  get info(): HubInfo {
    return {
      url: this.url, room: this.room, clientId: this.clientId,
      name: this.hello?.name ?? '', hostToken: this.hello?.hostToken, connected: !!this.welcome,
    };
  }

  get size(): number { return this.peers.size; }

  /** `rename` : pseudo que cet onglet vient de choisir explicitement (sinon on garde celui de la place). */
  attach(peer: HubPeer, rename?: string): void {
    if (this.closed) return peer.close();
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
    this.peers.set(peer, { opened: this.opened, joined: false, status: null, rename: rename || undefined });
    if (this.opened) peer.post({ t: 'open' });
  }

  detach(peer: HubPeer): void {
    if (!this.peers.delete(peer)) return;
    if (this.lastActor === peer) this.lastActor = null;
    if (this.peers.size) { this.pushElsewhere(); return this.pushStatus(); }
    // Plus personne : on laisse quelques secondes (une page qui se recharge revient vite).
    this.lingerTimer = setTimeout(() => this.close(), this.hooks.lingerMs);
  }

  private detachAndClose(peer: HubPeer): void {
    this.detach(peer);
    peer.post({ t: 'close' });
    peer.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    try { this.ws.close(); } catch { /* déjà fermé */ }
    for (const p of this.peers.keys()) {
      p.post({ t: 'close' });
      p.close();
    }
    this.peers.clear();
    this.hooks.onClose();
    this.hooks.onChange();
  }

  // ------------------------------------------------------------------ onglet → serveur

  fromPeer(peer: HubPeer, data: string): void {
    const state = this.peers.get(peer);
    if (!state) return;
    let msg: ClientMessage;
    try { msg = JSON.parse(data) as ClientMessage; } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.t) {
      case 'hello':
        return this.onHello(peer, state, msg);
      case 'ping': {
        const list = this.pings.get(msg.c);
        if (list) list.push(peer);
        else this.pings.set(msg.c, [peer]);
        // Les pongs perdus ne doivent pas s'accumuler.
        if (this.pings.size > 100) this.pings.delete(this.pings.keys().next().value!);
        return this.send(data);
      }
      case 'rename': {
        // Pseudo changé (synchronisé entre le site et l'extension) : c'est désormais celui
        // de la place, repris aux prochaines connexions.
        const name = typeof msg.name === 'string' ? msg.name.replace(/\s+/g, ' ').trim() : '';
        if (name && this.hello && name !== this.hello.name) {
          this.hello.name = name;
          this.hooks.rename(this.clientId, name);
          this.hooks.onChange();
        }
        return this.send(data);
      }
      case 'status':
        state.status = { status: msg.status, contentId: msg.contentId, rank: rankOf(msg.status, msg.contentId), seq: ++this.statusSeq };
        this.pushElsewhere();
        return this.pushStatus();
      default:
        this.lastActor = peer;
        return this.send(data);
    }
  }

  private onHello(peer: HubPeer, state: PeerState, msg: Hello): void {
    // Impossible en pratique pour le premier : l'onglet attend « open » pour se présenter.
    // Pendant une reconnexion (hello déjà connu), on l'accepte : le welcome suivra.
    if (!this.hello && !this.opened) return;
    // Un onglet d'une autre version (extension pas à jour…) ne doit pas faire échouer les autres.
    if (this.hello && msg.v !== this.hello.v) {
      peer.post({ t: 'msg', data: JSON.stringify({ t: 'error', code: 'bad_version', message: 'Version incompatible : recharge la page ou mets à jour l’extension.' } satisfies ServerMessage) });
      return this.detachAndClose(peer);
    }
    state.joined = true;
    state.client = msg.client;
    this.pushElsewhere();
    // Un seul pseudo par place : celui qui a été choisi en dernier explicitement (✎ sur le
    // site), sinon celui de la place. Les onglets ne se le disputent jamais : seul un
    // renommage explicite le change, une fois.
    const rename = state.rename;
    state.rename = undefined;
    if (rename) this.hooks.rename(this.clientId, rename);
    if (!this.hello) {
      const name = rename ?? this.hooks.preferredName(this.clientId) ?? msg.name;
      this.hello = { ...msg, room: this.room, clientId: this.clientId, name };
      this.send(JSON.stringify(this.hello));
      return;
    }
    // Renommage pendant que la place est ouverte : on se reconnecte avec le nouveau pseudo
    // (tous les onglets reviennent tout seuls ; le serveur garde la place grâce au clientId).
    if (rename && rename !== this.hello.name) return this.close();
    // Jeton d'hôte apporté par un onglet arrivé après le premier (la page du site, qui l'a
    // gardé) : le serveur ne le lit qu'au hello, donc on se reconnecte avec.
    if (msg.hostToken && !this.hello.hostToken) {
      this.hello.hostToken = msg.hostToken;
      return this.reconnect(); // le welcome de la nouvelle connexion ira à tous, celui-ci compris
    }
    if (this.welcome) peer.post({ t: 'msg', data: JSON.stringify({ t: 'welcome', ...this.welcome }) });
    // Sinon le welcome est en route : il sera distribué à tous ceux qui ont dit hello.
  }

  /**
   * Statut du membre = celui de l'onglet qui regarde la vidéo du salon, sinon celui qui a
   * un lecteur (le plus récent à égalité). Plus aucun onglet n'en donne : « chargement ».
   */
  private pushStatus(): void {
    if (!this.welcome) return;
    const roomKey = sourceKey(this.welcome.room.source);
    const score = (st: NonNullable<PeerState['status']>) => (roomKey && st.contentId === roomKey ? 10 : 0) + st.rank;
    let best: PeerState['status'] = null;
    for (const s of this.peers.values()) {
      const st = s.status;
      if (st && (!best || score(st) > score(best) || (score(st) === score(best) && st.seq > best.seq))) best = st;
    }
    if (!best && !this.sentStatus) return;
    const out = JSON.stringify(best
      ? { t: 'status', status: best.status, contentId: best.contentId } satisfies ClientMessage
      : { t: 'status', status: 'loading', contentId: null } satisfies ClientMessage);
    if (out === this.sentStatus) return;
    this.sentStatus = out;
    this.send(out);
  }

  /**
   * Prévient chaque page du site de la place si un onglet de plateforme lit la vidéo du
   * salon (lecteur qui tourne, même contenu que le salon).
   */
  private pushElsewhere(): void {
    const roomKey = this.welcome ? sourceKey(this.welcome.room.source) : null;
    for (const [peer, state] of this.peers) {
      if (!state.joined || state.client !== 'web') continue;
      let playing: string | null = null;
      for (const [other, o] of this.peers) {
        if (other !== peer && o.client === 'extension' && o.status?.rank === 2 && roomKey && o.status.contentId === roomKey) playing = roomKey;
      }
      if (state.elsewhere === playing || (state.elsewhere === undefined && playing === null)) continue;
      state.elsewhere = playing;
      peer.post({ t: 'elsewhere', contentId: playing });
    }
  }

  /** « Revenir au lecteur du site » : les onglets de plateforme qui lisent quelque chose rendent la place. */
  takeover(peer: HubPeer): void {
    if (this.peers.get(peer)?.client !== 'web') return;
    const handedBack = JSON.stringify({ t: 'error', code: 'replaced', message: 'Lecture reprise sur le site Mellon.' } satisfies ServerMessage);
    for (const [other, o] of [...this.peers]) {
      if (other === peer || o.client !== 'extension' || !o.status?.contentId) continue;
      other.post({ t: 'msg', data: handedBack });
      this.detachAndClose(other);
    }
  }

  private send(data: string): void {
    if (this.opened && this.ws.readyState === OPEN) this.ws.send(data);
  }

  // ------------------------------------------------------------------ serveur → onglets

  private fromServer(data: string): void {
    let msg: ServerMessage;
    try { msg = JSON.parse(data) as ServerMessage; } catch { return; }
    switch (msg.t) {
      case 'pong': {
        const list = this.pings.get(msg.c);
        this.pings.delete(msg.c);
        for (const p of list ?? []) if (this.peers.has(p)) p.post({ t: 'msg', data });
        return;
      }
      case 'welcome':
        this.welcome = { you: msg.you, room: msg.room, chat: [...msg.chat] };
        this.sentStatus = '';
        this.broadcast(data);
        this.pushElsewhere();
        this.pushStatus();
        this.hooks.onChange();
        return;
      case 'room':
        if (this.welcome) this.welcome.room = msg.room;
        this.broadcast(data);
        return this.pushElsewhere();
      case 'chat':
        if (this.welcome) {
          this.welcome.chat.push(msg.msg);
          if (this.welcome.chat.length > LIMITS.chatHistory) this.welcome.chat.shift();
        }
        return this.broadcast(data);
      case 'notice': {
        const actor = this.lastActor && this.peers.get(this.lastActor)?.joined ? this.lastActor : null;
        if (actor) return actor.post({ t: 'msg', data });
        return this.broadcast(data);
      }
      default:
        return this.broadcast(data);
    }
  }

  private broadcast(data: string): void {
    for (const [p, s] of this.peers) if (s.joined) p.post({ t: 'msg', data });
  }
}
