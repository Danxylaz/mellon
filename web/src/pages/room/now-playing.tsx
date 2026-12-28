/**
 * Under the player: the video title, « YouTube · lancé par Léa », the sync status pill
 * (« Synchronisé · écart 12 ms »), « Ouvrir sur YouTube et synchroniser » with the
 * extension and, for whoever may choose, « Changer de vidéo ».
 */
import { useEffect, useState } from 'react';
import { PLATFORM_LABEL } from '../../../../shared/platforms.ts';
import { expectedPosition } from '../../../../shared/playback.ts';
import { SYNC, type MediaSource } from '../../../../shared/protocol.ts';
import { Badge } from '@/components/ui/badge.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog.tsx';
import { joinNames } from '@/lib/format.ts';
import { YouTubePlayer } from '../../players/youtube.ts';
import type { RoomSession } from '../../room/session.ts';
import { useRoom } from './room-context.tsx';
import { SourcePicker } from './source-picker.tsx';
import { OpenOnYouTubeButton } from './youtube-elsewhere.tsx';

/** Beyond this gap (ms) the engine corrects the player: « Resynchronisation… ». */
const SYNCED_MS = SYNC.driftThreshold * 1000;

interface PlayerReading {
  /** Gap between our player and the room's position, in ms. */
  drift: number;
  buffering: boolean;
  /** Title read from the player (YouTube gives it once the video is loaded). */
  title?: string;
}

/**
 * Reads the attached player twice a second and compares it with where the room should
 * be right now (same computation as the sync engine). null: no player on the site.
 */
function usePlayerReading(session: RoomSession): PlayerReading | null {
  const [reading, setReading] = useState<PlayerReading | null>(null);
  useEffect(() => {
    const read = () => {
      const player = session.engine.attached;
      const room = session.client.room;
      if (!player || !room) return setReading(null);
      const expected = expectedPosition(room.playback, session.client.clock.now());
      setReading({
        drift: Math.round(Math.abs(player.getTime() - expected) * 1000),
        buffering: player.isBuffering(),
        title: player instanceof YouTubePlayer ? player.getTitle() : undefined,
      });
    };
    read();
    const timer = setInterval(read, 500);
    return () => clearInterval(timer);
  }, [session]);
  return reading;
}

/** « d’Inès » but « de Hugo ». */
const ofName = (name: string) => (/^[aeiouyàâäéèêëîïôöûü]/i.test(name) ? `d’${name}` : `de ${name}`);

function SyncPill({ reading }: { reading: PlayerReading | null }) {
  const { room, me } = useRoom();
  if (room.waiting) {
    const names = room.waiting.blockers
      .map((id) => room.members.find((m) => m.id === id))
      .filter((m) => !!m)
      .map((m) => (m.id === me?.id ? 'toi' : m.name));
    const who = names.length ? joinNames(names) : '…';
    return (
      <Badge variant="chip" role="status">
        En attente {who === 'toi' ? 'de toi' : ofName(who)}…
      </Badge>
    );
  }
  if (!reading) {
    return (
      <Badge variant="chip" role="status">
        Chargement…
      </Badge>
    );
  }
  if (reading.buffering || reading.drift > SYNCED_MS) {
    return (
      <Badge variant="chip" role="status">
        Resynchronisation…
      </Badge>
    );
  }
  return (
    <Badge variant="status" role="status">
      <span aria-hidden="true" className="size-2 rounded-full bg-silver" />
      Synchronisé · écart {reading.drift} ms
    </Badge>
  );
}

function sourceLabel(source: MediaSource): string {
  if (source.kind === 'youtube') return 'YouTube';
  if (source.kind === 'file') return 'Vidéo du serveur';
  if (source.kind === 'generic') return source.title || 'Autre site';
  return PLATFORM_LABEL[source.kind] ?? source.kind;
}

function ChangeSourceButton() {
  const { state } = useRoom();
  // Derived state: the dialog is open "for" one video version. When someone (us included)
  // chooses a video, the version changes and the dialog closes by itself: no effect needed.
  const [openFor, setOpenFor] = useState<number | null>(null);
  const open = openFor === state.sourceVersion;
  return (
    <Dialog open={open} onOpenChange={(o) => setOpenFor(o ? state.sourceVersion : null)}>
      <Button variant="outline" size="sm" onClick={() => setOpenFor(state.sourceVersion)}>
        Changer de vidéo
      </Button>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Changer de vidéo</DialogTitle>
          <DialogDescription>La lecture reprend au début pour tout le monde.</DialogDescription>
        </DialogHeader>
        <SourcePicker idPrefix="dialog-source" />
      </DialogContent>
    </Dialog>
  );
}

export function NowPlaying() {
  const { room, state, session, canControl } = useRoom();
  const reading = usePlayerReading(session);
  const source = room.source;
  if (!source) return null;
  const onSite = source.kind === 'youtube' || source.kind === 'file';
  // Played in a YouTube tab of our seat: that tab shows the sync state, not this page.
  const elsewhere = state.playingElsewhere !== null && state.playingElsewhere === `${source.kind}:${source.id}`;
  // The video refuses the site's player: its panel says so and offers YouTube.
  const refused = state.embedRefused;
  const title = source.title || reading?.title || (source.kind === 'file' ? source.id : sourceLabel(source));
  // « YouTube · lancé par Léa »; without a title, the platform name is already the title.
  const label = sourceLabel(source);
  const meta = [label !== title && label, state.sourceBy && `lancé par ${state.sourceBy}`].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="font-display text-title text-balance break-words">{title}</h1>
        {meta && <p className="text-body-sm text-muted-foreground">{meta}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {onSite && !elsewhere && !refused && <SyncPill reading={reading} />}
        {source.kind === 'youtube' && !elsewhere && !refused && <OpenOnYouTubeButton source={source} />}
        {canControl && <ChangeSourceButton />}
      </div>
    </div>
  );
}
