import { expect, test, type Page } from '@playwright/test';
import { createRoom, expectNoHorizontalScroll, open } from './helpers.ts';

/** The measured sync gap changes on every run: masked in screenshots. */
const changing = (page: Page) => [page.getByRole('status').filter({ hasText: /Synchronisé|Resynchronisation|Chargement/ })];

/**
 * The room code is random, and its width changes with its letters: show the DESIGN.md
 * example code instead (display only, the page keeps its real code).
 */
async function showExampleCode(page: Page): Promise<void> {
  await page.getByRole('button', { name: /copier le lien d’invitation/ }).evaluate((button) => {
    const text = [...button.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
    if (!text) throw new Error('room code text not found');
    text.textContent = 'K7F-2QX';
  });
}

async function chooseYouTube(page: Page): Promise<void> {
  await page.getByLabel('Lien de la vidéo').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await page.getByRole('button', { name: 'Regarder' }).click();
  await expect(page.getByTestId('fake-youtube')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vidéo de test' })).toBeVisible();
}

/** Position of the control bar's progress thumb, in seconds. */
async function shownTime(page: Page): Promise<number> {
  return Number(await page.getByRole('slider', { name: 'Position de lecture' }).getAttribute('aria-valuenow'));
}

test('room without a video', async ({ page }) => {
  await createRoom(page);
  await expect(page.getByText('Léa a rejoint le salon.')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await showExampleCode(page);
  await expect(page).toHaveScreenshot('room-empty.png', { fullPage: true, mask: changing(page) });
});

test('room with a YouTube video', async ({ page }) => {
  await createRoom(page);
  await chooseYouTube(page);
  // Paused at 0:00 until someone presses play: a stable picture.
  await expect(page.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible();
  await expect(page.getByText(/Synchronisé/)).toBeVisible();
  await expectNoHorizontalScroll(page);
  await showExampleCode(page);
  await expect(page).toHaveScreenshot('room-youtube.png', { fullPage: true, mask: changing(page) });
});

test('a guest follows the host', async ({ page, browser }, testInfo) => {
  const code = await createRoom(page, 'Léa');
  await chooseYouTube(page);

  const guestContext = await browser.newContext(testInfo.project.use);
  const guest = await guestContext.newPage();
  await open(guest, `/r/${code}`);
  await expect(guest.getByRole('heading', { name: 'Entrer dans le salon' })).toBeVisible();
  await guest.getByLabel('Ton pseudo').fill('Inès');
  await guest.getByRole('button', { name: 'Entrer' }).click();
  await expect(guest.getByTestId('fake-youtube')).toBeVisible();
  await expect(page.getByText('Inès a rejoint le salon.')).toBeVisible();
  await expectNoHorizontalScroll(guest);

  // Play on the host: the guest's player starts too.
  await page.getByRole('button', { name: 'Lecture', exact: true }).click();
  await expect(guest.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect.poll(() => shownTime(guest), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

  // Pause on the host: same position on both sides, within the sync threshold (1 s).
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(guest.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs((await shownTime(page)) - (await shownTime(guest)))).toBeLessThanOrEqual(1);

  // Host-only control (the default): the guest's play is refused and undone.
  await guest.getByRole('button', { name: 'Lecture', exact: true }).click();
  await expect(guest.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible();

  await guestContext.close();
});
