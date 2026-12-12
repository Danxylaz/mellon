/**
 * Exécuté DANS la page Netflix ("world": "MAIN"), pour accéder à son API interne.
 * Reçoit les ordres du script de contenu (adapters/netflix.ts) par événement DOM.
 *
 * Ce script ne lit ni n'envoie aucune donnée : il ne fait que play/pause/seek.
 */
interface NetflixVideoPlayer {
  play(): void;
  pause(): void;
  seek(ms: number): void;
}

declare global {
  interface Window {
    netflix?: {
      appContext?: {
        state?: {
          playerApp?: {
            getAPI?(): {
              videoPlayer?: {
                getAllPlayerSessionIds(): string[];
                getVideoPlayerBySessionId(id: string): NetflixVideoPlayer | undefined;
              };
            };
          };
        };
      };
    };
  }
}

function currentPlayer(): NetflixVideoPlayer | null {
  const vp = window.netflix?.appContext?.state?.playerApp?.getAPI?.().videoPlayer;
  if (!vp) return null;
  const ids = vp.getAllPlayerSessionIds();
  // La session de lecture principale s'appelle « watch-… » ; les autres sont des aperçus.
  const id = ids.find((s) => s.startsWith('watch')) ?? ids[ids.length - 1];
  return id ? vp.getVideoPlayerBySessionId(id) ?? null : null;
}

document.addEventListener('mellon:netflix', (e) => {
  let msg: { cmd?: string; ms?: number };
  try { msg = JSON.parse(String((e as CustomEvent).detail)); } catch { return; }
  const player = currentPlayer();
  const video = document.querySelector('video');
  try {
    if (msg.cmd === 'seek' && typeof msg.ms === 'number' && Number.isFinite(msg.ms)) player?.seek(msg.ms);
    else if (msg.cmd === 'play') player ? player.play() : void video?.play();
    else if (msg.cmd === 'pause') player ? player.pause() : video?.pause();
  } catch (err) {
    console.warn('[Mellon] commande Netflix impossible', err);
  }
});

export {};
