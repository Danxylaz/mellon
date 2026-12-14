import { Link } from 'react-router';
import { Button } from '@/components/ui/button.tsx';
import { Brand } from '@/components/brand.tsx';

export function NotFoundPage() {
  return (
    <div className="min-h-dvh">
      <header className="flex h-18 items-center border-b border-border px-page-x">
        <Brand />
      </header>
      <main className="mx-auto flex max-w-md flex-col items-center gap-4 px-page-x py-24 text-center">
        <h1 className="font-display text-title">Page introuvable</h1>
        <p className="text-muted-foreground">Cette adresse ne mène nulle part.</p>
        <Button asChild>
          <Link to="/">Retour à l’accueil</Link>
        </Button>
      </main>
    </div>
  );
}
