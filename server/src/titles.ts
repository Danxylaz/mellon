/**
 * Titres des vidéos YouTube via oEmbed (API publique, sans clé) :
 *   https://www.youtube.com/oembed?url=…&format=json → { "title": "…", … }
 * Résultats gardés en mémoire pour ne pas redemander le même titre.
 */
import type { MediaSource } from '../../shared/protocol.ts';

const cache = new Map<string, string | undefined>();

export async function resolveTitle(source: MediaSource): Promise<string | undefined> {
  if (source.kind !== 'youtube') return undefined;
  if (cache.has(source.id)) return cache.get(source.id);
  const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(source.id)}`;
  const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
    signal: AbortSignal.timeout(3000),
  });
  const title = res.ok ? ((await res.json()) as { title?: unknown }).title : undefined;
  const clean = typeof title === 'string' ? title : undefined;
  if (cache.size > 1000) cache.clear();
  cache.set(source.id, clean);
  return clean;
}
