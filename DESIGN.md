---
version: alpha
name: Mellon
description: Design system for the Mellon watch party website (website and browser extension overlay). Single dark theme, "night, gold and silver".
colors:
  background: "#0D1613"
  surface: "#142320"
  surface-raised: "#1E2F2A"
  player: "#060B09"
  border: "#22352F"
  input-border: "#2C433C"
  foreground: "#E6EEE9"
  muted-foreground: "#A7B8B0"
  decorative: "#6F837A"
  primary: "#D9B95E"
  primary-hover: "#EFD58C"
  primary-foreground: "#0D1613"
  silver: "#C9D6CF"
  destructive: "#E07A6B"
  avatar-1: "#D9B95E"
  avatar-2: "#6B8FD6"
  avatar-3: "#D98A9E"
  avatar-4: "#9AC7B5"
typography:
  display:
    fontFamily: Outfit
    fontSize: 56px
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: 0px
  display-sm:
    fontFamily: Outfit
    fontSize: 36px
    fontWeight: 700
    lineHeight: 1.1
  title:
    fontFamily: Outfit
    fontSize: 22px
    fontWeight: 600
    lineHeight: 1.25
  logo:
    fontFamily: Outfit
    fontSize: 22px
    fontWeight: 700
    lineHeight: 1
  body:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1
    letterSpacing: 1.5px
    fontFeature: '"tnum"'
rounded:
  sm: 9px
  md: 12px
  lg: 16px
  xl: 18px
  full: 9999px
spacing:
  base: 4px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 28px
  3xl: 40px
  page-x: 28px
  touch-target: 44px
motion:
  fast:
    duration: 120
    delay: 0
    timingFunction: ease-out
  base:
    duration: 200
    delay: 0
    timingFunction: ease-out
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 48px
  button-outline:
    backgroundColor: transparent
    textColor: "{colors.primary}"
    rounded: "{rounded.md}"
    height: 48px
  input:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: 46px
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: 28px
  sidebar-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: 16px
  chip:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.full}"
    padding: 8px 14px
  avatar:
    size: 30px
    rounded: "{rounded.full}"
---

## Overview

Mellon is a watch party website for friends: you create or join a room, playback is synchronized, and everyone talks in a chat. The target mood is **a night on the couch**: dark, calm and warm, with a single precious accent (gold). The interface should step back and let the video lead.

The same system applies to the **website** (home, room) and to the **extension overlay** (the chat panel shown over Netflix, Prime Video, Crunchyroll and Disney+). There is a single dark theme; no light mode.

The name comes from an Elvish word, but **no text in the interface may refer to it**. Only the logo (an arched door) hints at it.

**Language:** all user-facing text is in **French**. The French strings quoted in this file are the real labels of the site and must not be translated.

## Colors

- **Backgrounds:** `background` for the page, `surface` for cards, `surface-raised` for elements placed on a card (chips, pills), `player` for the video area.
- **Text:** `foreground` for main text, `muted-foreground` for labels, metadata and system messages. `decorative` is reserved for icons and decoration only: its contrast is too low for readable text.
- **Gold (`primary`):** the only accent color. Primary buttons, logo, the "host" role, progress bar, links. Text on gold always uses `primary-foreground`.
- **Silver (`silver`):** calm, positive states ("Synchronisé", "prêt"), on a `surface-raised` background.
- **`destructive`:** errors and dangerous actions only.
- **Avatars:** the four `avatar-*` colors are assigned to participants in order of arrival, then cycle. The initial is written in `primary-foreground`.

Mapping to shadcn/ui CSS variables (Tailwind v4, in `:root`, single dark theme):

| shadcn variable | Token |
|---|---|
| `--background` | `background` |
| `--foreground` | `foreground` |
| `--card`, `--popover` | `surface` |
| `--card-foreground`, `--popover-foreground` | `foreground` |
| `--primary` | `primary` |
| `--primary-foreground` | `primary-foreground` |
| `--secondary`, `--muted`, `--accent` | `surface-raised` |
| `--secondary-foreground`, `--accent-foreground` | `foreground` |
| `--muted-foreground` | `muted-foreground` |
| `--border` | `border` |
| `--input` | `input-border` |
| `--ring` | `primary` |
| `--destructive` | `destructive` |
| `--radius` | `rounded.md` (12px) |

## Typography

- **Outfit** for the logo, large headings (`display`) and section or video titles (`title`).
- `display` becomes `display-sm` below 640px wide, so large headings stay readable on phones.
- **Inter** for everything else: body text, labels, buttons, chat.
- The room code (e.g. `K7F-2QX`) uses the `code` style: letter spacing and tabular figures.
- Playback times (`24:13`) use tabular figures (`font-variant-numeric: tabular-nums`) so they don't jitter.
- Fonts are loaded from Google Fonts (Outfit 500/700, Inter 400/500/600) or self-hosted.

## Layout

- **Home:** header (logo on the left, "Installer l’extension" link on the right), then centered content, max width 1040px: heading, subheading, two side-by-side cards ("Créer un salon", "Rejoindre des amis") that stack on mobile, then the row of platform chips.
- **Header (every page):** the logo alone on the left, the page's actions on the right. The header content follows the same 1440px max width as the room, centered; its bottom border runs the full width.
- **Room:** header with the logo alone on the left and, on the right, the room code then the control mode (tapping the room code copies the invite link, so there is no separate "Inviter" button). Below 640px the control mode moves into the "Sur le canapé" card: the header reads logo, then room code, with no overflow. Then a row that wraps on mobile:
  - on the left, the **player** in 16:9 with its control bar at the bottom, then the video title and the sync status pill;
  - on the right (about 320px), the **"Sur le canapé · N"** card (participant list with each person's state), then the **Chat** card, which fills the remaining height.
  - **Room content width:** at most 1440px, centered (`max-w-360`).
  - **The player and its title always fit in the window:** video + control bar + title row (title, sync pill, "Changer de vidéo") never need scrolling, with a 16px margin at the bottom. The player column is centered and at most (100dvh − 199px − title row height) × 16/9 wide, so the video height is capped and its width follows in 16:9. The 199px are the 72px header, the 24px top padding, the 69px YouTube control bar, the 2px frame border, the 16px gap and the 16px bottom margin. The title row's height is measured on the page (ResizeObserver), so a title on two lines still fits. A banner above the player is not counted (accepted). Fullscreen ignores the cap. Checked by Playwright at 375×667, 1366×768, 1440×900, 1920×920, 1920×1080 and 2560×1440, and with a two-line title.
- **Extension:** same header ("Créer un salon" link on the right), then content max width 1040px: `display` heading and lead text, the install status, the Chrome and Firefox download cards side by side (stacked on mobile), then "Mettre à jour", "Comment ça marche" and "Vie privée" as `title` sections with numbered steps.
- Spacing on a 4px grid. Horizontal page margins: `page-x`. Gap between columns and cards: 20px.
- Below 768px wide, everything stacks: player, then participants, then chat.

## Elevation & Depth

No drop shadows. Depth comes from background steps (`background` < `surface` < `surface-raised`) and 1px `border` outlines. Two layers are semi-transparent: the player's control bar (`player` at 85% opacity) and the dialog backdrop (`background` at 80% opacity, with a light blur), which keeps the page readable behind a dialog without competing with it, even over a bright video.

## Shapes

- Cards: `rounded.xl` (home) or `rounded.lg` (room sidebar and player).
- Buttons and inputs: `rounded.md`. Segmented controls: container `rounded.md`, segments `rounded.sm`.
- Chips, avatars, status pills and the round play button: `rounded.full`.
- **Logo:** a thin gold arched door with a solid "play" triangle in the middle, followed by the word "Mellon" in `logo`. Reference SVG:

```svg
<svg width="22" height="26" viewBox="0 0 22 26" fill="none" stroke="#D9B95E" stroke-width="1.6" aria-hidden="true">
  <path d="M2 25V11a9 9 0 0 1 18 0v14"/>
  <path d="M9 12.5v7l5.5-3.5z" fill="#D9B95E" stroke="none"/>
</svg>
```

## Motion & Micro-interaction

Subtle, short animations (`motion.fast` for hovers, `motion.base` for panels and new messages appearing). Hover on gold buttons: `primary-hover`. Respect `prefers-reduced-motion`. Nothing moves over the video during playback, except the control bar, which fades out after 3 s of inactivity, and the extension's round button, which does the same (see Components › Extension overlay).

## Voice & Content Strategy

- French, informal "tu", relaxed and short ("Écris un message…", "Entrer", "Inviter").
- States are plain facts: "prêt", "chargement…", "hôte", "Synchronisé · écart 12 ms", "En attente d’Inès…".
- User-facing French text uses typographic punctuation: ’ for apostrophes, … for ellipses, and a non-breaking space before : ; ! ?
- System messages in the chat (seek, pause, someone joining) are centered, in `caption` and `muted-foreground`: "Léa a reculé à 23:58".
- No written reference to the origin of the name (no "Parle, ami, et entre", no Elvish vocabulary, no character names).

## Components

Use **shadcn/ui** components and adapt them with the tokens above instead of building new ones. Icons: **lucide-react** (the set used by shadcn/ui), stroke style, never emoji.

- **Button:** `default` variant = `button-primary` (solid gold); `outline` variant = gold border and text, transparent background. Minimum height `touch-target`. Icon-only buttons have an `aria-label`.
- **Input:** `background` fill, `input-border` border, focus ring in `primary`. Always a visible `<Label>` (or a visually hidden one for the chat field).
- **ToggleGroup** (the "Moi seul" / "Tout le monde" choice): bordered container, active segment on an `input-border` background.
- **Card:** `card` on the home page, `sidebar-card` in the room.
- **Badge:** platform chips (`chip`); "Synchronisé" pill (`surface-raised` background, `silver` text and dot).
- **Avatar:** `avatar`, initial of the nickname, `avatar-*` color.
- **Participant row:** avatar, nickname ("(toi)" for yourself), state on the right in `caption`: "hôte" in gold, "prêt" in silver, "chargement…" in `muted-foreground`.
- **Chat message:** nickname in bold in its avatar color, followed by the text. Messages are always rendered as text, never as HTML.
- **Player control bar:** round 44px gold play/pause button, elapsed time, progress bar (`input-border` track, `primary` fill), total duration, then sound and fullscreen (44px ghost icon buttons).
  - **Sound and volume:** the icon follows the level: muted (`VolumeX`), low below 50 % (`Volume1`), high (`Volume2`). Tapping it mutes; unmuting brings back the last volume chosen. On a computer, hovering or focusing the sound control slides out a 96px horizontal volume slider next to it (same Slider: `input-border` track, `primary` fill), like on YouTube. Not shown on touch screens without hover nor where the site cannot set the volume (iPhone and iPad: Safari ignores it, only the device's buttons count): the button alone.
  - **Keyboard:** Space play/pause, ← → ±5 s, ↑ ↓ volume ±10 %, M mute, F fullscreen. On the volume slider itself, the arrows also move by 10 %.
  - **Accessibility:** the slider is labeled "Volume" and announces a percentage ("40 %"), or "Son coupé" when muted.
  - **The volume is personal:** never synchronized with the room nor sent to the server. It is kept only in this browser (`localStorage`, `mellon.volume`) for the next visit.
- **YouTube with the extension:** in the title row, an `outline` « Ouvrir sur YouTube et synchroniser » button next to the sync pill, only when an extension that syncs YouTube is installed (0.5.0+). Two panels take the player's place, in the same frame as the platform panel (`player` background, 16:9 on larger screens, centered column): « YouTube ne permet pas de lire cette vidéo ici » (`TriangleAlert` icon in `decorative`, explanation, then « Ouvrir sur YouTube et synchroniser », or « Installer l’extension Mellon » plus an `outline` « Regarder sur YouTube » link; the title row then shows neither the sync pill nor the button again), and « Tu regardes dans l’onglet YouTube » (`MonitorPlay` icon, `outline` « Revenir au lecteur du site ») while a tab of our seat plays the video.
- **ScrollArea** for the message list, **Sonner** (toasts) for notifications ("Lien copié", errors).
- **Extension overlay:** same tokens, declared as CSS variables inside its Shadow DOM. A 340px `sidebar-card` panel on the right of the video (header with logo, room code and connection dot; « Sur le canapé · N »; chat; message field), or a round 44px button with the logo when collapsed (gold unread badge). The round button behaves like a player's controls, on every platform and in fullscreen: it appears when the mouse moves, the screen is touched or a key is pressed, and fades out (`motion.base`) after 3 s without activity, on its own timer (never tied to how the platform hides its controls). It stays while the pointer is on it, while it has keyboard focus, and while the panel is open; an unread message shows it again. With `prefers-reduced-motion`, it disappears without fading. The popup uses the same tokens. Inter and Outfit when installed, otherwise the system font.

## Do's and Don'ts

- **Do** keep gold as the only accent, reserved for actions and important elements.
- **Do** aim for at least 4.5:1 contrast for all readable text.
- **Do** use touch targets of at least 44px and layouts that work at 375px wide.
- **Do** reuse shadcn/ui components and token-based classes (`bg-card`, `text-muted-foreground`, `rounded-lg`…).
- **Do** keep every user-facing string in French.
- **Don't** use raw Tailwind colors (`bg-pink-500`, `text-gray-400`…) or hard-coded values outside the tokens.
- **Don't** add gradients, drop shadows, cards with a colored left border, emoji or neon effects.
- **Don't** write any text that reveals the origin of the name, or use character names as examples.
- **Don't** use `decorative` for readable text.
