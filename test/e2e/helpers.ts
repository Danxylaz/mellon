import { expect, test, type Page } from '@playwright/test';
import { installFakeYouTube } from './fake-youtube.ts';

/** Every page under test: fake YouTube, no other network, fonts loaded. */
export async function open(page: Page, path: string): Promise<void> {
  await installFakeYouTube(page);
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
}

/** The page must never scroll sideways (phones first, but it holds everywhere). */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, 'horizontal scroll').toBeLessThanOrEqual(client);
}

/** Creates a room from the home page and waits for the room page. Returns its code. */
export async function createRoom(page: Page, nickname = 'Léa'): Promise<string> {
  await open(page, '/');
  await page.locator('#create-name').fill(nickname);
  await page.getByRole('button', { name: 'Créer le salon' }).click();
  await page.waitForURL(/\/r\/[A-Z0-9]+$/);
  await expect(page.getByRole('heading', { name: 'Que regarde-t-on ?' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return new URL(page.url()).pathname.split('/').pop()!;
}

/** The host picks the test video (the fake YouTube player, see fake-youtube.ts). */
export async function chooseYouTube(page: Page): Promise<void> {
  await page.getByLabel('Lien de la vidéo').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await page.getByRole('button', { name: 'Regarder' }).click();
  await expect(page.getByTestId('fake-youtube')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vidéo de test' })).toBeVisible();
}

/**
 * The host picks the server's test video, test/e2e/media/mire-test.webm (Playwright runs
 * the server with MEDIA_DIR=test/e2e/media). 12 s of colour bars, 160×90, VP8, no sound,
 * ~8 KB. Made with:
 *   ffmpeg -f lavfi -i "smptebars=size=160x90:rate=2:duration=12" \
 *     -c:v libvpx -b:v 8k -crf 50 -g 2 -an test/e2e/media/mire-test.webm
 */
export async function chooseServerVideo(page: Page): Promise<void> {
  await page.getByRole('button', { name: /mire-test\.webm/ }).click();
  await expect(page.getByRole('heading', { name: 'mire-test' })).toBeVisible();
  // Loaded: the control bar is there (it waits for the player to be ready).
  await expect(page.getByRole('slider', { name: 'Position de lecture' })).toBeVisible();
}

/**
 * Presses a button of the player's control bar. Over a server video the bar fades out
 * after 3 s of playback without pointer activity, and Playwright checks that the button
 * can be clicked BEFORE moving the mouse: hover the player first, like a person would.
 */
export async function pressBar(page: Page, name: string): Promise<void> {
  await page.getByTestId('player').hover();
  await page.getByRole('button', { name, exact: true }).click();
}

/**
 * Plays the extension's bridge, which marks <html> before the page's scripts run. An init
 * script may run before <html> exists: mark it again once parsing ends, which is still
 * before the page's module scripts.
 */
export const markInstalled = (version: string): string => `
  const mark = () => { if (document.documentElement) document.documentElement.dataset.mellonExtension = ${JSON.stringify(version)}; };
  mark();
  document.addEventListener('readystatechange', mark, { once: true });
`;
