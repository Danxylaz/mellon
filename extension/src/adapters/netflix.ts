/**
 * Netflix.
 *
 * Piège connu : modifier video.currentTime fait planter le lecteur Netflix (erreur
 * M7375). Il faut passer par l'API interne du lecteur, qui n'existe que dans le
 * « monde » JavaScript de la page. Or un script de contenu vit dans un monde isolé :
 * il voit le même DOM, mais pas les variables de la page (window.netflix).
 *
 * Solution : un second petit script, déclaré avec "world": "MAIN" dans le manifeste
 * (main-world/netflix.ts), tourne DANS la page. On lui parle par des événements DOM :
 *   document.dispatchEvent(new CustomEvent('mellon:netflix', { detail: '{"cmd":"seek","ms":…}' }))
 * Le détail est une chaîne JSON : seul type qui traverse sans souci la frontière entre
 * les deux mondes, y compris sous Firefox.
 *
 * La lecture du temps et les événements (play, pause, seeked…) restent sur la balise
 * <video> : ça, Netflix le supporte très bien.
 */
import { anyVisible, cleanTitle, mainVideo, PlatformPlayer, urlBased, type Adapter } from './base.ts';

function command(cmd: 'play' | 'pause' | 'seek', ms?: number): void {
  document.dispatchEvent(new CustomEvent('mellon:netflix', { detail: JSON.stringify({ cmd, ms }) }));
}

class NetflixPlayer extends PlatformPlayer {
  override play(): Promise<void> { command('play'); return Promise.resolve(); }
  override pause(): void { command('pause'); }
  override seek(seconds: number): void { command('seek', Math.max(0, Math.round(seconds * 1000))); }
}

// Offre avec publicités : indicateur « Publicité · 0:15 » dans le lecteur. Sélecteurs
// fragiles par nature (Netflix change son interface) : à ajuster si besoin.
const AD_SELECTORS = '[data-uia*="ads-info"], [data-uia*="ad-break"], [data-uia*="ad-countdown"], [class*="AdsInfo"]';

export const netflix: Adapter = {
  kind: 'netflix',
  name: 'Netflix',
  matches: (loc) => /(^|\.)netflix\.com$/.test(loc.hostname),
  detectVideo: () => mainVideo([...document.querySelectorAll<HTMLVideoElement>('.watch-video video, video')]),
  createPlayer: (video) => new NetflixPlayer(video, { isAd: () => anyVisible(AD_SELECTORS) }),
  ...urlBased('netflix'),
  source(url) {
    const base = urlBased('netflix').source(url, '');
    if (!base) return null;
    // Titre affiché dans le lecteur (« Série · S1:E3 Titre ») ; le titre de l'onglet est juste « Netflix ».
    const el = document.querySelector('[data-uia="video-title"]');
    const title = el ? [...el.childNodes].map((n) => n.textContent).join(' · ') : '';
    return { ...base, title: cleanTitle(title) };
  },
};
