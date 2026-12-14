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
import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { SiteHeader } from '@/components/site-header.tsx';
import { Button } from '@/components/ui/button.tsx';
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
          {/* The column follows the player: never wider than its height cap allows, centered. */}
          <section aria-label="Lecture" className="mx-auto flex w-full max-w-(--player-max-w) min-w-0 flex-col gap-4">
            <RoomBanner />
            <PlayerStage />
            <NowPlaying />
          </section>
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
