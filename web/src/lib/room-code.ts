/**
 * Room codes. The server's code is 6 characters (shared/protocol.ts, ROOM_CODE_RE) and the
 * URL stays /r/K7F2QX; the site displays it as "K7F-2QX", which is easier to read aloud
 * and to copy by hand.
 */
import { extractRoomCode } from '../ui.ts';

/** "K7F2QX" → "K7F-2QX". */
export function formatRoomCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/**
 * A code typed or pasted by someone: "K7F-2QX", "k7f 2qx", "K7F2QX", or a full invite link
 * (".../r/K7F2QX"). Returns the 6-character code, or null.
 *
 * Only a dash or spaces between the two halves of the code are removed, so a dash
 * elsewhere (in a host name, for instance) does not turn garbage into a valid code.
 */
export function parseRoomCode(input: string): string | null {
  const joined = input.trim().replace(/([A-Za-z0-9]{3})[\s-]+([A-Za-z0-9]{3})(\/?)$/, '$1$2$3');
  return extractRoomCode(joined);
}
