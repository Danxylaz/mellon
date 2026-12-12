import type { PlaybackState } from './protocol.ts';

/**
 * Position attendue (s) à l'instant `serverNow` (ms, horloge serveur).
 * C'est ce calcul qui compense la latence : un message reçu 200 ms en retard
 * donne une position 0,2 s plus loin.
 */
export function expectedPosition(p: PlaybackState, serverNow: number): number {
  if (!p.playing) return p.position;
  const elapsed = Math.max(0, serverNow - p.updatedAt) / 1000;
  return p.position + elapsed * p.rate;
}
