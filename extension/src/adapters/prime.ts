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

function fromPlayerText(): string | null {
  const m = EP_RE.exec(playerText());
  return m ? `s${Number(m[1])}e${Number(m[2])}` : null;
}

/**
 * Le lecteur Prime retire ses textes de la page quand les commandes se masquent. On garde
 * donc le dernier épisode lu tant que la vidéo (sa source) et l'URL n'ont pas changé ;
 * sinon l'identifiant clignoterait entre « série » et « série + épisode ».
 */
let sticky: { key: string; ep: string } | null = null;

function currentEpisode(): string | null {
  const key = `${location.pathname}|${prime.detectVideo()?.currentSrc ?? ''}`;
  const ep = episodeTag(text('.atvwebplayersdk-subtitle-text')) ?? fromPlayerText();
  if (ep) {
    sticky = { key, ep };
    return ep;
  }
  return sticky?.key === key ? sticky.ep : null;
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
    const id = playingTitleId();
    if (id) return `prime:${id}`;
    const page = contentIdFromUrl('prime', url);
    const ep = currentEpisode();
    return page && ep ? `${page}:${ep}` : page;
  },
  source(url, tabTitle) {
    const page = base.source(url, tabTitle);
    const id = playingTitleId();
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
    // Ancienne forme « <page>:s1e11 » : pas d'identifiant d'épisode, rien à ouvrir.
    if (source.kind !== 'prime' || source.id.includes(':')) return;
    const url = primeEpisodeUrl(location.href, source.id);
    if (url) location.assign(url);
  },
};
