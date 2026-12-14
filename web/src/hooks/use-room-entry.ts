/**
 * Everything the room page must know before connecting (same order as the pre-React page):
 *  1. the room exists (GET /api/rooms/:code);
 *  2. the seat this browser may already have in it through the extension (a linked
 *     Netflix tab…): then we take the same clientId, so we stay one member;
 *  3. the nickname: the one saved in this browser, or the extension's, or none yet
 *     (the page then asks for it).
 */
import { useEffect, useState } from 'react';
import { extensionSession, hasExtensionHub } from '../core/extension.ts';
import { getRoom } from '../lib/api.ts';
import { currentNick } from '../nickname.ts';
import { cleanNick, randomId, store } from '../ui.ts';

export type RoomEntry =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      /** People already in the room, for the « Entrer dans le salon » dialog. */
      members: number;
      /** Saved nickname, or '' if the page must ask for one. */
      name: string;
      clientId: string;
      hostToken?: string;
      viaExtension: boolean;
    };

export function useRoomEntry(code: string): RoomEntry {
  const [entry, setEntry] = useState<RoomEntry>({ status: 'loading' });

  useEffect(() => {
    // If the page changes room (or unmounts) before the answers arrive, ignore them.
    let cancelled = false;
    void (async () => {
      try {
        const info = await getRoom(code);
        if (cancelled) return;
        if (!info) return setEntry({ status: 'not-found' });
        const existing = await extensionSession(code);
        if (cancelled) return;

        // clientId: per tab (sessionStorage), so two tabs without the extension are two
        // members; with the extension, the seat already open in this browser.
        const clientId = existing?.clientId ?? store.get('mellon.clientId', true) ?? randomId();
        store.set('mellon.clientId', clientId, true);
        const hostKey = `mellon.host.${code}`;
        if (existing?.hostToken && !store.get(hostKey)) store.set(hostKey, existing.hostToken);

        setEntry({
          status: 'ready',
          members: info.members,
          name: cleanNick(currentNick()?.name ?? existing?.name ?? ''),
          clientId,
          hostToken: store.get(hostKey) ?? undefined,
          viaExtension: hasExtensionHub(),
        });
      } catch (err) {
        if (!cancelled) setEntry({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  return entry;
}
