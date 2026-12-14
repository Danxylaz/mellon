/**
 * One information banner above the player, the most important first: connection lost,
 * waiting for someone (with a countdown), someone watching another video.
 */
import { CircleAlert, Hourglass, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { sourceKey } from '../../../../shared/platforms.ts';
import { Alert, AlertDescription } from '@/components/ui/alert.tsx';
import { Button } from '@/components/ui/button.tsx';
import { joinNames } from '@/lib/format.ts';
import { useRoom } from './room-context.tsx';

const WAIT_REASON = { loading: 'chargement', ready: 'prêt', buffering: 'mise en mémoire tampon', ad: 'publicité' } as const;

/** Re-renders every second while `active`, for the countdown. */
function useTick(active: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
}

export function RoomBanner() {
  const { room, state, session, me, canControl } = useRoom();
  useTick(!!room.waiting);

  if (state.connection !== 'open') {
    return (
      <Alert variant="destructive">
        <WifiOff aria-hidden="true" />
        <AlertDescription>Connexion perdue, reconnexion en cours…</AlertDescription>
      </Alert>
    );
  }

  if (room.waiting) {
    const names = room.waiting.blockers
      .map((id) => room.members.find((m) => m.id === id))
      .filter((m) => !!m)
      .map((m) => `${m.id === me?.id ? 'toi' : m.name} (${WAIT_REASON[m.status]})`);
    const left = Math.max(0, Math.ceil((room.waiting.deadline - session.client.clock.now()) / 1000));
    return (
      // role="status": announced politely, not as an alert. The countdown itself is hidden
      // from screen readers, or it would be read out every second.
      <Alert role="status">
        <Hourglass aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <span>
            En attente de {joinNames(names) || '…'} — reprise automatique{' '}
            <span aria-hidden="true">dans {left} s.</span>
            <span className="sr-only">dans quelques secondes.</span>
          </span>
          {canControl && (
            <Button variant="outline" size="sm" onClick={() => session.forceResume()}>
              Continuer sans attendre
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  // Someone is on another video (mostly with the extension: wrong episode…).
  const key = sourceKey(room.source);
  const off = key
    ? room.members.filter((m) => m.connected && m.status !== 'loading' && m.contentId && m.contentId !== key)
    : [];
  if (off.length) {
    const others = off.filter((m) => m.id !== me?.id);
    return (
      <Alert>
        <CircleAlert aria-hidden="true" />
        <AlertDescription>
          {others.length === 0
            ? 'Tu ne regardes pas la même vidéo que le salon.'
            : `${joinNames(others.map((m) => m.name))} ${others.length > 1 ? 'ne regardent' : 'ne regarde'} pas la même vidéo que le salon.`}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}
