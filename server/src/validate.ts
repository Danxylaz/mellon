/**
 * Validation des messages reçus. Tout ce qui vient du réseau est suspect :
 * on vérifie chaque champ avant de l'utiliser, et on refuse le reste.
 */
import type { ClientMessage, ControlMode, MediaSource, MemberStatus, SourceKind } from '../../shared/protocol.ts';

const STATUSES: MemberStatus[] = ['loading', 'ready', 'buffering', 'ad'];
const KINDS: SourceKind[] = ['youtube', 'file', 'netflix', 'prime', 'crunchyroll', 'disney', 'generic'];
const MODES: ControlMode[] = ['host', 'all'];

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function source(x: unknown): MediaSource | null {
  if (!isObj(x)) return null;
  if (!KINDS.includes(x.kind as SourceKind) || !isStr(x.id, 512) || !x.id) return null;
  if (x.title !== undefined && !isStr(x.title, 200)) return null;
  if (x.url !== undefined && !(isStr(x.url, 2048) && /^https?:\/\//.test(x.url))) return null;
  return { kind: x.kind as SourceKind, id: x.id, title: x.title as string | undefined, url: x.url as string | undefined };
}

export function parseClientMessage(raw: string): ClientMessage | null {
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!isObj(m) || typeof m.t !== 'string') return null;

  switch (m.t) {
    case 'hello':
      if (!isNum(m.v) || !isStr(m.room, 16) || !isStr(m.name, 200) || !isStr(m.clientId, 64) || !m.clientId) return null;
      if (m.hostToken !== undefined && !isStr(m.hostToken, 128)) return null;
      if (m.client !== 'web' && m.client !== 'extension') return null;
      return { t: 'hello', v: m.v, room: m.room, name: m.name, clientId: m.clientId, hostToken: m.hostToken as string | undefined, client: m.client };
    case 'ping':
      return isNum(m.c) ? { t: 'ping', c: m.c } : null;
    case 'control': {
      if (!['play', 'pause', 'seek', 'rate'].includes(m.action as string)) return null;
      if (!isNum(m.position) || m.position < 0 || m.position > 1e6 || !isNum(m.at) || !isNum(m.baseSeq)) return null;
      if (m.rate !== undefined && !isNum(m.rate)) return null;
      return { t: 'control', action: m.action as 'play', position: m.position, at: m.at, rate: m.rate as number | undefined, baseSeq: m.baseSeq };
    }
    case 'status':
      if (!STATUSES.includes(m.status as MemberStatus)) return null;
      if (m.contentId !== null && m.contentId !== undefined && !isStr(m.contentId, 512)) return null;
      return { t: 'status', status: m.status as MemberStatus, contentId: (m.contentId as string | undefined) ?? null };
    case 'source': {
      const s = source(m.source);
      return s ? { t: 'source', source: s } : null;
    }
    case 'chat':
      return isStr(m.text, 2000) ? { t: 'chat', text: m.text } : null;
    case 'rename':
      return isStr(m.name, 200) ? { t: 'rename', name: m.name } : null;
    case 'mode':
      return MODES.includes(m.mode as ControlMode) ? { t: 'mode', mode: m.mode as ControlMode } : null;
    case 'title':
      return isStr(m.title, 200) && m.title.trim() ? { t: 'title', title: m.title } : null;
    case 'forceResume':
      return { t: 'forceResume' };
    case 'transferHost':
      return isStr(m.to, 64) ? { t: 'transferHost', to: m.to } : null;
    default:
      return null;
  }
}

/** Nettoie un pseudo : espaces normalisés, caractères de contrôle retirés, longueur limitée. */
export function cleanName(name: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}
