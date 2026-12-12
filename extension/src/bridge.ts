/**
 * Pont entre le site Mellon et l'extension (script de contenu sur les pages du site).
 *
 *  - Signale sa présence : <html data-mellon-extension="0.2.0">. Le site affiche alors
 *    « Ouvrir sur Netflix » au lieu de « Installer l'extension ».
 *  - Relaie la demande « ouvre cette plateforme, reliée à ce salon » au service worker.
 *  - Synchronise le pseudo entre le site (localStorage) et l'extension (storage.local) :
 *    voir web/src/nickname.ts.
 *
 * Le site ne peut pas appeler l'extension directement : il poste un message sur sa
 * propre fenêtre, que ce script (qui partage le DOM) écoute. On vérifie que le message
 * vient bien de cette page, pas d'une iframe ou d'un autre site.
 */
import { cleanNick } from '../../web/src/ui.ts';
import { ext } from './api.ts';
import type { Binding } from './messages.ts';
import { getNick, onNickChange, setNick, type Nick } from './nickname.ts';

document.documentElement.dataset.mellonExtension = ext.runtime.getManifest().version;

type SiteMsg =
  | { source: 'mellon-site'; type: 'open'; url: string; binding: Binding }
  | { source: 'mellon-site'; type: 'name'; name: string; at: number };

const tellPage = (n: Nick) => window.postMessage({ source: 'mellon-extension', type: 'name', name: n.name, at: n.at }, location.origin);

window.addEventListener('message', (e: MessageEvent<SiteMsg>) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (!m || m.source !== 'mellon-site') return;
  if (m.type === 'name') return void syncName(m);
  if (m.type !== 'open' || typeof m.url !== 'string') return;
  void ext.runtime.sendMessage({ t: 'open', url: m.url, binding: { ...m.binding, server: location.origin } })
    .then((r: { error?: string } | undefined) => {
      window.postMessage({ source: 'mellon-extension', type: 'opened', ok: !r?.error, error: r?.error }, location.origin);
    });
});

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
