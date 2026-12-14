/**
 * Home page (DESIGN.md › Layout › Home): heading, the "Créer un salon" and "Rejoindre des
 * amis" cards side by side (stacked on mobile), then the platforms Mellon works with.
 */
import { SiteHeader } from '@/components/site-header.tsx';
import { Badge } from '@/components/ui/badge.tsx';
import { Button } from '@/components/ui/button.tsx';
import { useNickname } from '@/hooks/use-nickname.ts';
import { SiteLink } from '@/lib/navigation.tsx';
import { CreateRoomCard } from './home/create-room-card.tsx';
import { JoinRoomCard } from './home/join-room-card.tsx';

const PLATFORMS = ['Netflix', 'Prime Video', 'Crunchyroll', 'Disney+'];

export function HomePage() {
  // One nickname for both cards: the hook is called here and passed down as props.
  const [nickname, saveNickname] = useNickname();

  return (
    <div className="min-h-dvh">
      {/* React 19 moves <title> into <head> by itself. */}
      <title>Mellon</title>
      <SiteHeader>
        <Button asChild variant="link">
          <SiteLink to="/extension">Installer l’extension</SiteLink>
        </Button>
      </SiteHeader>

      <main className="mx-auto flex max-w-260 flex-col items-center gap-10 px-page-x pt-16 pb-20">
        <section className="flex flex-col items-center gap-6 text-center">
          <h1 className="font-display text-display-sm text-balance sm:text-display">On regarde ensemble, chacun chez soi.</h1>
          <p className="max-w-xl text-body text-balance text-muted-foreground">
            Séries, films et vidéos synchronisés entre amis, avec un chat à côté.
          </p>
        </section>

        <div className="grid w-full gap-5 md:grid-cols-2">
          <CreateRoomCard nickname={nickname} saveNickname={saveNickname} />
          <JoinRoomCard nickname={nickname} saveNickname={saveNickname} />
        </div>

        <ul className="flex flex-wrap justify-center gap-3" aria-label="Plateformes compatibles">
          <li>
            <Badge variant="chip">YouTube · sans extension</Badge>
          </li>
          {PLATFORMS.map((name) => (
            <li key={name}>
              <Badge variant="chip-outline">{name}</Badge>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
