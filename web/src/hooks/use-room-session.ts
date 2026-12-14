/**
 * React side of a room: creates the RoomSession (client + sync engine) when the page has
 * everything it needs, and reads its state with useSyncExternalStore.
 *
 * Why an effect: opening a WebSocket is a side effect, so it belongs in useEffect, which
 * runs after the page is drawn and gives us a cleanup function. In development,
 * StrictMode mounts, unmounts and remounts on purpose: the first session is stopped
 * (connection closed) before the second one starts, which proves the cleanup is right.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { RoomSession, type RoomSessionState } from '../room/session.ts';

export interface SessionParams {
  code: string;
  name: string;
  clientId: string;
  hostToken?: string;
  viaExtension: boolean;
}

const noSubscribe = () => () => {};
const noState = () => null;

export function useRoomSession(params: SessionParams | null): [RoomSession | null, RoomSessionState | null] {
  const [session, setSession] = useState<RoomSession | null>(null);

  // One session per seat (room + clientId). A new nickname does not reconnect: it is sent
  // with session.rename().
  const seat = params ? `${params.code}:${params.clientId}` : null;
  useEffect(() => {
    if (!params) return;
    const s = new RoomSession({ ...params, onNotice: (message) => toast(message) });
    setSession(s);
    s.start();
    return () => {
      s.stop();
      setSession(null);
    };
    // Only `seat` is a dependency: it sums up the params that need a new connection.
  }, [seat]);

  const state = useSyncExternalStore(session?.subscribe ?? noSubscribe, session?.getState ?? noState);
  return [session, state];
}
