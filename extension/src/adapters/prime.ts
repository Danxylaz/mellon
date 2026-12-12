/**
 * Prime Video (primevideo.com et amazon.xx/gp/video/…).
 *
 * La page contient souvent plusieurs <video> (aperçus, bandes-annonces) : on prend
 * celle du lecteur plein écran. Le lecteur s'ouvre par-dessus la page de détail,
 * donc l'URL donne la série/le film, pas toujours l'épisode précis.
 */
import { anyVisible, cleanTitle, mainVideo, PlatformPlayer, urlBased, type Adapter } from './base.ts';

const AD_SELECTORS = [
  '.atvwebplayersdk-ad-timer-text',
  '.atvwebplayersdk-adtimeindicator-text',
  '[class*="atvwebplayersdk-ad-timer"]',
  '[class*="adtimeindicator"]',
].join(', ');

const text = (sel: string) => document.querySelector(sel)?.textContent?.trim() ?? '';

export const prime: Adapter = {
  kind: 'prime',
  name: 'Prime Video',
  matches: (loc) => /(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/.test(loc.hostname),
  detectVideo: () => mainVideo([...document.querySelectorAll<HTMLVideoElement>('.webPlayerSDKContainer video, .rendererContainer video, video')], 60),
  createPlayer: (video) => new PlatformPlayer(video, { isAd: () => anyVisible(AD_SELECTORS) }),
  ...urlBased('prime'),
  source(url, tabTitle) {
    const base = urlBased('prime').source(url, tabTitle);
    if (!base) return null;
    const title = [text('.atvwebplayersdk-title-text'), text('.atvwebplayersdk-subtitle-text')].filter(Boolean).join(' · ');
    return { ...base, title: cleanTitle(title) ?? base.title };
  },
};
