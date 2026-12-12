/**
 * Disney+. La balise <video> est rangée dans des composants web (shadow DOM), d'où la
 * recherche « profonde ». Le pilotage par la balise <video> standard fonctionne.
 */
import { deepQueryAll, isVisible, mainVideo, PlatformPlayer, urlBased, type Adapter } from './base.ts';

const AD_SELECTORS = '[data-testid*="ad-badge" i], [class*="ad-badge"], [class*="adBadge"], [data-testid*="ad-countdown" i]';

export const disney: Adapter = {
  kind: 'disney',
  name: 'Disney+',
  matches: (loc) => /(^|\.)disneyplus\.com$/.test(loc.hostname),
  detectVideo: () => mainVideo(deepQueryAll<HTMLVideoElement>('video')),
  createPlayer: (video) => new PlatformPlayer(video, { isAd: () => deepQueryAll(AD_SELECTORS).some(isVisible) }),
  ...urlBased('disney'),
};
