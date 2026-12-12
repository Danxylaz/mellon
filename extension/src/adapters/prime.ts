/**
 * Prime Video (primevideo.com et amazon.xx/gp/video/…).
 *
 * Particularité : le lecteur s'ouvre PAR-DESSUS la page de la série, et l'URL ne change
 * pas d'un épisode à l'autre (/detail/<série>). L'URL seule ne suffit donc pas à savoir
 * ce que l'on regarde : on lit aussi l'épisode affiché par le lecteur
 * (« Saison 1, ép. 11 » / « Season 1, Ep. 11 »). On n'en garde que les nombres, pour que
 * deux amis dont Prime est dans des langues différentes obtiennent le même identifiant :
 *   prime:<série>:s1e11
 *
 * La page contient aussi des <video> d'aperçu (bande-annonce en fond de la page de la
 * série) : on ne prend que celle du lecteur.
 */
import { contentIdFromUrl } from '../../../shared/platforms.ts';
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
    const series = contentIdFromUrl('prime', url);
    const ep = currentEpisode();
    return series && ep ? `${series}:${ep}` : series;
  },
  source(url, tabTitle) {
    const s = base.source(url, tabTitle);
    if (!s) return null;
    const ep = currentEpisode();
    // Titre de l'onglet : « Prime Video: La Série » → « La Série ».
    const show = cleanTitle(tabTitle.replace(/^(amazon\.[a-z.]+|prime video)\s*[:|-]\s*/i, ''));
    const line = readableTitle();
    const title = line.includes(' · ') ? line : [show, line].filter(Boolean).join(' · ');
    return { ...s, id: ep ? `${s.id}:${ep}` : s.id, title: cleanTitle(title) ?? s.title };
  },
};
