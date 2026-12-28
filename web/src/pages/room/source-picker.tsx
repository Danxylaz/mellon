/**
 * « Que regarde-t-on ? »: one field for any link (YouTube, Netflix, Prime Video,
 * Crunchyroll, Disney+, or another site for the extension's generic adapter), then the
 * videos hosted on the Mellon server.
 */
import { Film } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { parsePlatformUrl } from '../../../../shared/platforms.ts';
import type { MediaSource } from '../../../../shared/protocol.ts';
import { Button } from '@/components/ui/button.tsx';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field.tsx';
import { Input } from '@/components/ui/input.tsx';
import { SiteLink } from '@/lib/navigation.tsx';
import { formatSize } from '../../ui.ts';
import { parseYouTube } from '../../youtube-url.ts';
import { useRoom } from './room-context.tsx';

interface MediaFile {
  path: string;
  size: number;
}

type FileList = { status: 'loading' } | { status: 'error' } | { status: 'ready'; files: MediaFile[] };

/** The videos in the server's media/ folder. */
function useMediaFiles(code: string): FileList {
  const [list, setList] = useState<FileList>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/rooms/${code}/media`)
      .then((r) => (r.ok ? (r.json() as Promise<{ files: MediaFile[] }>) : Promise.reject(new Error(String(r.status)))))
      .then(({ files }) => !cancelled && setList({ status: 'ready', files }))
      .catch(() => !cancelled && setList({ status: 'error' }));
    return () => {
      cancelled = true;
    };
  }, [code]);
  return list;
}

const fileTitle = (path: string) => path.replace(/\.[^.]+$/, '').split('/').pop() ?? path;

export function SourcePicker({ idPrefix = 'source' }: { idPrefix?: string }) {
  const { code, session } = useRoom();
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const files = useMediaFiles(code);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // YouTube first: played on the site itself, no extension needed.
    const yt = parseYouTube(link);
    if (yt) {
      const source: MediaSource = { kind: 'youtube', id: yt.id, url: `https://www.youtube.com/watch?v=${yt.id}` };
      return session.setSource(source, yt.start);
    }
    const source = parsePlatformUrl(link);
    if (!source) {
      setError(
        !link.trim()
          ? 'Colle le lien de la vidéo.'
          : /netflix|primevideo|amazon|crunchyroll|disneyplus/i.test(link)
            ? 'Ouvre l’épisode ou le film sur la plateforme, puis copie le lien de la page de lecture.'
            : /youtube|youtu\.be/i.test(link)
              ? 'Colle le lien d’une vidéo YouTube (sa page de lecture).'
              : 'Ce n’est pas un lien valide.',
      );
      return;
    }
    session.setSource(source);
  }

  const linkId = `${idPrefix}-link`;
  return (
    <div className="flex w-full flex-col gap-6 text-left">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
        <Field data-invalid={!!error || undefined}>
          <FieldLabel htmlFor={linkId}>Lien de la vidéo</FieldLabel>
          <div className="flex gap-2">
            <Input
              id={linkId}
              type="url"
              inputMode="url"
              value={link}
              onChange={(e) => {
                setLink(e.target.value);
                setError(null);
              }}
              placeholder="https://www.youtube.com/watch?v=…"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!error || undefined}
              aria-describedby={error ? `${linkId}-error` : `${linkId}-hint`}
            />
            <Button type="submit">Regarder</Button>
          </div>
          {error ? (
            <FieldError id={`${linkId}-error`}>{error}</FieldError>
          ) : (
            <FieldDescription id={`${linkId}-hint`}>
              YouTube se regarde ici. Pour Netflix, Prime Video, Crunchyroll ou Disney+, chacun regarde avec son propre
              compte et <SiteLink to="/extension">l’extension Mellon</SiteLink> synchronise.
            </FieldDescription>
          )}
        </Field>
      </form>

      <section aria-labelledby={`${idPrefix}-files`} className="flex flex-col gap-2">
        <h3 id={`${idPrefix}-files`} className="text-label text-muted-foreground">
          Vidéos du serveur
        </h3>
        {files.status === 'loading' && <p className="text-body-sm text-muted-foreground">Chargement…</p>}
        {files.status === 'error' && <p className="text-body-sm text-muted-foreground">Liste indisponible.</p>}
        {files.status === 'ready' && files.files.length === 0 && (
          <p className="text-body-sm text-muted-foreground">
            Aucune vidéo pour l’instant. Dépose des fichiers <code className="text-code">.mp4</code> ou{' '}
            <code className="text-code">.webm</code> dans le dossier <code className="text-code">media/</code> du serveur.
          </p>
        )}
        {files.status === 'ready' && files.files.length > 0 && (
          <ul className="flex flex-col gap-1">
            {files.files.map((f) => (
              <li key={f.path}>
                <Button
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => session.setSource({ kind: 'file', id: f.path, title: fileTitle(f.path) })}
                >
                  <Film aria-hidden="true" className="text-decorative" />
                  <span className="min-w-0 flex-1 truncate text-left">{f.path}</span>
                  <span className="text-caption text-muted-foreground">{formatSize(f.size)}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
