/**
 * Tests du hub de l'extension (extension/src/hub.ts) : une seule vraie connexion
 * WebSocket partagée par plusieurs « onglets » (des faux pairs), contre le vrai serveur.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type ClientMessage, type RoomSnapshot, type ServerMessage } from '../shared/protocol.ts';
import { startServer, type RunningServer } from '../server/src/server.ts';
import { Hub, type HubHooks, type HubPeer } from '../extension/src/hub.ts';
import type { WsDown } from '../extension/src/messages.ts';
import type { SocketLike } from '../web/src/core/client.ts';

let srv: RunningServer;
let base: string;
let wsUrl: string;

before(async () => {
  srv = await startServer({
    port: 0, host: '127.0.0.1', webDir: 'dist/web', mediaDir: mkdtempSync(path.join(tmpdir(), 'mellon-hub-')), trustProxy: false, createBurst: 1000,
    waitTimeoutMs: 400, graceMs: 150, emptyTtlMs: 60_000, maxRooms: 100, resolveTitles: false,
  });
  base = `http://127.0.0.1:${srv.port}`;
  wsUrl = `${base.replace('http', 'ws')}/ws`;
});
after(() => srv.close());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Hello = Extract<ClientMessage, { t: 'hello' }>;
type Notice = Extract<ServerMessage, { t: 'notice' }>;
type Welcome = Extract<ServerMessage, { t: 'welcome' }>;
type RoomMsg = Extract<ServerMessage, { t: 'room' }>;

/** Attend qu'un élément vérifie `pred` dans une liste qui grandit (à partir de `from`). */
function waitIn<T>(list: T[], subscribe: (cb: () => void) => () => void, pred: (x: T) => boolean, from = 0, timeout = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const check = () => {
      for (let i = from; i < list.length; i++) if (pred(list[i]!)) { done(); resolve(list[i]!); return true; }
      return false;
    };
    let unsub = () => {};
    const t = setTimeout(() => { unsub(); reject(new Error('timeout en attendant un message')); }, timeout);
    const done = () => { clearTimeout(t); unsub(); };
    if (check()) return;
    unsub = subscribe(() => { check(); });
  });
}

/** Un onglet branché sur le hub : enregistre tout ce qu'il reçoit. */
class FakePeer implements HubPeer {
  downs: WsDown[] = [];
  /** Messages serveur reçus (le contenu des { t: 'msg' }). */
  msgs: ServerMessage[] = [];
  closed = 0;
  private subs = new Set<() => void>();

  constructor(readonly hub: Hub) {}

  post(m: WsDown): void {
    this.downs.push(m);
    if (m.t === 'msg') this.msgs.push(JSON.parse(m.data) as ServerMessage);
    for (const s of [...this.subs]) s();
  }
  close(): void {
    this.closed++;
    for (const s of [...this.subs]) s();
  }

  private sub = (cb: () => void) => { this.subs.add(cb); return () => { this.subs.delete(cb); }; };

  send(m: ClientMessage): void { this.hub.fromPeer(this, JSON.stringify(m)); }

  hello(name: string, client: Hello['client'] = 'extension', extra: Partial<Hello> = {}): void {
    // room et clientId sont imposés par le hub : on met n'importe quoi pour le vérifier.
    this.send({ t: 'hello', v: PROTOCOL_VERSION, room: 'XXXXXX', name, clientId: 'ignoré', client, ...extra });
  }

  waitDown(pred: (m: WsDown) => boolean, from = 0) { return waitIn(this.downs, this.sub, pred, from); }
  waitMsg<T extends ServerMessage>(pred: (m: ServerMessage) => boolean, from = 0) {
    return waitIn(this.msgs, this.sub, pred, from) as Promise<T>;
  }
  /** Attache au hub, attend « open », dit hello et attend le welcome. */
  async join(name: string, client: Hello['client'] = 'extension'): Promise<Welcome> {
    this.hub.attach(this);
    await this.waitDown((m) => m.t === 'open');
    const from = this.msgs.length;
    this.hello(name, client);
    return this.waitMsg<Welcome>((m) => m.t === 'welcome', from);
  }
}

/** Un client WebSocket brut (un autre membre du salon). */
class RawClient {
  ws: WebSocket;
  inbox: ServerMessage[] = [];
  you = '';
  room!: RoomSnapshot;
  private subs = new Set<() => void>();

  constructor() {
    this.ws = new WebSocket(wsUrl);
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as ServerMessage;
      if (m.t === 'welcome') { this.you = m.you; this.room = m.room; }
      if (m.t === 'room') this.room = m.room;
      this.inbox.push(m);
      for (const s of [...this.subs]) s();
    });
  }

  static async join(code: string, name: string, extra: Partial<Hello> = {}) {
    const c = new RawClient();
    await new Promise((r) => c.ws.once('open', r));
    c.send({ t: 'hello', v: PROTOCOL_VERSION, room: code, name, clientId: `raw-${Math.random()}`, client: 'web', ...extra });
    await c.next((m) => m.t === 'welcome' || m.t === 'error');
    return c;
  }

  send(m: ClientMessage) { this.ws.send(JSON.stringify(m)); }
  next<T extends ServerMessage>(pred: (m: ServerMessage) => boolean, from = this.inbox.length): Promise<T> {
    return waitIn(this.inbox, (cb) => { this.subs.add(cb); return () => { this.subs.delete(cb); }; }, pred, from) as Promise<T>;
  }
  close() { this.ws.close(); }
}

async function createRoom(mode: 'host' | 'all' = 'host') {
  const r = await fetch(`${base}/api/rooms`, { method: 'POST', body: JSON.stringify({ mode }) });
  assert.equal(r.status, 201);
  return (await r.json()) as { code: string; hostToken: string };
}

/** Un hub avec des crochets espions. */
function makeHub(code: string, opts: { clientId?: string; names?: Map<string, string>; lingerMs?: number } = {}) {
  const spies = { changes: 0, closes: 0, renames: [] as [string, string][] };
  const names = opts.names ?? new Map<string, string>();
  const hooks: HubHooks = {
    socket: (url) => new WebSocket(url) as unknown as SocketLike,
    onChange: () => { spies.changes++; },
    onClose: () => { spies.closes++; },
    preferredName: (id) => names.get(id),
    rename: (id, name) => { spies.renames.push([id, name]); names.set(id, name); },
    lingerMs: opts.lingerMs ?? 100,
  };
  const hub = new Hub(wsUrl, code, opts.clientId ?? `hub-${Math.random()}`, hooks);
  return { hub, spies };
}

const YT = { kind: 'youtube' as const, id: 'x', title: 'Test' };

describe('hub : une place partagée par plusieurs onglets', () => {
  test('deux onglets = un seul membre ; le second reçoit un welcome reconstitué', async () => {
    const { code } = await createRoom('all');
    const other = await RawClient.join(code, 'Gandalf');
    const { hub, spies } = makeHub(code);
    const a = new FakePeer(hub);
    const b = new FakePeer(hub);

    const wa = await a.join('Frodon', 'web');
    assert.equal(wa.room.code, code, 'le hub impose le code du salon');
    assert.equal(hub.info.connected, true);
    assert.equal(hub.info.name, 'Frodon');
    assert.ok(spies.changes >= 1, 'onChange appelé au welcome');
    await other.next((m) => m.t === 'room' && m.room.members.length === 2, 0);

    const joinsBefore = other.inbox.filter((m) => m.t === 'room' && m.cause === 'join').length;
    const wb = await b.join('Frodon', 'extension');
    assert.equal(wb.you, wa.you, 'même identité');
    assert.equal(wb.room.members.length, 2);
    assert.deepEqual(wb.room.members.map((m) => m.id).sort(), [other.you, wa.you].sort());
    assert.ok(wb.chat.some((m) => m.system && m.text.includes('Frodon')), 'historique du chat repris');

    // Le serveur n'a vu qu'une connexion : pas de nouveau « join », toujours 2 membres.
    await sleep(100);
    assert.equal(other.inbox.filter((m) => m.t === 'room' && m.cause === 'join').length, joinsBefore);
    assert.equal(other.room.members.length, 2);
    const late = await RawClient.join(code, 'Pippin');
    assert.equal(late.room.members.length, 3, 'Gandalf, la place partagée, Pippin');
    assert.equal(late.room.members.filter((m) => m.name === 'Frodon').length, 1);

    hub.close(); other.close(); late.close();
  });

  test('chat : diffusé à tous les onglets et repris dans le welcome tardif', async () => {
    const { code } = await createRoom('all');
    const { hub } = makeHub(code);
    const a = new FakePeer(hub);
    const b = new FakePeer(hub);
    await a.join('Sam');
    await b.join('Sam');

    const fa = a.msgs.length, fb = b.msgs.length;
    a.send({ t: 'chat', text: 'Po-ta-tes !' });
    const isMine = (m: ServerMessage) => m.t === 'chat' && m.msg.text === 'Po-ta-tes !';
    await a.waitMsg(isMine, fa);
    await b.waitMsg(isMine, fb);

    const c = new FakePeer(hub);
    const wc = await c.join('Sam');
    assert.ok(wc.chat.some((m) => m.text === 'Po-ta-tes !'), 'le welcome reconstitué contient le message');
    hub.close();
  });

  test('ping : le pong revient seulement à l’onglet qui a pingé', async () => {
    const { code } = await createRoom('all');
    const { hub } = makeHub(code);
    const a = new FakePeer(hub);
    const b = new FakePeer(hub);
    await a.join('Merry');
    await b.join('Merry');

    const fb = b.msgs.length;
    a.send({ t: 'ping', c: 12345 });
    const pong = await a.waitMsg<Extract<ServerMessage, { t: 'pong' }>>((m) => m.t === 'pong');
    assert.equal(pong.c, 12345);
    b.send({ t: 'ping', c: 777 });
    await b.waitMsg((m) => m.t === 'pong' && m.c === 777);
    await sleep(50);
    assert.equal(a.msgs.filter((m) => m.t === 'pong').length, 1, 'A n’a reçu que son pong');
    assert.deepEqual(b.msgs.slice(fb).filter((m) => m.t === 'pong').map((m) => (m as { c: number }).c), [777]);
    hub.close();
  });

  test('statut : l’onglet qui a un lecteur l’emporte ; à son départ, retour à « loading »', async () => {
    const { code } = await createRoom('all');
    const other = await RawClient.join(code, 'Gandalf');
    const { hub } = makeHub(code);
    const site = new FakePeer(hub);
    const player = new FakePeer(hub);
    const w = await site.join('Pippin', 'web');
    await player.join('Pippin', 'extension');
    const me = w.you;
    const statusOf = (room: RoomSnapshot) => room.members.find((m) => m.id === me)?.status;

    other.send({ t: 'source', source: YT });
    await other.next((m) => m.t === 'room' && m.cause === 'source');

    site.send({ t: 'status', status: 'loading', contentId: null });
    player.send({ t: 'status', status: 'ready', contentId: 'youtube:x' });
    const ready = await other.next<RoomMsg>((m) => m.t === 'room' && statusOf(m.room) === 'ready', 0);
    assert.equal(ready.room.members.find((m) => m.id === me)?.contentId, 'youtube:x');

    // Le site renvoie « loading » après coup : le lecteur garde la main.
    const f = other.inbox.length;
    site.send({ t: 'status', status: 'loading', contentId: null });
    await sleep(100);
    assert.equal(statusOf(other.room), 'ready');
    assert.equal(other.inbox.slice(f).filter((m) => m.t === 'room' && m.cause === 'status').length, 0);

    hub.detach(player);
    const back = await other.next<RoomMsg>((m) => m.t === 'room' && statusOf(m.room) === 'loading');
    assert.equal(back.room.members.find((m) => m.id === me)?.contentId, null);
    hub.close(); other.close();
  });

  test('statut : sans plus aucun onglet qui en donne, retour à « loading »', async () => {
    const { code } = await createRoom('all');
    const other = await RawClient.join(code, 'Gandalf');
    const { hub } = makeHub(code);
    const site = new FakePeer(hub);
    const player = new FakePeer(hub);
    const w = await site.join('Pippin', 'web');
    await player.join('Pippin', 'extension');
    const statusOf = (room: RoomSnapshot) => room.members.find((m) => m.id === w.you)?.status;
    other.send({ t: 'source', source: YT });
    await other.next((m) => m.t === 'room' && m.cause === 'source');

    // Le site ne donne jamais de statut : seul l'onglet de la plateforme en envoie.
    player.send({ t: 'status', status: 'ready', contentId: 'youtube:x' });
    await other.next<RoomMsg>((m) => m.t === 'room' && statusOf(m.room) === 'ready', 0);
    hub.detach(player);
    await other.next<RoomMsg>((m) => m.t === 'room' && statusOf(m.room) === 'loading');
    hub.close(); other.close();
  });

  test('statut : l’onglet sur la vidéo du salon l’emporte sur un autre onglet plus récent', async () => {
    const { code } = await createRoom('all');
    const other = await RawClient.join(code, 'Gandalf');
    const { hub } = makeHub(code);
    const a = new FakePeer(hub);
    const b = new FakePeer(hub);
    const w = await a.join('Pippin');
    await b.join('Pippin');
    const contentOf = (room: RoomSnapshot) => room.members.find((m) => m.id === w.you)?.contentId;
    other.send({ t: 'source', source: YT });
    await other.next((m) => m.t === 'room' && m.cause === 'source');

    a.send({ t: 'status', status: 'loading', contentId: 'youtube:x' });
    await other.next<RoomMsg>((m) => m.t === 'room' && contentOf(m.room) === 'youtube:x', 0);
    // Un autre onglet (autre épisode) se signale après : il ne doit pas prendre le dessus.
    b.send({ t: 'status', status: 'loading', contentId: 'youtube:autre' });
    await sleep(100);
    assert.equal(contentOf(other.room), 'youtube:x');
    hub.close(); other.close();
  });

  test('jeton d’hôte apporté par un onglet arrivé après le premier : la place devient hôte, sans couper les onglets', async () => {
    const { code, hostToken } = await createRoom('host');
    const other = await RawClient.join(code, 'Gandalf'); // premier arrivé : hôte faute de mieux
    assert.equal(other.room.hostId, other.you);
    const { hub, spies } = makeHub(code);
    const tab = new FakePeer(hub);
    const site = new FakePeer(hub);
    const w = await tab.join('Frodon', 'extension'); // onglet de la plateforme, sans jeton
    assert.notEqual(w.room.hostId, w.you);

    hub.attach(site);
    await site.waitDown((m) => m.t === 'open');
    const fromTab = tab.msgs.length;
    site.hello('Frodon', 'web', { hostToken });
    const ws = await site.waitMsg<Welcome>((m) => m.t === 'welcome');
    assert.equal(ws.you, w.you, 'même membre');
    assert.equal(ws.room.hostId, w.you, 'le jeton a atteint le serveur');
    const wt = await tab.waitMsg<Welcome>((m) => m.t === 'welcome', fromTab);
    assert.equal(wt.room.hostId, w.you, 'l’onglet de la plateforme reçoit le nouvel état');
    await other.next<RoomMsg>((m) => m.t === 'room' && m.room.hostId === w.you, 0);

    // Personne n'a vu « replaced » ni de coupure ; le hub reste ouvert.
    await sleep(100);
    for (const p of [tab, site]) {
      assert.equal(p.msgs.filter((m) => m.t === 'error').length, 0);
      assert.equal(p.closed, 0);
      assert.equal(p.downs.filter((m) => m.t === 'open').length, 1, '« open » une seule fois');
    }
    assert.equal(spies.closes, 0);
    assert.equal(hub.info.hostToken, hostToken);
    assert.equal(other.room.members.length, 2);

    // Et l'hôte contrôle : un ordre de l'onglet est accepté.
    tab.send({ t: 'mode', mode: 'all' });
    await other.next<RoomMsg>((m) => m.t === 'room' && m.room.mode === 'all');
    hub.close(); other.close();
  });

  test('notice : seulement à l’onglet qui a agi', async () => {
    const { code, hostToken } = await createRoom('host');
    const host = await RawClient.join(code, 'Gandalf', { hostToken });
    const { hub } = makeHub(code);
    const a = new FakePeer(hub);
    const b = new FakePeer(hub);
    await a.join('Pippin');
    await b.join('Pippin');
    assert.notEqual(host.room.hostId, null);

    const fb = b.msgs.length;
    a.send({ t: 'control', action: 'play', position: 1, at: Date.now(), baseSeq: 0 });
    const n = await a.waitMsg<Notice>((m) => m.t === 'notice');
    assert.equal(n.code, 'not_allowed');
    await sleep(100);
    assert.equal(b.msgs.slice(fb).filter((m) => m.t === 'notice').length, 0, 'B n’a rien reçu');

    // Et dans l'autre sens.
    const fa = a.msgs.length;
    b.send({ t: 'mode', mode: 'all' });
    assert.equal((await b.waitMsg<Notice>((m) => m.t === 'notice', fb)).code, 'not_allowed');
    await sleep(100);
    assert.equal(a.msgs.slice(fa).filter((m) => m.t === 'notice').length, 0);
    hub.close(); host.close();
  });

  test('pseudo : le nom retenu est utilisé ; seul un renommage explicite le change (rename et fermeture)', async () => {
    const { code } = await createRoom('all');
    const clientId = `hub-${Math.random()}`;
    const { hub, spies } = makeHub(code, { clientId, names: new Map([[clientId, 'Samsagace']]) });
    const a = new FakePeer(hub);
    const w = await a.join('Sam', 'extension');
    assert.equal(w.room.members.find((m) => m.id === w.you)?.name, 'Samsagace', 'preferredName prime');
    assert.equal(hub.info.name, 'Samsagace');

    // Autre pseudo sans renommage explicite (page restée ouverte avec l'ancien, plateforme) :
    // rien ne change, la place garde son nom — pas de bras de fer entre onglets.
    const b = new FakePeer(hub);
    await b.join('Sam', 'web');
    const c = new FakePeer(hub);
    await c.join('Sam', 'extension');
    assert.deepEqual(spies.renames, []);
    assert.equal(spies.closes, 0);

    const d = new FakePeer(hub);
    hub.attach(d, 'Sam Gamegie');
    await d.waitDown((m) => m.t === 'open');
    d.hello('Sam Gamegie', 'web');
    assert.deepEqual(spies.renames, [[clientId, 'Sam Gamegie']]);
    assert.equal(spies.closes, 1);
    for (const p of [a, b, c, d]) {
      assert.deepEqual(p.downs.at(-1), { t: 'close' });
      assert.equal(p.closed, 1);
    }
    assert.equal(hub.size, 0);

    // Un hub fermé refuse les nouveaux onglets.
    const e = new FakePeer(hub);
    hub.attach(e);
    assert.equal(e.closed, 1);
  });

  test('pseudo : un « rename » d’un onglet renomme la place, sans reconnexion', async () => {
    const { code } = await createRoom('all');
    const other = await RawClient.join(code, 'Gandalf');
    const { hub, spies } = makeHub(code);
    const a = new FakePeer(hub);
    const b = new FakePeer(hub);
    const w = await a.join('Sam');
    await b.join('Sam');
    b.send({ t: 'rename', name: 'Samsagace' });
    await other.next<RoomMsg>((m) => m.t === 'room' && m.room.members.some((x) => x.id === w.you && x.name === 'Samsagace'), 0);
    assert.equal(hub.info.name, 'Samsagace');
    assert.deepEqual(spies.renames.at(-1), [hub.clientId, 'Samsagace']);
    assert.equal(spies.closes, 0);
    assert.equal(a.closed + b.closed, 0);
    hub.close(); other.close();
  });

  test('version : un onglet d’une autre version est refusé sans gêner les autres', async () => {
    const { code } = await createRoom('all');
    const { hub, spies } = makeHub(code);
    const a = new FakePeer(hub);
    await a.join('Frodon', 'web');
    const old = new FakePeer(hub);
    hub.attach(old);
    await old.waitDown((m) => m.t === 'open');
    old.hello('Frodon', 'extension', { v: PROTOCOL_VERSION + 1 });
    const err = await old.waitMsg<Extract<ServerMessage, { t: 'error' }>>((m) => m.t === 'error');
    assert.equal(err.code, 'bad_version');
    assert.equal(old.closed, 1);
    assert.equal(hub.size, 1);
    assert.equal(spies.closes, 0, 'le hub reste ouvert pour les autres');
    assert.equal(a.msgs.filter((m) => m.t === 'error').length, 0);
    hub.close();
  });

  test('délai de grâce : fermeture après lingerMs sans onglet, annulée si un onglet revient', async () => {
    const { code } = await createRoom('all');
    const other = await RawClient.join(code, 'Gandalf');

    // Le dernier onglet part : le hub ferme après le délai.
    const h1 = makeHub(code, { lingerMs: 100 });
    const a = new FakePeer(h1.hub);
    const wa = await a.join('Frodon');
    h1.hub.detach(a);
    await sleep(40);
    assert.equal(h1.spies.closes, 0, 'pas encore');
    await sleep(120);
    assert.equal(h1.spies.closes, 1, 'fermé après lingerMs');
    assert.equal(a.closed, 0, 'un onglet détaché n’est pas refermé');
    await other.next((m) => m.t === 'room' && m.room.members.find((x) => x.id === wa.you)?.connected === false, 0);

    // Un onglet revient avant la fin du délai : le hub reste ouvert.
    const h2 = makeHub(code, { lingerMs: 100 });
    const b = new FakePeer(h2.hub);
    const wb = await b.join('Pippin');
    h2.hub.detach(b);
    await sleep(40);
    const b2 = new FakePeer(h2.hub);
    h2.hub.attach(b2);
    assert.deepEqual(b2.downs, [{ t: 'open' }]);
    await sleep(150);
    assert.equal(h2.spies.closes, 0, 'toujours ouvert');
    const f = b2.msgs.length;
    b2.hello('Pippin');
    const w2 = await b2.waitMsg<Welcome>((m) => m.t === 'welcome', f);
    assert.equal(w2.you, wb.you, 'même place, sans reconnexion');
    assert.equal(other.room.members.find((x) => x.id === wb.you)?.connected, true);

    h2.hub.close(); other.close();
  });

  test('un seul lecteur par place : le site s’efface devant l’onglet YouTube, et reprend la main', async () => {
    const { code } = await createRoom('all');
    const { hub } = makeHub(code);
    const site = new FakePeer(hub);
    const tab = new FakePeer(hub);
    await site.join('Arwen', 'web');
    await tab.join('Arwen', 'extension');
    const key = 'youtube:dQw4w9WgXcQ';
    site.send({ t: 'source', source: { kind: 'youtube', id: 'dQw4w9WgXcQ' } });
    await site.waitMsg((m) => m.t === 'room' && m.cause === 'source');

    // L'onglet charge (pas encore de lecteur prêt) : le site garde le sien.
    tab.send({ t: 'status', status: 'loading', contentId: key });
    await sleep(50);
    assert.ok(!site.downs.some((m) => m.t === 'elsewhere' && m.contentId), 'pas encore');
    // L'onglet lit la vidéo du salon : on prévient le site, jamais l'onglet lui-même.
    tab.send({ t: 'status', status: 'ready', contentId: key });
    await site.waitDown((m) => m.t === 'elsewhere' && m.contentId === key);
    assert.ok(!tab.downs.some((m) => m.t === 'elsewhere'));

    // Une autre vidéo dans l'onglet (pas celle du salon) : le site reprend son lecteur.
    const from = site.downs.length;
    tab.send({ t: 'status', status: 'ready', contentId: 'youtube:AAAAAAAAAAA' });
    await site.waitDown((m) => m.t === 'elsewhere' && m.contentId === null, from);
    tab.send({ t: 'status', status: 'ready', contentId: key });
    await site.waitDown((m) => m.t === 'elsewhere' && m.contentId === key, from);

    // « Revenir au lecteur du site » : l'onglet rend la place (comme reprise ailleurs).
    const fromTab = tab.msgs.length;
    hub.takeover(site);
    const err = await tab.waitMsg((m) => m.t === 'error', fromTab);
    assert.equal(err.t === 'error' && err.code, 'replaced');
    assert.ok(tab.closed >= 1, 'port de l’onglet fermé');
    assert.equal(site.closed, 0, 'le site reste connecté');
    await site.waitDown((m) => m.t === 'elsewhere' && m.contentId === null, site.downs.length - 1);

    // Un onglet de plateforme ne peut pas évincer les autres.
    const tab2 = new FakePeer(hub);
    await tab2.join('Arwen', 'extension');
    tab2.send({ t: 'status', status: 'ready', contentId: key });
    const tab3 = new FakePeer(hub);
    await tab3.join('Arwen', 'extension');
    hub.takeover(tab3);
    await sleep(50);
    assert.equal(tab2.closed, 0);
    hub.close();
  });
});

