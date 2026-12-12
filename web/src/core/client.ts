/**
 * Client du protocole Mellon : connexion WebSocket, reconnexion automatique,
 * synchronisation d'horloge. Aucune dépendance au DOM, pour pouvoir le réutiliser
 * dans l'extension (service worker).
 */
import { ClockSync } from '../../../shared/clock.ts';
import {
  PROTOCOL_VERSION,
  type ChatMessage, type ClientKind, type ClientMessage, type ControlAction, type ControlMode,
  type MediaSource, type MemberStatus, type RoomChangeCause, type RoomSnapshot, type ServerMessage,
} from '../../../shared/protocol.ts';

/**
 * Le strict nécessaire d'un WebSocket. Le site utilise le vrai ; l'extension passe un
 * « faux » qui relaie les messages via son service worker (voir extension/src/port-socket.ts).
 */
export interface SocketLike {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

const OPEN = 1; // WebSocket.OPEN

export interface ClientOptions {
  url: string;
  /** Fabrique de socket (par défaut : un vrai WebSocket). */
  socket?: (url: string) => SocketLike;
  room: string;
  name: string;
  clientId: string;
  hostToken?: string;
  client: ClientKind;
}

export type ConnectionState = 'connecting' | 'open' | 'closed';

interface Events {
  welcome: () => void;
  room: (room: RoomSnapshot, cause: RoomChangeCause, by: string | null) => void;
  chat: (msg: ChatMessage) => void;
  history: (msgs: ChatMessage[]) => void;
  notice: (message: string, code: string) => void;
  fatal: (message: string, code: string) => void;
  connection: (state: ConnectionState) => void;
}

export class MellonClient {
  readonly clock = new ClockSync();
  room: RoomSnapshot | null = null;
  you: string | null = null;
  state: ConnectionState = 'closed';

  private ws: SocketLike | null = null;
  private listeners: { [K in keyof Events]?: Events[K][] } = {};
  private retry = 0;
  private stopped = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Dernier statut envoyé : renvoyé automatiquement après une reconnexion. */
  private lastStatus: { status: MemberStatus; contentId: string | null } | null = null;
  private readonly opts: ClientOptions;

  constructor(opts: ClientOptions) {
    this.opts = opts;
  }

  on<K extends keyof Events>(event: K, cb: Events[K]): () => void {
    const list = (this.listeners[event] ??= []) as Events[K][];
    list.push(cb);
    return () => { const i = list.indexOf(cb); if (i >= 0) list.splice(i, 1); };
  }

  private emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const cb of this.listeners[event] ?? []) (cb as (...a: unknown[]) => void)(...args);
  }

  get me() { return this.room?.members.find((m) => m.id === this.you) ?? null; }
  get canControl(): boolean { return !!this.room && (this.room.mode === 'all' || this.room.hostId === this.you); }
  get isHost(): boolean { return !!this.room && this.room.hostId === this.you; }

  // ------------------------------------------------------------------ connexion

  connect(): void {
    this.stopped = false;
    this.setState('connecting');
    const ws: SocketLike = this.opts.socket ? this.opts.socket(this.opts.url) : (new WebSocket(this.opts.url) as unknown as SocketLike);
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      this.raw({
        t: 'hello', v: PROTOCOL_VERSION, room: this.opts.room, name: this.opts.name,
        clientId: this.opts.clientId, hostToken: this.opts.hostToken, client: this.opts.client,
      });
      // Rafale de pings au début pour caler l'horloge vite, puis un toutes les 10 s
      // (qui sert aussi à garder la connexion active).
      for (let i = 0; i < 5; i++) setTimeout(() => this.ping(), i * 250);
      this.pingTimer = setInterval(() => this.ping(), 10_000);
    };

    ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try { msg = JSON.parse(ev.data as string); } catch { return; }
      this.onMessage(msg);
    };

    ws.onclose = () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (this.ws !== ws) return;
      this.ws = null;
      this.setState('closed');
      if (this.stopped) return;
      // Reconnexion avec attente croissante : 0,5 s, 1 s, 2 s… jusqu'à 10 s,
      // plus un peu de hasard pour éviter que tout le monde revienne à la même milliseconde.
      const delay = Math.min(10_000, 500 * 2 ** this.retry++) + Math.random() * 300;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
  }

  close(): void {
    this.stopped = true;
    this.setState('closed');
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }

  private setState(s: ConnectionState): void {
    this.state = s;
    this.emit('connection', s);
  }

  private onMessage(msg: ServerMessage): void {
    switch (msg.t) {
      case 'pong':
        this.clock.add(msg.c, msg.s, Date.now());
        break;
      case 'welcome':
        this.you = msg.you;
        this.room = msg.room;
        this.setState('open');
        this.emit('history', msg.chat);
        this.emit('welcome');
        this.emit('room', msg.room, 'join', null);
        if (this.lastStatus) this.raw({ t: 'status', ...this.lastStatus });
        // Place partagée avec d'autres onglets (extension) : elle garde son pseudo à la
        // connexion. Le nôtre a changé entre-temps (synchronisé partout) : on la renomme.
        if (msg.room.members.find((m) => m.id === msg.you)?.name !== this.opts.name) this.raw({ t: 'rename', name: this.opts.name });
        break;
      case 'room':
        this.room = msg.room;
        this.emit('room', msg.room, msg.cause, msg.by);
        break;
      case 'chat':
        this.emit('chat', msg.msg);
        break;
      case 'notice':
        this.emit('notice', msg.message, msg.code);
        break;
      case 'error':
        // Erreur définitive (salon inexistant…) : inutile de se reconnecter.
        this.stopped = true;
        this.emit('fatal', msg.message, msg.code);
        break;
    }
  }

  private ping(): void { this.raw({ t: 'ping', c: Date.now() }); }

  private raw(msg: ClientMessage): void {
    if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg));
  }

  // ------------------------------------------------------------------ actions

  control(action: ControlAction, position: number, rate?: number): void {
    this.raw({ t: 'control', action, position, rate, at: this.clock.now(), baseSeq: this.room?.playback.seq ?? 0 });
  }

  status(status: MemberStatus, contentId: string | null): void {
    this.lastStatus = { status, contentId };
    this.raw({ t: 'status', status, contentId });
  }

  setSource(source: MediaSource): void { this.raw({ t: 'source', source }); }
  sendTitle(title: string): void { this.raw({ t: 'title', title }); }
  chat(text: string): void { this.raw({ t: 'chat', text }); }

  /** Nouveau pseudo : envoyé tout de suite, et repris par les prochains « hello ». */
  rename(name: string): void {
    if (name === this.opts.name) return;
    this.opts.name = name;
    this.raw({ t: 'rename', name });
  }
  setMode(mode: ControlMode): void { this.raw({ t: 'mode', mode }); }
  forceResume(): void { this.raw({ t: 'forceResume' }); }
  transferHost(to: string): void { this.raw({ t: 'transferHost', to }); }
}
