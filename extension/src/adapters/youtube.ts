/**
 * YouTube (www.youtube.com), pour qui veut regarder sur le site de YouTube plutôt que dans
 * le lecteur intégré du salon : vidéo qui refuse l'intégration, restriction d'âge (il faut
 * être connecté), ou simple préférence. Le lecteur du salon reste le choix par défaut.
 *
 * Ce qui vient de l'adaptateur générique : la balise <video> pilotée telle quelle
 * (PlatformPlayer ; YouTube accepte très bien video.currentTime, contrairement à Netflix)
 * et le suivi de l'URL chaque seconde (content.ts), qui suffit pour ce site en SPA :
 * une nouvelle vidéo = une nouvelle URL, même sans rechargement. YouTube garde la même
 * balise <video> d'une vidéo à l'autre ; c'est le changement d'identifiant qui compte.
 *
 * Ce qui est propre à YouTube :
 *  - identifiant = l'ID de la vidéo (`youtube:ID`, règle dans shared/platforms.ts), comme
 *    le lecteur du salon : un salon créé avec youtu.be/ID, watch?v=ID&t=42 ou
 *    watch?v=ID&list=… tombe sur le même contenu. Seules les pages /watch comptent (pas
 *    les Shorts, ni l'accueil) ;
 *  - la vidéo principale est celle de #movie_player, jamais les aperçus au survol ;
 *  - les pubs passent dans la MÊME balise <video> : on les repère à la classe
 *    « ad-showing » du lecteur (le salon se met alors en attente, comme pour Netflix).
 *
 * Contrairement aux autres plateformes, l'onglet ne rejoint jamais un salon tout seul et
 * le panneau d'accueil reste réduit (voir content.ts) : on regarde souvent YouTube seul.
 */
import { cleanTitle, PlatformPlayer, urlBased, type Adapter } from './base.ts';

/** Pub en cours : YouTube ajoute ces classes au lecteur pendant toute la pub. */
const AD_SELECTOR = '#movie_player.ad-showing, #movie_player.ad-interrupting';

export const youtube: Adapter = {
  kind: 'youtube',
  name: 'YouTube',
  matches: (loc) => /^(www\.|m\.)?youtube\.com$/.test(loc.hostname),
  detectVideo() {
    if (location.pathname !== '/watch') return null;
    const v = document.querySelector<HTMLVideoElement>('#movie_player video');
    return v && v.isConnected && v.readyState >= 1 ? v : null;
  },
  createPlayer: (video) => new PlatformPlayer(video, { isAd: () => !!document.querySelector(AD_SELECTOR) }),
  // Règle d'adresse commune (shared/platforms.ts) : watch?v=ID → youtube:ID.
  ...urlBased('youtube'),
  source(url, tabTitle) {
    // « (3) Titre - YouTube » : sans le compteur de notifications ni le nom du site.
    return urlBased('youtube').source(url, tabTitle.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*-\s*YouTube$/, ''));
  },
};
