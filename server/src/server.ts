/**
 * Assemble le serveur HTTP, le WebSocket (/ws) et le registre des salons.
 */
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { PROTOCOL_VERSION, ROOM_CODE_RE, type ServerMessage } from '../../shared/protocol.ts';
import { createHttpHandler } from './http.ts';
import { TokenBucket } from './limits.ts';
import type { Room, Sink } from './room.ts';
import { RoomManager } from './rooms.ts';
import { parseClientMessage } from './validate.ts';
import { resolveTitle } from './titles.ts';

export interface ServerOptions {
  port: number;
  host: string;
  webDir: string;
  mediaDir: string;
  trustProxy: boolean;
  createBurst?: number;
  waitTimeoutMs: number;
  graceMs: number;
  emptyTtlMs: number;
  maxRooms: number;
  /** Recherche des titres YouTube (désactivée dans les tests). */
  resolveTitles?: boolean;
}

export interface RunningServer {
  http: Server;
  rooms: RoomManager;
  port: number;
  close(): Promise<void>;
}

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const rooms = new RoomManager({
    waitTimeoutMs: opts.waitTimeoutMs, graceMs: opts.graceMs,
    emptyTtlMs: opts.emptyTtlMs, maxRooms: opts.maxRooms,
    resolveTitle: opts.resolveTitles ? resolveTitle : undefined,
  });
  const http = createServer(createHttpHandler(rooms, {
    webDir: path.resolve(opts.webDir), mediaDir: path.resolve(opts.mediaDir), trustProxy: opts.trustProxy,
    createBurst: opts.createBurst ?? 10,
  }));

  // `noServer` : c'est nous qui décidons quelles requêtes deviennent des WebSockets.
  // 16 Ko max par message : largement assez, et ça coupe court aux abus.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  http.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws));
  });

  const alive = new WeakMap<WebSocket, boolean>();

  function onConnection(ws: WebSocket): void {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));

    let room: Room | undefined;
    let memberId: string | undefined;
    // Toutes catégories confondues : 40 messages d'affilée, puis 20/s.
    const flood = new TokenBucket(40, 20);
    let floodStrikes = 0;

    const sink: Sink = {
      send: (msg: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); },
      close: (code, reason) => ws.close(code, reason),
    };
    const fail = (code: Extract<ServerMessage, { t: 'error' }>['code'], message: string) => {
      sink.send({ t: 'error', code, message });
      ws.close(4000 + 1, code);
    };

    // Il faut se présenter dans les 10 s.
    const helloTimer = setTimeout(() => { if (!memberId) ws.close(4002, 'no hello'); }, 10_000);

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      if (!flood.take()) {
        if (++floodStrikes > 50) return fail('flood', 'Trop de messages.');
        return;
      }
      const msg = parseClientMessage(data.toString());
      if (!msg) return sink.send({ t: 'notice', code: 'invalid', message: 'Message invalide.' });

      if (msg.t === 'ping') return sink.send({ t: 'pong', c: msg.c, s: Date.now() });

      if (msg.t === 'hello') {
        if (memberId) return;
        if (msg.v !== PROTOCOL_VERSION) return fail('bad_version', 'Version incompatible : recharge la page ou mets à jour l’extension.');
        const code = msg.room.toUpperCase();
        room = ROOM_CODE_RE.test(code) ? rooms.get(code) : undefined;
        if (!room) return fail('room_not_found', 'Ce salon n’existe pas (ou plus).');
        const r = room.join(msg, sink);
        if ('error' in r) return fail(r.error, r.error === 'room_full' ? 'Le salon est plein.' : 'Pseudo invalide.');
        memberId = r.memberId;
        clearTimeout(helloTimer);
        return;
      }

      if (room && memberId) room.handle(memberId, msg);
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (room && memberId) room.disconnect(memberId, sink);
    });
    ws.on('error', () => ws.terminate());
  }

  // Battement de cœur : une connexion qui ne répond plus au ping (wifi coupé, onglet
  // tué) est fermée, sinon on attendrait le timeout TCP pendant de longues minutes.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) { ws.terminate(); continue; }
      alive.set(ws, false);
      ws.ping();
    }
  }, 25_000);

  await new Promise<void>((resolve) => http.listen(opts.port, opts.host, resolve));
  const addr = http.address();
  const port = typeof addr === 'object' && addr ? addr.port : opts.port;

  return {
    http, rooms, port,
    async close() {
      clearInterval(heartbeat);
      rooms.close();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
