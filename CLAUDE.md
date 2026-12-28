# CLAUDE.md — Mellon

Mellon is a watch-party site (synchronized playback + chat) with an MV3 browser extension. The [README](README.md) has the details and the reasoning behind each choice. This file is what you need to know before changing code.

**Hard rule:** Mellon never streams protected video and never circumvents DRM. On Netflix, Prime and other platforms, everyone watches with their own account; the extension only relays play, pause, position and speed. Never propose capturing, restreaming or reading the video stream.

## Ideas for later

- **Final logo.** The current door mark is provisional. When it changes, update every copy: `web/src/components/logo.tsx`, `web/public/favicon.svg`, `logoMark()` in `extension/src/overlay.ts`, `extension/popup/popup.html` and `extension/icons/*.png`.
- Make Mellon installable on the home screen (PWA: web app manifest, icons, `display: standalone`), for a real fullscreen on iPhone, where Safari has no Fullscreen API for anything but `<video>`.

## Architecture

```
shared/              code shared by the server, the site and the extension
  protocol.ts        WebSocket messages (`t` field), PROTOCOL_VERSION, LIMITS, SYNC (thresholds)
  playback.ts        expected position = position + (now − updatedAt) × rate
  clock.ts           client ↔ server clock offset (NTP-style ping/pong)
  platforms.ts       Netflix/Prime/… URL → { kind, id } and `kind:id` contentId; primeEpisodeUrl
  version.ts         extension version comparison
  app-routes.ts      pages served by the React app (server AND Vite dev server), CSP nonce placeholder
server/src/          Node + ws: HTTP (pages, /api, /media), WebSocket /ws, in-memory rooms
  room.ts            a room's reference state, host, waiting (buffering/ad), chat
  validate.ts        validation of EVERY incoming message (KINDS = accepted source types)
web/                 website: React + Vite + Tailwind v4 + shadcn/ui (formerly plain TS)
  package.json       npm workspace "@mellon/web": the site's dependencies (one node_modules, at the root)
  index.html         React entry; vite.config.ts, tsconfig.json (Bundler resolution, "@/" alias), components.json
  public/            favicon, copied as is by scripts/build.mjs
web/src/core/        client.ts (MellonClient), sync-engine.ts (SyncEngine), player.ts (Player interface),
                     extension.ts (the site goes through the extension when it is installed)
web/src/players/     youtube.ts, html5.ts
web/src/ui.ts, nickname.ts   helpers; core/, players/ and these two are imported by the extension:
                     keep them framework-free and where they are
web/src/main.tsx, app.tsx    React entry and routes
web/src/components/logo.tsx  logo mark (PROVISIONAL, size prop); brand.tsx = mark + word + home link
web/src/components/ui/       shadcn/ui components, adapted to DESIGN.md (variants live here)
web/src/styles/globals.css   theme: DESIGN.md tokens as shadcn/Tailwind variables
web/src/pages/                one file per page (home, room, extension, not found) + their parts in subfolders
extension/src/       background.ts (service worker), hub.ts (shared connection), content.ts (session
                     in the tab), overlay.ts/lobby.ts (panels in a closed shadow DOM), bridge.ts
                     (on the Mellon site), popup.ts, port-socket.ts
extension/src/adapters/    one file per platform + base.ts (Adapter, PlatformPlayer, DOM helpers)
extension/src/main-world/  scripts that run INSIDE the page (Netflix: seek API; Prime: titleId)
deploy/              mellon.service (systemd), Caddyfile
scripts/             build.mjs (Vite for the site, esbuild for the rest), deploy.sh
test/                node:test tests (real WebSocket clients against the real server)
```

Flow: each client sends `hello`, then timestamped `control` messages (`at`) and its `status` (`loading`, `ready`, `buffering`, `ad`). On every change, the server sends back a full snapshot of the room (`room`).

In the extension, the service worker keeps **one** connection per seat (server + room + clientId). The site and the platform tabs each plug a virtual socket into it. To the server, that is a single member.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server with hot reload on http://localhost:5173 (React pages; the rest is proxied to Node on :3000, rebuilt and restarted on change). Next to production, use other ports: `PORT=3101 VITE_PORT=5174 npm run dev` |
| `npm run build` | `dist/server`, `dist/web`, `dist/extension/{chrome,firefox}`, zips and `version.json` |
| `npm test` | `--test` build, then `node --test dist/test/*.test.js` |
| `npm run test:e2e` | builds, then Playwright on port 3102 (5 browsers/formats, `playwright.config.ts`). After an intended UI change, check the diffs and run `npm run test:e2e -- --update-snapshots` |
| `npm run lint` | design-system lint of `web/src` (Oxlint + `@shadcn/lint`, config in `web/.oxlintrc.json`) |
| `npm run typecheck` | `tsc` with no emit, root project then `web/` (esbuild and Vite compile, tsc only checks) |
| `npm start` | runs `dist/server/main.js` |
| `./scripts/deploy.sh` | `npm ci`, build, install into `/opt/mellon`, restart `mellon.service`, check `/healthz` |

- **Server targeted by the extension:** https://mellon.grpbingo.win by default. For a local server: `MELLON_SERVER=http://localhost:3100 npm run build`. Never deploy a build made that way; `deploy.sh` rebuilds with the default.
- **Test server next to production:** `PORT=3100 MEDIA_DIR=$PWD/media node dist/server/main.js` (`RESOLVE_TITLES=0` skips the title lookups, `CREATE_BURST` raises the per-IP room creation burst, 10 by default; tests only, never set in `mellon.service` or `deploy.sh`). Stop test servers by PID, never with `pkill -f` on a pattern that could match `mellon.service`.
- **Site dependencies:** `npm install <pkg> -w web` (goes into `web/package.json`). Server dependencies stay in the root `package.json`.
- **shadcn/ui components:** `cd web && npx shadcn@latest add <component>`, then adapt the new file to DESIGN.md (variants inside the component, no shadows, French accessible labels). The components import `cn` from the "cn" package; `vite.config.ts` and `web/tsconfig.json` alias that exact import to `web/src/lib/utils.ts`, our instance configured with the DESIGN.md font sizes (`test/cn.test.ts`). Keep the alias, or `text-title` and friends get dropped.
- **Adding a page:** add its path to `shared/app-routes.ts` (the server answers it with `index.html`) **and** a route in `web/src/app.tsx`. Link and navigate with `SiteLink` / `useOpenPage` (`web/src/lib/navigation.tsx`): React Router for pages, a full load for files such as downloads.
- **Before every commit:** `npm run typecheck && npm run lint && npm test`. Fix lint errors with tokens and component variants, not by loosening `web/.oxlintrc.json`.
- **Website end-to-end tests** (`test/e2e/`, versioned): real server and browsers, fake YouTube player, every other origin blocked. Reference screenshots live in `test/e2e/__screenshots__` and are only valid on this VM (Linux ARM fonts). Playwright's WebKit build for Linux ARM links against system libraries that Ubuntu does not ship by default; they were installed on 2026-12-14 with `sudo apt-get install --no-install-recommends libgstreamer1.0-0 libgtk-4-1 libgraphene-1.0-0 libxslt1.1 libevent-2.1-7t64 libgstreamer-plugins-base1.0-0 libgstreamer-gl1.0-0 libgstreamer-plugins-bad1.0-0 libwebpdemux2 libavif16 libharfbuzz-icu0 libjpeg-turbo8 libsoup-3.0-0 libwayland-server0 libmanette-0.2-0 libenchant-2-2 libsecret-1-0 libhyphen0 libgles2` (the list `npx playwright install webkit` prints). Libraries only, no service; Chromium and Firefox needed none. For `<video>` (server videos), WebKit also needs the GStreamer decoder plugins, installed on 2026-12-14 with `sudo apt-get install --no-install-recommends gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav` (63 packages, plugins and libraries only, no service); without them WebKit crashes on any video, whatever the codec.
- **The real extension in the e2e tests:** `test/e2e/extension-youtube.spec.ts` builds a test extension into `dist/e2e-extension/<worker>` (server `http://localhost:3102`, panels in an open shadow DOM through `MELLON_SHADOW=open`) and loads it in Chromium (`channel: 'chromium'`, persistent profile). Never deploy or zip that build. Fake youtube.com and netflix.com pages are served by `context.route` (`test/e2e/fixtures/fake-platforms.ts`, with byte ranges for the video, or Chromium cannot seek). Playwright cannot route the first load of a tab the extension opens: the test reloads it. Firefox cannot load a folder extension under Playwright: covered by the manual procedure.
- **Server video in the e2e tests:** `test/e2e/media/mire-test.webm` (12 s of colour bars, 160×90, VP8, no sound, ~8 KB; the ffmpeg command is in `test/e2e/helpers.ts`, `chooseServerVideo`). Playwright runs the server with `MEDIA_DIR=test/e2e/media`. The server-video tests run in every browser, WebKit included (thanks to the GStreamer plugins above). Over a server video the control bar fades out during playback: tests press its buttons with `pressBar`, which hovers the player first.
- **Extension end-to-end tests:** not versioned. They are Playwright scripts that load the real extension in Chromium and serve fake pages under the real domains. For any extension change, check at least Netflix, Prime (with and without interception), Crunchyroll (iframe) and the generic adapter.

## Deployment (this VM)

- Live at https://mellon.grpbingo.win. Caddy (with the `caddy-dns/cloudflare` module, DNS-01 challenge) terminates TLS and proxies to Node on `127.0.0.1:3000`. The Cloudflare DNS record is not proxied.
- The `mellon` service runs as the `mellon` user, with code in `/opt/mellon` and videos in `/srv/mellon/media`.
- The Cloudflare token lives in `/etc/caddy/secrets/cloudflare.env`, readable by root only. It never goes into the repo.
- **Do not touch** the cloudflared tunnel or port 3773: they belong to another service.
- **Releasing a new extension version:** bump `version` in `extension/manifest.json` **and** in `package.json`, then deploy. `GET /api/extension` then announces the update to installed extensions.
- **Logs:** `journalctl -u mellon -f`, `/var/log/caddy/mellon.log`.

**Extension test procedure** (before releasing a new extension or site version). The extension only talks to the server it was built for, so testing unreleased code needs a test build. Never deploy it.
1. Claude: start the server from a separate worktree of the branch under test, in production mode on port 3101 (never touch port 3000, 3773 or the existing cloudflared tunnel), open a separate trycloudflare quick tunnel to it (separate process, isolated `HOME`, note its PID), build with `MELLON_SERVER=<tunnel URL>` in that worktree only, give the user the URL. The zips are on its `/extension` page. Stop the tunnel and the server by PID afterwards.
2. User, with two browsers (Chrome A + Firefox B, or two Chrome profiles): install the extension (Chrome: unzip, `chrome://extensions` → Developer mode → Load unpacked; Firefox: `about:debugging` → Load Temporary Add-on, then allow the site in `about:addons`).
3. In A, create a room and paste a Netflix `…/watch/…` link: « Ouvrir sur Netflix et synchroniser » replaces « Installer l’extension Mellon ».
4. Click it: the Netflix tab opens, the room tab stays connected, and « Sur le canapé » still shows one person, still host.
5. B joins through the invite link and opens Netflix: play, pause and seek follow both ways; green badge on the extension icon.
6. Rename in the room: the name changes in the extension panel, and the other way round.
7. Two room tabs in A: still one person; a tab whose seat is taken shows « Tu es dans un autre onglet » with « Reprendre ici ».
8. Disable the extension and reload the room tab: the site reconnects on its own WebSocket, no error.
9. B opens another episode: the « … ne regarde pas la même vidéo que le salon » banner shows.

**YouTube on youtube.com** (extension 0.5.0+; same test setup, A = Chrome host, B = Firefox guest; in Firefox, allow youtube.com in `about:addons` → Mellon → Permissions):
1. A creates a room with a `youtu.be/…` link of an ordinary video: the room's player plays it, and the title row shows « Ouvrir sur YouTube et synchroniser ».
2. A clicks it: a YouTube tab opens on `watch?v=…`; its Mellon panel shows « Reconnu : youtube:<id> »; the room tab shows « Tu regardes dans l’onglet YouTube » (no double sound); « Sur le canapé » still shows A once, still host.
3. B joins on the site (room player): play, pause and seek in A's YouTube tab are followed by B. In « Tout le monde » mode, B's actions reach A's tab too.
4. A video with ads (no YouTube Premium): during the ad in A's tab, B sees « En attente de A… », then playback resumes for both. Same with a skipped ad.
5. In A's YouTube tab, click a suggested video: it becomes the room's video for B, without reloading A's tab.
6. In A's room tab, « Revenir au lecteur du site »: the YouTube tab pauses and shows « Ta place dans le salon a été reprise depuis un autre onglet » with « Reprendre ici »; the room's player is back.
7. A video that refuses embedding (many label music videos) or an age-restricted one: the room shows « YouTube ne permet pas de lire cette vidéo ici ». A (extension): « Ouvrir sur YouTube et synchroniser » works (age restriction: be signed in on YouTube). In a browser without the extension: « Installer l’extension Mellon » and « Regarder sur YouTube ».
8. A YouTube video opened by hand while a room is open: only the round button, the tab never joins on its own; a click opens the panel and « Synchroniser cet onglet » joins. On a Short: no button.
9. Round button, on YouTube and on Netflix (or another platform): it fades out 3 s after the mouse stops, comes back on mouse move, touch or key press, stays while hovered or focused (Tab), behaves the same in fullscreen, and disappears without fading with reduced motion (OS setting).
10. B repeats steps 2 and 8 in Firefox.
- **Rollback to the pre-React version (0.3.0, legacy site):** production before the React deploy was commit `6b61c77` (merge of PR #3, deployed 2026-12-12 23:46 UTC; its build was checked byte-identical to `/opt/mellon/dist`). A copy of that exact install is in `/var/backups/mellon/` (`opt-mellon-0.3.0-20261214.tar.gz`, with `mellon.service-0.3.0-20261214` and `Caddyfile-20261214`). The React deploy changes neither the service file, the Caddyfile nor the protocol, so restoring `/opt/mellon` is enough:
  ```
  sudo systemctl stop mellon
  sudo find /opt/mellon -mindepth 1 -delete
  sudo tar -C /opt -xzf /var/backups/mellon/opt-mellon-0.3.0-20261214.tar.gz
  sudo systemctl start mellon && curl -fsS http://127.0.0.1:3000/healthz
  ```
  Or rebuild it from git: `git worktree add /tmp/mellon-rollback 6b61c77`, then `./scripts/deploy.sh` from that worktree. Installed 0.4.0 extensions keep working against 0.3.0 (same protocol); `/api/extension` then announces 0.3.0, which they do not treat as an update.

## Conventions

- **Language:** the whole repo is in **English** (code, comments, commit messages, PR descriptions, CLAUDE.md, DESIGN.md, README), except **text shown in the UI, which stays in French**. French UI typography: « », a space before `:` `?` `!`, the ’ apostrophe. Existing code still has French comments and identifiers; they will be translated in a dedicated commit. Do not mix that translation into unrelated changes.
- **Dependencies:**
  - Server: no dependency other than `ws`.
  - Website: React, Vite, Tailwind CSS v4 and shadcn/ui. No other library without asking the user first.
  - Extension: no dependencies.
- **UI:** every UI change must follow DESIGN.md.
- **Content-Security-Policy:** never add `'unsafe-inline'` or `'unsafe-eval'`. React pages get a per-request nonce (`serveApp` in `server/src/http.ts`); a library that injects `<style>` tags must use it (Radix does, via `__webpack_nonce__` in `main.tsx`) or have its CSS imported as a file (Sonner, see `vite.config.ts`).
- **Strict TypeScript:** `noUncheckedIndexedAccess` and `verbatimModuleSyntax` are on. Imports carry the `.ts` extension (`import … from './x.ts'`). Use `import type` for types.
- **Comments:** explain the *why*, especially platform behavior (e.g. "Netflix crashes if currentTime is set"). Document every platform quirk right where it is worked around.
- **Protocol messages:** a new message means changing `shared/protocol.ts`, `server/src/validate.ts` (nothing is accepted without validation) and adding a test in `test/`, all in the same change. Incompatible change: bump `PROTOCOL_VERSION`.
- **New source type:** `SourceKind` in `protocol.ts`, `KINDS` in `validate.ts`, a rule in `RULES` in `platforms.ts`, and tests in `test/platforms.test.ts`. See "Adding an adapter" in the README.
- **Git:** the git identity is `Danxylaz`. PRs come through GitHub (`Danxylaz/mellon`, private). Check them before merging (typecheck, tests, extension e2e).

## Decisions

Taken with the user during the React migration (deployed 2026-12-14, PR #4); keep them unless the user changes them.

- **Lint runs on Oxlint**, not ESLint: `@typescript-eslint/parser` needs the TypeScript JS API, which TypeScript 7 (native) no longer has. The `correctness` category runs as errors. A false positive gets a targeted `oxlint-disable-next-line` with the reason, never a rule turned off without asking the user.
- **`@shadcn/lint`:** `no-raw-colors` uses `allow: []` with its `deny` (a `deny` alone exempts every other raw color). `CardContent` and `AlertDescription` may take `gap-*` (contract in `web/.oxlintrc.json`): they are content slots.
- **Dialog backdrop:** `bg-background/80` instead of shadcn's `bg-black/10`, too faint on the dark theme (DESIGN.md › Elevation & Depth).
- **Player control bar** (YouTube and hosted files): under YouTube videos so it never covers the YouTube logo or ads; over hosted files, fading after 3 s of playback. It polls the player (`Player.onEvent` belongs to the sync engine) and seeks with `userSeek()`. Sound and volume are personal: never sent to the room.
- **Fullscreen** puts the player block (video + bar) in fullscreen. Without the Fullscreen API (iPhone), the block covers the window with CSS (`data-fullscreen="window"`); hosted files on iPhone use the system video fullscreen. YouTube gets `controls: 0` but no `fs: 0`, so the iframe keeps `allowfullscreen`.
- **Room code:** shown as K7F-2QX, typed with or without the dash or as a full link; URLs unchanged (`/r/K7F2QX`). In the header it is the invite button (a tap copies the link); no separate « Inviter » button.
- **Extension fonts:** Inter/Outfit only if installed on the computer, otherwise the system font; never bundled (decided 2026-12-14).
- **Colors** from DESIGN.md are copied in three places: `web/src/styles/globals.css`, `extension/src/overlay.css`, `extension/popup/popup.css`. Keep them in step.
- **French UI text** uses typographic punctuation (’, …, non-breaking space before : ; ? !), server messages included. Anti-flood notice: « Doucement : trop de messages d’un coup. »

## What must not break

### Sync engine (`web/src/core/sync-engine.ts`, `shared/playback.ts`, `shared/clock.ts`)

The site and the extension share the **same** engine, so any change affects YouTube, hosted videos and every platform at once.

- **Anti-loop, main rule:** a player event is sent to the server **only if it contradicts the shared state**. Never send something just because "the player emitted play". The `SUPPRESS_MS` and `PENDING_MS` windows are only a safety net, not the main mechanism.
- **Seeks:** the engine detects them (the position moves much more than the elapsed time), because some players don't emit `seeked` reliably.
- **Positions:** always compute them with `expectedPosition` and the server clock (the `at` of commands). Never raw `Date.now()`.
- **Thresholds:** the `SYNC` values (1 s drift, 500 ms tick) are tuned to avoid stutter. Only change them with a measurement to back it up.
- **Waiting:** a member in `buffering` or `ad` puts the room on hold, capped at `WAIT_TIMEOUT_MS`. A member whose autoplay is blocked must **not** block the others.
- **Attaching the player:** the engine is attached only if the tab's `contentId` **equals** the room source's. Otherwise the status stays `loading` with its own `contentId`. Never apply one episode's position to another.
- **Host:** a guest's action in host mode is refused **and undone** locally.

### Adapters (`extension/src/adapters/`)

- **Common interface:** an adapter only provides `detectVideo`, `createPlayer` (the shared `Player` interface), `contentId`, `source`, and optionally `goTo`. No sync logic in an adapter.
- **`contentId`:** it must be **identical for the host and the guest** for the same episode, whatever the language, region or page it was started from. This is the #1 source of bugs.
- **Netflix:** never write `video.currentTime`; Netflix crashes. Seeks go through `main-world/netflix.ts` (`videoPlayer.seek(ms)`), via a `CustomEvent` with a JSON detail.
- **Prime Video:** the URL does not contain the episode. Resolution order, to keep as is:
  1. the `titleId` intercepted in `GetVodPlaybackResources` (`main-world/prime.ts`), ignoring trailers;
  2. otherwise "Saison X, ép. Y" read in the player, then mapped to a GTI (`amzn1.dv.gti.…`) using the page's episode list, checked against the title or the page's season;
  3. as a last resort, `prime:<page>:sXeY`.

  The episode link is `…/detail/<gti>/?autoplay=1`. Player CSS classes are hashed: rely on text and stable prefixes (`atvwebplayersdk-`, `#dv-web-player`, `data-testid`).
- **Crunchyroll:** the video is in a cross-origin iframe (`all_frames`). Only one frame per tab gets the session (`claim`/`granted`), and the service worker passes it the tab's URL.
- **Stable content:** new content must stay stable for 2 s before anything reacts. Only someone in control who navigates *during* the session changes the source. A guest arriving on another episode overwrites nothing.
- **Auto-follow:** once per episode and per tab. The host is never sent back. Only a link on the **same site** that leads to the announced content is followed.
- **Keyboard and panels:** panels live in a **closed** shadow DOM. Keys typed inside are stopped in the capture phase on `window`; otherwise Netflix reacts to Space, F, etc.
- **Hub (`hub.ts`):** only one `hello` goes to the server, each `pong` goes back to the tab that pinged, the status comes from the tab that has a player, and `notice`s go to the tab that acted. Breaking any of these skews everyone's clocks or status.
- **Selectors:** they are estimates made without access to the real platforms (accounts, DRM). Only change them based on a real DOM (a screenshot or HTML provided by the user), and keep a fallback.
- **Permissions:** only the platform domains and the Mellon site. Other sites go through `activeTab` or an optional permission requested per site. Do not widen `host_permissions`.
