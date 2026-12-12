/**
 * Prime Video (primevideo.com et amazon.xx/gp/video/…).
 *
 * Particularité : le lecteur s'ouvre PAR-DESSUS la page de la saison, et l'URL ne change
 * pas d'un épisode à l'autre (/detail/<saison>). Pour savoir ce que l'on regarde :
 *
 *  1. (principal) l'identifiant de l'épisode que le lecteur demande au serveur
 *     (titleId de GetVodPlaybackResources), relevé par main-world/prime.ts :
 *       prime:<id de l'épisode>
 *     Exact, immédiat, indépendant de la langue et de la page d'où l'épisode a été lancé
 *     (« épisode suivant » depuis la saison 1 jusqu'en saison 2 : même id que si on
 *     l'avait lancé depuis la page de la saison 2). Il sert aussi à y envoyer les invités.
 *  2. (plan B, si l'interception ne voit rien) l'épisode affiché par le lecteur
 *     (« Saison 1, ép. 11 » / « Season 1, Ep. 11 »), réduit à ses nombres :
 *       prime:<page>:s1e11
 *
 * La page contient aussi des <video> d'aperçu (bande-annonce en fond de la page de la
 * série) : on ne prend que celle du lecteur.
 */
import { contentIdFromUrl, primeEpisodeUrl } from '../../../shared/platforms.ts';
import { anyVisible, cleanTitle, mainVideo, PlatformPlayer, urlBased, type Adapter } from './base.ts';

const AD_SELECTORS = [
  '.atvwebplayersdk-ad-timer-text',
  '.atvwebplayersdk-adtimeindicator-text',
  '[class*="atvwebplayersdk-ad-timer"]',
  '[class*="adtimeindicator"]',
].join(', ');

const PLAYER = '.webPlayerSDKContainer, .webPlayerUIContainer, [id^="dv-web-player"]';

const text = (sel: string) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** « Saison 1, ép. 11 Le retour » → « s1e11 » ; un film (pas de sous-titre) → null. */
export function episodeTag(subtitle: string): string | null {
  // On ne regarde que le début (« Saison 1, ép. 11 »), pas les chiffres du titre de l'épisode.
  const m = /^\D{0,20}(\d{1,3})\D{1,12}?(\d{1,4})\b/.exec(subtitle);
  if (m) return `s${Number(m[1])}e${Number(m[2])}`;
  const single = /^\D{0,20}(\d{1,4})\b/.exec(subtitle);
  return single ? `e${Number(single[1])}` : null;
}

/**
 * Plan B : Prime renomme ses classes (noms aléatoires du type « f1g7im4y »). On cherche
 * alors « Saison 1, ép. 11 » / « Season 1 Ep. 11 » / « S1:E11 »… dans tout le texte du
 * lecteur (#dv-web-player). Le premier trouvé est celui du titre affiché, placé avant
 * la carte « épisode suivant » dans la page.
 */
const EP_RE = /(?:(?:saison|season|staffel|temporada|stagione|seizoen|sezon)\s*\.?\s*|(?<![\p{L}\d])s)(\d{1,3})\s*[,.:\-–—]?\s*(?:(?:épisode|ép|episode|ep|folge|episodio|aflevering|afl|odcinek)\s*\.?\s*|[eé])(\d{1,4})(?!\d)/iu;

const NEXT_RE = /épisode suivant|prochain épisode|next episode|up next|nächste folge|siguiente episodio|próximo episodio|prossimo episodio|volgende aflevering/i;

/** Texte du lecteur, morceau par morceau (textContent collerait « La Série » et « Saison 1 »). */
function playerText(): string {
  const root = document.querySelector(PLAYER);
  if (!root) return '';
  const parts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n && parts.length < 400; n = walker.nextNode()) {
    const t = n.textContent?.trim();
    if (!t) continue;
    // Carte « Épisode suivant » : ce qui suit parle du PROCHAIN épisode, on s'arrête là.
    if (NEXT_RE.test(t)) break;
    parts.push(t);
  }
  return parts.join(' | ');
}

interface PlayerEpisode { season: number; episode: number; title: string }

/** Épisode affiché par le lecteur : numéros, et titre de l'épisode s'il est écrit juste après. */
function playerEpisode(): PlayerEpisode | null {
  // Classe connue (ancienne interface) : « Saison 1, ép. 11 Le retour ».
  const sub = text('.atvwebplayersdk-subtitle-text');
  const tag = sub ? /^\D{0,20}(\d{1,3})\D{1,12}?(\d{1,4})\b\s*[-–:.]?\s*(.*)$/.exec(sub) : null;
  if (tag) return { season: Number(tag[1]), episode: Number(tag[2]), title: tag[3] ?? '' };
  // Sinon, dans le texte du lecteur : « … | Saison 1, ép. 11 | Le retour | … » ou « Saison 1, ép. 11 Le retour ».
  const all = playerText();
  const m = EP_RE.exec(all);
  if (!m) return null;
  const after = all.slice(m.index + m[0].length);
  const sameChunk = after.split(' | ')[0]!.replace(/^\s*[-–:.]\s*/, '').trim();
  const nextChunk = after.startsWith(' | ') ? after.slice(3).split(' | ')[0]!.trim() : '';
  return { season: Number(m[1]), episode: Number(m[2]), title: sameChunk || nextChunk };
}

function fromPlayerText(): string | null {
  const m = EP_RE.exec(playerText());
  return m ? `s${Number(m[1])}e${Number(m[2])}` : null;
}

// ------------------------------------------------------------------ liste des épisodes de la page

/**
 * Sous le lecteur, la page de la saison reste chargée, avec sa liste d'épisodes :
 *   <li id="av-ep-episode-10" data-testid="episode-list-item">
 *     <h3>11. Le retour</h3> … <input id="selector-amzn1.dv.gti.…">
 * Cet identifiant « amzn1.dv.gti… » est celui que le lecteur demande pour lancer
 * l'épisode (vérifié sur une vraie page) : on peut donc traduire « Saison 1, ép. 11 » en
 * identifiant exact — le même que celui de l'interception — sans dépendre d'elle.
 */
interface ListedEpisode { num: number; title: string; gti: string }

const GTI_RE = /amzn1\.dv\.gti\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function episodeList(): ListedEpisode[] {
  const out: ListedEpisode[] = [];
  for (const li of document.querySelectorAll<HTMLElement>('li[data-testid="episode-list-item"], li[id^="av-ep-episode-"]')) {
    const ids = [...li.querySelectorAll('[id*="amzn1.dv.gti."]')].map((e) => e.id).join(' ');
    const gti = GTI_RE.exec(ids)?.[0] ?? GTI_RE.exec(li.innerHTML)?.[0];
    if (!gti) continue;
    const head = (li.querySelector('h3')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const m = /^(\d{1,4})\s*[.\-–:]\s*(.*)$/.exec(head);
    const idx = /av-ep-episode-(\d+)/.exec(li.id);
    const num = m ? Number(m[1]) : idx ? Number(idx[1]) + 1 : NaN;
    if (Number.isFinite(num)) out.push({ num, title: m ? m[2]! : head, gti });
  }
  return out;
}

/** Numéro de la saison affichée par la page (état JSON de la page), mis en cache par URL. */
let seasonCache: { path: string; season: number | null } | null = null;
function pageSeason(): number | null {
  if (seasonCache?.path === location.pathname) return seasonCache.season;
  let season: number | null = null;
  for (const sc of document.querySelectorAll('script')) {
    const m = /"seasonNumber":(\d{1,3})/.exec(sc.textContent ?? '');
    if (m) { season = Number(m[1]); break; }
  }
  seasonCache = { path: location.pathname, season };
  return season;
}

const norm = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * L'épisode `ep` de la saison `season` est-il dans la liste de cette page ? On vérifie que
 * c'est bien le même : par son titre si le lecteur l'affiche, sinon par le numéro de
 * saison de la page (après « épisode suivant », on peut être en saison 2 sur la page de
 * la saison 1 : l'épisode 1 de la liste ne serait alors pas le bon).
 */
function findInList(season: number, ep: number, title: string): string | null {
  const candidates = episodeList().filter((x) => x.num === ep);
  if (!candidates.length) return null;
  const t = norm(title);
  if (t) {
    const hit = candidates.find((c) => { const ct = norm(c.title); return !!ct && (ct === t || t.startsWith(ct) || ct.startsWith(t)); });
    if (hit) return hit.gti;
    if (candidates.some((c) => norm(c.title))) return null; // titres différents : autre saison
  }
  const ps = pageSeason();
  return candidates.length === 1 && (ps === null ? season === 1 : ps === season) ? candidates[0]!.gti : null;
}

/**
 * Le lecteur Prime retire ses textes de la page quand les commandes se masquent. On garde
 * donc le dernier épisode lu tant que la vidéo (sa source) et l'URL n'ont pas changé ;
 * sinon l'identifiant clignoterait entre « série » et « série + épisode ».
 */
let sticky: { key: string; ep: string; gti: string | null } | null = null;

function stickyEpisode(): { ep: string; gti: string | null } | null {
  const key = `${location.pathname}|${prime.detectVideo()?.currentSrc ?? ''}`;
  const ep = episodeTag(text('.atvwebplayersdk-subtitle-text')) ?? fromPlayerText();
  if (ep) {
    const pe = playerEpisode();
    // On garde l'identifiant déjà trouvé si l'épisode n'a pas changé (le titre peut manquer un instant).
    const gti = (pe ? findInList(pe.season, pe.episode, pe.title) : null) ?? (sticky?.key === key && sticky.ep === ep ? sticky.gti : null);
    sticky = { key, ep, gti };
    return sticky;
  }
  return sticky?.key === key ? sticky : null;
}

function currentEpisode(): string | null {
  return stickyEpisode()?.ep ?? null;
}

/** Identifiant exact de l'épisode : requête de lecture interceptée, sinon liste de la page. */
function episodeId(): string | null {
  return playingTitleId() ?? stickyEpisode()?.gti ?? null;
}

/** Ligne de titre lisible (« La Série · Saison 1, ép. 11 ») : classes connues, sinon le texte trouvé. */
function readableTitle(): string {
  const known = [text('.atvwebplayersdk-title-text'), text('.atvwebplayersdk-subtitle-text')].filter(Boolean).join(' · ');
  if (known) return known;
  const m = EP_RE.exec(playerText());
  return m ? m[0] : '';
}

/**
 * Épisode réellement lancé, d'après la dernière requête de lecture (main-world/prime.ts).
 *
 * Le lecteur peut demander l'épisode SUIVANT un peu avant la fin de celui en cours (pour
 * l'enchaîner sans attente). Une nouvelle requête reste donc « en attente » et n'est
 * adoptée que quand la vidéo change vraiment : autre source, autre durée, ou autre
 * épisode affiché. Sans vidéo pendant 5 s (lecteur fermé), on oublie l'épisode.
 */
const played = { seq: '', pending: null as string | null, current: null as string | null, sig: '', lostAt: 0 };

function playingTitleId(): string | null {
  const data = document.documentElement.dataset;
  if (data.mellonPrimeSeq && data.mellonPrimeSeq !== played.seq) {
    played.seq = data.mellonPrimeSeq;
    played.pending = data.mellonPrimeTitle ?? null;
  }
  const video = prime.detectVideo();
  if (!video) {
    played.lostAt ||= Date.now();
    if (Date.now() - played.lostAt > 5000) { played.current = null; played.sig = ''; }
    return played.current;
  }
  played.lostAt = 0;
  const sig = `${video.currentSrc}|${Math.round(video.duration)}|${currentEpisode() ?? ''}`;
  if (played.pending && (!played.current || sig !== played.sig)) {
    played.current = played.pending;
    played.pending = null;
  }
  played.sig = sig;
  return played.current;
}

const base = urlBased('prime');

export const prime: Adapter & { detectVideo(): HTMLVideoElement | null } = {
  kind: 'prime',
  name: 'Prime Video',
  matches: (loc) => /(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/.test(loc.hostname),
  detectVideo() {
    const inPlayer = [...document.querySelectorAll<HTMLElement>(PLAYER)].flatMap((p) => [...p.querySelectorAll('video')]);
    if (inPlayer.length) return mainVideo(inPlayer);
    // Structure inconnue (Prime a changé son interface ?) : seulement une vidéo longue,
    // pour ne jamais confondre avec une bande-annonce.
    return mainVideo([...document.querySelectorAll('video')], 600);
  },
  createPlayer: (video) => new PlatformPlayer(video, { isAd: () => anyVisible(AD_SELECTORS) }),
  contentId(url) {
    const id = episodeId();
    if (id) return `prime:${id}`;
    const page = contentIdFromUrl('prime', url);
    const ep = currentEpisode();
    return page && ep ? `${page}:${ep}` : page;
  },
  source(url, tabTitle) {
    const page = base.source(url, tabTitle);
    const id = episodeId();
    if (!page && !id) return null;
    // Titre de l'onglet : « Prime Video: La Série » → « La Série ».
    const show = cleanTitle(tabTitle.replace(/^(amazon\.[a-z.]+|prime video)\s*[:|-]\s*/i, ''));
    const line = readableTitle();
    const title = cleanTitle(line.includes(' · ') ? line : [show, line].filter(Boolean).join(' · ')) ?? page?.title;
    if (id) return { kind: 'prime', id, url: primeEpisodeUrl(url, id) ?? undefined, title };
    const ep = currentEpisode();
    return { ...page!, id: ep ? `${page!.id}:${ep}` : page!.id, title };
  },
  goTo(source) {
    if (source.kind !== 'prime') return;
    let id: string | null = source.id;
    // Forme « <page>:s1e11 » (l'hôte n'avait pas d'identifiant exact) : si je suis sur
    // cette même page, la liste des épisodes donne le lien.
    const plan = /^(.+):s(\d+)e(\d+)$/.exec(source.id);
    if (plan) {
      const here = contentIdFromUrl('prime', location.href);
      id = here === `prime:${plan[1]}` ? findInList(Number(plan[2]), Number(plan[3]), '') : null;
    }
    const url = id ? primeEpisodeUrl(location.href, id) : null;
    if (url) location.assign(url);
  },
};
