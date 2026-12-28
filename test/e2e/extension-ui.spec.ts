/**
 * The extension's interface (DESIGN.md › Extension overlay): the panels drawn over the
 * platforms and the popup, with made-up data, outside any platform. Desktop only: the
 * extension runs in desktop Chrome and Firefox.
 */
import { build } from 'esbuild';
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ChatMessage, MemberInfo, RoomSnapshot } from '../../shared/protocol.ts';

test.skip(({ isMobile }) => isMobile, 'the extension runs on desktop browsers');

let harness = '';
test.beforeAll(async () => {
  const out = await build({
    entryPoints: ['test/e2e/fixtures/overlay-harness.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    loader: { '.css': 'text' },
    define: { 'process.env.MELLON_SERVER': '"https://mellon.example"', 'process.env.MELLON_SHADOW': '"closed"' },
  });
  harness = out.outputFiles[0]!.text;
});

const T0 = Date.UTC(2026, 11, 14, 20, 30);
const member = (id: string, name: string, extra: Partial<MemberInfo> = {}): MemberInfo => ({
  id, name, isHost: false, status: 'ready', contentId: 'netflix:80100172', client: 'extension', connected: true, ...extra,
});
const ROOM: RoomSnapshot = {
  code: 'K7F2QX',
  mode: 'host',
  source: { kind: 'netflix', id: '80100172', url: 'https://www.netflix.com/watch/80100172', title: 'Épisode 3' },
  playback: { playing: true, position: 600, rate: 1, updatedAt: T0, seq: 3 },
  intentPlaying: true,
  waiting: null,
  hostId: 'a',
  members: [
    member('a', 'Léa', { isHost: true }),
    member('b', 'Inès', { client: 'web' }),
    member('c', 'Hugo', { status: 'loading' }),
  ],
};
const MESSAGES: ChatMessage[] = [
  { id: '1', at: T0, from: null, name: '', text: 'Léa a choisi : Épisode 3', system: true },
  { id: '2', at: T0 + 60_000, from: 'b', name: 'Inès', text: 'Je suis là !' },
  { id: '3', at: T0 + 90_000, from: 'a', name: 'Léa', text: 'On lance dans une minute, le résumé est ici : https://example.org/resume' },
  { id: '4', at: T0 + 120_000, from: 'c', name: 'Hugo', text: 'Ça charge chez moi…' },
];

/** A dark page standing in for the platform's player. */
async function platformPage(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent('<body style="margin:0;height:100vh;background:#1b1d22"></body>');
  await page.addScriptTag({ content: harness });
}

test('room panel', async ({ page }) => {
  await platformPage(page);
  await page.evaluate(({ room, messages }) => {
    const { Overlay } = (window as any).mellon;
    const o = new Overlay({ roomCode: 'K7F-2QX', roomUrl: '#', onChat() {}, onRename() {}, onLeave() {} });
    o.render({
      room, you: 'a', connection: 'open', detected: 'Netflix · « Épisode 3 »',
      notices: [{ text: 'Hugo ne regarde pas la même vidéo que le salon.', tone: 'warn', actions: [{ label: 'Y aller', primary: true }, { label: 'Ignorer' }] }],
    });
    o.setHistory(messages);
    (window as any).overlay = o;
  }, { room: ROOM, messages: MESSAGES });
  await expect(page).toHaveScreenshot('room-panel.png');

  // Collapsed, with an unread message, and a toast.
  await page.evaluate(() => {
    const o = (window as any).overlay;
    o.setCollapsed(true);
    o.addMessage({ id: '5', at: 0, from: 'b', name: 'Inès', text: 'Prête !' });
    o.toast('Seul l’hôte contrôle la lecture.');
  });
  await expect(page).toHaveScreenshot('room-panel-collapsed.png');
});

test('panel with no room yet', async ({ page }) => {
  await platformPage(page);
  await page.evaluate(() => {
    const { Lobby } = (window as any).mellon;
    const l = new Lobby({ create: async () => {}, join: async () => {}, rejoin: async () => {}, collapse() {} }, false);
    l.render({
      sessions: [{ server: 'https://mellon.example', room: 'K7F2QX', name: 'Léa', clientId: 'x', connected: true }],
      name: 'Léa',
      title: 'Épisode 3',
    });
  });
  await expect(page).toHaveScreenshot('lobby-panel.png');
});

test('popup', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the popup page is the same in every browser');
  // Stand-in for the extension APIs the popup calls (extension/src/popup.ts).
  await page.addInitScript(() => {
    const replies: Record<string, unknown> = {
      tabState: {
        binding: { server: 'https://mellon.example', room: 'K7F2QX', name: 'Léa', clientId: 'x' },
        active: true, injected: true, connected: true, adapter: 'Netflix', sessions: [],
      },
      updateInfo: { installed: '0.4.0', latest: '0.5.0', page: 'https://mellon.example/extension' },
    };
    (window as any).chrome = {
      runtime: { sendMessage: async (m: { t: string }) => replies[m.t] ?? null },
      tabs: { query: async () => [{ id: 1, url: 'https://www.netflix.com/watch/80100172' }], create: async () => {} },
      storage: { local: { get: async () => ({ name: 'Léa', nameAt: 1 }), set: async () => {} } },
    };
  });
  // Tall enough for no scrollbar: a real popup grows to fit its content.
  await page.setViewportSize({ width: 340, height: 480 });
  await page.goto(pathToFileURL(path.resolve('dist/extension/chrome/popup/popup.html')).href);
  await expect(page.getByText('Mise à jour disponible')).toBeVisible();
  await expect(page.getByText(/Synchronisé/)).toBeVisible();
  await expect(page).toHaveScreenshot('popup.png');
});
