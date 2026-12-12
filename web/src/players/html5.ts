/**
 * Lecteur pour une balise <video> standard. Sert pour les vidéos hébergées sur le
 * serveur, et servira de base à l'adaptateur générique de l'extension (étape 5).
 */
import type { Player, PlayerEvent } from '../core/player.ts';

// HTMLMediaElement.readyState
const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

export class Html5Player implements Player {
  private cb: (e: PlayerEvent) => void = () => {};
  private readonly video: HTMLVideoElement;
  private readonly off: (() => void)[] = [];

  constructor(video: HTMLVideoElement) {
    this.video = video;
    const on = (type: string, fn: () => void) => {
      video.addEventListener(type, fn);
      this.off.push(() => video.removeEventListener(type, fn));
    };
    on('play', () => this.cb({ type: 'play' }));
    on('pause', () => this.cb({ type: 'pause' }));
    on('seeked', () => this.cb({ type: 'seeked' }));
    on('ratechange', () => this.cb({ type: 'ratechange' }));
    on('ended', () => this.cb({ type: 'ended' }));
    for (const t of ['waiting', 'playing', 'canplay', 'canplaythrough', 'stalled', 'seeking', 'progress']) {
      on(t, () => this.cb({ type: 'buffering' }));
    }
  }

  /** Attend que les métadonnées (durée…) soient chargées. */
  static async create(video: HTMLVideoElement): Promise<Html5Player> {
    if (video.readyState < 1) {
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('loadedmetadata', () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error('Impossible de lire cette vidéo (format non pris en charge ?).')), { once: true });
      });
    }
    return new Html5Player(video);
  }

  // play() renvoie une promesse rejetée si le navigateur bloque la lecture automatique.
  play(): Promise<void> { return this.video.play(); }
  pause(): void { this.video.pause(); }
  seek(seconds: number): void { this.video.currentTime = seconds; }
  getTime(): number { return this.video.currentTime; }
  getRate(): number { return this.video.playbackRate; }
  setRate(rate: number): void { this.video.playbackRate = rate; }
  isPaused(): boolean { return this.video.paused; }
  isBuffering(): boolean {
    const v = this.video;
    if (v.ended) return false;
    // En lecture : il faut de quoi avancer. En pause : il suffit d'avoir l'image courante.
    return v.seeking || v.readyState < (v.paused ? HAVE_CURRENT_DATA : HAVE_FUTURE_DATA);
  }
  bufferedAhead(): number {
    const { buffered, currentTime } = this.video;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime + 0.1 && buffered.end(i) >= currentTime) return buffered.end(i) - currentTime;
    }
    return 0;
  }
  getDuration(): number { return this.video.duration; }
  onEvent(cb: (e: PlayerEvent) => void): void { this.cb = cb; }
  destroy(): void { for (const f of this.off) f(); }
}
