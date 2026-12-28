/**
 * Socle commun des adaptateurs.
 *
 * Un adaptateur sait trois choses sur un site :
 *  - detectVideo() : trouver LA vidéo principale (pas une bande-annonce, pas une pub) ;
 *  - createPlayer() : la piloter (play, pause, seek, getTime, onEvent) — l'interface
 *    Player commune au site et à l'extension (web/src/core/player.ts) ;
 *  - contentId() / source() : dire ce qui est regardé, à partir de l'URL de l'onglet.
 *
 * Presque tous les sites utilisent une simple balise <video> : PlatformPlayer réutilise
 * le lecteur HTML5 du site et ajoute la détection des publicités. Les exceptions
 * (Netflix) redéfinissent seulement ce qui ne marche pas.
 */
import type { Player, PlayerEvent } from '../../../web/src/core/player.ts';
import { Html5Player } from '../../../web/src/players/html5.ts';
import { contentIdFromUrl, parsePlatformUrl } from '../../../shared/platforms.ts';
import type { MediaSource, SourceKind } from '../../../shared/protocol.ts';

export interface Adapter {
  kind: SourceKind;
  /** Nom lisible (popup, panneau). */
  name: string;
  /** Ce cadre (page ou iframe) est-il géré par cet adaptateur ? */
  matches(loc: Location): boolean;
  /** La vidéo principale, ou null s'il n'y en a pas (encore). */
  detectVideo(): HTMLVideoElement | null;
  createPlayer(video: HTMLVideoElement): Player;
  /** Identifiant de contenu (`kind:id`) d'après l'URL de l'onglet ; null hors page de lecture. */
  contentId(tabUrl: string): string | null;
  /** Source à proposer au salon quand l'hôte change de contenu. */
  source(tabUrl: string, tabTitle: string): MediaSource | null;
  /**
   * Facultatif : ouvrir dans cet onglet le contenu `source` du salon (épisode choisi par
   * l'hôte). Sans cette méthode, l'invité suit le lien « Y aller ».
   */
  goTo?(source: MediaSource): void;
}

/** Implémentation par défaut, à partir des règles d'URL communes (shared/platforms.ts). */
export function urlBased(kind: SourceKind): Pick<Adapter, 'contentId' | 'source'> {
  return {
    contentId: (url) => contentIdFromUrl(kind, url),
    source: (url, title) => {
      const s = parsePlatformUrl(url);
      if (!s || s.kind !== kind) return null;
      return { ...s, title: cleanTitle(title) ?? s.title };
    },
  };
}

export function cleanTitle(t: string | null | undefined): string | undefined {
  const s = (t ?? '').replace(/\s+/g, ' ').trim();
  // « Netflix », « Prime Video »… seuls ne disent rien du contenu.
  if (!s || /^(netflix|prime video|amazon\.[a-z.]+|crunchyroll|disney\+|youtube)$/i.test(s)) return undefined;
  return s.slice(0, 200);
}

// ------------------------------------------------------------------ outils DOM

/** querySelectorAll qui traverse aussi les shadow roots ouverts (Disney+ en utilise). */
export function deepQueryAll<T extends Element>(selector: string, root: Document | ShadowRoot | Element = document): T[] {
  const out: T[] = [...root.querySelectorAll<T>(selector)];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const sr = (n as Element).shadowRoot;
    if (sr) out.push(...deepQueryAll<T>(selector, sr));
  }
  return out;
}

export function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0;
}

export function anyVisible(selector: string): boolean {
  return [...document.querySelectorAll(selector)].some(isVisible);
}

/**
 * La « vraie » vidéo parmi plusieurs : chargée, la plus grande à l'écran, et de
 * préférence longue (les pubs et bandes-annonces sont courtes).
 */
export function mainVideo(videos: HTMLVideoElement[], minDuration = 0): HTMLVideoElement | null {
  let best: HTMLVideoElement | null = null;
  let bestScore = 0;
  for (const v of videos) {
    if (v.readyState < 1 || !v.isConnected) continue;
    const r = v.getBoundingClientRect();
    const area = r.width * r.height;
    if (area < 200 * 100) continue;
    const longEnough = !Number.isFinite(v.duration) || v.duration >= minDuration;
    const score = area * (longEnough ? 1 : 0.01);
    if (score > bestScore) { best = v; bestScore = score; }
  }
  return best;
}

// ------------------------------------------------------------------ lecteur

export interface PlatformOptions {
  /** Une publicité est-elle affichée ? Interrogé deux fois par seconde. */
  isAd?: () => boolean;
}

export class PlatformPlayer extends Html5Player {
  private adTimer: ReturnType<typeof setInterval> | null = null;
  private inAd = false;
  private readonly isAd: (() => boolean) | undefined;

  constructor(video: HTMLVideoElement, opts: PlatformOptions = {}) {
    super(video);
    this.isAd = opts.isAd;
    if (this.isAd) this.adTimer = setInterval(() => this.checkAd(), 500);
  }

  /** Signale le début ou la fin d'une pub ; rend true pendant une pub. */
  private checkAd(): boolean {
    if (!this.isAd) return false;
    let now = false;
    try { now = this.isAd(); } catch { /* sélecteur cassé : on ignore */ }
    if (now !== this.inAd) {
      this.inAd = now;
      super.emit({ type: 'ad', active: now });
    }
    return now;
  }

  /**
   * Les événements de la vidéo sont vérifiés au moment même : une pub qui démarre dans la
   * même balise <video> (YouTube) ne doit pas passer pour une pause ou un saut de l'hôte,
   * même avant le prochain tour du minuteur.
   */
  protected override emit(e: PlayerEvent): void {
    if (e.type !== 'ad' && this.checkAd()) return;
    super.emit(e);
  }

  override destroy(): void {
    if (this.adTimer) clearInterval(this.adTimer);
    super.destroy();
  }
}

/** Une autre vidéo visible joue pendant que la principale est arrêtée : sans doute une pub. */
export function otherVideoPlaying(main: HTMLVideoElement): boolean {
  return [...document.querySelectorAll('video')].some((v) => v !== main && !v.paused && !v.ended && isVisible(v));
}
