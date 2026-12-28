/**
 * Lecteur YouTube via l'API IFrame officielle (https://developers.google.com/youtube/iframe_api_reference).
 *
 * Particularités de YouTube dont il faut tenir compte :
 *  - il n'y a pas d'événement « seeked » : on détecte les sauts en surveillant le temps
 *    toutes les 250 ms (si le temps avance beaucoup plus ou moins que prévu, c'est un saut) ;
 *  - l'état « en pause » n'existe pas en tant que tel : il faut le déduire de l'état du lecteur.
 */
import type { Player, PlayerEvent } from '../core/player.ts';

// Déclarations minimales de l'API (pour ne pas dépendre d'un paquet de types).
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getPlaybackRate(): number;
  setPlaybackRate(rate: number): void;
  getVideoLoadedFraction(): number;
  getVideoData?(): { title?: string };
  isMuted(): boolean;
  getVolume(): number;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  destroy(): void;
}
interface YTNamespace {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer;
}
declare global {
  interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void }
}

const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

const ERRORS: Record<number, string> = {
  2: 'Lien YouTube invalide.',
  5: 'Cette vidéo ne peut pas être lue dans le navigateur.',
  100: 'Vidéo introuvable ou privée.',
  // 101/150 : intégration désactivée par le propriétaire… mais YouTube renvoie aussi ce code
  // quand il soupçonne un robot (navigateur automatisé, IP de datacenter).
  101: "YouTube refuse la lecture de cette vidéo hors de youtube.com (intégration désactivée, ou restriction de YouTube).",
  150: "YouTube refuse la lecture de cette vidéo hors de youtube.com (intégration désactivée, ou restriction de YouTube).",
  152: 'Cette vidéo n’est pas disponible dans le lecteur intégré.',
  153: 'YouTube a refusé la configuration du lecteur (en-tête Referer manquant ?).',
};

/**
 * Codes for « the embedded player may not play this video »: embedding disabled by the
 * owner, an age restriction (YouTube wants a signed-in viewer), or YouTube's own refusal.
 * The room then offers to watch it on youtube.com with the extension.
 */
const EMBED_REFUSED = new Set([101, 150, 152]);

/** An error of the YouTube player, with YouTube's code. */
export class YouTubeError extends Error {
  constructor(message: string, readonly code: number) {
    super(message);
  }

  /** The video exists, but not in an embedded player (see EMBED_REFUSED). */
  get embedRefused(): boolean { return EMBED_REFUSED.has(this.code); }
}

let apiPromise: Promise<YTNamespace> | null = null;

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  return (apiPromise ??= new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(window.YT!); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiPromise = null; reject(new Error("Impossible de charger le lecteur YouTube (bloqueur de contenu ?).")); };
    document.head.append(s);
  }));
}

export class YouTubePlayer implements Player {
  private cb: (e: PlayerEvent) => void = () => {};
  private state: number = S.UNSTARTED;
  private lastTime = 0;
  private lastCheck = performance.now();
  private poll: ReturnType<typeof setInterval>;
  private readonly yt: YTPlayer;

  private constructor(yt: YTPlayer) {
    this.yt = yt;
    this.poll = setInterval(() => this.detectSeek(), 250);
  }

  /**
   * Crée le lecteur dans `container` et attend qu'il soit prêt.
   *
   * `controls: false`: the site draws its own control bar, outside the iframe. YouTube's
   * keyboard shortcuts and fullscreen button go with it (the site provides both). The
   * YouTube logo and ads stay, drawn by YouTube inside the iframe: the site must never
   * cover them (YouTube API terms).
   */
  static async create(
    container: HTMLElement,
    videoId: string,
    onError: (error: YouTubeError) => void,
    options: { controls?: boolean } = {},
  ): Promise<YouTubePlayer> {
    const controls = options.controls ?? true;
    const YT = await loadApi();
    const el = document.createElement('div');
    container.replaceChildren(el);
    return new Promise((resolve, reject) => {
      let ready = false;
      let wrapper: YouTubePlayer | null = null;
      const yt = new YT.Player(el, {
        videoId,
        width: '100%',
        height: '100%',
        playerVars: {
          playsinline: 1, rel: 0, origin: location.origin,
          // No `fs: 0`: the iframe keeps its fullscreen permission (allowfullscreen); with
          // controls: 0, YouTube shows no fullscreen button anyway.
          ...(controls ? {} : { controls: 0, disablekb: 1, iv_load_policy: 3 }),
        },
        events: {
          onReady: () => { ready = true; wrapper = new YouTubePlayer(yt); resolve(wrapper); },
          onStateChange: (e: { data: number }) => wrapper?.onState(e.data),
          onPlaybackRateChange: () => wrapper?.cb({ type: 'ratechange' }),
          onError: (e: { data: number }) => {
            const error = new YouTubeError(ERRORS[e.data] ?? `Erreur YouTube (${e.data}).`, e.data);
            if (ready) onError(error); else reject(error);
          },
        },
      });
    });
  }

  // Called from the static `create` (`wrapper?.onState`): Oxlint does not follow the
  // variable's type and reports it as unused.
  // oxlint-disable-next-line no-unused-private-class-members
  private onState(s: number): void {
    this.state = s;
    switch (s) {
      case S.PLAYING: this.cb({ type: 'play' }); this.cb({ type: 'buffering' }); break;
      case S.PAUSED: this.cb({ type: 'pause' }); this.cb({ type: 'buffering' }); break;
      case S.BUFFERING: this.cb({ type: 'buffering' }); break;
      case S.ENDED: this.cb({ type: 'ended' }); break;
    }
  }

  /** Un saut = le temps a bougé d'au moins 1,2 s de plus (ou de moins) que prévu. */
  private detectSeek(): void {
    const now = performance.now();
    const t = this.yt.getCurrentTime?.() ?? 0;
    const advancing = this.state === S.PLAYING;
    const predicted = this.lastTime + (advancing ? ((now - this.lastCheck) / 1000) * this.getRate() : 0);
    if (Math.abs(t - predicted) > 1.2) this.cb({ type: 'seeked' });
    this.lastTime = t;
    this.lastCheck = now;
  }

  play(): void { this.yt.playVideo(); }
  pause(): void { this.yt.pauseVideo(); }
  seek(seconds: number): void {
    this.yt.seekTo(seconds, true);
    this.lastTime = seconds; // ce saut-là vient de nous : pas besoin de le « détecter »
    this.lastCheck = performance.now();
  }
  /**
   * A seek asked by the person (the site's control bar), unlike seek() which applies the
   * room's position. It is not marked as ours, so the 250 ms poll reports it as 'seeked',
   * exactly like a seek made with YouTube's own controls, and the sync engine sends it.
   */
  userSeek(seconds: number): void { this.yt.seekTo(seconds, true); }
  isMuted(): boolean { return this.yt.isMuted(); }
  setMuted(muted: boolean): void { if (muted) this.yt.mute(); else this.yt.unMute(); }
  /** Personal volume, 0–1 (the API counts 0–100). Never sent to the room. */
  getVolume(): number { return this.yt.getVolume() / 100; }
  setVolume(volume: number): void { this.yt.setVolume(Math.round(volume * 100)); }
  getTime(): number { return this.yt.getCurrentTime() ?? 0; }
  getRate(): number { return this.yt.getPlaybackRate?.() ?? 1; }
  setRate(rate: number): void { this.yt.setPlaybackRate(rate); }
  isPaused(): boolean { return this.state !== S.PLAYING && this.state !== S.BUFFERING; }
  isBuffering(): boolean { return this.state === S.BUFFERING; }
  bufferedAhead(): number {
    const d = this.getDuration();
    return Number.isFinite(d) ? this.yt.getVideoLoadedFraction() * d - this.getTime() : Infinity;
  }
  getDuration(): number { return this.yt.getDuration() || NaN; }
  getTitle(): string | undefined { return this.yt.getVideoData?.()?.title; }
  onEvent(cb: (e: PlayerEvent) => void): void { this.cb = cb; }
  destroy(): void {
    clearInterval(this.poll);
    this.yt.destroy();
  }
}
