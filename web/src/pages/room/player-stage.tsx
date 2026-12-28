/**
 * The 16:9 area on the left of the room: the video when the site plays it (YouTube, server
 * files), a panel when it plays on a platform through the extension, or the video choice
 * when nothing is chosen yet.
 */
import { MonitorPlay } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PLATFORM_LABEL, sourceKey } from '../../../../shared/platforms.ts';
import type { MediaSource } from '../../../../shared/protocol.ts';
import { isOutdated, type ExtensionInfo } from '../../../../shared/version.ts';
import { Button } from '@/components/ui/button.tsx';
import { SiteLink } from '@/lib/navigation.tsx';
import { installedExtension, useOpenOnPlatform } from '../../hooks/use-open-on-platform.ts';
import { MediaPlayer } from './media-player.tsx';
import { useRoom } from './room-context.tsx';
import { SourcePicker } from './source-picker.tsx';
import { StagePanel } from './stage-panel.tsx';
import { PlayingInYouTubeTab } from './youtube-elsewhere.tsx';

/** The installed extension is older than the server's: suggest the update. */
function useOutdatedExtension(): { installed: string; latest: string } | null {
  const [outdated, setOutdated] = useState<{ installed: string; latest: string } | null>(null);
  useEffect(() => {
    const installed = installedExtension();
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
 * and the extension syncs. The button opens that tab on OUR seat (useOpenOnPlatform), so
 * this page stays connected.
 */
function PlatformPanel({ source }: { source: MediaSource }) {
  const { open, status } = useOpenOnPlatform(source);
  const outdated = useOutdatedExtension();
  const generic = source.kind === 'generic';
  const where = generic ? source.title || 'un autre site' : (PLATFORM_LABEL[source.kind] ?? source.kind);
  const hasExtension = !!installedExtension();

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
          <Button onClick={() => void open()}>{generic ? 'Ouvrir la page et synchroniser' : `Ouvrir sur ${where} et synchroniser`}</Button>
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
  // YouTube played in a tab of our seat (extension): the site's player makes way.
  if (source.kind === 'youtube' && state.playingElsewhere === sourceKey(source)) return <PlayingInYouTubeTab />;
  if (source.kind === 'youtube' || source.kind === 'file') {
    // A new key = a new MediaPlayer (see media-player.tsx): another video, or the same
    // one chosen again (the server reset playback, so the player starts over).
    return <MediaPlayer key={`${sourceKey(source)}#${state.sourceVersion}`} source={source} />;
  }
  return <PlatformPanel source={source} />;
}
