/**
 * Service worker de l'extension (Chrome) / page d'arrière-plan (Firefox).
 *
 * Rôle volontairement réduit :
 *  1. retenir quel onglet est relié à quel salon (storage.session : survit au
 *     redémarrage du service worker, s'efface à la fermeture du navigateur) ;
 *  2. relayer le WebSocket vers le serveur Mellon pour les scripts de contenu.
 *     Pourquoi pas directement depuis la page Netflix ? Parce que la page impose sa
 *     propre politique de sécurité (CSP), qui peut interdire les connexions vers
 *     d'autres domaines. Le service worker, lui, n'est pas soumis à la CSP du site ;
 *  3. décider quel cadre (frame) d'un onglet porte la session : sur Crunchyroll la
 *     vidéo est dans une iframe, et il ne faut qu'UN membre par onglet.
 *
 * Toute la logique de synchronisation tourne dans le script de contenu, à côté de
 * la vidéo : c'est là que la latence compte.
 */
import { ext } from './api.ts';
import { isOutdated, VERSION_RE, type ExtensionInfo } from '../../shared/version.ts';
import type { Binding, CtlDown, CtlUp, Request, TabState, UpdateInfo, WsDown, WsUp } from './messages.ts';

type Port = chrome.runtime.Port;

const key = (tabId: number) => `tab:${tabId}`;

async function getBinding(tabId: number): Promise<Binding | null> {
  const r = await ext.storage.session.get(key(tabId));
  return (r[key(tabId)] as Binding | undefined) ?? null;
}

async function setBinding(tabId: number, b: Binding | null): Promise<void> {
  if (b) await ext.storage.session.set({ [key(tabId)]: b });
  else await ext.storage.session.remove(key(tabId));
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
        void setBinding(tabId, null);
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
  void ext.storage.session.remove(key(tabId));
  ctlPorts.delete(tabId);
  owners.delete(tabId);
});

// ------------------------------------------------------------------ relais WebSocket

function relay(port: Port): void {
  let ws: WebSocket | null = null;
  port.onMessage.addListener((m: WsUp) => {
    if (m.t === 'open' && !ws) {
      // Seulement vers un serveur Mellon en ws(s):// sur /ws, jamais ailleurs.
      let url: URL;
      try { url = new URL(m.url); } catch { return port.disconnect(); }
      if (!/^wss?:$/.test(url.protocol) || url.pathname !== '/ws') return port.disconnect();
      ws = new WebSocket(url);
      ws.onopen = () => send(port, { t: 'open' });
      ws.onmessage = (ev) => send(port, { t: 'msg', data: String(ev.data) });
      ws.onclose = () => { send(port, { t: 'close' }); port.disconnect(); };
    } else if (m.t === 'send' && ws?.readyState === WebSocket.OPEN) {
      ws.send(m.data);
    }
  });
  port.onDisconnect.addListener(() => ws?.close());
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
      await setBinding(msg.tabId, null);
      return { ok: true };
    case 'tabState': {
      const owner = owners.get(msg.tabId);
      const state: TabState = {
        binding: await getBinding(msg.tabId),
        active: !!owner,
        injected: (ctlPorts.get(msg.tabId)?.size ?? 0) > 0,
        adapter: owner?.adapter ?? null,
      };
      return state;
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

/** On ne garde que les champs attendus, et le serveur doit être celui du site appelant. */
function cleanBinding(b: Binding, fromUrl?: string): Binding {
  const server = new URL(fromUrl ?? b.server).origin;
  return {
    server, room: String(b.room).slice(0, 16), name: String(b.name).slice(0, 40),
    clientId: String(b.clientId).slice(0, 64), hostToken: b.hostToken ? String(b.hostToken).slice(0, 128) : undefined,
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
