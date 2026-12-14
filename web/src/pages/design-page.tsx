/**
 * Theme preview (/design), migration step 1: every DESIGN.md token and the adapted
 * shadcn/ui components on one page, to check the theme by eye. Removed once the real
 * pages are migrated.
 */
import { Link2, Pause } from 'lucide-react';
import { toast } from 'sonner';
import { Brand } from '@/components/brand.tsx';
import { Logo } from '@/components/logo.tsx';
import { Avatar, AvatarFallback } from '@/components/ui/avatar.tsx';
import { Badge } from '@/components/ui/badge.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog.tsx';
import { Input } from '@/components/ui/input.tsx';
import { Label } from '@/components/ui/label.tsx';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.tsx';

// Static class names (not built from strings): Tailwind only generates the classes it can
// read in the source code.
const SWATCHES = [
  ['background', 'bg-background'],
  ['surface', 'bg-card'],
  ['surface-raised', 'bg-surface-raised'],
  ['player', 'bg-player'],
  ['border', 'bg-border'],
  ['input-border', 'bg-input'],
  ['foreground', 'bg-foreground'],
  ['muted-foreground', 'bg-muted-foreground'],
  ['decorative', 'bg-decorative'],
  ['primary', 'bg-primary'],
  ['primary-hover', 'bg-primary-hover'],
  ['silver', 'bg-silver'],
  ['destructive', 'bg-destructive'],
  ['avatar-1', 'bg-avatar-1'],
  ['avatar-2', 'bg-avatar-2'],
  ['avatar-3', 'bg-avatar-3'],
  ['avatar-4', 'bg-avatar-4'],
] as const;

const MEMBERS = [
  { name: 'Léa', tone: 1, state: 'hôte' },
  { name: 'Hugo', tone: 2, state: 'prêt' },
  { name: 'Inès', tone: 3, state: 'chargement…' },
  { name: 'Malik', tone: 4, state: 'prêt' },
] as const;

export function DesignPage() {
  return (
    <div className="min-h-dvh">
      <header className="flex h-18 items-center border-b border-border px-page-x">
        <Brand />
      </header>

      <main className="mx-auto flex max-w-260 flex-col gap-10 px-page-x py-10">
        <section className="flex flex-col gap-3">
          <h1 className="font-display text-display-sm sm:text-display">Thème Mellon</h1>
          <p className="text-muted-foreground">Aperçu des tokens de DESIGN.md et des composants shadcn/ui adaptés.</p>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="font-display text-title">Logo (provisoire)</h2>
          <div className="flex items-end gap-6">
            <Logo size={16} />
            <Logo size={26} />
            <Logo size={48} />
            <Logo size={96} title="Mellon" />
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="font-display text-title">Couleurs</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {SWATCHES.map(([name, cls]) => (
              <li key={name} className="flex flex-col gap-1.5">
                <span className={`h-12 rounded-md border border-border ${cls}`} />
                <span className="text-caption text-muted-foreground">{name}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-display text-title">Typographie</h2>
          <p className="font-display text-display-sm sm:text-display">On regarde ensemble</p>
          <p className="font-display text-title">Soirée court-métrages – partie 2</p>
          <p className="text-body">Texte courant en Inter 16 px.</p>
          <p className="text-body-sm text-muted-foreground">Séries, films et vidéos synchronisés entre amis.</p>
          <p className="text-label">Libellé · Ton pseudo</p>
          <p className="text-caption text-muted-foreground">Léa a reculé à 23:58</p>
          <p className="text-code tabular-nums">K7F-2QX</p>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="font-display text-title">Boutons</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Button>Créer le salon</Button>
            <Button variant="outline">Entrer</Button>
            <Button variant="secondary">Annuler</Button>
            <Button variant="ghost">Fermer</Button>
            <Button variant="destructive">Quitter</Button>
            <Button size="sm">
              <Link2 aria-hidden="true" />
              Inviter
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-lg" aria-label="Pause">
                  <Pause aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Pause (Espace)</TooltipContent>
            </Tooltip>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline">Ouvrir un dialogue</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Changer de pseudo</DialogTitle>
                  <DialogDescription>Il change aussi dans l’extension Mellon et dans tes autres onglets.</DialogDescription>
                </DialogHeader>
              </DialogContent>
            </Dialog>
            <Button variant="link" onClick={() => toast('Lien copié')}>
              Afficher une notification
            </Button>
          </div>
        </section>

        <section className="grid gap-5 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Créer un salon</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="design-nick">Ton pseudo</Label>
                <Input id="design-nick" placeholder="Léa" />
              </div>
              <div className="flex flex-col gap-2">
                <Label id="design-mode">Qui contrôle la lecture ?</Label>
                <ToggleGroup type="single" variant="segmented" defaultValue="host" aria-labelledby="design-mode">
                  <ToggleGroupItem value="host">Moi seul</ToggleGroupItem>
                  <ToggleGroupItem value="all">Tout le monde</ToggleGroupItem>
                </ToggleGroup>
              </div>
              <Button>Créer le salon</Button>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Sur le canapé · 4</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-3">
                {MEMBERS.map((m) => (
                  <li key={m.name} className="flex items-center gap-3">
                    <Avatar>
                      <AvatarFallback tone={m.tone}>{m.name[0]}</AvatarFallback>
                    </Avatar>
                    <span className="flex-1">{m.name}</span>
                    <span
                      className={
                        m.state === 'hôte'
                          ? 'text-caption text-primary'
                          : m.state === 'prêt'
                            ? 'text-caption text-silver'
                            : 'text-caption text-muted-foreground'
                      }
                    >
                      {m.state}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="font-display text-title">Puces et états</h2>
          <div className="flex flex-wrap gap-3">
            <Badge variant="chip">YouTube · sans extension</Badge>
            <Badge variant="chip-outline">Netflix</Badge>
            <Badge variant="chip-outline">Prime Video</Badge>
            <Badge variant="status">
              <span className="size-2 rounded-full bg-silver" aria-hidden="true" />
              Synchronisé · écart 12 ms
            </Badge>
            <Badge variant="destructive">Connexion perdue</Badge>
          </div>
        </section>
      </main>
    </div>
  );
}
