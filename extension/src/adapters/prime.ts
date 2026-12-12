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

function currentEpisode(): string | null {
  return episodeTag(text('.atvwebplayersdk-subtitle-text'));
}

const base = urlBased('prime');

export const prime: Adapter = {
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
    const title = [text('.atvwebplayersdk-title-text'), text('.atvwebplayersdk-subtitle-text')].filter(Boolean).join(' · ');
    return { ...s, id: ep ? `${s.id}:${ep}` : s.id, title: cleanTitle(title) ?? s.title };
  },
};
