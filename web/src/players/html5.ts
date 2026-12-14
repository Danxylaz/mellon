/**
 * Lecteur pour une balise <video> standard. Sert pour les vidéos hébergées sur le
 * serveur, et de base à tous les adaptateurs de l'extension (Netflix, Prime…).
 */
import type { Player, PlayerEvent } from '../core/player.ts';

// HTMLMediaElement.readyState
const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

export class Html5Player implements Player {
  private cb: (e: PlayerEvent) => void = () => {};
  readonly video: HTMLVideoElement;
  protected readonly off: (() => void)[] = [];
  /** Pour les sous-classes (adaptateurs de l'extension) : signaler un événement. */
  protected emit(e: PlayerEvent): void { this.cb(e); }

  constructor(video: HTMLVideoElement) {
    this.video = video;
    const on = (type: string, fn: () => void) => {
      video.addEventListener(type, fn);
      this.off.push(() => video.removeEventListener(type, fn));
    };
    on('play', () => this.emit({ type: 'play' }));
    on('pause', () => this.emit({ type: 'pause' }));
    on('seeked', () => this.emit({ type: 'seeked' }));
    on('ratechange', () => this.emit({ type: 'ratechange' }));
    on('ended', () => this.emit({ type: 'ended' }));
    for (const t of ['waiting', 'playing', 'canplay', 'canplaythrough', 'stalled', 'seeking', 'progress']) {
      on(t, () => this.emit({ type: 'buffering' }));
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
  /**
   * A seek asked by the person: the <video> emits 'seeked' by itself, which the engine
   * sends. Only the site's control bar calls userSeek/isMuted/setMuted/getVolume/setVolume;
   * the extension's adapters must not (they inherit them, and Netflix crashes if
   * currentTime is written).
   */
  userSeek(seconds: number): void { this.video.currentTime = seconds; }
  isMuted(): boolean { return this.video.muted; }
  setMuted(muted: boolean): void { this.video.muted = muted; }
  /** Personal volume, 0–1. Never sent to the room. */
  getVolume(): number { return this.video.volume; }
  setVolume(volume: number): void { this.video.volume = volume; }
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
