/**
 * A fake YouTube IFrame API for the end-to-end tests.
 *
 * YouTube refuses automated browsers on datacenter IPs (error 150), and a real video would
 * make every screenshot different. `installFakeYouTube` answers
 * https://www.youtube.com/iframe_api with `fakeYouTubeApi` below: a player with the same
 * methods and events as the real one (see YTPlayer in web/src/players/youtube.ts), drawn as
 * a still placeholder. Time advances with the clock while it plays, like a real video, so
 * the sync engine and the control bar behave as they would in production.
 *
 * Every other request to another origin is aborted: the tests never depend on the network.
 */
import type { Page } from '@playwright/test';

/** Runs in the page (serialized with toString): no imports, no closures. */
function fakeYouTubeApi(): void {
  const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  const DURATION = 600;
  /** Same as EMBED_REFUSED_ID below (this function runs in the page: no closures). */
  const REFUSED_ID = 'NoEmbed150x';

  type Events = {
    onReady?: () => void;
    onStateChange?: (e: { data: number }) => void;
    onPlaybackRateChange?: () => void;
    onError?: (e: { data: number }) => void;
  };

  class FakePlayer {
    private state = S.UNSTARTED;
    private base = 0; // position at `since`
    private since = performance.now();
    private rate = 1;
    private muted = false;
    private volume = 100;
    private readonly events: Events;
    private readonly screen: HTMLElement;

    constructor(el: HTMLElement, opts: { videoId?: string; events?: Events }) {
      this.events = opts.events ?? {};
      // The real API replaces `el` with an iframe; a plain block is enough here. Inline
      // styles through the CSSOM are allowed by the page's CSP (no <style> element).
      const screen = (this.screen = document.createElement('div'));
      screen.dataset.testid = 'fake-youtube';
      screen.dataset.videoId = opts.videoId ?? '';
      screen.dataset.volume = '100'; // read by the tests (volume.spec.ts)
      Object.assign(screen.style, {
        width: '100%',
        height: '100%',
        display: 'grid',
        placeItems: 'center',
        background: 'linear-gradient(135deg, #1c3b52, #3a2a4d)',
        color: '#e6eee9',
        font: '600 16px system-ui, sans-serif',
      });
      screen.textContent = 'Lecteur YouTube factice';
      el.replaceWith(screen);
      // REFUSED_ID: a video that refuses the embedded player, like YouTube's error 150.
      if (opts.videoId === REFUSED_ID) {
        setTimeout(() => this.events.onError?.({ data: 150 }), 0);
        return;
      }
      setTimeout(() => {
        this.setState(S.CUED);
        this.events.onReady?.();
      }, 0);
    }

    private now(): number {
      if (this.state !== S.PLAYING) return this.base;
      return Math.min(DURATION, this.base + ((performance.now() - this.since) / 1000) * this.rate);
    }

    private setState(s: number): void {
      this.base = this.now();
      this.since = performance.now();
      this.state = s;
      this.events.onStateChange?.({ data: s });
    }

    playVideo(): void {
      if (this.state === S.PLAYING) return;
      // Like YouTube: a short buffering step before playing.
      this.setState(S.BUFFERING);
      setTimeout(() => this.state === S.BUFFERING && this.setState(S.PLAYING), 50);
    }
    pauseVideo(): void {
      if (this.state !== S.PAUSED) this.setState(S.PAUSED);
    }
    seekTo(seconds: number): void {
      this.base = Math.max(0, Math.min(DURATION, seconds));
      this.since = performance.now();
    }
    getCurrentTime(): number { return this.now(); }
    getDuration(): number { return DURATION; }
    getPlayerState(): number { return this.state; }
    getPlaybackRate(): number { return this.rate; }
    setPlaybackRate(rate: number): void {
      this.base = this.now();
      this.since = performance.now();
      this.rate = rate;
      this.events.onPlaybackRateChange?.();
    }
    getVideoLoadedFraction(): number { return 1; }
    getVideoData(): { title: string } { return { title: 'Vidéo de test' }; }
    isMuted(): boolean { return this.muted; }
    getVolume(): number { return this.volume; }
    setVolume(volume: number): void {
      this.volume = Math.max(0, Math.min(100, Math.round(volume)));
      this.screen.dataset.volume = String(this.volume);
    }
    mute(): void { this.muted = true; }
    unMute(): void { this.muted = false; }
    destroy(): void {}
  }

  const w = window as unknown as { YT: unknown; onYouTubeIframeAPIReady?: () => void };
  w.YT = { Player: FakePlayer, PlayerState: S };
  w.onYouTubeIframeAPIReady?.();
}

/** The fake API as a script, for https://www.youtube.com/iframe_api. */
export const fakeYouTubeScript = (): string => `(${fakeYouTubeApi.toString()})();`;

/** A video id the fake player refuses with error 150 (embedding disabled, age restriction…). */
export const EMBED_REFUSED_ID = 'NoEmbed150x';

export async function installFakeYouTube(page: Page): Promise<void> {
  // The test server is on localhost (playwright.config.ts).
  await page.route(
    (url) => url.hostname !== 'localhost',
    (route) => {
      if (route.request().url().startsWith('https://www.youtube.com/iframe_api')) {
        return route.fulfill({ contentType: 'text/javascript', body: fakeYouTubeScript() });
      }
      return route.abort();
    },
  );
}
