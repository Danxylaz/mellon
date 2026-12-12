/**
 * Interface commune à tous les lecteurs : YouTube, <video> du site, et (à l'étape 4)
 * chaque adaptateur de l'extension (Netflix, Prime…). Le moteur de synchronisation
 * ne connaît que cette interface.
 */

export type PlayerEvent =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seeked' }
  | { type: 'ratechange' }
  | { type: 'ended' }
  /** Le lecteur change d'état de chargement : le moteur relit isBuffering(). */
  | { type: 'buffering' }
  | { type: 'ad'; active: boolean };

export interface Player {
  play(): void | Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  getTime(): number;
  getRate(): number;
  setRate?(rate: number): void;
  isPaused(): boolean;
  /** Le lecteur attend des données (il ne peut pas avancer). */
  isBuffering(): boolean;
  /** Secondes déjà chargées devant la position actuelle (si le lecteur le sait). */
  bufferedAhead?(): number;
  /** Durée totale (s), ou NaN si inconnue. */
  getDuration(): number;
  onEvent(cb: (e: PlayerEvent) => void): void;
  destroy(): void;
}
