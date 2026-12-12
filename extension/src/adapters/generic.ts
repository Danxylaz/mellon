/**
 * Adaptateur générique : n'importe quel site avec une balise <video> standard.
 * Il n'est pas chargé partout : le popup l'injecte à la demande dans l'onglet
 * (permission activeTab), pour ne pas lire toutes les pages que tu visites.
 *
 * Contenu identifié par l'adresse de la page (sans le #fragment).
 */
import { cleanTitle, deepQueryAll, mainVideo, otherVideoPlaying, PlatformPlayer, urlBased, type Adapter } from './base.ts';

export const generic: Adapter = {
  kind: 'generic',
  name: 'Vidéo de la page',
  matches: () => true,
  detectVideo: () => mainVideo(deepQueryAll<HTMLVideoElement>('video'), 30),
  createPlayer: (video) => new PlatformPlayer(video, { isAd: () => video.paused && otherVideoPlaying(video) }),
  ...urlBased('generic'),
  source(url, tabTitle) {
    const base = urlBased('generic').source(url, tabTitle);
    return base && { ...base, title: cleanTitle(tabTitle) ?? base.title };
  },
};
