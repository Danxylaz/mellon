/**
 * Room page, /r/K7F2QX (DESIGN.md › Layout › Room): header, then the player with its
 * title and sync status on the left, « Sur le canapé » and the chat on the right.
 *
 * The page goes through three steps:
 *  1. useRoomEntry: does the room exist, which seat and nickname do we use?
 *  2. the nickname dialog, only if this browser has none yet;
 *  3. useRoomSession: the live connection and the sync engine. Everything below reads the
 *     session through RoomContext (see room/room-context.tsx).
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { SiteHeader } from '@/components/site-header.tsx';
import { Button } from '@/components/ui/button.tsx';
import { useElementHeight } from '@/hooks/use-element-height.ts';
import { useRoomEntry } from '@/hooks/use-room-entry.ts';
import { useRoomSession } from '@/hooks/use-room-session.ts';
import { SiteLink } from '@/lib/navigation.tsx';
import { formatRoomCode, parseRoomCode } from '@/lib/room-code.ts';
import { setNick, syncNick } from '../nickname.ts';
import { ChatCard } from './room/chat-card.tsx';
import { MembersCard } from './room/members-card.tsx';
import { NameDialog } from './room/name-dialog.tsx';
import { NowPlaying } from './room/now-playing.tsx';
import { PlayerStage } from './room/player-stage.tsx';
import { RoomBanner } from './room/room-banner.tsx';
import { RoomContext, type RoomContextValue } from './room/room-context.tsx';
import { RoomHeader } from './room/room-header.tsx';

/** Full-page message: room not found, seat moved to another tab, loading. */
function RoomMessage({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <title>{`${title} · Mellon`}</title>
      <SiteHeader />
      <main className="mx-auto flex max-w-xl flex-1 flex-col items-center justify-center gap-5 px-page-x py-16 text-center">
        <h1 className="font-display text-title">{title}</h1>
        {children && <p className="text-body text-balance text-muted-foreground">{children}</p>}
        {action}
      </main>
    </div>
  );
}

function BackHome() {
  return (
    <Button asChild>
      <SiteLink to="/">Retour à l’accueil</SiteLink>
    </Button>
  );
}

/**
 * Player, then the title row (DESIGN.md › Layout › Room): video + control bar + title row
 * always fit in the window. The column is centered and never wider than
 *   (100dvh − 199px − title row height) × 16/9
 * so the video's height is capped and its width follows in 16:9. The 199px: header 72 + top
 * padding 24 + YouTube control bar 69 (12 + 44 + 12 + 1px border) + frame borders 2 + gap 16
 * + bottom margin 16. The title row's real height is measured (it may wrap on two lines);
 * until then, 44px (one row of buttons). Fullscreen ignores the cap (the player is then
 * fixed or the fullscreen element, not sized by this column).
 */
function PlayerColumn() {
  const [titleRow, titleHeight] = useElementHeight<HTMLDivElement>();
  const style = titleHeight === null ? undefined : ({ '--title-row-h': `${Math.ceil(titleHeight)}px` } as CSSProperties);
  return (
    <section aria-label="Lecture" style={style} className="mx-auto flex w-full max-w-[calc((100dvh-199px-var(--title-row-h,44px))*16/9)] min-w-0 flex-col gap-4">
      <RoomBanner />
      <PlayerStage />
      {/* empty:hidden: no title row (no video yet), no gap for it either. */}
      <div ref={titleRow} className="empty:hidden">
        <NowPlaying />
      </div>
    </section>
  );
}

function presentHint(n: number): string {
  return n === 0 ? 'Tu es le premier arrivé.' : n === 1 ? 'Une personne est déjà là.' : `${n} personnes sont déjà là.`;
}

export function RoomPage() {
  const code = parseRoomCode(useParams().code ?? '') ?? '';
  const entry = useRoomEntry(code);
  // The nickname typed in the « Entrer dans le salon » dialog, if it was needed.
  const [typedName, setTypedName] = useState<string | null>(null);
  const ready = entry.status === 'ready' ? entry : null;
  const name = typedName ?? ready?.name ?? '';

  const [session, state] = useRoomSession(
    ready && name
      ? { code, name, clientId: ready.clientId, hostToken: ready.hostToken, viaExtension: ready.viaExtension }
      : null,
  );

  // Nickname changed elsewhere (another tab, the extension): follow it in the room too.
  useEffect(() => {
    if (!session) return;
    return syncNick((n) => session.rename(n));
  }, [session]);

  // React 19 moves a <title> rendered anywhere into <head>.
  const title = <title>{`${formatRoomCode(code) || 'Salon'} · Mellon`}</title>;

  if (!code || entry.status === 'not-found' || state?.end?.kind === 'fatal') {
    return (
      <RoomMessage title="Salon introuvable" action={<BackHome />}>
        {state?.end?.kind === 'fatal'
          ? state.end.message
          : 'Ce salon n’existe pas (ou plus). Les salons vides disparaissent au bout de quelques minutes.'}
      </RoomMessage>
    );
  }
  if (entry.status === 'error') {
    return (
      <RoomMessage title="Impossible d’ouvrir le salon" action={<Button onClick={() => location.reload()}>Réessayer</Button>}>
        {entry.message}
      </RoomMessage>
    );
  }
  if (state?.end?.kind === 'handed-off') {
    return (
      <RoomMessage title="Tu es dans un autre onglet" action={<Button onClick={() => location.reload()}>Reprendre ici</Button>}>
        Ta place dans le salon est passée dans un autre onglet (par exemple celui de la plateforme, avec l’extension
        Mellon). Le chat continue là-bas.
      </RoomMessage>
    );
  }

  if (!session || !state?.room) {
    return (
      <>
        <RoomMessage title={ready && !name ? 'Entrer dans le salon' : 'Connexion au salon…'} />
        {ready && (
          <NameDialog
            open={!name}
            kind="enter"
            initial=""
            hint={presentHint(ready.members)}
            onSubmit={(n) => {
              setNick(n);
              setTypedName(n);
            }}
          />
        )}
      </>
    );
  }

  const room = state.room;
  const value: RoomContextValue = {
    code,
    session,
    state,
    room,
    me: room.members.find((m) => m.id === state.you) ?? null,
    isHost: room.hostId === state.you,
    canControl: room.mode === 'all' || room.hostId === state.you,
  };

  return (
    <RoomContext.Provider value={value}>
      {title}
      <div className="flex min-h-dvh flex-col">
        <RoomHeader />
        {/* At most 1440px wide, centered: past that the player would only grow taller than the window. */}
        <main className="mx-auto grid w-full max-w-360 flex-1 gap-5 px-page-x py-6 md:grid-cols-[minmax(0,1fr)_320px] md:items-start">
          <PlayerColumn />
          {/* Desktop: the column stays in view and the chat takes the height left
              (viewport minus the 72px header and the 24px margins). */}
          <aside className="flex flex-col gap-5 md:sticky md:top-6 md:h-[calc(100dvh-7.5rem)]">
            <MembersCard />
            <ChatCard />
          </aside>
        </main>
      </div>
    </RoomContext.Provider>
  );
}
