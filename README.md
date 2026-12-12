# Mellon

Site de **watch party** : regarder des vidéos ensemble, avec la lecture synchronisée et un chat.

- **YouTube** et **vidéos hébergées sur le serveur** : tout se passe sur le site, rien à installer. On partage un lien, c'est tout.
- **Netflix, Prime Video, Crunchyroll, Disney+…** : le serveur ne diffuse **aucune** vidéo protégée et ne contourne aucun DRM. Chacun regarde avec son propre compte dans son navigateur, et une extension synchronise les lecteurs en relayant play/pause/position via le serveur.

État d'avancement : ✅ 1. serveur et salons · ✅ 2. site + YouTube + chat · ✅ 3. déploiement HTTPS · ✅ 4. extension (Netflix, Prime Video, Crunchyroll, Disney+) · ✅ 5. adaptateur générique

---

## Lancer le serveur

Prérequis : Node.js ≥ 22.

```bash
npm install
npm run dev        # build + surveillance des fichiers + relance auto, sur http://localhost:3000
```

Autres commandes :

| Commande | Rôle |
|---|---|
| `npm run build` | build de production dans `dist/` |
| `npm start` | lance `dist/server/main.js` (après un build) |
| `npm test` | tests du serveur (vrais clients WebSocket contre le vrai serveur) |
| `npm run typecheck` | vérification des types TypeScript |

**Tester à plusieurs sans déploiement** : ouvre le salon dans deux navigateurs différents (ou une fenêtre normale + une privée). Sans l'extension, deux onglets du même navigateur fonctionnent aussi : chaque onglet est un participant distinct. Avec l'extension, les onglets d'un même navigateur partagent la même place dans le salon (voir « Une connexion partagée »).

**Depuis ton PC, sur le serveur distant** : `ssh -L 3000:localhost:3000 ubuntu@<ip>` puis ouvre http://localhost:3000.

### Configuration (variables d'environnement)

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | port HTTP |
| `HOST` | `127.0.0.1` | interface d'écoute (`127.0.0.1` = seul Caddy, sur la même machine, peut joindre Node) |
| `MEDIA_DIR` | `media` | dossier des vidéos hébergées |
| `WEB_DIR` | `dist/web` | fichiers du site |
| `TRUST_PROXY` | `0` | `1` derrière Caddy : utilise `X-Forwarded-For` pour l'IP du client |
| `WAIT_TIMEOUT_MS` | `30000` | attente max de quelqu'un qui bufferise avant de repartir sans lui |
| `GRACE_MS` | `15000` | délai avant de considérer qu'un participant déconnecté est parti |
| `EMPTY_TTL_MS` | `600000` | un salon vide disparaît après ce délai |
| `RESOLVE_TITLES` | `1` | `0` pour ne pas demander les titres YouTube (oEmbed) |

### Vidéos hébergées

Dépose des fichiers `.mp4` (H.264/AAC) ou `.webm` dans `media/` (sous-dossiers acceptés). Ils apparaissent dans « Choisir une vidéo ». Ils ne sont accessibles qu'avec un code de salon valide. **N'y mets que des vidéos que tu as le droit de diffuser.**

Astuce : pour qu'une vidéo démarre vite, déplace son index au début du fichier :
`ffmpeg -i film.mp4 -c copy -movflags +faststart film-web.mp4`

---

## Architecture

```
shared/            protocole commun (types des messages), horloge, calcul de position
server/src/        serveur Node : HTTP (pages, API, vidéos) + WebSocket (/ws) + salons
web/public/        HTML/CSS statiques
web/src/core/      client WebSocket + moteur de synchronisation (réutilisés par l'extension)
web/src/players/   lecteurs : YouTube (API IFrame) et <video>
extension/         extension MV3 (Chrome/Edge + Firefox) : voir plus bas
shared/platforms.ts  liens Netflix/Prime/… → identifiant de contenu (site ET extension)
test/              tests
scripts/build.mjs  build esbuild
```

### Le protocole (`shared/protocol.ts`)

Messages JSON avec un champ `t`. Le client se présente (`hello`), puis envoie des commandes (`control`), son état (`status` : `loading` / `ready` / `buffering` / `ad`) et des messages de chat. Le serveur répond avec un instantané complet du salon (`room`) à chaque changement — simple et sans risque de désynchronisation de l'état.

### La synchronisation, en bref

1. **Horloge commune** — chaque client estime l'écart entre son horloge et celle du serveur (ping/pong, façon NTP, médiane des meilleures mesures).
2. **État de référence** — le serveur garde `{ playing, position, rate, updatedAt, seq }`. Position attendue à l'instant *t* : `position + (t − updatedAt) × rate`. Les commandes sont datées par le client (`at`), donc la latence réseau est compensée des deux côtés.
3. **Dérive** — toutes les 500 ms, chaque client compare sa position à la position attendue et se recale si l'écart dépasse 1 s.
4. **Attente** — si quelqu'un bufferise (> 1 s) ou a une pub, le serveur met tout le monde en pause, puis relance quand tout le monde est prêt (30 s max, ou plus tôt si l'hôte le décide).
5. **Pas de boucles** — un événement du lecteur n'est envoyé au serveur *que s'il contredit l'état partagé*. Appliquer « play » reçu du serveur fait émettre « play » au lecteur, mais l'état dit déjà « en lecture » : rien n'est renvoyé.
6. **Sauts détectés par le moteur** — si la position bouge bien plus que le temps écoulé, c'est que l'utilisateur a sauté : on le traite comme une action plutôt que de « corriger ». Utile pour les lecteurs sans événement `seeked` fiable (YouTube, et plus tard certains sites).

### Lecture automatique

Les navigateurs bloquent la lecture avec le son tant que l'utilisateur n'a pas interagi avec la page. Le pseudo n'est demandé qu'à la première visite (il est ensuite retenu par le navigateur, et se change avec le bouton ✎ à côté de son nom) : ce premier clic compte comme interaction. Si la lecture est bloquée, un bouton « Rejoindre la lecture » apparaît. Un participant bloqué ne met pas les autres en pause.

---

## Déploiement (https://mellon.grpbingo.win)

```
navigateur ──https/wss──▶ Caddy :443 ──http/ws──▶ Node 127.0.0.1:3000 (service mellon)
```

- **Caddy** (dépôt officiel + module `caddy-dns/cloudflare`) termine le TLS et relaie tout, WebSocket compris, vers Node. Config : [`deploy/Caddyfile`](deploy/Caddyfile) → `/etc/caddy/Caddyfile`.
- **Certificat par défi DNS-01** : Caddy prouve qu'il contrôle le domaine en créant un enregistrement TXT via l'API Cloudflare. Aucune dépendance au port 80, et le renouvellement est automatique.
- **Jeton Cloudflare** : `/etc/caddy/secrets/cloudflare.env` (`CF_API_TOKEN=…`, `root:caddy`, `0640`), injecté par la surcharge systemd `/etc/systemd/system/caddy.service.d/cloudflare.conf`. Il n'est jamais dans le dépôt ni dans le Caddyfile. Permissions nécessaires : *Zone → DNS → Edit* sur la zone.
- **Binaire Caddy personnalisé** : installé selon la méthode recommandée (`dpkg-divert` + `update-alternatives`), donc `apt upgrade` ne l'écrase pas. Après une mise à jour du paquet, relancer `sudo caddy upgrade` pour reconstruire le binaire avec le module.
- **Service `mellon`** : [`deploy/mellon.service`](deploy/mellon.service), utilisateur système dédié, code en lecture seule dans `/opt/mellon`, vidéos dans `/srv/mellon/media`, durcissement systemd, `TRUST_PROXY=1`.
- **Mettre à jour le site** : `./scripts/deploy.sh` (build, installation, redémarrage). Logs : `journalctl -u mellon -f` et `/var/log/caddy/mellon.log`.
- **Pare-feu de la VM** : règles iptables ACCEPT pour tcp/80, tcp/443 et udp/443 (HTTP/3), insérées *avant* le `REJECT` par défaut d'Oracle et rendues persistantes avec `sudo netfilter-persistent save`.
- **Pare-feu Oracle** (console : *Networking → Virtual Cloud Networks → ton VCN → Subnet → Security List → Add Ingress Rules*) : source `0.0.0.0/0`, TCP, ports `80` et `443`, plus UDP `443` en option. Deux pare-feux se suivent (Oracle puis iptables) : les deux doivent laisser passer.

## Extension (Netflix, Prime Video, Crunchyroll, Disney+, autres sites)

Mellon ne diffuse aucune vidéo protégée et ne touche à aucun DRM : **chacun regarde sur la plateforme, avec son propre compte**, et l'extension se contente de synchroniser lecture, pause, position et vitesse, comme le ferait une télécommande partagée.

### Installer en mode développeur

```bash
npm run build          # produit dist/extension/chrome, dist/extension/firefox et les zips
```

- **Chrome / Edge / Brave** : `chrome://extensions` → *Mode développeur* → *Charger l'extension non empaquetée* → choisir `dist/extension/chrome`. Après une modification : `npm run build`, puis le bouton ↻ de l'extension, puis recharger l'onglet de la plateforme.
- **Firefox (≥ 128)** : `about:debugging#/runtime/this-firefox` → *Charger un module complémentaire temporaire* → choisir `dist/extension/firefox/manifest.json` (ou le zip). Puis `about:addons` → Mellon → *Permissions* : autoriser les sites. Le module disparaît au redémarrage ; pour l'installer durablement, le faire signer gratuitement en « non listé » sur addons.mozilla.org (`npx web-ext sign --channel=unlisted`, avec une clé d'API AMO).
- Les zips sont aussi servis par le site : page **/extension** (`dist/web/downloads/`).
- **Mises à jour** : installée hors des boutiques, l'extension ne se met pas à jour toute seule. Le build écrit la version du manifeste dans `dist/web/downloads/version.json`, que le serveur annonce sur `GET /api/extension` (`{ version, page, downloads }`, relu à chaque appel : un nouveau build suffit). L'extension compare avec la sienne (service worker, cache 30 min) et affiche « Mise à jour disponible » dans le popup et le panneau ; le site fait de même sur `/extension` et dans le salon. Pour qu'une mise à jour soit proposée, il suffit d'augmenter `version` dans `extension/manifest.json` (et `package.json`) avant de déployer.
- `MELLON_SERVER=http://localhost:3000 npm run build` : extension qui vise un serveur local (le pont du site est alors injecté sur `http://localhost/*`).

### Utilisation

1. Sur le site, l'hôte colle le lien de l'épisode (`https://www.netflix.com/watch/…`) dans « Que regarde-t-on ? ».
2. Chacun clique **« Ouvrir sur Netflix et synchroniser »** : l'extension ouvre l'onglet, déjà relié au salon. L'onglet du site reste connecté lui aussi : c'est **la même personne** dans le salon (même place, même rôle d'hôte), avec une seule connexion partagée.
3. Le panneau Mellon (participants, attente, chat) s'affiche par-dessus la vidéo. Il se replie (›) et suit le plein écran.
4. Quand l'hôte passe à l'épisode suivant, la source du salon change, et l'extension **emmène les autres sur le bon épisode** (une fois par épisode ; sur Prime Video, où l'URL ne donne que la série, chacun choisit l'épisode dans la liste).

Sans passer par le site : sur Netflix, Prime Video, Crunchyroll ou Disney+, dès qu'une vidéo s'affiche, le panneau Mellon propose **« Créer un salon »** avec cette vidéo (ou d'en rejoindre un par son code), puis de copier le lien d'invitation. Si l'on est déjà connecté à un salon dans ce navigateur (sur le site ou dans un autre onglet), l'onglet le **rejoint tout seul**. L'icône Mellon (popup) permet aussi de relier un onglet. Sur un site sans adaptateur dédié, le popup demande l'accès **à ce site seulement**, puis injecte l'adaptateur générique.

La **pastille verte** sur l'icône de l'extension indique qu'on est connecté à un salon.

### Architecture de l'extension

```
extension/
  manifest.json            manifeste MV3 commun (le build en dérive la version Firefox)
  src/background.ts        service worker : liaison onglet ↔ salon, connexions partagées, arbitrage des cadres
  src/hub.ts               une connexion au serveur partagée par tous les onglets d'une même place
  src/content.ts           dans la page : adaptateur + MellonClient + SyncEngine + panneau
  src/port-socket.ts       « WebSocket » qui passe par le service worker
  src/overlay.ts/.css      panneau du salon (shadow DOM fermé)
  src/lobby.ts             panneau d'un onglet sans salon : créer / rejoindre
  src/bridge.ts            sur le site Mellon : signale l'extension, relaie « ouvrir sur Netflix » et la connexion du site
  src/popup.ts + popup/    popup de l'icône
  src/main-world/netflix.ts  script exécuté DANS la page Netflix (accès à son API interne)
  src/adapters/            un fichier par site
```

Points clés, et pourquoi :

- **Le même moteur que le site.** `content.ts` réutilise `MellonClient` et `SyncEngine` sans modification : l'extension n'a qu'à fournir un `Player`. Toute l'anti-boucle (règle de contradiction, fenêtres de suppression, détection des sauts) est donc commune et testée une fois.
- **WebSocket tenu par le service worker.** La page Netflix impose sa CSP, qui peut interdire de se connecter à un autre domaine ; le service worker n'y est pas soumis. `PortSocket` imite un WebSocket au-dessus d'un `runtime.Port`. Si Chrome arrête le service worker, le port se ferme, et le client se reconnecte comme après une coupure réseau (même `clientId`, donc même membre).
- **Une connexion partagée.** Le service worker garde **une** connexion par place (serveur + salon + `clientId`), et chaque onglet qui l'occupe y branche un socket virtuel : les onglets des plateformes via `PortSocket`, la page du salon via `bridge.ts` (`web/src/core/extension.ts` ; sans l'extension, le site se connecte seul). Connecté sur le site = connecté dans l'extension, et la page du salon retrouve la place d'un onglet Netflix déjà relié (même pseudo, pas de nouvelle demande). `hub.ts` arbitre ce que plusieurs onglets disent au nom d'un seul membre : un seul `hello` (les suivants reçoivent un `welcome` reconstitué), chaque `pong` revient à l'onglet qui a pingé (horloges justes), le statut envoyé est celui de l'onglet qui a un lecteur, et les `notice` vont à l'onglet qui a agi. Le pseudo choisi sur le site fait foi. Quand plus aucun onglet n'est branché, la connexion se ferme après 5 s (le temps de recharger une page).
- **Un seul cadre par onglet.** Sur Crunchyroll, la vidéo est dans une iframe d'un autre domaine (`all_frames: true`). Le cadre qui trouve la vidéo demande la session (`claim`) au service worker, qui n'en accorde qu'une par onglet. L'iframe ne voit pas l'URL de la page (l'épisode) : le service worker la lui transmet (`tabs.onUpdated`).
- **Netflix** plante si l'on modifie `video.currentTime`. `main-world/netflix.ts` est déclaré avec `"world": "MAIN"` : il tourne dans le contexte JavaScript de la page, où vit `window.netflix`, et appelle `videoPlayer.seek(ms)`. Le script de contenu lui parle par `CustomEvent` (détail en JSON, seul format qui passe proprement d'un monde à l'autre, y compris sous Firefox).
- **Changement d'épisode (applis « SPA »).** L'URL change sans rechargement et la balise `<video>` est remplacée : `content.ts` vérifie chaque seconde l'URL et la vidéo, et rebranche le lecteur. Le lecteur n'est branché sur le moteur **que si l'on regarde le contenu du salon** (même `kind:id`) ; sinon on se déclare « chargement » avec son `contentId`, ce qui affiche l'avertissement chez tout le monde.
- **Prime Video : l'épisode n'est pas dans l'URL.** Le lecteur s'ouvre par-dessus la page de la saison (`/detail/<saison>`), quel que soit l'épisode. Un petit script dans la page (`main-world/prime.ts`) relève l'identifiant que le lecteur demande au serveur pour lancer l'épisode (`titleId` de `GetVodPlaybackResources`, bandes-annonces ignorées) : le contenu devient `prime:<id de l'épisode>`, indépendant de la langue et de la page d'où on l'a lancé. Une requête pour l'épisode suivant faite avant la fin n'est prise en compte que quand la vidéo change vraiment. Si rien n'est relevé, plan B : l'épisode affiché par le lecteur (« Saison 1, ép. 11 »), soit `prime:<page>:s1e11`. Si le salon n'a choisi que la série (lien collé sur le site), le premier épisode lancé par l'hôte depuis cette page précise la source. Un invité sur un autre épisode voit « Tu n'es pas sur le même épisode » avec un bouton **Aller à l'épisode** (lien `…/detail/<id>/?autoplay=1` sur sa propre version de Prime) ; s'il regardait l'épisode précédent avec le salon, il y est envoyé automatiquement au bout de 6 s, sauf si son lecteur y est passé tout seul.
- **Le contenu doit être stable 2 s** avant qu'on réagisse à un changement (pendant un changement d'épisode, un lecteur peut afficher brièvement l'ancien titre).
- **Qui peut changer d'épisode ?** Une navigation *pendant* la session, par quelqu'un qui a le contrôle, devient la nouvelle source. Arriver dans le salon sur un autre épisode ne change rien (sinon un invité écraserait le choix de l'hôte en entrant).
- **Titres.** Le serveur ne peut pas connaître le titre d'un épisode Netflix ; l'extension, qui voit le lecteur, l'envoie (`{ t: 'title' }`), accepté seulement d'un membre qui regarde ce contenu et seulement si le titre manque.
- **Un seul pseudo partout.** Le site (`localStorage`) et l'extension (`storage.local`) ont chacun leur stockage, sans accès à celui de l'autre. Chaque exemplaire est daté et le plus récent gagne : le pont (`bridge.ts`), présent sur les pages du site, échange le pseudo avec la page par `postMessage`, et les onglets du site se suivent par l'événement `storage`. Le changer sur le site (✎ à côté de son nom), dans le popup ou dans le panneau (✎) renomme partout, y compris dans les salons ouverts (message `{ t: 'rename' }`, annoncé dans le chat). Voir `web/src/nickname.ts`.
- **Publicités.** Chaque adaptateur fournit `isAd()` (indicateur « Publicité » visible, ou autre vidéo qui joue pendant que la principale est arrêtée). Pendant une pub, le membre est en statut `ad` : le salon l'attend, comme pour un chargement.
- **Clavier.** Netflix réagit à Espace, F, flèches… Les événements clavier qui viennent du panneau sont arrêtés dès la capture sur `window` : la page ne les voit pas, mais le texte s'écrit quand même (on n'annule pas l'action par défaut).
- **Permissions.** Uniquement les domaines des plateformes + le site Mellon. Les autres sites : `activeTab` et permission optionnelle demandée site par site. `storage.session` garde la liaison onglet ↔ salon (effacée à la fermeture du navigateur).

### Tests

Le test de bout en bout (Playwright, non versionné) charge la vraie extension dans Chromium et sert de **fausses pages sous les vrais domaines** (`netflix.com` avec une fausse API `window.netflix`, `crunchyroll.com` avec l'iframe `static.crunchyroll.com`, un site quelconque) : 28 vérifications (passage de main site → onglet, titre, play/saut via l'API Netflix, pause d'un invité refusée, publicité, chat et isolation du clavier, épisode suivant, épisode Prime lu dans le lecteur — hôte en français, invité en anglais, bande-annonce en fond —, iframe Crunchyroll, adaptateur générique).

**Pas testé sur les vraies plateformes** (impossible depuis le serveur : comptes et DRM). Les sélecteurs (titre Netflix, indicateurs de pub, conteneurs Prime/Disney+) sont des meilleures estimations : ce sont eux qu'il faudra ajuster si une plateforme change son interface. Ouvre la console de l'onglet (F12) : les erreurs de l'extension y apparaissent.

## Ajouter un adaptateur

Exemple : un site `exemple.tv` dont les pages de lecture sont `https://exemple.tv/regarder/<id>`.

1. **Règle d'URL** (si le site doit être reconnu par le site Mellon et avoir ses propres identifiants) : ajouter `'exempletv'` à `SourceKind` dans `shared/protocol.ts` (et à `KINDS` dans `server/src/validate.ts`), puis une règle dans `RULES` de `shared/platforms.ts` :
   ```ts
   { kind: 'exempletv', host: /(^|\.)exemple\.tv$/, id: (u) => first(/\/regarder\/(\w+)/, u.pathname) },
   ```
2. **Adaptateur** `extension/src/adapters/exempletv.ts` :
   ```ts
   import { anyVisible, mainVideo, PlatformPlayer, urlBased, type Adapter } from './base.ts';

   export const exempletv: Adapter = {
     kind: 'exempletv',
     name: 'Exemple TV',
     matches: (loc) => /(^|\.)exemple\.tv$/.test(loc.hostname),
     // La plus grande <video> chargée, d'au moins 60 s (évite bandes-annonces et pubs).
     detectVideo: () => mainVideo([...document.querySelectorAll('video')], 60),
     createPlayer: (video) => new PlatformPlayer(video, { isAd: () => anyVisible('.ad-countdown') }),
     ...urlBased('exempletv'), // contentId() et source() d'après la règle d'URL
   };
   ```
   Si le site n'aime pas qu'on touche à la balise `<video>` (comme Netflix), hériter de `PlatformPlayer` et redéfinir `play/pause/seek` (voir `adapters/netflix.ts`).
3. L'ajouter à `ADAPTERS` dans `extension/src/adapters/index.ts` (avant `generic`).
4. Déclarer le domaine dans `extension/manifest.json` : `host_permissions` et `content_scripts[].matches` (`"all_frames": true` si la vidéo est dans une iframe).
5. `npm run build`, recharger l'extension, et tester avec deux navigateurs.

Sans tout ça, l'**adaptateur générique** fonctionne déjà sur la plupart des sites (icône Mellon → *Activer sur cette page*).
