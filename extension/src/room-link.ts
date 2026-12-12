/** Lire un code de salon ou un lien vers un salon (popup et panneau des plateformes). */
import { ROOM_CODE_RE } from '../../shared/protocol.ts';
import { DEFAULT_SERVER } from './api.ts';

/** « ABC123 » → serveur par défaut ; « https://exemple.org/r/ABC123 » → ce serveur-là. */
export function parseRoom(input: string): { server: string; room: string } | null {
  const s = input.trim();
  const code = s.toUpperCase();
  if (ROOM_CODE_RE.test(code)) return { server: DEFAULT_SERVER, room: code };
  try {
    const u = new URL(s);
    const m = /\/r\/([A-Za-z0-9]{6})\/?$/.exec(u.pathname);
    if (m && ROOM_CODE_RE.test(m[1]!.toUpperCase()) && /^https?:$/.test(u.protocol)) return { server: u.origin, room: m[1]!.toUpperCase() };
  } catch { /* pas un lien */ }
  return null;
}
