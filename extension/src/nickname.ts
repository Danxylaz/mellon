/**
 * Pseudo côté extension : storage.local { name, nameAt }, partagé par le popup, les
 * panneaux des plateformes et le pont du site (voir web/src/nickname.ts pour la vue
 * d'ensemble). `nameAt` date le choix : entre le site et l'extension, le plus récent gagne.
 */
import { ext } from './api.ts';
import type { Nick } from '../../web/src/nickname.ts';

export type { Nick };

export async function getNick(): Promise<Nick | null> {
  const r = (await ext.storage.local.get(['name', 'nameAt'])) as { name?: unknown; nameAt?: unknown };
  return typeof r.name === 'string' && r.name ? { name: r.name, at: Number(r.nameAt) || 0 } : null;
}

export function setNick(name: string, at = Date.now()): Promise<void> {
  return ext.storage.local.set({ name, nameAt: at });
}

/** Appelé à chaque changement de pseudo, d'où qu'il vienne. Renvoie de quoi se désabonner. */
export function onNickChange(cb: (nick: Nick) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes.name && !changes.nameAt) return;
    void getNick().then((n) => { if (n) cb(n); });
  };
  ext.storage.onChanged.addListener(listener);
  return () => ext.storage.onChanged.removeListener(listener);
}
