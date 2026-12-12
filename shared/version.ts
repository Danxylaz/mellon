/**
 * Version de l'extension : le serveur annonce la dernière (GET /api/extension), et
 * l'extension comme le site comparent avec celle installée pour proposer la mise à jour.
 * L'extension est installée « non empaquetée » (hors des boutiques) : rien ne la met à
 * jour toute seule, il faut donc le dire.
 */

/** Réponse de GET /api/extension. Les chemins sont relatifs au serveur. */
export interface ExtensionInfo {
  version: string;
  page: string;
  downloads: { chrome: string; firefox: string };
}

/** « 0.2.10 » est plus récent que « 0.2.9 » (comparaison nombre par nombre). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export const isOutdated = (installed: string, latest: string): boolean => compareVersions(installed, latest) < 0;

export const VERSION_RE = /^\d{1,5}(\.\d{1,5}){0,3}$/;
