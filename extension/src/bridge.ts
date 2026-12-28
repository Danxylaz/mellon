/**
 * Pont entre le site Mellon et l'extension (script de contenu sur les pages du site).
 *
 *  - Signale sa présence : <html data-mellon-extension="0.2.0" data-mellon-hub="1">. Le
 *    site affiche alors « Ouvrir sur Netflix » au lieu de « Installer l'extension », et
 *    passe par l'extension pour se connecter (voir web/src/core/extension.ts).
 *  - Relaie la demande « ouvre cette plateforme, reliée à ce salon » au service worker.
 *  - Relaie les sockets virtuels du site vers le service worker : la page du salon et
 *    les onglets des plateformes partagent ainsi la même connexion (voir hub.ts).
 *  - Répond à « ai-je déjà une place dans ce salon ? » (même pseudo, même membre).
 *  - Synchronise le pseudo entre le site (localStorage) et l'extension (storage.local) :
 *    voir web/src/nickname.ts.
 *
 * Le site ne peut pas appeler l'extension directement : il poste un message sur sa
 * propre fenêtre, que ce script (qui partage le DOM) écoute. On vérifie que le message
 * vient bien de cette page, pas d'une iframe ou d'un autre site.
 */
import { cleanNick } from '../../web/src/ui.ts';
import { ext } from './api.ts';
import type { Binding, Request, WsDown, WsUp } from './messages.ts';
import { getNick, onNickChange, setNick, type Nick } from './nickname.ts';

document.documentElement.dataset.mellonExtension = ext.runtime.getManifest().version;
document.documentElement.dataset.mellonHub = '1';

type SiteMsg =
  | { type: 'open'; url: string; binding: Binding }
  | { type: 'session'; reqId: string; room: string }
  | { type: 'hub-open'; id: string; room: string; clientId: string; rename?: string }
  | { type: 'hub-send'; id: string; data: string }
  | { type: 'hub-close'; id: string }
  | { type: 'hub-probe'; id: string }
  | { type: 'hub-takeover'; id: string }
  | { type: 'name'; name: string; at: number };

const reply = (m: Record<string, unknown>) => window.postMessage({ source: 'mellon-extension', ...m }, location.origin);
const tellPage = (n: Nick) => reply({ type: 'name', name: n.name, at: n.at });
/** Extension rechargée : sendMessage peut lever une exception tout de suite, pas seulement échouer. */
const ask = async (m: Request): Promise<unknown> => ext.runtime.sendMessage(m) as Promise<unknown>;

/** Sockets virtuels ouverts par la page, par identifiant. */
const sockets = new Map<string, chrome.runtime.Port>();

window.addEventListener('message', (e: MessageEvent<SiteMsg & { source?: string }>) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (!m || m.source !== 'mellon-site' || typeof m.type !== 'string') return;
  switch (m.type) {
    case 'name':
      return void syncName(m);
    case 'open':
      if (typeof m.url !== 'string') return;
      void ask({ t: 'open', url: m.url, binding: { ...m.binding, server: location.origin } })
        .then((r) => {
          const err = (r as { error?: string } | undefined)?.error;
          reply({ type: 'opened', ok: !err, error: err });
        }, () => reply({ type: 'opened', ok: false, error: 'L’extension ne répond pas : recharge la page.' }));
      return;
    case 'session':
      void ask({ t: 'session', room: String(m.room) })
        .then((session) => reply({ type: 'session', reqId: m.reqId, session: (session as { error?: string } | null)?.error ? null : session }))
        .catch(() => reply({ type: 'session', reqId: m.reqId, session: null }));
      return;
    case 'hub-open':
      return openSocket(String(m.id), String(m.room), String(m.clientId), typeof m.rename === 'string' ? m.rename : undefined);
    case 'hub-send':
      try { sockets.get(m.id)?.postMessage({ t: 'send', data: String(m.data) } satisfies WsUp); } catch { /* port fermé */ }
      return;
    case 'hub-close':
      sockets.get(m.id)?.disconnect();
      sockets.delete(m.id);
      return;
    case 'hub-takeover':
      try { sockets.get(m.id)?.postMessage({ t: 'takeover' } satisfies WsUp); } catch { /* port closed */ }
      return;
    case 'hub-probe':
      // Le site vérifie qu'on est toujours là (voir ExtensionSocket). Seulement si le port vit.
      if (sockets.has(m.id)) reply({ type: 'hub-alive', id: m.id });
      return;
  }
});

function openSocket(id: string, room: string, clientId: string, rename?: string): void {
  if (sockets.has(id)) return;
  let port: chrome.runtime.Port;
  try {
    port = ext.runtime.connect({ name: 'ws' });
  } catch {
    // Extension rechargée ou désactivée : ce script est orphelin. Le site se connectera seul.
    delete document.documentElement.dataset.mellonHub;
    return reply({ type: 'hub-close', id, dead: true });
  }
  sockets.set(id, port);
  port.onMessage.addListener((m: WsDown) => {
    if (m.t === 'open') reply({ type: 'hub-open', id });
    else if (m.t === 'msg') reply({ type: 'hub-msg', id, data: m.data });
    else if (m.t === 'elsewhere') reply({ type: 'hub-elsewhere', id, contentId: m.contentId });
    else reply({ type: 'hub-close', id });
  });
  port.onDisconnect.addListener(() => {
    if (sockets.get(id) !== port) return;
    sockets.delete(id);
    reply({ type: 'hub-close', id });
  });
  // Le serveur est toujours celui du site qui demande, quoi qu'en dise la page.
  const url = `${location.origin.replace(/^http/, 'ws')}/ws`;
  port.postMessage({ t: 'open', url, room, clientId, rename } satisfies WsUp);
}

/** Le site donne son pseudo (daté) : le plus récent des deux l'emporte. */
async function syncName(m: { name: unknown; at: unknown }): Promise<void> {
  const site = { name: typeof m.name === 'string' ? cleanNick(m.name) : '', at: typeof m.at === 'number' ? m.at : 0 };
  const mine = await getNick();
  if (site.name && (!mine || site.at > mine.at)) {
    await setNick(site.name, site.at);
  } else if (mine && mine.name !== site.name && (mine.at > site.at || !site.name)) {
    tellPage(mine);
  }
}

// Pseudo changé depuis le popup ou le panneau d'une plateforme : on prévient la page.
onNickChange(tellPage);
