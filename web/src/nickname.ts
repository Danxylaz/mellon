/**
 * Un seul pseudo pour tout Mellon : les onglets du site, l'extension (popup) et le
 * panneau affiché sur la plateforme. Le changer à un endroit le change partout, y
 * compris dans les salons où l'on est déjà (message `rename`).
 *
 * Chaque côté garde son exemplaire, daté ; le plus récent gagne :
 *   site       localStorage « mellon.name » + « mellon.nameAt »
 *   extension  storage.local { name, nameAt }   (voir extension/src/nickname.ts)
 *
 * Le site ne peut pas lire le stockage de l'extension (ni l'inverse) : le pont
 * (extension/src/bridge.ts), injecté sur les pages du site, fait la liaison :
 *   page → pont  { source: 'mellon-site', type: 'name', name, at }       au chargement et à chaque changement
 *   pont → page  { source: 'mellon-extension', type: 'name', name, at }  quand l'extension a plus récent
 * Entre onglets du site, l'événement « storage » suffit.
 */
import { cleanNick, store } from './ui.ts';

export interface Nick { name: string; at: number }

const NAME = 'mellon.name';
const AT = 'mellon.nameAt';

export function currentNick(): Nick | null {
  const name = store.get(NAME);
  return name ? { name, at: Number(store.get(AT)) || 0 } : null;
}

/** Pseudo choisi sur cette page : on le garde et on prévient l'extension. */
export function setNick(name: string): void {
  const nick = { name, at: Date.now() };
  save(nick);
  tell(nick);
}

/**
 * Démarre la synchronisation. `onChange` reçoit les pseudos choisis ailleurs (autre
 * onglet du site, popup ou panneau de l'extension).
 *
 * Returns a function that stops listening (a React effect calls it on unmount).
 */
export function syncNick(onChange: (name: string) => void): () => void {
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    const m = e.data as { source?: unknown; type?: unknown; name?: unknown; at?: unknown } | null;
    if (!m || m.source !== 'mellon-extension' || m.type !== 'name' || typeof m.name !== 'string' || typeof m.at !== 'number') return;
    const name = cleanNick(m.name);
    const mine = currentNick();
    if (!name || (mine && (m.at <= mine.at || name === mine.name))) return;
    save({ name, at: m.at });
    onChange(name);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === NAME && e.newValue) onChange(e.newValue);
  };
  window.addEventListener('message', onMessage);
  window.addEventListener('storage', onStorage);
  // Donne notre pseudo à l'extension, ou lui demande le sien s'il est plus récent.
  tell(currentNick() ?? { name: '', at: 0 });
  return () => {
    window.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
  };
}

function save(n: Nick): void {
  // La date d'abord : les autres onglets réagissent à l'écriture du nom.
  store.set(AT, String(n.at));
  store.set(NAME, n.name);
}

function tell(n: Nick): void {
  window.postMessage({ source: 'mellon-site', type: 'name', name: n.name, at: n.at }, location.origin);
}
