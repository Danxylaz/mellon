/**
 * A room session for the React page: owns the MellonClient and the SyncEngine (both reused
 * as they are) and turns their events into one immutable state object.
 *
 * No React here. The page reads the state with useSyncExternalStore (see
 * hooks/use-room-session.ts), which needs exactly two things from an outside store:
 *   subscribe(listener)  call `listener` whenever the state changes;
 *   getState()           return the current state, as the SAME object until it changes.
 * So every change builds a new state object (never mutated in place) and notifies.
 */
import { LIMITS, type ChatMessage, type ControlMode, type MediaSource, type RoomSnapshot } from '../../../shared/protocol.ts';
import { MellonClient, type ConnectionState, type SocketLike } from '../core/client.ts';
import { ExtensionSocket } from '../core/extension.ts';
import type { Player } from '../core/player.ts';
import { SyncEngine } from '../core/sync-engine.ts';

export interface RoomSessionOptions {
  code: string;
  name: string;
  clientId: string;
  hostToken?: string;
  /** The extension's bridge is there: share its connection instead of opening our own. */
  viaExtension: boolean;
  /** Short messages for the person (server notices, refused actions). */
  onNotice: (message: string) => void;
}

export type SessionEnd = { kind: 'handed-off' } | { kind: 'fatal'; message: string };

export interface RoomSessionState {
  connection: ConnectionState;
  room: RoomSnapshot | null;
  /** Our member id in the room, once the server has welcomed us. */
  you: string | null;
  messages: ChatMessage[];
  /** The browser blocked playback with sound: a click on « Rejoindre la lecture » is needed. */
  autoplayBlocked: boolean;
  /** Bumped every time someone chooses a video, even the same one: the player is rebuilt. */
  sourceVersion: number;
  /** Who chose the current video, when we were there to see it. */
  sourceBy: string | null;
  /** The session is over: our seat moved to another tab, or the room refused us. */
  end: SessionEnd | null;
  /**
   * Another tab of our seat plays the room's video (YouTube opened with the extension): its
   * content id. The page then shows a panel instead of its own player (no double sound).
   */
  playingElsewhere: string | null;
  /** The site's YouTube player refuses the current video (see YouTubeError.embedRefused). */
  embedRefused: boolean;
}

const sourceKey = (s: MediaSource | null) => (s ? `${s.kind}:${s.id}` : null);

/** Messages kept in memory: the server sends at most LIMITS.chatHistory on join. */
const MAX_MESSAGES = LIMITS.chatHistory * 2;

export class RoomSession {
  readonly client: MellonClient;
  readonly engine: SyncEngine;
  private state: RoomSessionState;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];
  /** Start position asked in a YouTube link (…&t=90), applied once the video is chosen. */
  private pendingStart: { key: string; seconds: number } | null = null;
  /** The socket through the extension, when there is one (for « Revenir au lecteur du site »). */
  private extSocket: ExtensionSocket | null = null;

  constructor(private readonly opts: RoomSessionOptions) {
    let viaExtension = opts.viaExtension;
    this.client = new MellonClient({
      url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
      // With the extension, the page plugs into the connection shared by every tab of this
      // seat (extension/src/hub.ts). If the extension stops answering (reloaded, disabled),
      // we fall back to our own WebSocket.
      socket: (url) => {
        if (!viaExtension) return new WebSocket(url) as unknown as SocketLike;
        const socket = new ExtensionSocket(opts.code, opts.clientId, () => { viaExtension = false; });
        socket.onelsewhere = (playingElsewhere) => {
          if (playingElsewhere !== this.state.playingElsewhere) this.set({ playingElsewhere });
        };
        this.extSocket = socket;
        return socket;
      },
      room: opts.code,
      name: opts.name,
      clientId: opts.clientId,
      hostToken: opts.hostToken,
      client: 'web',
    });
    this.engine = new SyncEngine(this.client, {
      onAutoplayBlocked: (blocked) => this.set({ autoplayBlocked: blocked }),
      onRefused: (message) => opts.onNotice(message),
    });
    this.state = {
      connection: this.client.state,
      room: null,
      you: null,
      messages: [],
      autoplayBlocked: false,
      sourceVersion: 0,
      sourceBy: null,
      end: null,
      playingElsewhere: null,
      embedRefused: false,
    };

    const c = this.client;
    this.offs.push(
      c.on('connection', (connection) => this.set({ connection })),
      c.on('history', (messages) => this.set({ messages: messages.slice(-MAX_MESSAGES) })),
      c.on('chat', (msg) => this.set({ messages: [...this.state.messages, msg].slice(-MAX_MESSAGES) })),
      c.on('notice', (message) => opts.onNotice(message)),
      c.on('fatal', (message, code) => {
        this.set({ end: code === 'replaced' ? { kind: 'handed-off' } : { kind: 'fatal', message } });
        this.stop();
      }),
      c.on('room', (room, cause, by) => this.onRoom(room, cause, by)),
    );
  }

  // ------------------------------------------------------------------ store (for React)

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): RoomSessionState => this.state;

  /** Our seat in the room, lent to the extension when it opens a platform tab for us. */
  get clientId(): string { return this.opts.clientId; }

  private set(patch: Partial<RoomSessionState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  // ------------------------------------------------------------------ lifecycle

  start(): void {
    this.client.connect();
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.engine.destroy();
    this.client.close();
  }

  private onRoom(room: RoomSnapshot, cause: string, by: string | null): void {
    const patch: Partial<RoomSessionState> = { room, you: this.client.you };
    if (cause === 'source') {
      // The server reset playback for the new video, even if it is the same one: rebuild.
      patch.sourceVersion = this.state.sourceVersion + 1;
      patch.embedRefused = false;
      patch.sourceBy = room.members.find((m) => m.id === by)?.name ?? null;
      const key = sourceKey(room.source);
      if (by === this.client.you && this.pendingStart?.key === key) this.client.control('seek', this.pendingStart.seconds);
      this.pendingStart = null;
    }
    this.set(patch);
  }

  // ------------------------------------------------------------------ actions

  /** Plug a ready player into the sync engine. `contentId` identifies what it shows. */
  attach(player: Player, contentId: string): void {
    this.engine.attach(player, contentId);
  }

  detach(): void {
    this.engine.detach();
  }

  /** « Rejoindre la lecture »: the click the browser asked for before playing with sound. */
  resumePlayback(): void {
    this.engine.userResume();
  }

  /** Choose a video. `startSeconds`: position asked in the link (YouTube …&t=90). */
  setSource(source: MediaSource, startSeconds?: number): void {
    this.pendingStart = startSeconds ? { key: sourceKey(source)!, seconds: startSeconds } : null;
    this.client.setSource(source);
  }

  /** The site's player says whether YouTube refuses the current video here. */
  setEmbedRefused(embedRefused: boolean): void {
    if (embedRefused !== this.state.embedRefused) this.set({ embedRefused });
  }

  /** « Revenir au lecteur du site »: the platform tabs of our seat let go of the video. */
  takeOverPlayback(): void {
    this.extSocket?.takeover();
  }

  chat(text: string): void { this.client.chat(text); }
  rename(name: string): void { this.client.rename(name); }
  setMode(mode: ControlMode): void { this.client.setMode(mode); }
  transferHost(memberId: string): void { this.client.transferHost(memberId); }
  forceResume(): void { this.client.forceResume(); }
}
