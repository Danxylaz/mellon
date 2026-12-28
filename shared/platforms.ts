/**
 * Plateformes de streaming : reconnaître un lien et en tirer un identifiant de contenu.
 *
 * Utilisé par le site (choisir « ce qu'on regarde » en collant un lien) et par
 * l'extension (savoir ce que chacun regarde vraiment, et détecter un changement
 * d'épisode). Les deux doivent produire EXACTEMENT le même identifiant pour le même
 * contenu, d'où ce fichier commun.
 *
 * Identifiant de contenu (contentId) = `${kind}:${id}`, comme côté site.
 */
import type { MediaSource, SourceKind } from './protocol.ts';

/**
 * Sites reconnus par leur adresse. YouTube en fait partie pour l'extension (regarder sur
 * youtube.com, voir extension/src/adapters/youtube.ts) ; le site, lui, joue YouTube dans
 * son propre lecteur et lit les liens YouTube avec web/src/youtube-url.ts.
 */
export type PlatformKind = Extract<SourceKind, 'netflix' | 'prime' | 'crunchyroll' | 'disney' | 'youtube'>;

export const PLATFORM_LABEL: Record<string, string> = {
  netflix: 'Netflix',
  prime: 'Prime Video',
  crunchyroll: 'Crunchyroll',
  disney: 'Disney+',
  youtube: 'YouTube',
  generic: 'un autre site',
};

interface Rule {
  kind: PlatformKind;
  host: RegExp;
  /** Extrait l'id depuis le chemin de l'URL ; null si ce n'est pas une page de lecture. */
  id: (u: URL) => string | null;
}

const first = (re: RegExp, s: string) => re.exec(s)?.[1] ?? null;

const RULES: Rule[] = [
  {
    // https://www.netflix.com/watch/81234567?trackId=…  (aussi /fr/watch/…)
    kind: 'netflix',
    host: /(^|\.)netflix\.com$/,
    id: (u) => first(/\/watch\/(\d+)/, u.pathname),
  },
  {
    // https://www.primevideo.com/detail/0ABCDEF…/  · https://www.primevideo.com/region/eu/detail/…
    // https://www.amazon.fr/gp/video/detail/B0ABCDEFGH/ · https://www.amazon.fr/dp/B0ABCDEFGH
    kind: 'prime',
    // Seulement les domaines Amazon connus (ceux du manifeste) : « amazon.fr.exemple.com »
    // ne doit pas passer pour Prime Video.
    host: /(^|\.)(primevideo\.com|amazon\.(com|fr|de|co\.uk|es|it|ca|co\.jp))$/,
    id: (u) => first(/\/detail\/([A-Za-z0-9._-]+)/, u.pathname) ?? first(/\/dp\/([A-Z0-9]{10})/, u.pathname),
  },
  {
    // https://www.crunchyroll.com/fr/watch/GRDQX3XKR/titre-de-l-episode
    kind: 'crunchyroll',
    host: /(^|\.)crunchyroll\.com$/,
    id: (u) => first(/\/watch\/([A-Za-z0-9]+)/, u.pathname),
  },
  {
    // https://www.disneyplus.com/fr-fr/video/3c3a…  · https://www.disneyplus.com/play/3c3a…
    kind: 'disney',
    host: /(^|\.)disneyplus\.com$/,
    id: (u) => first(/\/(?:video|play)\/([A-Za-z0-9-]+)/, u.pathname),
  },
  {
    // https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42&list=…  → l'ID seul, comme le lecteur
    // du site (youtu.be/ID redirige vers cette page). Pas les Shorts, ni l'accueil.
    kind: 'youtube',
    host: /^(www\.|m\.)?youtube\.com$/,
    id: (u) => {
      const v = u.searchParams.get('v');
      return u.pathname === '/watch' && v && /^[A-Za-z0-9_-]{11}$/.test(v) ? v : null;
    },
  },
];

function toUrl(input: string): URL | null {
  try {
    const u = new URL(input.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

/** Le site appartient-il à une plateforme connue ? (même hors page de lecture) */
export function platformOfHost(hostname: string): PlatformKind | null {
  return RULES.find((r) => r.host.test(hostname))?.kind ?? null;
}

/**
 * Lien de plateforme → source pour le salon. Un lien d'un site inconnu devient une
 * source « generic » (adaptateur <video> générique). null si ce n'est pas un lien.
 */
export function parsePlatformUrl(input: string): MediaSource | null {
  const u = toUrl(input);
  if (!u) return null;
  const rule = RULES.find((r) => r.host.test(u.hostname));
  if (rule) {
    const id = rule.id(u);
    return id ? { kind: rule.kind, id, url: canonicalUrl(rule.kind, u, id) } : null;
  }
  const id = genericId(u);
  return { kind: 'generic', id, url: u.href.slice(0, 2048), title: u.hostname };
}

/** Identifiant de contenu de la page `url` pour l'adaptateur `kind` (null : pas une page de lecture). */
export function contentIdFromUrl(kind: SourceKind, url: string): string | null {
  const u = toUrl(url);
  if (!u) return null;
  if (kind === 'generic') return `generic:${genericId(u)}`;
  const rule = RULES.find((r) => r.kind === kind);
  const id = rule && rule.host.test(u.hostname) ? rule.id(u) : null;
  return id ? `${kind}:${id}` : null;
}

/** Site inconnu : la page sans le fragment (#…), qui ne change pas le contenu. */
function genericId(u: URL): string {
  return (u.host + u.pathname + u.search).slice(0, 500);
}

/** Lien propre à partager (sans paramètres de suivi). */
function canonicalUrl(kind: PlatformKind, u: URL, id: string): string {
  switch (kind) {
    case 'netflix': return `https://www.netflix.com/watch/${id}`;
    case 'youtube': return `https://www.youtube.com/watch?v=${id}`;
    case 'crunchyroll': return `${u.origin}${u.pathname}`;
    default: return `${u.origin}${u.pathname}`;
  }
}

/**
 * Prime Video : lien qui lance directement l'épisode (ou le film) `id`, sur le site de
 * `pageUrl` (primevideo.com, primevideo.com/region/eu, amazon.fr/gp/video…), pour que
 * chacun reste sur la version de Prime de son pays.
 */
export function primeEpisodeUrl(pageUrl: string, id: string): string | null {
  const u = toUrl(pageUrl);
  if (!u || !RULES.find((r) => r.kind === 'prime')!.host.test(u.hostname)) return null;
  const prefix = /^(.*?\/)detail\//.exec(u.pathname)?.[1]
    ?? (/^\/region\/[a-z]+\//.exec(u.pathname)?.[0])
    ?? (/(^|\.)amazon\./.test(u.hostname) ? '/gp/video/' : '/');
  return `${u.origin}${prefix}detail/${encodeURIComponent(id)}/?autoplay=1`;
}

export const sourceKey =(s: MediaSource | null | undefined): string | null => (s ? `${s.kind}:${s.id}` : null);
