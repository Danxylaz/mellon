/**
 * /extension (DESIGN.md › Layout › Extension): what the extension does, its download for
 * Chrome and for Firefox with the install steps, how to update it, how it works, privacy.
 *
 * The extension's bridge script marks <html data-mellon-extension="0.3.0"> at
 * document_start, before this page runs: reading it once is enough.
 */
import { CircleAlert, CircleCheck, Download } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { isOutdated, type ExtensionInfo } from '../../../shared/version.ts';
import { SiteHeader } from '@/components/site-header.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.tsx';
import { SiteLink } from '@/lib/navigation.tsx';

/** The latest version, as announced by the server (null while loading or unavailable). */
function useLatestVersion(): string | null {
  const [latest, setLatest] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/extension')
      .then((r) => (r.ok ? (r.json() as Promise<ExtensionInfo>) : null))
      .then((info) => !cancelled && info && setLatest(info.version))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return latest;
}

function InstallStatus() {
  const installed = document.documentElement.dataset.mellonExtension;
  const latest = useLatestVersion();
  if (installed && latest && isOutdated(installed, latest)) {
    return (
      <Alert role="status">
        <CircleAlert aria-hidden="true" />
        <AlertDescription>
          Ton extension Mellon ({installed}) n’est pas à jour : la version {latest} est disponible. Télécharge-la
          ci-dessous et suis « Mettre à jour ».
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <>
      {installed && (
        <Alert>
          <CircleCheck aria-hidden="true" />
          <AlertDescription>L’extension Mellon {installed} est installée dans ce navigateur.</AlertDescription>
        </Alert>
      )}
      {latest && <p className="text-caption text-muted-foreground">Dernière version : {latest}</p>}
    </>
  );
}

/**
 * Addresses to type (chrome://extensions…). The `code` style without its letter spacing,
 * which is meant for room codes; long addresses break only when they overflow (phones).
 */
function Code({ children }: { children: ReactNode }) {
  return <code className="text-code tracking-normal wrap-anywhere text-foreground">{children}</code>;
}

/** Numbered steps. */
function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex list-decimal flex-col gap-2 pl-5 text-body marker:text-muted-foreground">{children}</ol>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-display text-title">{title}</h2>
      {children}
    </section>
  );
}

function DownloadCard({ title, file, label, children }: { title: string; file: string; label: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <Button asChild>
          <a href={`/downloads/${file}`} download>
            <Download aria-hidden="true" />
            {label}
          </a>
        </Button>
        {children}
      </CardContent>
    </Card>
  );
}

export function ExtensionPage() {
  return (
    <div className="min-h-dvh">
      <title>Extension · Mellon</title>
      <SiteHeader>
        <Button asChild variant="link">
          <SiteLink to="/">Créer un salon</SiteLink>
        </Button>
      </SiteHeader>

      <main className="mx-auto flex max-w-260 flex-col gap-12 px-page-x pt-16 pb-20">
        <section className="flex flex-col gap-6">
          <h1 className="font-display text-display-sm text-balance sm:text-display">L’extension Mellon</h1>
          <p className="max-w-2xl text-body text-muted-foreground">
            Pour regarder <strong className="text-foreground">Netflix, Prime Video, Crunchyroll, Disney+</strong> (et la
            plupart des sites de vidéo) ensemble. Chacun regarde avec <strong className="text-foreground">son propre compte</strong>
            {'\u00a0'}: Mellon ne diffuse aucune vidéo, il synchronise seulement lecture, pause et position, et affiche le chat
            par-dessus.
          </p>
          <InstallStatus />
        </section>

        <div className="grid w-full gap-5 md:grid-cols-2">
          <DownloadCard title="Chrome, Edge, Brave…" file="mellon-chrome.zip" label="Télécharger pour Chrome">
            <Steps>
              <li>
                Décompresse le fichier zip dans un dossier que tu garderas (par exemple <Code>Documents/mellon</Code>).
              </li>
              <li>
                Ouvre <Code>chrome://extensions</Code> (ou <Code>edge://extensions</Code>).
              </li>
              <li>
                Active le <strong>Mode développeur</strong> (en haut à droite).
              </li>
              <li>
                Clique sur <strong>Charger l’extension non empaquetée</strong> et choisis le dossier.
              </li>
              <li>Épingle l’icône Mellon dans la barre d’outils (icône en forme de pièce de puzzle).</li>
            </Steps>
          </DownloadCard>
          <DownloadCard title="Firefox" file="mellon-firefox.zip" label="Télécharger pour Firefox">
            <Steps>
              <li>
                Ouvre <Code>about:debugging#/runtime/this-firefox</Code>.
              </li>
              <li>
                Clique sur <strong>Charger un module complémentaire temporaire…</strong> et choisis le fichier zip (sans le
                décompresser).
              </li>
              <li>
                Dans <Code>about:addons</Code>, Mellon, <strong>Permissions</strong> : autorise l’accès aux sites de
                streaming.
              </li>
            </Steps>
            <p className="text-body-sm text-muted-foreground">
              Un module « temporaire » disparaît au redémarrage de Firefox. Pour une installation durable, il faut le faire
              signer par Mozilla (gratuit, voir le README).
            </p>
          </DownloadCard>
        </div>

        <Section title="Mettre à jour">
          <p className="text-body">
            Installée hors des boutiques, l’extension ne se met pas à jour toute seule. Quand une version plus récente
            sort, Mellon le signale : sur l’icône Mellon, dans le panneau sur la vidéo et sur cette page.
          </p>
          <Steps>
            <li>
              <strong>Chrome, Edge…</strong> : télécharge le nouveau zip, remplace le contenu de ton dossier Mellon par
              celui du zip, puis clique sur ↻ sur la carte Mellon dans <Code>chrome://extensions</Code>. Recharge ensuite
              tes onglets de streaming.
            </li>
            <li>
              <strong>Firefox</strong> : dans <Code>about:debugging#/runtime/this-firefox</Code>, retire l’ancien module
              puis charge le nouveau zip.
            </li>
          </Steps>
        </Section>

        <Section title="Comment ça marche">
          <Steps>
            <li>
              Sur Mellon, l’hôte ouvre un salon et colle le lien de l’épisode (par exemple{' '}
              <Code>https://www.netflix.com/watch/…</Code>).
            </li>
            <li>
              Chacun clique sur <strong>« Ouvrir sur Netflix et synchroniser »</strong> dans le salon : l’onglet s’ouvre,
              déjà relié au salon.
            </li>
            <li>
              Lance la lecture : Mellon se cale sur les autres. Pause, avance, retour… tout le monde suit. Si quelqu’un
              charge ou a une publicité, les autres attendent.
            </li>
            <li>Quand l’hôte passe à l’épisode suivant, le salon suit, et chacun voit un lien pour y aller.</li>
          </Steps>
          <p className="text-body-sm text-muted-foreground">
            Autre possibilité : ouvrir soi-même la vidéo, cliquer sur l’icône Mellon et coller le code du salon. Sur un site
            sans adaptateur dédié, l’icône propose d’« activer » Mellon sur la page (l’accès est demandé pour ce site
            uniquement).
          </p>
          <p className="text-body-sm text-muted-foreground">
            YouTube se regarde directement dans le salon. Si une vidéo refuse le lecteur du salon (ou demande d’être
            connecté), <strong>« Ouvrir sur YouTube et synchroniser »</strong> l’ouvre sur youtube.com, synchronisée de
            la même façon. Sur YouTube, le panneau Mellon reste discret : un bouton rond, qui ne rejoint un salon que si
            tu le demandes.
          </p>
        </Section>

        <Section title="Vie privée">
          <p className="text-body">
            L’extension n’agit que sur les sites de streaming listés et sur les sites où tu l’actives. Elle envoie au
            serveur Mellon uniquement ton pseudo, tes messages, tes actions de lecture et l’identifiant de l’épisode
            regardé. Ni identifiants de compte, ni historique, ni vidéo.
          </p>
        </Section>
      </main>
    </div>
  );
}
