/**
 * What every part of the room page needs: the session (to act) and its latest state (to
 * draw). Instead of passing them down through each component ("prop drilling"), the page
 * puts them in a React context once, and any component below reads them with useRoom().
 */
import { createContext, useContext } from 'react';
import type { MemberInfo, RoomSnapshot } from '../../../../shared/protocol.ts';
import type { RoomSession, RoomSessionState } from '../../room/session.ts';

export interface RoomContextValue {
  code: string;
  session: RoomSession;
  state: RoomSessionState;
  /** The room as last sent by the server (the page only renders once it has one). */
  room: RoomSnapshot;
  /** Our own row in the member list. */
  me: MemberInfo | null;
  isHost: boolean;
  /** May we play, pause, seek and choose the video? (host, or everyone in "all" mode) */
  canControl: boolean;
}

export const RoomContext = createContext<RoomContextValue | null>(null);

export function useRoom(): RoomContextValue {
  const value = useContext(RoomContext);
  if (!value) throw new Error('useRoom() must be used inside the room page.');
  return value;
}
