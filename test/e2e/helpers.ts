import { expect, type Page } from '@playwright/test';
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
