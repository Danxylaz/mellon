/**
 * The video played on the site itself: YouTube, or a file hosted on the Mellon server.
 *
 * The players (players/youtube.ts, players/html5.ts) are not React components: they take a
 * DOM element and fill it themselves (the YouTube API swaps it for an iframe). React must
 * never render anything inside that element, or the two would fight over it. So we render
 * an EMPTY <div>, get the real element through a ref (useRef), and hand it to the player
 * in an effect. The effect's cleanup destroys the player and empties the element.
 *
 * One component instance = one video: the parent gives it a `key` made of the video and
 * its version, so choosing another video (or the same one again) unmounts this one and
 * mounts a fresh one. No "if the video changed, tear down and rebuild" code needed.
 */
import { Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaSource } from '../../../../shared/protocol.ts';
import { Button } from '@/components/ui/button.tsx';
import { Html5Player } from '../../players/html5.ts';
import { YouTubePlayer } from '../../players/youtube.ts';
import { ControlBar, seekBy, togglePlay } from './control-bar.tsx';
import { useRoom } from './room-context.tsx';

/** The two players the site draws itself, with the extras its control bar needs. */
export type SitePlayer = YouTubePlayer | Html5Player;

const IDLE_MS = 3000;

/** Keys typed in these places belong to them, not to the player. */
const OWN_KEYS = 'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="slider"], [role="radio"], [role="menu"], [role="menuitem"], [role="menuitemradio"]';

export function MediaPlayer({ source }: { source: MediaSource }) {
  const { session, state, code } = useRoom();
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [player, setPlayer] = useState<SitePlayer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false);
  // `source` is a new object with every room update: depend on its fields, not on it.
  const { kind, id } = source;
  const youtube = kind === 'youtube';

  // ---------------------------------------------------------------- create the player
  useEffect(() => {
    const host = hostRef.current!;
    // The cleanup may run before the player is ready (another video chosen meanwhile, or
    // StrictMode's test unmount in development): the flag tells the late answer to give up.
    let cancelled = false;
    let created: SitePlayer | null = null;

    const fail = (message: string) => {
      // The player cannot be used: unplug it. The engine reports us as « chargement… »
      // and the others go on without us after the waiting delay.
      session.detach();
      created?.destroy();
      created = null;
      host.replaceChildren();
      setPlayer(null);
      setError(message);
    };

    void (async () => {
      try {
        let p: SitePlayer;
        if (kind === 'youtube') {
          p = await YouTubePlayer.create(host, id, (message) => !cancelled && fail(message), { controls: false });
        } else {
          const video = document.createElement('video');
          video.className = 'size-full object-contain';
          video.playsInline = true;
          video.preload = 'auto';
          video.src = `/media/${id.split('/').map(encodeURIComponent).join('/')}?room=${code}`;
          host.replaceChildren(video);
          p = await Html5Player.create(video);
        }
        if (cancelled) return p.destroy();
        created = p;
        session.attach(p, `${kind}:${id}`);
        setPlayer(p);
      } catch (err) {
        if (!cancelled) fail(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      session.detach();
      created?.destroy();
      host.replaceChildren();
    };
  }, [session, kind, id, code]);

  // ---------------------------------------------------------------- fullscreen
  const canFullscreen = document.fullscreenEnabled || (!youtube && player instanceof Html5Player);
  const toggleFullscreen = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (document.fullscreenEnabled) void frame.requestFullscreen();
    else if (player instanceof Html5Player) {
      // iPhone: no fullscreen for page elements, only for the <video> itself (with the
      // system's own controls; the sync engine keeps working through its events).
      (player.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
    }
  }, [player]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // ---------------------------------------------------------------- activity (bar fade)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  // ---------------------------------------------------------------- keyboard shortcuts
  useEffect(() => {
    if (!player) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target instanceof Element ? e.target : null;
      // Typing in the chat, using a menu or the progress bar, or a dialog is open.
      if (target?.closest(OWN_KEYS) || document.querySelector('[role="dialog"]')) return;
      switch (e.key) {
        case ' ':
          // Space on a button presses that button.
          if (target?.closest('button, a, [role="button"]')) return;
          togglePlay(player);
          break;
        case 'ArrowLeft':
          seekBy(player, -5);
          break;
        case 'ArrowRight':
          seekBy(player, 5);
          break;
        case 'f':
        case 'F':
          if (!canFullscreen) return;
          toggleFullscreen();
          break;
        case 'm':
        case 'M':
          player.setMuted(!player.isMuted());
          break;
        default:
          return;
      }
      e.preventDefault();
      wake();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player, canFullscreen, toggleFullscreen, wake]);

  return (
    <div
      ref={frameRef}
      data-fullscreen={fullscreen || undefined}
      onPointerMove={wake}
      onPointerDown={wake}
      onFocus={wake}
      className="relative flex flex-col overflow-hidden rounded-lg border border-border bg-player data-fullscreen:rounded-none data-fullscreen:border-0"
    >
      <div className="relative aspect-video w-full in-data-fullscreen:aspect-auto in-data-fullscreen:flex-1">
        {/* Filled by the player, never by React. */}
        <div ref={hostRef} className="absolute inset-0" />
        {/* Hosted file: a click on the picture plays or pauses, like most video sites.
            Not on YouTube: the click must reach the iframe (ads, logo). */}
        {player && !youtube && (
          <div className="absolute inset-0" aria-hidden="true" onClick={() => togglePlay(player)} />
        )}
        {!player && !error && (
          <p role="status" className="absolute inset-0 flex items-center justify-center text-body-sm text-muted-foreground">
            Chargement de la vidéo…
          </p>
        )}
        {error && (
          <p role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-center text-body text-foreground">
            {error}
          </p>
        )}
        {state.autoplayBlocked && player && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button onClick={() => session.resumePlayback()}>
              <Play aria-hidden="true" className="fill-current" />
              Rejoindre la lecture
            </Button>
          </div>
        )}
        {player && !youtube && (
          <ControlBar
            player={player}
            overlay
            idle={idle}
            fullscreen={fullscreen}
            onToggleFullscreen={canFullscreen ? toggleFullscreen : null}
          />
        )}
      </div>
      {player && youtube && (
        <ControlBar
          player={player}
          overlay={false}
          idle={idle}
          fullscreen={fullscreen}
          onToggleFullscreen={canFullscreen ? toggleFullscreen : null}
        />
      )}
    </div>
  );
}
