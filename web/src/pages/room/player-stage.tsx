/**
 * The 16:9 area on the left of the room: the video when the site plays it (YouTube, server
 * files), a panel when it plays on a platform through the extension, or the video choice
 * when nothing is chosen yet.
 */
import { MonitorPlay } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { PLATFORM_LABEL, sourceKey } from '../../../../shared/platforms.ts';
import type { MediaSource } from '../../../../shared/protocol.ts';
import { isOutdated, type ExtensionInfo } from '../../../../shared/version.ts';
import { Button } from '@/components/ui/button.tsx';
import { SiteLink } from '@/lib/navigation.tsx';
import { openOnPlatform } from '../../core/extension.ts';
import { store } from '../../ui.ts';
import { MediaPlayer } from './media-player.tsx';
import { useRoom } from './room-context.tsx';
import { SourcePicker } from './source-picker.tsx';

/** The frame shared by the panels (same size and shape as the player). */
function StagePanel({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-60 w-full items-center justify-center rounded-lg border border-border bg-player p-6 sm:aspect-video sm:p-10">
      <div className="flex w-full max-w-xl flex-col items-center gap-4 text-center">{children}</div>
    </div>
  );
}

/** The installed extension is older than the server's: suggest the update. */
function useOutdatedExtension(): { installed: string; latest: string } | null {
  const [outdated, setOutdated] = useState<{ installed: string; latest: string } | null>(null);
  useEffect(() => {
    const installed = document.documentElement.dataset.mellonExtension;
    if (!installed) return;
    let cancelled = false;
    fetch('/api/extension')
      .then((r) => (r.ok ? (r.json() as Promise<ExtensionInfo>) : null))
      .then((info) => {
        if (!cancelled && info && isOutdated(installed, info.version)) setOutdated({ installed, latest: info.version });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return outdated;
}

/**
 * Source on a platform: everyone watches in a tab of the platform, with their own account,
 * and the extension syncs. The button asks the extension to open that tab with OUR seat in
 * the room (same clientId, same host token): we stay one person in the list, and both tabs
 * share one connection (see extension/src/hub.ts), so this page stays connected.
 */
function PlatformPanel({ source }: { source: MediaSource }) {
  const { code, session, me } = useRoom();
  const [status, setStatus] = useState('');
  const outdated = useOutdatedExtension();
  const generic = source.kind === 'generic';
  const where = generic ? source.title || 'un autre site' : (PLATFORM_LABEL[source.kind] ?? source.kind);
  const hasExtension = !!document.documentElement.dataset.mellonExtension;

  async function open() {
    if (!source.url) return;
    setStatus('Ouverture…');
    const r = await openOnPlatform(source.url, {
      room: code,
      name: me?.name ?? '',
      clientId: session.clientId,
      hostToken: store.get(`mellon.host.${code}`) ?? undefined,
    });
    setStatus(
      !r
        ? 'L’extension ne répond pas : recharge la page.'
        : !r.ok
          ? (r.error ?? 'Impossible d’ouvrir l’onglet.')
          : generic
            ? 'Onglet ouvert. Clique sur l’icône Mellon dans cet onglet, puis « Activer sur cette page ».'
            : 'Onglet ouvert : lance la lecture, Mellon s’occupe du reste.',
    );
  }

  return (
    <StagePanel>
      <MonitorPlay aria-hidden="true" className="size-10 text-decorative" />
      <p className="font-display text-title text-balance">
        {source.title && !generic ? `« ${source.title} » sur ${where}` : `Ce salon regarde sur ${where}.`}
      </p>
      <p className="text-body-sm text-balance text-muted-foreground">
        Chacun regarde dans son navigateur, avec son propre compte ; l’extension Mellon synchronise la lecture et affiche
        le chat par-dessus la vidéo.
      </p>
      {hasExtension && source.url && (
        <>
          <Button onClick={open}>{generic ? 'Ouvrir la page et synchroniser' : `Ouvrir sur ${where} et synchroniser`}</Button>
          <p role="status" className="text-body-sm text-muted-foreground empty:hidden">
            {status}
          </p>
        </>
      )}
      {!hasExtension && (
        <>
          <Button asChild>
            <SiteLink to="/extension">Installer l’extension Mellon</SiteLink>
          </Button>
          <p className="text-body-sm text-muted-foreground">Une fois installée, recharge cette page.</p>
        </>
      )}
      {outdated && (
        <p className="text-body-sm text-muted-foreground">
          Ton extension Mellon ({outdated.installed}) n’est pas à jour (dernière : {outdated.latest}).{' '}
          <Button asChild variant="link">
            <SiteLink to="/extension">Mettre à jour</SiteLink>
          </Button>
        </p>
      )}
    </StagePanel>
  );
}

function NoSource() {
  const { canControl } = useRoom();
  return (
    <StagePanel>
      {canControl ? (
        <>
          <h2 className="font-display text-title">Que regarde-t-on ?</h2>
          <SourcePicker idPrefix="stage-source" />
        </>
      ) : (
        <>
          <h2 className="font-display text-title">Installe-toi</h2>
          <p className="text-body text-muted-foreground">L’hôte va bientôt choisir une vidéo. En attendant, le chat est ouvert.</p>
        </>
      )}
    </StagePanel>
  );
}

export function PlayerStage() {
  const { room, state } = useRoom();
  const source = room.source;
  if (!source) return <NoSource />;
  if (source.kind === 'youtube' || source.kind === 'file') {
    // A new key = a new MediaPlayer (see media-player.tsx): another video, or the same
    // one chosen again (the server reset playback, so the player starts over).
    return <MediaPlayer key={`${sourceKey(source)}#${state.sourceVersion}`} source={source} />;
  }
  return <PlatformPanel source={source} />;
}
