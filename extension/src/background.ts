/**
 * Service worker de l'extension (Chrome) / page d'arrière-plan (Firefox).
 *
 * Rôle volontairement réduit :
 *  1. retenir quel onglet est relié à quel salon (storage.session : survit au
 *     redémarrage du service worker, s'efface à la fermeture du navigateur) ;
 *  2. tenir LA connexion au serveur Mellon, une par place dans un salon, partagée par
 *     la page du salon et les onglets des plateformes (hub.ts) : connecté sur le site =
 *     connecté dans l'extension. Pourquoi pas directement depuis la page Netflix ? Parce
 *     que la page impose sa propre politique de sécurité (CSP), qui peut interdire les
 *     connexions vers d'autres domaines. Le service worker, lui, n'y est pas soumis ;
 *  3. décider quel cadre (frame) d'un onglet porte la session : sur Crunchyroll la
 *     vidéo est dans une iframe, et il ne faut qu'UN membre par onglet.
 *
 * Toute la logique de synchronisation tourne dans le script de contenu, à côté de
 * la vidéo : c'est là que la latence compte.
 */
import { contentIdFromUrl, platformOfHost } from '../../shared/platforms.ts';
import { ROOM_CODE_RE } from '../../shared/protocol.ts';
import { isOutdated, VERSION_RE, type ExtensionInfo } from '../../shared/version.ts';
import { randomId } from '../../web/src/ui.ts';
import { DEFAULT_SERVER, ext } from './api.ts';
import type { SocketLike } from '../../web/src/core/client.ts';
import { Hub, type HubPeer } from './hub.ts';
import { setNick } from './nickname.ts';
import type { Binding, CtlDown, CtlUp, LobbyState, Request, Session, TabState, UpdateInfo, WsDown, WsUp } from './messages.ts';

type Port = chrome.runtime.Port;

const key = (tabId: number) => `tab:${tabId}`;

async function getBinding(tabId: number): Promise<Binding | null> {
  const r = await ext.storage.session.get(key(tabId));
  return (r[key(tabId)] as Binding | undefined) ?? null;
}

/** L'onglet a quitté son salon : il ne le rejoint plus tout seul (voir content.ts, lobby). */
const leftKey = (tabId: number) => `left:${tabId}`;
const autonavKey = (tabId: number) => `nav:${tabId}`;

const roomId = (b: Pick<Binding, 'server' | 'room'>) => `${b.server}|${b.room}`;

/** `left` : l'onglet quitte ce salon de lui-même (il ne le rejoindra plus tout seul). */
async function setBinding(tabId: number, b: Binding | null, left = false): Promise<void> {
  const prev = await getBinding(tabId);
  // Nouveau salon (ou plus de salon) : l'emmener sur le bon épisode redevient possible.
  if (!b || !prev || roomId(prev) !== roomId(b)) await ext.storage.session.remove(autonavKey(tabId));
  if (b) {
    await ext.storage.session.set({ [key(tabId)]: b });
    await ext.storage.session.remove(leftKey(tabId));
  } else {
    await ext.storage.session.remove(key(tabId));
    if (left && prev) await ext.storage.session.set({ [leftKey(tabId)]: roomId(prev) });
  }
  const tab = await ext.tabs.get(tabId).catch(() => null);
  for (const p of ctlPorts.get(tabId) ?? []) send(p, { t: 'binding', binding: b, tabUrl: tab?.url ?? '', tabTitle: tab?.title ?? '' });
}

// ------------------------------------------------------------------ ports « ctl »

/** Scripts de contenu vivants, par onglet (un par cadre). */
const ctlPorts = new Map<number, Set<Port>>();
/** Cadre qui porte la session dans chaque onglet, et son adaptateur. */
const owners = new Map<number, { port: Port; adapter: string }>();

const send = (p: Port, m: CtlDown | WsDown) => { try { p.postMessage(m); } catch { /* port fermé */ } };

ext.runtime.onConnect.addListener((port) => {
  if (port.name === 'ws') return relay(port);
  if (port.name !== 'ctl') return port.disconnect();
  const tabId = port.sender?.tab?.id;
  if (!port.sender?.tab) return port.disconnect();
  if (tabId === undefined) return port.disconnect();

  let set = ctlPorts.get(tabId);
  if (!set) ctlPorts.set(tabId, (set = new Set()));
  set.add(port);
  const tab = port.sender.tab!;
  void getBinding(tabId).then((binding) => send(port, { t: 'binding', binding, tabUrl: tab.url ?? '', tabTitle: tab.title ?? '' }));

  port.onMessage.addListener((m: CtlUp) => {
    const owner = owners.get(tabId);
    switch (m.t) {
      case 'claim':
        if (!owner || owner.port === port) {
          owners.set(tabId, { port, adapter: m.adapter });
          send(port, { t: 'granted', ok: true });
        } else {
          send(port, { t: 'granted', ok: false });
        }
        break;
      case 'release':
        if (owner?.port === port) owners.delete(tabId);
        break;
      case 'leave':
        void setBinding(tabId, null, true);
        break;
    }
  });
  port.onDisconnect.addListener(() => {
    set.delete(port);
    if (owners.get(tabId)?.port === port) owners.delete(tabId);
  });
});

// L'URL de l'onglet change (navigation dans une appli « SPA » comme Netflix) : on prévient
// tous les cadres. Indispensable pour l'iframe Crunchyroll, qui ne voit pas l'URL de la page.
ext.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!info.url && !info.title) return;
  for (const p of ctlPorts.get(tabId) ?? []) send(p, { t: 'tabUrl', url: tab.url ?? '', title: tab.title ?? '' });
});

ext.tabs.onRemoved.addListener((tabId) => {
  void ext.storage.session.remove([key(tabId), leftKey(tabId), autonavKey(tabId)]);
  ctlPorts.delete(tabId);
  owners.delete(tabId);
});

// ------------------------------------------------------------------ connexions partagées (hubs)

/**
 * Une connexion au serveur par place dans un salon (serveur + salon + clientId), partagée
 * par tous les onglets qui l'occupent : la page du salon (via bridge.ts) et les onglets
 * des plateformes (via port-socket.ts). Voir hub.ts.
 */
const hubs = new Map<string, Hub>();
/** Dernier pseudo choisi sur le site, par clientId (il prime sur celui des liaisons). */
const preferredNames = new Map<string, string>();

const hubKey = (url: string, room: string, clientId: string) => `${url}|${room}|${clientId}`;
const wsUrlOf = (server: string) => `${server.replace(/^http/, 'ws')}/ws`;
const serverOf = (wsUrl: string) => new URL(wsUrl).origin.replace(/^ws/, 'http');

function hubFor(url: string, room: string, clientId: string): Hub {
  const key = hubKey(url, room, clientId);
  let hub = hubs.get(key);
  if (hub) return hub;
  hub = new Hub(url, room, clientId, {
    socket: (u) => new WebSocket(u) as unknown as SocketLike,
    // Le pseudo est celui de partout (storage.local, voir nickname.ts) : on n'y écrit pas
    // celui d'une place, qui peut dater d'avant un renommage.
    onChange: () => updateBadge(),
    onClose: () => { if (hubs.get(key) === hub) hubs.delete(key); },
    preferredName: (id) => preferredNames.get(id),
    rename: (id, name) => { preferredNames.set(id, name); void renameBindings(id, name); },
    lingerMs: 5000,
  });
  hubs.set(key, hub);
  return hub;
}

function relay(port: Port): void {
  let hub: Hub | null = null;
  const peer: HubPeer = { post: (m) => send(port, m), close: () => port.disconnect() };
  port.onMessage.addListener((m: WsUp) => {
    if (m.t === 'open' && !hub) {
      // Seulement vers un serveur Mellon en ws(s):// sur /ws, jamais ailleurs.
      let url: URL;
      try { url = new URL(m.url); } catch { return port.disconnect(); }
      if (!/^wss?:$/.test(url.protocol) || url.pathname !== '/ws' || url.search) return port.disconnect();
      const room = String(m.room ?? '').toUpperCase().slice(0, 16);
      const clientId = String(m.clientId ?? '').slice(0, 64);
      if (!room || !clientId) return port.disconnect();
      hub = hubFor(url.href, room, clientId);
      hub.attach(peer, m.rename ? cleanName(m.rename) : undefined);
    } else if (m.t === 'send') {
      hub?.fromPeer(peer, m.data);
    } else if (m.t === 'takeover') {
      hub?.takeover(peer);
    }
  });
  port.onDisconnect.addListener(() => hub?.detach(peer));
}

/** Les onglets des plateformes reliés à cette place prennent le nouveau pseudo. */
async function renameBindings(clientId: string, name: string): Promise<void> {
  const all = await ext.storage.session.get(null);
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('tab:') || (v as Binding)?.clientId !== clientId) continue;
    // Relue juste avant d'écrire : l'onglet a pu quitter le salon entre-temps.
    const tabId = Number(k.slice(4));
    const b = await getBinding(tabId);
    if (b?.clientId === clientId && b.name !== name) await setBinding(tabId, { ...b, name });
  }
}

/** Pastille verte sur l'icône dès qu'on est connecté à un salon, quel que soit l'onglet. */
function updateBadge(): void {
  const live = [...hubs.values()].filter((h) => h.info.connected);
  void ext.action.setBadgeBackgroundColor({ color: '#3fb950' }).catch(() => {});
  // Un badge d'un seul espace s'affiche comme une petite pastille de la couleur de fond.
  void ext.action.setBadgeText({ text: live.length ? ' ' : '' }).catch(() => {});
  void ext.action.setTitle({ title: live.length ? `Mellon · connecté (${live.map((h) => h.room).join(', ')})` : 'Mellon' }).catch(() => {});
}
updateBadge(); // service worker (re)démarré : aucune connexion

/** Places ouvertes en ce moment, pour le popup (« rejoindre en un clic ») et le site. */
function sessions(): Session[] {
  const out = new Map<string, Session>();
  for (const h of hubs.values()) {
    const i = h.info;
    if (!i.name) continue;
    out.set(`${i.url}|${i.room}`, { server: serverOf(i.url), room: i.room, name: i.name, clientId: i.clientId, hostToken: i.hostToken, connected: i.connected });
  }
  return [...out.values()];
}

// ------------------------------------------------------------------ requêtes ponctuelles

ext.runtime.onMessage.addListener((msg: Request, sender, reply) => {
  void handle(msg, sender).then(reply, (err: unknown) => reply({ error: err instanceof Error ? err.message : String(err) }));
  return true; // réponse asynchrone
});

async function handle(msg: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.t) {
    case 'open': {
      // Uniquement depuis le pont du site (script de contenu), avec un lien http(s).
      if (!sender.tab || !/^https?:\/\//.test(msg.url)) throw new Error('Lien refusé.');
      const tab = await ext.tabs.create({ url: msg.url, index: sender.tab.index + 1, openerTabId: sender.tab.id });
      if (tab.id !== undefined) await setBinding(tab.id, cleanBinding(msg.binding, sender.url));
      return { ok: true };
    }
    case 'bind': {
      await setBinding(msg.tabId, cleanBinding(msg.binding));
      if (msg.inject) await inject(msg.tabId);
      return { ok: true };
    }
    case 'unbind':
      await setBinding(msg.tabId, null, true);
      return { ok: true };
    case 'lobby': {
      // Script de contenu d'un onglet non relié : de quoi afficher le panneau « salon ».
      const tabId = sender.tab?.id;
      if (tabId === undefined) throw new Error('Refusé.');
      const { name = '', lobbyCollapsed = false } = (await ext.storage.local.get(['name', 'lobbyCollapsed'])) as { name?: string; lobbyCollapsed?: boolean };
      const left = ((await ext.storage.session.get(leftKey(tabId)))[leftKey(tabId)] as string | undefined) ?? null;
      // Le panneau n'a pas besoin du jeton d'hôte (la liaison le reprend dans le service worker).
      const state: LobbyState = { sessions: sessions().filter((x) => x.connected).map(({ hostToken: _, ...x }) => x), left, name, collapsed: lobbyCollapsed };
      return state;
    }
    case 'join': {
      // Depuis le panneau d'une plateforme : rejoindre un salon dans CET onglet. Si ce
      // navigateur a déjà une place dans ce salon, on la reprend (même membre).
      const tabId = sender.tab?.id;
      if (tabId === undefined) throw new Error('Refusé.');
      const server = new URL(msg.server).origin;
      const room = String(msg.room).toUpperCase();
      if (!ROOM_CODE_RE.test(room)) throw new Error('Code de salon invalide.');
      const live = sessions().find((x) => x.server === server && x.room === room);
      if (!live) {
        const r = await fetch(`${server}/api/rooms/${room}`).catch(() => null);
        if (!r) throw new Error('Serveur Mellon injoignable.');
        if (r.status === 404) throw new Error('Ce salon n’existe pas (ou plus).');
      }
      const name = live?.name ?? cleanName(msg.name);
      if (!name) throw new Error('Choisis un pseudo.');
      await setBinding(tabId, { ...cleanBinding(live ?? { server, room, name, clientId: `ext-${randomId()}` }), auto: !!msg.auto });
      if (!live) await setNick(name);
      return { ok: true };
    }
    case 'create': {
      const tabId = sender.tab?.id;
      if (tabId === undefined) throw new Error('Refusé.');
      const name = cleanName(msg.name);
      if (!name) throw new Error('Choisis un pseudo.');
      const r = await fetch(`${DEFAULT_SERVER}/api/rooms`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'host' }),
      }).catch(() => null);
      if (!r) throw new Error('Serveur Mellon injoignable.');
      const body = (await r.json().catch(() => ({}))) as { code?: string; hostToken?: string; error?: string };
      if (!r.ok || !body.code) throw new Error(body.error ?? 'Impossible de créer le salon.');
      await setBinding(tabId, cleanBinding({ server: DEFAULT_SERVER, room: body.code, name, clientId: `ext-${randomId()}`, hostToken: body.hostToken }));
      await setNick(name);
      return { ok: true, room: body.code };
    }
    case 'navigate': {
      // Le salon regarde un autre épisode sur cette plateforme : on y emmène l'onglet.
      // Une seule fois par contenu et par onglet (pas de va-et-vient si la plateforme
      // redirige ailleurs).
      // Le lien vient du salon (choisi par l'hôte) : on ne le suit que s'il reste sur le
      // MÊME site que l'onglet et qu'il mène bien au contenu annoncé. Sinon un hôte
      // malveillant pourrait envoyer les onglets des invités n'importe où.
      const tabId = sender.tab?.id;
      if (tabId === undefined || !sender.tab?.url) throw new Error('Refusé.');
      const url = new URL(msg.url);
      const kind = platformOfHost(url.hostname);
      const cid = kind ? contentIdFromUrl(kind, url.href) : null;
      const key = String(msg.key);
      // Même plateforme (www.netflix.com / netflix.com, primevideo.com / amazon.fr…) : la
      // liste des domaines de chaque plateforme est fermée (shared/platforms.ts).
      if (url.protocol !== 'https:' || !kind || kind !== platformOfHost(new URL(sender.tab.url).hostname) || !cid || (key !== cid && !key.startsWith(`${cid}:`))) {
        throw new Error('Lien refusé.');
      }
      const done = (await ext.storage.session.get(autonavKey(tabId)))[autonavKey(tabId)];
      if (done === key) return { ok: false };
      await ext.storage.session.set({ [autonavKey(tabId)]: key });
      await ext.tabs.update(tabId, { url: url.href });
      return { ok: true };
    }
    case 'tabState': {
      const owner = owners.get(msg.tabId);
      const binding = await getBinding(msg.tabId);
      const state: TabState = {
        binding,
        active: !!owner,
        injected: (ctlPorts.get(msg.tabId)?.size ?? 0) > 0,
        adapter: owner?.adapter ?? null,
        connected: !!binding && !!hubs.get(hubKey(new URL(wsUrlOf(binding.server)).href, binding.room, binding.clientId))?.info.connected,
        sessions: sessions(),
      };
      return state;
    }
    case 'session': {
      // Depuis la page d'un salon (pont du site) : y a-t-il déjà une place ouverte pour ce
      // salon dans ce navigateur ? Le site la reprend au lieu d'en créer une autre.
      if (!sender.tab || !sender.url) throw new Error('Refusé.');
      const server = new URL(sender.url).origin;
      const room = String(msg.room).toUpperCase();
      const live = sessions().find((x) => x.server === server && x.room === room);
      if (live) return live;
      // Pas de connexion en ce moment, mais un onglet de plateforme relié à ce salon.
      const all = await ext.storage.session.get(null);
      const b = Object.entries(all).find(([k, v]) => k.startsWith('tab:') && (v as Binding).server === server && (v as Binding).room === room)?.[1] as Binding | undefined;
      return b ? { ...b, name: preferredNames.get(b.clientId) ?? b.name, connected: false } satisfies Session : null;
    }
    case 'updateInfo':
      return updateInfo(msg.server);
  }
}

// ------------------------------------------------------------------ mise à jour

/** Dernière version annoncée, par serveur (30 min : inutile de redemander à chaque page). */
const latestCache = new Map<string, { at: number; version: string | null }>();
const UPDATE_TTL_MS = 30 * 60_000;

async function updateInfo(server: string): Promise<UpdateInfo | null> {
  let origin: string;
  try { origin = new URL(server).origin; } catch { return null; }
  if (!/^https?:/.test(origin)) return null;
  let cached = latestCache.get(origin);
  if (!cached || Date.now() - cached.at > UPDATE_TTL_MS) {
    let version: string | null = null;
    try {
      const r = await fetch(`${origin}/api/extension`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      const info = (r.ok ? await r.json() : null) as Partial<ExtensionInfo> | null;
      if (typeof info?.version === 'string' && VERSION_RE.test(info.version)) version = info.version;
    } catch { /* serveur injoignable : on réessaiera plus tard */ }
    latestCache.set(origin, (cached = { at: Date.now(), version }));
  }
  const installed = ext.runtime.getManifest().version;
  return cached.version && isOutdated(installed, cached.version)
    ? { installed, latest: cached.version, page: `${origin}/extension` }
    : null;
}

const cleanName = (n: unknown) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);

/** On ne garde que les champs attendus, et le serveur doit être celui du site appelant. */
function cleanBinding(b: Binding, fromUrl?: string): Binding {
  const server = new URL(fromUrl ?? b.server).origin;
  return {
    server, room: String(b.room).toUpperCase().slice(0, 16), name: String(b.name).slice(0, 40),
    clientId: String(b.clientId).slice(0, 64), hostToken: b.hostToken ? String(b.hostToken).slice(0, 128) : undefined,
    auto: b.auto ? true : undefined,
  };
}

/**
 * Site sans adaptateur dédié : on injecte le script de contenu à la demande (adaptateur
 * générique). Autorisé par la permission « activeTab » (clic sur l'icône) ou par une
 * permission accordée pour ce site depuis le popup.
 */
async function inject(tabId: number): Promise<void> {
  await ext.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
}

// Une page générique rechargée perd son script injecté : on le remet si on a la permission.
ext.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url) return;
  void getBinding(tabId).then(async (b) => {
    if (!b || (ctlPorts.get(tabId)?.size ?? 0) > 0) return;
    const has = await ext.permissions.contains({ origins: [new URL(tab.url!).origin + '/*'] }).catch(() => false);
    if (has) await inject(tabId).catch(() => {});
  });
});
