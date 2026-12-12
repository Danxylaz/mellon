/**
 * Extrait l'identifiant (11 caractères) d'un lien YouTube, quelle que soit sa forme :
 *   https://www.youtube.com/watch?v=ID&t=1m30s     https://youtu.be/ID?t=90
 *   https://www.youtube.com/shorts/ID              https://www.youtube.com/embed/ID
 *   https://www.youtube.com/live/ID                https://music.youtube.com/watch?v=ID
 *   ou l'identifiant seul.
 */
const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function parseYouTube(input: string): { id: string; start: number } | null {
  const s = input.trim();
  if (ID_RE.test(s)) return { id: s, start: 0 };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;

  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1] ?? null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1] ?? null;
  }
  if (!id || !ID_RE.test(id)) return null;
  return { id, start: parseTime(url.searchParams.get('t') ?? url.searchParams.get('start')) };
}

/** « 90 », « 90s », « 1m30s », « 1h2m3s » → secondes. */
function parseTime(t: string | null): number {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}
