/**
 * The site's control bar (DESIGN.md › Player control bar): round gold play/pause button,
 * elapsed time, progress bar, total duration, plus sound (with a volume slider on
 * computers) and fullscreen.
 *
 * The bar never talks to the server. It acts on the player like a person would, and the
 * sync engine sees the result as a local action: it sends it if it contradicts the room
 * (or refuses and undoes it when only the host controls playback). That keeps one single
 * path for every action, whatever the control used.
 *
 * Sound is the exception: muting and the volume are personal. They are NEVER sent to the
 * room or the server; the chosen volume is only kept in this browser (localStorage).
 */
import { Maximize, Minimize, Pause, Play, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Slider } from '@/components/ui/slider.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.tsx';
import { formatClock, spokenProgress } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { store } from '../../ui.ts';
import type { SitePlayer } from './media-player.tsx';

interface PlayerView {
  time: number;
  duration: number;
  paused: boolean;
  muted: boolean;
  /** 0–1, the level the sound comes back to when unmuted. */
  volume: number;
}

/**
 * Reads the player four times a second. Player.onEvent accepts a single listener, and it
 * belongs to the sync engine: the bar must not take it, so it polls instead. `refresh`
 * reads it right away, after an action of the bar (no 250 ms lag under the finger).
 */
function usePlayerView(player: SitePlayer): [PlayerView, () => void] {
  const read = useCallback(
    (): PlayerView => ({
      time: player.getTime(),
      duration: player.getDuration(),
      paused: player.isPaused(),
      muted: player.isMuted(),
      volume: player.getVolume(),
    }),
    [player],
  );
  const [view, setView] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setView(read), 250);
    return () => clearInterval(timer);
  }, [read]);
  return [view, useCallback(() => setView(read), [read])];
}

// ------------------------------------------------------------------ personal volume

const VOLUME_KEY = 'mellon.volume';

/** The volume chosen on a previous visit (0–1), full volume the first time. */
export function savedVolume(): number {
  const v = Number(store.get(VOLUME_KEY));
  return v > 0 && v <= 1 ? v : 1;
}

/**
 * Sets the personal volume. 0 means muted: the player keeps its last level, so unmuting
 * brings back the last volume chosen. Never goes through the room.
 */
export function setVolumeLevel(player: SitePlayer, level: number): void {
  if (level <= 0) return player.setMuted(true);
  const v = Math.min(1, level);
  player.setVolume(v);
  player.setMuted(false);
  store.set(VOLUME_KEY, String(v));
}

/** Arrow keys: ±10 %, from what is heard (0 when muted). */
export function stepVolume(player: SitePlayer, delta: number): void {
  const heard = player.isMuted() ? 0 : player.getVolume();
  setVolumeLevel(player, Math.max(0, Math.round((heard + delta) * 10) / 10));
}

export function toggleMute(player: SitePlayer): void {
  if (!player.isMuted()) return player.setMuted(true);
  // The sound comes back at the last volume chosen (never at 0).
  if (player.getVolume() === 0) player.setVolume(savedVolume());
  player.setMuted(false);
}

/**
 * Can the site set the volume? Not on iPhone and iPad: Safari ignores it there (only the
 * device's buttons count), the <video> keeps reading 1. Tested once.
 */
let volumeSettable: boolean | undefined;
function canSetVolume(): boolean {
  if (volumeSettable === undefined) {
    const probe = document.createElement('video');
    probe.volume = 0.5;
    volumeSettable = probe.volume === 0.5;
  }
  return volumeSettable;
}

const VOLUME_KEYS: Record<string, number> = { ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1 };

/**
 * Sound button + volume slider. On a computer the slider slides out next to the button on
 * hover or keyboard focus, like on YouTube. Not on touch screens (no hover; the phone's
 * buttons set the volume) nor where the volume cannot be set (iPhone): the button alone.
 */
function VolumeControl({ player, view, refresh }: { player: SitePlayer; view: PlayerView; refresh: () => void }) {
  const heard = view.muted ? 0 : view.volume;
  const percent = Math.round(heard * 100);
  const Icon = heard === 0 ? VolumeX : heard < 0.5 ? Volume1 : Volume2;
  const label = view.muted ? 'Activer le son' : 'Couper le son';

  function onSliderKey(e: KeyboardEvent) {
    const delta = VOLUME_KEYS[e.key];
    if (delta === undefined) return;
    // Steps of 10 %, like the shortcuts (the slider alone would move by 1 %).
    e.preventDefault();
    stepVolume(player, delta);
    refresh();
  }

  return (
    <div className="group/volume flex items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              toggleMute(player);
              refresh();
            }}
            aria-label={label}
          >
            <Icon aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label} (M)</TooltipContent>
      </Tooltip>
      {canSetVolume() && (
        <div className="w-0 overflow-hidden opacity-0 transition-[width,opacity] duration-base group-focus-within/volume:w-24 group-focus-within/volume:opacity-100 group-hover/volume:w-24 group-hover/volume:opacity-100 [@media(hover:none)]:hidden">
          <div className="w-24 px-2">
            <Slider
              aria-label="Volume"
              aria-valuetext={view.muted ? 'Son coupé' : `${percent}\u00a0%`}
              min={0}
              max={100}
              step={1}
              value={[percent]}
              onValueChange={([v]) => {
                if (v === undefined) return;
                setVolumeLevel(player, v / 100);
                refresh();
              }}
              onKeyDown={onSliderKey}
            />
          </div>
        </div>
      )}
    </div>
  );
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
  onToggleFullscreen: () => void;
}

export function ControlBar({ player, overlay, idle, fullscreen, onToggleFullscreen }: ControlBarProps) {
  const [view, refresh] = usePlayerView(player);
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

      <VolumeControl player={player} view={view} refresh={refresh} />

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
    </div>
  );
}
