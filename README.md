# Mellon

A **watch party** site: watch videos together, with synchronized playback and a chat.

- **YouTube** and **videos hosted on the server**: everything happens on the site, nothing to install. Share a link, that's it. With the extension, a YouTube room can also be watched on youtube.com (for videos that refuse the embedded player, or ask to be signed in).
- **Netflix, Prime Video, Crunchyroll, Disney+…**: the server streams **no** protected video and circumvents no DRM. Everyone watches with their own account in their own browser, and an extension keeps the players in sync by relaying play/pause/position through the server.

Progress: ✅ 1. server and rooms · ✅ 2. site + YouTube + chat · ✅ 3. HTTPS deployment · ✅ 4. extension (Netflix, Prime Video, Crunchyroll, Disney+) · ✅ 5. generic adapter · ✅ 6. YouTube adapter (youtube.com)

The user interface is in French; UI labels are quoted below as they appear on screen.

---

## Running the server

Requirements: Node.js ≥ 22.

```bash
npm install
npm run dev        # build + file watching + auto restart, on http://localhost:3000
```

Other commands:

| Command | Purpose |
|---|---|
| `npm run build` | production build into `dist/` |
| `npm start` | runs `dist/server/main.js` (after a build) |
| `npm test` | server tests (real WebSocket clients against the real server) |
| `npm run typecheck` | TypeScript type checking |

**Testing with several people without deploying**: open the room in two different browsers (or a normal window + a private one). Without the extension, two tabs of the same browser also work: each tab is a separate participant. With the extension, tabs of the same browser share the same seat in the room (see "A shared connection").

**From your PC, on the remote server**: `ssh -L 3000:localhost:3000 ubuntu@<ip>` then open http://localhost:3000.

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | listening interface (`127.0.0.1` = only Caddy, on the same machine, can reach Node) |
| `MEDIA_DIR` | `media` | hosted videos folder |
| `WEB_DIR` | `dist/web` | site files |
| `TRUST_PROXY` | `0` | `1` behind Caddy: use `X-Forwarded-For` for the client IP |
| `WAIT_TIMEOUT_MS` | `30000` | max wait for someone who is buffering before moving on without them |
| `GRACE_MS` | `15000` | delay before a disconnected participant is considered gone |
| `EMPTY_TTL_MS` | `600000` | an empty room disappears after this delay |
| `RESOLVE_TITLES` | `1` | `0` to skip fetching YouTube titles (oEmbed) |

### Hosted videos

Drop `.mp4` (H.264/AAC) or `.webm` files into `media/` (subfolders allowed). They show up in « Choisir une vidéo ». They can only be accessed with a valid room code. **Only put videos there that you have the right to share.**

Tip: to make a video start quickly, move its index to the beginning of the file:
`ffmpeg -i film.mp4 -c copy -movflags +faststart film-web.mp4`

---

## Architecture

```
shared/            common protocol (message types), clock, position computation
server/src/        Node server: HTTP (pages, API, videos) + WebSocket (/ws) + rooms
web/public/        static HTML/CSS
web/src/core/      WebSocket client + sync engine (reused by the extension)
web/src/players/   players: YouTube (IFrame API) and <video>
extension/         MV3 extension (Chrome/Edge + Firefox): see below
shared/platforms.ts  Netflix/Prime/… links → content identifier (site AND extension)
test/              tests
scripts/build.mjs  esbuild build
```

### The protocol (`shared/protocol.ts`)

JSON messages with a `t` field. The client introduces itself (`hello`), then sends commands (`control`), its state (`status`: `loading` / `ready` / `buffering` / `ad`) and chat messages. The server replies with a full snapshot of the room (`room`) on every change — simple, and no risk of the state drifting apart.

### Synchronization, in short

1. **Shared clock** — each client estimates the offset between its clock and the server's (NTP-style ping/pong, median of the best samples).
2. **Reference state** — the server keeps `{ playing, position, rate, updatedAt, seq }`. Expected position at time *t*: `position + (t − updatedAt) × rate`. Commands are timestamped by the client (`at`), so network latency is compensated on both ends.
3. **Drift** — every 500 ms, each client compares its position with the expected position and resyncs if the gap exceeds 1 s.
4. **Waiting** — if someone is buffering (> 1 s) or has an ad, the server pauses everyone, then resumes when everyone is ready (30 s max, or earlier if the host decides).
5. **No loops** — a player event is sent to the server *only if it contradicts the shared state*. Applying a "play" received from the server makes the player emit "play", but the state already says "playing": nothing is sent back.
6. **Seeks detected by the engine** — if the position moves much more than the elapsed time, the user seeked: it is treated as an action rather than "corrected". Useful for players without a reliable `seeked` event (YouTube, and some sites).

### Autoplay

Browsers block playback with sound until the user has interacted with the page. The nickname is only asked on the first visit (the browser remembers it afterwards, and it can be changed with the ✎ button next to your name): that first click counts as an interaction. If playback is blocked, a « Rejoindre la lecture » button appears. A blocked participant doesn't pause the others.

---

## Deployment (https://mellon.grpbingo.win)

```
browser ──https/wss──▶ Caddy :443 ──http/ws──▶ Node 127.0.0.1:3000 (mellon service)
```

- **Caddy** (official repository + `caddy-dns/cloudflare` module) terminates TLS and proxies everything, WebSocket included, to Node. Config: [`deploy/Caddyfile`](deploy/Caddyfile) → `/etc/caddy/Caddyfile`.
- **Certificate via the DNS-01 challenge**: Caddy proves it controls the domain by creating a TXT record through the Cloudflare API. No dependency on port 80, and renewal is automatic.
- **Cloudflare token**: `/etc/caddy/secrets/cloudflare.env` (`CF_API_TOKEN=…`, `root:caddy`, `0640`), injected by the systemd drop-in `/etc/systemd/system/caddy.service.d/cloudflare.conf`. It is never in the repo or in the Caddyfile. Required permission: *Zone → DNS → Edit* on the zone.
- **Custom Caddy binary**: installed the recommended way (`dpkg-divert` + `update-alternatives`), so `apt upgrade` doesn't overwrite it. After a package update, run `sudo caddy upgrade` to rebuild the binary with the module.
- **`mellon` service**: [`deploy/mellon.service`](deploy/mellon.service), dedicated system user, read-only code in `/opt/mellon`, videos in `/srv/mellon/media`, systemd hardening, `TRUST_PROXY=1`.
- **Updating the site**: `./scripts/deploy.sh` (build, install, restart). Logs: `journalctl -u mellon -f` and `/var/log/caddy/mellon.log`.
- **VM firewall**: iptables ACCEPT rules for tcp/80, tcp/443 and udp/443 (HTTP/3), inserted *before* Oracle's default `REJECT` and made persistent with `sudo netfilter-persistent save`.
- **Oracle firewall** (console: *Networking → Virtual Cloud Networks → your VCN → Subnet → Security List → Add Ingress Rules*): source `0.0.0.0/0`, TCP, ports `80` and `443`, plus UDP `443` optionally. Two firewalls in a row (Oracle then iptables): both must let traffic through.

## Extension (Netflix, Prime Video, Crunchyroll, Disney+, YouTube, other sites)

Mellon streams no protected video and touches no DRM: **everyone watches on the platform, with their own account**, and the extension only syncs playback, pause, position and speed, like a shared remote control.

### Installing in developer mode

```bash
npm run build          # produces dist/extension/chrome, dist/extension/firefox and the zips
```

- **Chrome / Edge / Brave**: `chrome://extensions` → *Developer mode* → *Load unpacked* → pick `dist/extension/chrome`. After a change: `npm run build`, then the extension's ↻ button, then reload the platform tab.
- **Firefox (≥ 128)**: `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → pick `dist/extension/firefox/manifest.json` (or the zip). Then `about:addons` → Mellon → *Permissions*: allow the sites. The add-on disappears on restart; to install it permanently, have it signed for free as "unlisted" on addons.mozilla.org (`npx web-ext sign --channel=unlisted`, with an AMO API key).
- The zips are also served by the site: **/extension** page (`dist/web/downloads/`).
- **Updates**: installed outside the stores, the extension doesn't update itself. The build writes the manifest version to `dist/web/downloads/version.json`, which the server announces on `GET /api/extension` (`{ version, page, downloads }`, re-read on every call: a new build is enough). The extension compares it with its own (service worker, 30 min cache) and shows « Mise à jour disponible » in the popup and the panel; the site does the same on `/extension` and in the room. To offer an update, just bump `version` in `extension/manifest.json` (and `package.json`) before deploying.
- `MELLON_SERVER=http://localhost:3000 npm run build`: an extension that targets a local server (the site bridge is then injected on `http://localhost/*`).

### Usage

1. On the site, the host pastes the episode link (`https://www.netflix.com/watch/…`) into « Que regarde-t-on ? ».
2. Everyone clicks **« Ouvrir sur Netflix et synchroniser »**: the extension opens the tab, already linked to the room. The site tab stays connected too: it is **the same person** in the room (same seat, same host role), with a single shared connection.
3. The Mellon panel (participants, waiting, chat) shows on top of the video. It collapses (›) and follows fullscreen.
4. When the host moves to the next episode, the room's source changes, and the extension **takes the others to the right episode** (once per episode; on Prime Video, see below).

Without going through the site: on Netflix, Prime Video, Crunchyroll or Disney+, as soon as a video shows up, the Mellon panel offers **« Créer un salon »** with that video (or to join one with its code), then to copy the invite link. If you're already connected to a room in this browser (on the site or in another tab), the tab **joins it on its own**. **YouTube is the exception**, as people mostly watch it alone: the panel starts collapsed (the round button) on every video, and the tab never joins on its own; it is tied to the room by « Ouvrir sur YouTube et synchroniser » in the room, or by « Synchroniser cet onglet » in the panel. The Mellon icon (popup) can also link a tab. On a site without a dedicated adapter, the popup asks for access **to that site only**, then injects the generic adapter.

The **green badge** on the extension icon means you're connected to a room.

### Extension architecture

```
extension/
  manifest.json            shared MV3 manifest (the build derives the Firefox version from it)
  src/background.ts        service worker: tab ↔ room binding, shared connections, frame arbitration
  src/hub.ts               one server connection shared by every tab in the same seat
  src/content.ts           in the page: adapter + MellonClient + SyncEngine + panel
  src/port-socket.ts       a "WebSocket" that goes through the service worker
  src/overlay.ts/.css      room panel (closed shadow DOM)
  src/lobby.ts             panel for a tab without a room: create / join
  src/bridge.ts            on the Mellon site: announces the extension, relays "open on Netflix" and the site's connection
  src/popup.ts + popup/    icon popup
  src/main-world/netflix.ts  script that runs INSIDE the Netflix page (access to its internal API)
  src/main-world/prime.ts    script that runs INSIDE the Prime Video page (episode being played)
  src/adapters/            one file per site
```

Key points, and why:

- **The same engine as the site.** `content.ts` reuses `MellonClient` and `SyncEngine` unchanged: the extension only has to provide a `Player`. All the anti-loop logic (contradiction rule, suppression windows, seek detection) is therefore shared and tested once.
- **WebSocket held by the service worker.** The Netflix page enforces its CSP, which may forbid connecting to another domain; the service worker isn't subject to it. `PortSocket` mimics a WebSocket on top of a `runtime.Port`. If Chrome stops the service worker, the port closes, and the client reconnects as after a network drop (same `clientId`, so same member).
- **A shared connection.** The service worker keeps **one** connection per seat (server + room + `clientId`), and each tab occupying it plugs in a virtual socket: platform tabs through `PortSocket`, the room page through `bridge.ts` (`web/src/core/extension.ts`; without the extension, the site connects on its own). Connected on the site = connected in the extension, and the room page picks up the seat of an already-linked Netflix tab (same nickname, no new prompt). `hub.ts` arbitrates what several tabs say on behalf of a single member: only one `hello` (later tabs get a rebuilt `welcome`), each `pong` goes back to the tab that pinged (accurate clocks), the status sent is the one from the tab that has a player, and `notice`s go to the tab that acted. One player per seat: when a platform tab plays the room's video (YouTube opened from the room), the hub tells the site's pages (`elsewhere`), which show « Tu regardes dans l’onglet YouTube » instead of their own player; « Revenir au lecteur du site » (`takeover`) makes the platform tabs hand the seat back, paused. The nickname chosen on the site wins. When no tab is plugged in anymore, the connection closes after 5 s (enough time to reload a page).
- **One frame per tab.** On Crunchyroll, the video is in an iframe from another domain (`all_frames: true`). The frame that finds the video asks the service worker for the session (`claim`), which grants only one per tab. The iframe can't see the page URL (the episode): the service worker passes it along (`tabs.onUpdated`).
- **Netflix** crashes if `video.currentTime` is modified. `main-world/netflix.ts` is declared with `"world": "MAIN"`: it runs in the page's JavaScript context, where `window.netflix` lives, and calls `videoPlayer.seek(ms)`. The content script talks to it through `CustomEvent` (JSON detail, the only format that crosses cleanly from one world to the other, including on Firefox).
- **Episode changes (SPAs).** The URL changes without a reload and the `<video>` element is replaced: `content.ts` checks the URL and the video every second, and reattaches the player. The player is attached to the engine **only if you're watching the room's content** (same `kind:id`); otherwise you report "loading" with your `contentId`, which shows the warning to everyone.
- **Prime Video: the episode is not in the URL.** The player opens on top of the season page (`/detail/<season>`), whatever the episode. In order:
  1. A small script in the page (`main-world/prime.ts`) picks up the identifier the player requests from the server to start the episode (`titleId` of `GetVodPlaybackResources`, trailers ignored): the content becomes `prime:<episode id>`, independent of the language and of the page it was started from. A request for the next episode made before the end only counts once the video actually changes.
  2. If nothing is picked up, the episode shown by the player (« Saison 1, ép. 11 ») is looked up in the season page's episode list, which stays loaded under the player: each item carries the episode's `amzn1.dv.gti.…` identifier, the same one the player requests. The match is checked with the episode title, or the page's season number.
  3. Last resort: `prime:<page>:s1e11`.

  If the room only chose the series (link pasted on the site), the first episode the host starts from that page makes the source precise. A guest on another episode sees « Tu n’es pas sur le même épisode » with an **« Aller à l’épisode »** button (link `…/detail/<id>/?autoplay=1` on their own version of Prime); if they were watching the previous episode with the room, they're sent there automatically after 6 s, unless their player moved there on its own.
- **Content must be stable for 2 s** before reacting to a change (during an episode change, a player may briefly show the old title).
- **Who can change the episode?** A navigation *during* the session, by someone in control, becomes the new source. Arriving in the room on another episode changes nothing (otherwise a guest would overwrite the host's choice when joining).
- **Titles.** The server can't know a Netflix episode's title; the extension, which sees the player, sends it (`{ t: 'title' }`), accepted only from a member watching that content and only if the title is missing.
- **One nickname everywhere.** The site (`localStorage`) and the extension (`storage.local`) each have their own storage, with no access to the other's. Each copy is timestamped and the most recent wins: the bridge (`bridge.ts`), present on the site's pages, exchanges the nickname with the page through `postMessage`, and the site's tabs follow each other through the `storage` event. Changing it on the site (✎ next to your name), in the popup or in the panel (✎) renames everywhere, including in open rooms (`{ t: 'rename' }` message, announced in the chat). See `web/src/nickname.ts`.
- **Ads.** Each adapter provides `isAd()` (a visible "Ad" indicator, the `ad-showing` class of YouTube's player, or another video playing while the main one is stopped). During an ad, the member is in `ad` status: the room waits for them, as for loading. `PlatformPlayer` also checks `isAd()` when each video event fires, so the first events of an ad played in the same `<video>` (YouTube) are never sent as the host's pause or seek.
- **YouTube on youtube.com** (`adapters/youtube.ts`). The site's embedded player stays the default; the adapter is for videos that refuse embedding (errors 101/150/152, also age-restricted videos) or for those who prefer YouTube. Content id `youtube:<video id>`, the same as the site's player, so a room created with a youtu.be link matches the tab. `/watch` pages only (no Shorts). The SPA is followed through the tab URL; YouTube keeps its `<video>` element across videos.
- **Keyboard.** Netflix reacts to Space, F, arrows… Keyboard events coming from the panel are stopped in the capture phase on `window`: the page doesn't see them, but the text is still typed (the default action isn't cancelled).
- **Permissions.** Only the platform domains + the Mellon site. Other sites: `activeTab` and an optional permission requested per site. `storage.session` keeps the tab ↔ room binding (cleared when the browser closes).

### Tests

The versioned `test/e2e/extension-youtube.spec.ts` loads the test build of the extension (`dist/e2e-extension`, server `http://localhost:3102`, open shadow roots) in Chromium on fake youtube.com and netflix.com pages: YouTube room synced with a guest, ads, another video without reload, the site making way and taking over, YouTube's collapsed lobby, and the round button fading out. An older end-to-end test (Playwright, not versioned) loads the real extension in Chromium and serves **fake pages under the real domains** (`netflix.com` with a fake `window.netflix` API, `primevideo.com` with a player and an episode list copied from the real page, `crunchyroll.com` with the `static.crunchyroll.com` iframe, an arbitrary site): 36 checks (site and Netflix tab sharing one seat, title, play/seek through the Netflix API, guest pause refused, ads, chat and keyboard isolation, next episode, Prime episode identified with and without interception — host in French, guest in English, trailer in the background —, Crunchyroll iframe, generic adapter).

**Not tested on the real platforms** (impossible from the server: accounts and DRM). The selectors (Netflix title, ad indicators, Prime/Disney+ containers) are best guesses: they're what will need adjusting if a platform changes its interface. Open the tab's console (F12): the extension's errors show up there.

## Adding an adapter

Example: a site `exemple.tv` whose playback pages are `https://exemple.tv/regarder/<id>`.

1. **URL rule** (if the site should be recognized by the Mellon site and have its own identifiers): add `'exempletv'` to `SourceKind` in `shared/protocol.ts` (and to `KINDS` in `server/src/validate.ts`), then a rule in `RULES` in `shared/platforms.ts`:
   ```ts
   { kind: 'exempletv', host: /(^|\.)exemple\.tv$/, id: (u) => first(/\/regarder\/(\w+)/, u.pathname) },
   ```
2. **Adapter** `extension/src/adapters/exempletv.ts`:
   ```ts
   import { anyVisible, mainVideo, PlatformPlayer, urlBased, type Adapter } from './base.ts';

   export const exempletv: Adapter = {
     kind: 'exempletv',
     name: 'Exemple TV',
     matches: (loc) => /(^|\.)exemple\.tv$/.test(loc.hostname),
     // The largest loaded <video>, at least 60 s long (avoids trailers and ads).
     detectVideo: () => mainVideo([...document.querySelectorAll('video')], 60),
     createPlayer: (video) => new PlatformPlayer(video, { isAd: () => anyVisible('.ad-countdown') }),
     ...urlBased('exempletv'), // contentId() and source() from the URL rule
   };
   ```
   If the site doesn't like the `<video>` element being touched (like Netflix), extend `PlatformPlayer` and override `play/pause/seek` (see `adapters/netflix.ts`).
3. Add it to `ADAPTERS` in `extension/src/adapters/index.ts` (before `generic`).
4. Declare the domain in `extension/manifest.json`: `host_permissions` and `content_scripts[].matches` (`"all_frames": true` if the video is in an iframe).
5. `npm run build`, reload the extension, and test with two browsers.

Without all that, the **generic adapter** already works on most sites (Mellon icon → *Activer sur cette page*).
