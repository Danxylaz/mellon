/**
 * The site's control bar (DESIGN.md › Player control bar): round gold play/pause button,
 * elapsed time, progress bar, total duration, plus sound and fullscreen.
 *
 * The bar never talks to the server. It acts on the player like a person would, and the
 * sync engine sees the result as a local action: it sends it if it contradicts the room
 * (or refuses and undoes it when only the host controls playback). That keeps one single
 * path for every action, whatever the control used.
 */
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Slider } from '@/components/ui/slider.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.tsx';
import { formatClock, spokenProgress } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import type { SitePlayer } from './media-player.tsx';

interface PlayerView {
  time: number;
  duration: number;
  paused: boolean;
  muted: boolean;
}

/**
 * Reads the player four times a second. Player.onEvent accepts a single listener, and it
 * belongs to the sync engine: the bar must not take it, so it polls instead.
 */
function usePlayerView(player: SitePlayer): PlayerView {
  const read = (): PlayerView => ({
    time: player.getTime(),
    duration: player.getDuration(),
    paused: player.isPaused(),
    muted: player.isMuted(),
  });
  const [view, setView] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setView(read), 250);
    return () => clearInterval(timer);
    // `read` only depends on `player`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);
  return view;
}

export function togglePlay(player: SitePlayer): void {
  // play() is rejected when the browser blocks autoplay: the engine then shows
  // « Rejoindre la lecture », nothing to do here.
  if (player.isPaused()) void Promise.resolve(player.play()).catch(() => {});
  else player.pause();
}

export function seekBy(player: SitePlayer, delta: number): void {
  const duration = player.getDuration();
  const target = Math.max(0, player.getTime() + delta);
  player.userSeek(Number.isFinite(duration) ? Math.min(target, Math.max(0, duration - 0.5)) : target);
}

interface ControlBarProps {
  player: SitePlayer;
  /** Over the video (hosted files), or under it (YouTube: never cover its logo or ads). */
  overlay: boolean;
  /** No pointer or key activity for 3 s: an overlay bar then fades out, during playback only. */
  idle: boolean;
  fullscreen: boolean;
  /** null when fullscreen is not available (iPhone with YouTube, for instance). */
  onToggleFullscreen: (() => void) | null;
}

export function ControlBar({ player, overlay, idle, fullscreen, onToggleFullscreen }: ControlBarProps) {
  const view = usePlayerView(player);
  // While the thumb is dragged, show where it is, not where the video is.
  const [dragging, setDragging] = useState<number | null>(null);
  const time = dragging ?? view.time;
  const seekable = Number.isFinite(view.duration) && view.duration > 0;
  const hidden = overlay && idle && !view.paused && dragging === null;

  return (
    <div
      data-overlay={overlay || undefined}
      data-hidden={hidden || undefined}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 transition-opacity duration-base sm:flex-nowrap',
        overlay ? 'absolute inset-x-0 bottom-0 bg-player/85' : 'border-t border-border bg-player',
        hidden && 'pointer-events-none opacity-0',
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon-round" onClick={() => togglePlay(player)} aria-label={view.paused ? 'Lecture' : 'Pause'}>
            {view.paused ? <Play aria-hidden="true" className="fill-current" /> : <Pause aria-hidden="true" className="fill-current" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{view.paused ? 'Lecture' : 'Pause'} (Espace)</TooltipContent>
      </Tooltip>

      <span className="shrink-0 text-body-sm text-foreground tabular-nums sm:w-14 sm:text-right">{formatClock(time)}</span>
      {/* Below 640px the bar has two rows: the progress bar on its own row, above. */}
      <div className="order-first flex basis-full items-center sm:order-none sm:flex-1 sm:basis-auto">
        <Slider
          aria-label="Position de lecture"
          aria-valuetext={spokenProgress(time, view.duration)}
          min={0}
          max={seekable ? view.duration : 1}
          step={1}
          value={[seekable ? Math.min(time, view.duration) : 0]}
          disabled={!seekable}
          onValueChange={([v]) => setDragging(v ?? null)}
          onValueCommit={([v]) => {
            if (v !== undefined) player.userSeek(v);
            setDragging(null);
          }}
        />
      </div>
      <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums max-sm:mr-auto sm:w-14">
        <span className="sm:hidden" aria-hidden="true">/ </span>
        {formatClock(view.duration)}
      </span>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => player.setMuted(!view.muted)}
            aria-label={view.muted ? 'Activer le son' : 'Couper le son'}
          >
            {view.muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{view.muted ? 'Activer le son' : 'Couper le son'} (M)</TooltipContent>
      </Tooltip>

      {onToggleFullscreen && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleFullscreen}
              aria-label={fullscreen ? 'Quitter le plein écran' : 'Plein écran'}
            >
              {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{fullscreen ? 'Quitter le plein écran' : 'Plein écran'} (F)</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
