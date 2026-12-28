/**
 * Watching a YouTube room on youtube.com, with the extension (extension/src/adapters/youtube.ts).
 * The site's own player stays the default; these are the ways out of it:
 *  - OpenOnYouTubeButton: « Ouvrir sur YouTube et synchroniser », in the title row;
 *  - YouTubeRefused: the video refuses the embedded player (errors 101/150/152, which an
 *    age restriction also gives): open it on YouTube, or install the extension;
 *  - PlayingInYouTubeTab: a tab of our seat plays it on YouTube, so the site's player
 *    makes way (no double sound) until « Revenir au lecteur du site ».
 */
import { MonitorPlay, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { MediaSource } from '../../../../shared/protocol.ts';
import { Button } from '@/components/ui/button.tsx';
import { SiteLink } from '@/lib/navigation.tsx';
import { extensionHandles, installedExtension, useOpenOnPlatform, YOUTUBE_EXTENSION } from '../../hooks/use-open-on-platform.ts';
import { useRoom } from './room-context.tsx';
import { StagePanel } from './stage-panel.tsx';

const OPEN_LABEL = 'Ouvrir sur YouTube et synchroniser';

export function OpenOnYouTubeButton({ source }: { source: MediaSource }) {
  const { open } = useOpenOnPlatform(source);
  if (!extensionHandles(source)) return null;
  return (
    <Button variant="outline" size="sm" onClick={() => void open().then((message) => toast(message))}>
      {OPEN_LABEL}
    </Button>
  );
}

export function YouTubeRefused({ source }: { source: MediaSource }) {
  const { open, status } = useOpenOnPlatform(source);
  const installed = installedExtension();
  const canSync = extensionHandles(source);
  return (
    <StagePanel>
      <TriangleAlert aria-hidden="true" className="size-10 text-decorative" />
      {/* Announced as it appears (the video was expected to start). */}
      <div role="alert" className="flex flex-col items-center gap-4">
        <h2 className="font-display text-title text-balance">YouTube ne permet pas de lire cette vidéo ici</h2>
        <p className="text-body-sm text-balance text-muted-foreground">
          Son propriétaire a pu désactiver la lecture hors de YouTube, ou elle demande d’être connecté (restriction
          d’âge). Avec l’extension Mellon, chacun la regarde sur YouTube, synchronisée avec le salon.
        </p>
      </div>
      {canSync ? (
        <>
          <Button onClick={() => void open()}>{OPEN_LABEL}</Button>
          <p role="status" className="text-body-sm text-muted-foreground empty:hidden">
            {status}
          </p>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button asChild>
            <SiteLink to="/extension">
              {installed ? `Mettre à jour l’extension (${YOUTUBE_EXTENSION} ou plus)` : 'Installer l’extension Mellon'}
            </SiteLink>
          </Button>
          {source.url && (
            <Button asChild variant="outline">
              <a href={source.url} target="_blank" rel="noopener noreferrer">
                Regarder sur YouTube
              </a>
            </Button>
          )}
        </div>
      )}
    </StagePanel>
  );
}

export function PlayingInYouTubeTab() {
  const { session } = useRoom();
  return (
    <StagePanel>
      <MonitorPlay aria-hidden="true" className="size-10 text-decorative" />
      <h2 className="font-display text-title text-balance">Tu regardes dans l’onglet YouTube</h2>
      <p className="text-body-sm text-balance text-muted-foreground">
        Mellon y synchronise la lecture avec le salon. Le lecteur du site attend ici, pour que tu n’entendes pas la vidéo
        deux fois.
      </p>
      <Button variant="outline" onClick={() => session.takeOverPlayback()}>
        Revenir au lecteur du site
      </Button>
    </StagePanel>
  );
}
