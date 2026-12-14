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

/**
 * DESIGN.md › Layout › Room: video + control bar + title row always fit in the window with
 * a 16px margin, the content is at most 1440px wide and centered, and the header reads
 * logo … code, control.
 */
const SIZES = [
  { width: 375, height: 667 },
  { width: 1366, height: 768 }, // common laptop
  { width: 1440, height: 900 },
  { width: 1920, height: 920 }, // 1080p screen, browser toolbars taken off
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];
const BOTTOM_MARGIN = 16;
const LONG_TITLE =
  'Un titre de vidéo très long, comme on en voit souvent sur YouTube, avec la chaîne, l’épisode, la date et quelques mots de plus : il passe sur deux lignes';

test('the player and its title fit in the window at every size', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'pc-chromium', 'Sizes are set by hand: one browser is enough');
  await createRoom(page);
  await chooseYouTube(page);
  const column = page.getByRole('region', { name: 'Lecture' });
  const video = page.getByTestId('fake-youtube');
  const title = page.getByRole('heading', { level: 1 });
  const main = page.getByRole('main');
  const brand = page.getByRole('banner').getByRole('link').first();
  const roomCode = page.getByRole('button', { name: /copier le lien d’invitation/ });
  const mode = page.getByRole('button', { name: /Qui contrôle la lecture/ });

  async function checkFits(size: { width: number; height: number }, label: string) {
    // The title row is measured after layout (ResizeObserver): let the column settle.
    await expect
      .poll(async () => {
        const c = (await column.boundingBox())!;
        return c.y + c.height;
      }, { message: `${label}: video + bar + title row end ${BOTTOM_MARGIN}px above the bottom` })
      .toBeLessThanOrEqual(size.height - BOTTOM_MARGIN + 0.5);
    const v = (await video.boundingBox())!;
    expect(Math.abs(v.width / v.height - 16 / 9), `${label} 16:9`).toBeLessThan(0.01);
    await expectNoHorizontalScroll(page);
  }

  for (const size of SIZES) {
    const label = `${size.width}×${size.height}`;
    await page.setViewportSize(size);
    await checkFits(size, label);

    const m = (await main.boundingBox())!;
    expect(m.width, label).toBeLessThanOrEqual(1440);
    expect(Math.abs(m.x + m.width / 2 - size.width / 2), `${label} centered`).toBeLessThanOrEqual(1);
    const b = (await brand.boundingBox())!;
    const c = (await roomCode.boundingBox())!;
    expect(c.x, `${label} code right of the logo`).toBeGreaterThan(b.x + b.width);
    if (size.width >= 640) {
      const d = (await mode.boundingBox())!;
      expect(c.x + c.width, `${label} code left of the mode`).toBeLessThanOrEqual(d.x);
      expect(d.x + d.width, `${label} mode at the right edge`).toBeGreaterThan(m.x + m.width - 28 - 2);
    }
  }

  // A title on two lines: the row is taller, the video gives up the room.
  await title.evaluate((h, text) => (h.textContent = text), LONG_TITLE);
  for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 920 }]) {
    const label = `${size.width}×${size.height}, long title`;
    await page.setViewportSize(size);
    const t = (await title.boundingBox())!;
    expect(t.height, `${label}: the title wraps`).toBeGreaterThan(40);
    await checkFits(size, label);
  }
});
