/**
 * Tests de bout en bout du serveur : de vrais clients WebSocket contre le vrai serveur,
 * avec des délais raccourcis (attente max 400 ms, grâce 150 ms).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type ClientMessage, type RoomSnapshot, type ServerMessage } from '../shared/protocol.ts';
import { expectedPosition } from '../shared/playback.ts';
import { ClockSync } from '../shared/clock.ts';
import { startServer, type RunningServer } from '../server/src/server.ts';

let srv: RunningServer;
let base: string;
const mediaDir = mkdtempSync(path.join(tmpdir(), 'mellon-media-'));
writeFileSync(path.join(mediaDir, 'film.mp4'), Buffer.alloc(1000, 7));

before(async () => {
  srv = await startServer({
    port: 0, host: '127.0.0.1', webDir: 'dist/web', mediaDir, trustProxy: false, createBurst: 1000,
    waitTimeoutMs: 400, graceMs: 150, emptyTtlMs: 60_000, maxRooms: 100,
  });
  base = `http://127.0.0.1:${srv.port}`;
});
after(() => srv.close());

class Client {
  ws: WebSocket;
  inbox: ServerMessage[] = [];
  you = '';
  room!: RoomSnapshot;
  private waiters: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];

  constructor() {
    this.ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as ServerMessage;
      if (m.t === 'welcome') { this.you = m.you; this.room = m.room; }
      if (m.t === 'room') this.room = m.room;
      this.inbox.push(m);
      for (const w of [...this.waiters]) if (w.pred(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(m); }
    });
  }

  static async join(code: string, name: string, extra: Partial<Extract<ClientMessage, { t: 'hello' }>> = {}) {
    const c = new Client();
    await new Promise((r) => c.ws.once('open', r));
    c.send({ t: 'hello', v: PROTOCOL_VERSION, room: code, name, clientId: extra.clientId ?? `c-${Math.random()}`, client: 'web', ...extra });
    await c.next((m) => m.t === 'welcome' || m.t === 'error');
    return c;
  }

  send(m: ClientMessage) { this.ws.send(JSON.stringify(m)); }

  /** Attend le prochain message qui vérifie `pred` (y compris parmi ceux déjà reçus si `past`). */
  next<T extends ServerMessage>(pred: (m: ServerMessage) => boolean, timeout = 2000): Promise<T> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout en attendant un message')), timeout);
      this.waiters.push({ pred, resolve: (m) => { clearTimeout(t); resolve(m as T); } });
    });
  }
  nextRoom(cause?: string) {
    return this.next<Extract<ServerMessage, { t: 'room' }>>((m) => m.t === 'room' && (!cause || m.cause === cause));
  }
  close() { this.ws.close(); }
}

async function createRoom(mode: 'host' | 'all' = 'host') {
  const r = await fetch(`${base}/api/rooms`, { method: 'POST', body: JSON.stringify({ mode }) });
  assert.equal(r.status, 201);
  return (await r.json()) as { code: string; hostToken: string };
}

const YT = { kind: 'youtube' as const, id: 'dQw4w9WgXcQ', title: 'Test' };

describe('salons', () => {
  test('création, existence et salon inconnu', async () => {
    const { code } = await createRoom();
    assert.match(code, /^[A-Z2-9]{6}$/);
    assert.equal((await fetch(`${base}/api/rooms/${code}`)).status, 200);
    assert.equal((await fetch(`${base}/api/rooms/ZZZZZZ`)).status, 404);
    const c = await Client.join('ZZZZZZ', 'Frodon');
    assert.deepEqual(c.inbox.at(-1), { t: 'error', code: 'room_not_found', message: 'Ce salon n’existe pas (ou plus).' });
  });

  test('le premier arrivé avec le jeton est hôte, les autres non', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin');
    const room = (await host.nextRoom('join')).room;
    assert.equal(room.members.length, 2);
    assert.equal(room.hostId, host.you);
    assert.equal(room.members.find((m) => m.id === guest.you)?.isHost, false);
    host.close(); guest.close();
  });

  test('pseudo nettoyé et limité', async () => {
    const { code } = await createRoom();
    const c = await Client.join(code, '  Aragorn\u0000   fils   d’Arathorn  et  de  Gilraen  ');
    assert.equal(c.room.members[0]!.name, 'Aragorn fils d’Arathorn');
    c.close();
  });

  test('changement de pseudo : diffusé, annoncé, nettoyé, et repris à la reconnexion', async () => {
    const { code } = await createRoom();
    const a = await Client.join(code, 'Grands-Pas', { clientId: 'tab-r' });
    const b = await Client.join(code, 'Sam');
    const chat = () => b.next<Extract<ServerMessage, { t: 'chat' }>>((m) => m.t === 'chat');
    const [r, said] = [b.nextRoom('members'), chat()];
    a.send({ t: 'rename', name: '  Aragorn  ' });
    assert.equal((await r).room.members.find((m) => m.id === a.you)!.name, 'Aragorn');
    assert.equal((await said).msg.text, 'Grands-Pas s’appelle maintenant Aragorn.');

    // Même pseudo, ou vide : rien ne se passe.
    a.send({ t: 'rename', name: 'Aragorn' });
    a.send({ t: 'rename', name: '   ' });
    await new Promise((res) => setTimeout(res, 100));
    assert.equal(b.inbox.filter((m) => m.t === 'room' && m.cause === 'members').length, 1);

    // L'onglet de l'extension reprend la place avec un autre pseudo : annoncé aussi.
    const said2 = chat();
    const again = await Client.join(code, 'Elessar', { clientId: 'tab-r' });
    assert.equal(again.you, a.you);
    assert.equal((await said2).msg.text, 'Aragorn s’appelle maintenant Elessar.');
    again.close(); b.close();
  });
});

describe('lecture', () => {
  test('mode hôte seul : l’invité est refusé, l’hôte est diffusé', async () => {
    const { code, hostToken } = await createRoom('host');
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin');
    host.send({ t: 'source', source: YT });
    await guest.nextRoom('source');
    for (const c of [host, guest]) c.send({ t: 'status', status: 'ready', contentId: 'youtube:x' });
    await guest.next((m) => m.t === 'room' && m.room.members.every((x) => x.status === 'ready'));

    guest.send({ t: 'control', action: 'play', position: 10, at: Date.now(), baseSeq: guest.room.playback.seq });
    const notice = await guest.next<Extract<ServerMessage, { t: 'notice' }>>((m) => m.t === 'notice');
    assert.equal(notice.code, 'not_allowed');

    host.send({ t: 'control', action: 'play', position: 42, at: Date.now(), baseSeq: host.room.playback.seq });
    const { room } = await guest.nextRoom('control');
    assert.equal(room.playback.playing, true);
    assert.ok(Math.abs(room.playback.position - 42) < 0.001);
    host.close(); guest.close();
  });

  test('mode tout le monde : l’invité peut mettre en pause ; changement de mode réservé à l’hôte', async () => {
    const { code, hostToken } = await createRoom('all');
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin');
    host.send({ t: 'source', source: YT });
    await guest.nextRoom('source');
    guest.send({ t: 'status', status: 'ready', contentId: null });
    host.send({ t: 'status', status: 'ready', contentId: null });
    await host.next((m) => m.t === 'room' && m.room.members.every((x) => x.status === 'ready'));
    guest.send({ t: 'control', action: 'pause', position: 5, at: Date.now(), baseSeq: guest.room.playback.seq });
    assert.equal((await host.nextRoom('control')).room.playback.position, 5);

    guest.send({ t: 'mode', mode: 'host' });
    assert.equal((await guest.next<Extract<ServerMessage, { t: 'notice' }>>((m) => m.t === 'notice')).code, 'not_allowed');
    host.send({ t: 'mode', mode: 'host' });
    assert.equal((await guest.nextRoom('mode')).room.mode, 'host');
    host.close(); guest.close();
  });

  test('compensation de latence : une action datée d’il y a 2 s est extrapolée', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    host.send({ t: 'source', source: YT });
    await host.nextRoom('source');
    host.send({ t: 'status', status: 'ready', contentId: null });
    await host.nextRoom('status');
    host.send({ t: 'control', action: 'play', position: 100, at: Date.now() - 2000, baseSeq: 0 });
    const { room } = await host.nextRoom('control');
    const now = expectedPosition(room.playback, Date.now());
    assert.ok(now > 101.9 && now < 102.2, `position attendue ≈ 102, obtenue ${now}`);
    host.close();
  });

  test('buffering : tout le monde attend, puis reprise automatique', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin');
    host.send({ t: 'source', source: YT });
    await guest.nextRoom('source');
    for (const c of [host, guest]) c.send({ t: 'status', status: 'ready', contentId: null });
    await host.next((m) => m.t === 'room' && m.room.members.every((x) => x.status === 'ready'));
    host.send({ t: 'control', action: 'play', position: 0, at: Date.now(), baseSeq: host.room.playback.seq });
    await host.nextRoom('control');

    guest.send({ t: 'status', status: 'buffering', contentId: null });
    const waiting = (await host.nextRoom('wait')).room;
    assert.equal(waiting.playback.playing, false);
    assert.equal(waiting.intentPlaying, true);
    assert.deepEqual(waiting.waiting?.blockers, [guest.you]);

    guest.send({ t: 'status', status: 'ready', contentId: null });
    const resumed = (await host.nextRoom('resume')).room;
    assert.equal(resumed.playback.playing, true);
    assert.equal(resumed.waiting, null);
    assert.ok(Math.abs(resumed.playback.position - waiting.playback.position) < 0.001, 'reprend là où on s’était arrêté');
    host.close(); guest.close();
  });

  test('buffering trop long : on repart sans lui après le délai', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin');
    host.send({ t: 'source', source: YT });
    await guest.nextRoom('source');
    host.send({ t: 'status', status: 'ready', contentId: null });
    // l'invité reste en « loading » : il bloque dès qu'on lance la lecture
    await host.nextRoom('status');
    host.send({ t: 'control', action: 'play', position: 0, at: Date.now(), baseSeq: host.room.playback.seq });
    assert.ok((await host.nextRoom('control')).room.waiting, 'attente immédiate');
    const t0 = Date.now();
    const { room } = await host.nextRoom('resume');
    assert.ok(Date.now() - t0 >= 300, 'a attendu le délai');
    assert.equal(room.playback.playing, true);
    const sys = host.inbox.filter((m) => m.t === 'chat' && m.msg.system).map((m) => (m as { msg: { text: string } }).msg.text);
    assert.ok(sys.some((t) => t.includes('sans attendre Pippin')));
    host.close(); guest.close();
  });

  test('source without a title: the notice names the kind of video, never the raw id', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const notice = async () => {
      const m = await host.next<Extract<ServerMessage, { t: 'chat' }>>((x) => x.t === 'chat' && !!x.msg.system && x.msg.text.includes('a choisi'));
      return m.msg.text;
    };
    host.send({ t: 'source', source: { kind: 'youtube', id: 'abcdefghijk' } });
    assert.equal(await notice(), 'Gandalf a choisi une vidéo YouTube');
    host.send({ t: 'source', source: { kind: 'file', id: 'films/demo.mp4' } });
    assert.equal(await notice(), 'Gandalf a choisi une vidéo du serveur');
    host.send({ t: 'source', source: { kind: 'netflix', id: '80100172', url: 'https://www.netflix.com/watch/80100172' } });
    assert.equal(await notice(), 'Gandalf a choisi un contenu Netflix');
    host.close();
  });

  test('l’hôte peut relancer sans attendre', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    await Client.join(code, 'Pippin');
    host.send({ t: 'source', source: YT });
    await host.nextRoom('source');
    host.send({ t: 'status', status: 'ready', contentId: null });
    await host.nextRoom('status');
    host.send({ t: 'control', action: 'play', position: 0, at: Date.now(), baseSeq: 1 });
    await host.nextRoom('control');
    host.send({ t: 'forceResume' });
    assert.equal((await host.nextRoom('resume')).room.playback.playing, true);
    host.close();
  });
});

describe('plateformes (extension)', () => {
  test('titre complété par un membre qui regarde ce contenu, une seule fois', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin', { client: 'extension' });
    host.send({ t: 'source', source: { kind: 'netflix', id: '80000001', url: 'https://www.netflix.com/watch/80000001' } });
    await guest.nextRoom('source');
    // Pas sur ce contenu : refusé (rien ne se passe).
    guest.send({ t: 'title', title: 'Faux titre' });
    guest.send({ t: 'status', status: 'ready', contentId: 'netflix:80000001' });
    await guest.nextRoom('status');
    assert.equal(guest.room.source?.title, undefined);
    guest.send({ t: 'title', title: '  La Communauté  · S1:E1 ' });
    const meta = await host.nextRoom('meta');
    assert.equal(meta.room.source?.title, 'La Communauté · S1:E1');
    // Déjà connu : on ne le remplace plus.
    guest.send({ t: 'title', title: 'Autre' });
    guest.send({ t: 'chat', text: 'ok' });
    await host.next((m) => m.t === 'chat' && !m.msg.system);
    assert.equal(host.room.source?.title, 'La Communauté · S1:E1');
    host.close(); guest.close();
  });
});

describe('version de l’extension', () => {
  test('GET /api/extension annonce la version du manifeste construit', async () => {
    const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8')) as { version: string };
    const r = await fetch(`${base}/api/extension`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    const info = await r.json();
    assert.equal(info.version, manifest.version);
    assert.equal(info.page, '/extension');
    assert.equal((await fetch(`${base}${info.downloads.chrome}`)).status, 200);
  });
});

describe('connexions', () => {
  test('reconnexion pendant le délai de grâce : même membre, pas de « est parti »', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken, clientId: 'tab-1' });
    const guest = await Client.join(code, 'Pippin');
    const firstId = host.you;
    host.close();
    await guest.next((m) => m.t === 'room' && m.room.members.some((x) => x.id === firstId && !x.connected));
    const again = await Client.join(code, 'Gandalf', { clientId: 'tab-1' });
    assert.equal(again.you, firstId);
    assert.equal(again.room.hostId, firstId, 'reste hôte');
    await new Promise((r) => setTimeout(r, 250));
    const left = guest.inbox.some((m) => m.t === 'chat' && m.msg.text.includes('est parti'));
    assert.equal(left, false);
    again.close(); guest.close();
  });

  test('départ de l’hôte : la main passe, puis le jeton la reprend', async () => {
    const { code, hostToken } = await createRoom();
    const host = await Client.join(code, 'Gandalf', { hostToken });
    const guest = await Client.join(code, 'Pippin');
    host.close();
    const { room } = await guest.nextRoom('leave');
    assert.equal(room.hostId, guest.you);
    const back = await Client.join(code, 'Gandalf', { hostToken });
    assert.equal(back.room.hostId, back.you);
    back.close(); guest.close();
  });

  test('chat diffusé, limité en taille et en débit', async () => {
    const { code } = await createRoom();
    const a = await Client.join(code, 'Sam');
    const b = await Client.join(code, 'Frodon');
    a.send({ t: 'chat', text: '  <b>Mellon</b>  ' });
    const m = await b.next<Extract<ServerMessage, { t: 'chat' }>>((x) => x.t === 'chat' && !x.msg.system);
    assert.equal(m.msg.text, '<b>Mellon</b>', 'texte brut, échappé à l’affichage côté client');
    assert.equal(m.msg.name, 'Sam');
    for (let i = 0; i < 8; i++) a.send({ t: 'chat', text: 'x'.repeat(600) });
    const notice = await a.next<Extract<ServerMessage, { t: 'notice' }>>((x) => x.t === 'notice');
    assert.equal(notice.code, 'rate_limited');
    const long = await b.next<Extract<ServerMessage, { t: 'chat' }>>((x) => x.t === 'chat' && x.msg.text.startsWith('xxx'));
    assert.equal(long.msg.text.length, 500);
    a.close(); b.close();
  });

  test('messages invalides ignorés, horloge via ping/pong', async () => {
    const { code } = await createRoom();
    const c = await Client.join(code, 'Sam');
    c.ws.send('pas du json');
    c.send({ t: 'control', action: 'play', position: -5, at: 0, baseSeq: 0 } as ClientMessage);
    assert.equal((await c.next<Extract<ServerMessage, { t: 'notice' }>>((m) => m.t === 'notice')).code, 'invalid');
    const clock = new ClockSync();
    const sent = Date.now();
    c.send({ t: 'ping', c: sent });
    const pong = await c.next<Extract<ServerMessage, { t: 'pong' }>>((m) => m.t === 'pong');
    clock.add(pong.c, pong.s, Date.now());
    assert.ok(Math.abs(clock.offset) < 50, 'même machine : décalage ≈ 0');
    c.close();
  });
});

describe('vidéos hébergées', () => {
  test('réservées aux salons, avec requêtes partielles', async () => {
    const { code } = await createRoom();
    assert.equal((await fetch(`${base}/media/film.mp4`)).status, 403);
    assert.equal((await fetch(`${base}/media/film.mp4?room=ZZZZZZ`)).status, 403);
    assert.equal((await fetch(`${base}/media/..%2F..%2Fetc%2Fpasswd?room=${code}`)).status, 404);
    const list = await (await fetch(`${base}/api/rooms/${code}/media`)).json();
    assert.deepEqual(list, { files: [{ path: 'film.mp4', size: 1000 }] });
    const part = await fetch(`${base}/media/film.mp4?room=${code}`, { headers: { Range: 'bytes=100-199' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 100-199/1000');
    assert.equal((await part.arrayBuffer()).byteLength, 100);
  });
});
