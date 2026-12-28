/**
 * « Ouvrir sur Netflix (YouTube…) et synchroniser »: asks the extension to open the video in
 * a new tab tied to OUR seat in the room (same clientId, same host token). We stay one
 * person in the list, and both tabs share one connection (extension/src/hub.ts).
 */
import { useState } from 'react';
import type { MediaSource } from '../../../shared/protocol.ts';
import { compareVersions } from '../../../shared/version.ts';
import { openOnPlatform } from '../core/extension.ts';
import { useRoom } from '../pages/room/room-context.tsx';
import { store } from '../ui.ts';

/** The extension version installed in this browser (its bridge marks <html>), or null. */
export const installedExtension = (): string | null => document.documentElement.dataset.mellonExtension ?? null;

/** First extension version that syncs on youtube.com. */
export const YOUTUBE_EXTENSION = '0.5.0';

/** The installed extension can sync this source in a tab of its site. */
export function extensionHandles(source: MediaSource): boolean {
  const installed = installedExtension();
  if (!installed) return false;
  return source.kind !== 'youtube' || compareVersions(installed, YOUTUBE_EXTENSION) >= 0;
}

export function useOpenOnPlatform(source: MediaSource): { open: () => Promise<string>; status: string } {
  const { code, session, me } = useRoom();
  const [status, setStatus] = useState('');

  async function open(): Promise<string> {
    if (!source.url) return '';
    setStatus('Ouverture…');
    const r = await openOnPlatform(source.url, {
      room: code,
      name: me?.name ?? '',
      clientId: session.clientId,
      hostToken: store.get(`mellon.host.${code}`) ?? undefined,
    });
    const message = !r
      ? 'L’extension ne répond pas : recharge la page.'
      : !r.ok
        ? (r.error ?? 'Impossible d’ouvrir l’onglet.')
        : source.kind === 'generic'
          ? 'Onglet ouvert. Clique sur l’icône Mellon dans cet onglet, puis « Activer sur cette page ».'
          : 'Onglet ouvert : lance la lecture, Mellon s’occupe du reste.';
    setStatus(message);
    return message;
  }

  return { open, status };
}
