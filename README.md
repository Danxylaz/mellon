# Mellon

> *Mellon* : « ami », en sindarin. *Parle, ami, et entre.*

Site de **watch party** : regarder des vidéos ensemble, avec la lecture synchronisée et un chat.

- **YouTube** et **vidéos hébergées sur le serveur** : tout se passe sur le site, rien à installer. On partage un lien, c'est tout.
- **Netflix, Prime Video, Crunchyroll, Disney+…** *(étape 4, à venir)* : le serveur ne diffuse **aucune** vidéo protégée et ne contourne aucun DRM. Chacun regarde avec son propre compte dans son navigateur, et une extension synchronise les lecteurs en relayant play/pause/position via le serveur.

État d'avancement : ✅ 1. serveur et salons · ✅ 2. site + YouTube + chat · ✅ 3. déploiement HTTPS · ⏳ 4. extension · ⏳ 5. adaptateur générique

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

**Tester à plusieurs sans déploiement** : ouvre le salon dans deux navigateurs différents (ou une fenêtre normale + une privée). Deux onglets du même navigateur fonctionnent aussi : chaque onglet est un participant distinct.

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

Les navigateurs bloquent la lecture avec le son tant que l'utilisateur n'a pas interagi avec la page. Le formulaire de pseudo à l'entrée du salon sert aussi à ça (le clic compte comme interaction). Si la lecture reste bloquée, un bouton « Rejoindre la lecture » apparaît. Un participant bloqué ne met pas les autres en pause.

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

## Extension · Ajouter un adaptateur

*Sections ajoutées aux étapes 4 et 5.*
