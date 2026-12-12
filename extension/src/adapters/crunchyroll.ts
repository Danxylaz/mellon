/**
 * Crunchyroll.
 *
 * Le lecteur vit dans une iframe d'un autre domaine (static.crunchyroll.com), d'où
 * "all_frames": true dans le manifeste : le script de contenu tourne aussi dans
 * l'iframe, et c'est lui qui pilote la vidéo et affiche le panneau.
 * L'iframe ne voit pas l'URL de la page (/watch/<épisode>) : le service worker la
 * lui transmet (voir background.ts, tabs.onUpdated).
 */
import { isVisible, mainVideo, otherVideoPlaying, PlatformPlayer, urlBased, type Adapter } from './base.ts';

export const crunchyroll: Adapter = {
  kind: 'crunchyroll',
  name: 'Crunchyroll',
  matches: (loc) => /(^|\.)crunchyroll\.com$/.test(loc.hostname),
  detectVideo() {
    const main = document.querySelector<HTMLVideoElement>('video#player0');
    if (main && main.readyState >= 1 && isVisible(main)) return main;
    return mainVideo([...document.querySelectorAll<HTMLVideoElement>('video')], 60);
  },
  createPlayer: (video) => new PlatformPlayer(video, {
    // Les pubs (offre gratuite) passent dans un autre lecteur posé par-dessus.
    isAd: () => video.paused && otherVideoPlaying(video),
  }),
  ...urlBased('crunchyroll'),
};
