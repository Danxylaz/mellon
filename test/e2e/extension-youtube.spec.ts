/**
 * The real extension in Chromium (fixtures/real-extension.ts), on fake youtube.com and
 * netflix.com pages (fixtures/fake-platforms.ts), with the real server:
 *  - a YouTube room watched on youtube.com: open from the room, sync with a guest on the
 *    site (play, seek), another video without reloading, an ad, and back to the site;
 *  - on YouTube, the lobby panel starts collapsed and the tab never joins on its own;
 *  - the round button fades out after 3 s without activity, on every platform and in
 *    fullscreen, and without animation with reduced motion.
 *
 * Chromium only: the other browsers cannot load the extension from a folder.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { fakePlatforms } from './fixtures/fake-platforms.ts';
import { buildTestExtension, launchWithExtension } from './fixtures/real-extension.ts';
import { open } from './helpers.ts';

test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'the extension is loaded in Chromium only');
test.describe.configure({ timeout: 90_000 });

let dir = '';
test.beforeAll(async ({}, info) => {
  dir = await buildTestExtension(`w${info.workerIndex}`);
});

const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.close()));
});

async function person(): Promise<BrowserContext> {
  const context = await launchWithExtension(dir);
  contexts.push(context);
  await fakePlatforms(context);
  return context;
}

/** The extension's panels on a platform page (open shadow DOM in the test build). */
const mellon = (page: Page): Locator => page.locator('[data-mellon]');
/** includeHidden: once faded out, the button leaves the accessibility tree, but we still read it. */
const roundButton = (page: Page): Locator => mellon(page).getByRole('button', { name: 'Ouvrir le panneau Mellon', includeHidden: true });

async function createRoom(page: Page, link: string): Promise<string> {
  await page.goto('/');
  await page.locator('#create-name').fill('Léa');
  await page.getByRole('button', { name: 'Créer le salon' }).click();
  await page.waitForURL(/\/r\/[A-Z0-9]+$/);
  await page.getByLabel('Lien de la vidéo').fill(link);
  await page.getByRole('button', { name: 'Regarder' }).click();
  return new URL(page.url()).pathname.split('/').pop()!;
}

const videoState = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector('video')!;
    return { paused: v.paused, time: v.currentTime };
  });

const shownTime = async (page: Page) =>
  Number(await page.getByRole('slider', { name: 'Position de lecture' }).getAttribute('aria-valuenow'));

test('a YouTube room watched on youtube.com, in sync with a guest on the site', async ({ browser }, info) => {
  const host = await person();
  const site = await host.newPage();
  // A youtu.be link: the tab on youtube.com/watch?v=… must still be the room's video.
  const code = await createRoom(site, 'https://youtu.be/dQw4w9WgXcQ');
  await expect(site.getByTestId('fake-youtube')).toBeVisible();

  const guestContext = await browser.newContext(info.project.use);
  contexts.push(guestContext);
  const guest = await guestContext.newPage();
  await open(guest, `/r/${code}`);
  await guest.getByLabel('Ton pseudo').fill('Inès');
  await guest.getByRole('button', { name: 'Entrer' }).click();
  await expect(guest.getByRole('slider', { name: 'Position de lecture' })).toBeVisible();
  // No extension on the guest's side: no button to open YouTube.
  await expect(guest.getByRole('button', { name: 'Ouvrir sur YouTube et synchroniser' })).toHaveCount(0);

  // The host opens the video on YouTube: a tab on the same seat, recognised at once.
  const [yt] = await Promise.all([host.waitForEvent('page'), site.getByRole('button', { name: 'Ouvrir sur YouTube et synchroniser' }).click()]);
  await expect(yt).toHaveURL('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  // Playwright cannot route the first load of a tab the extension creates (it goes to the
  // network, refused here): load it again, routed. The tab keeps its tie to the room.
  await yt.reload();
  await expect(mellon(yt).getByText('Reconnu : youtube:dQw4w9WgXcQ')).toBeVisible({ timeout: 15_000 });
  // One player per seat: the site's player makes way (no double sound).
  await expect(site.getByRole('heading', { name: 'Tu regardes dans l’onglet YouTube' })).toBeVisible({ timeout: 15_000 });
  await expect(site.getByTestId('fake-youtube')).toHaveCount(0);
  // The title, from the YouTube tab (the test server does not look titles up).
  await expect(site.getByRole('heading', { name: 'Vidéo A' })).toBeVisible({ timeout: 15_000 });
  await site.evaluate(() => document.fonts.ready);
  await expect(site.getByRole('region', { name: 'Lecture' })).toHaveScreenshot('youtube-elsewhere.png');

  // Play on YouTube: the guest's player starts.
  await yt.evaluate(() => document.querySelector('video')!.play());
  await expect(guest.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
  // Pause, then seek on YouTube: the guest follows, within a second.
  await yt.evaluate(() => document.querySelector('video')!.pause());
  await expect(guest.getByRole('button', { name: 'Lecture', exact: true })).toBeVisible({ timeout: 10_000 });
  await yt.waitForTimeout(1000); // a person, not a script: the pause has settled
  await yt.evaluate(() => { document.querySelector('video')!.currentTime = 8; });
  await expect.poll(async () => Math.abs((await shownTime(guest)) - 8), { timeout: 10_000 }).toBeLessThanOrEqual(1);

  // An ad on YouTube, during playback: the room waits for the host, then goes on.
  await yt.evaluate(() => { document.querySelector('video')!.currentTime = 1; });
  await yt.waitForTimeout(1000);
  await yt.evaluate(() => document.querySelector('video')!.play());
  await expect(guest.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
  const fakeAd = (on: boolean) => yt.evaluate((x) => (window as unknown as { fakeAd: (on: boolean) => void }).fakeAd(x), on);
  await fakeAd(true);
  await expect(guest.getByText('En attente de Léa…')).toBeVisible({ timeout: 10_000 });
  await fakeAd(false);
  await expect(guest.getByText('En attente de Léa…')).toHaveCount(0, { timeout: 10_000 });

  // Another video, without reloading the page: it becomes the room's video.
  await yt.getByRole('link', { name: 'Vidéo B' }).click();
  await expect(guest.getByTestId('fake-youtube')).toHaveAttribute('data-video-id', 'BBBBBBBBBBB', { timeout: 15_000 });
  await expect(guest.getByRole('heading', { name: 'Vidéo B' })).toBeVisible({ timeout: 15_000 });
  await expect(mellon(yt).getByText('Reconnu : youtube:BBBBBBBBBBB')).toBeVisible();
  await expect(site.getByRole('heading', { name: 'Tu regardes dans l’onglet YouTube' })).toBeVisible({ timeout: 15_000 });

  // Back to the site's player: the YouTube tab hands the seat back, paused.
  await site.getByRole('button', { name: 'Revenir au lecteur du site' }).click();
  await expect(site.getByTestId('fake-youtube')).toBeVisible();
  await expect(mellon(yt).getByText('Ta place dans le salon a été reprise depuis un autre onglet.')).toBeVisible();
  expect((await videoState(yt)).paused).toBe(true);
});

test('on YouTube, the panel starts collapsed and the tab never joins on its own', async () => {
  const host = await person();
  const site = await host.newPage();
  await createRoom(site, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

  // A YouTube video watched alone, while a room is open in this browser.
  const yt = await host.newPage();
  await yt.goto('https://www.youtube.com/watch?v=BBBBBBBBBBB');
  await expect(roundButton(yt)).toBeVisible({ timeout: 15_000 });
  await expect(mellon(yt).getByRole('button', { name: 'Synchroniser cet onglet' })).toBeHidden();
  // Netflix would have joined the open room by now (within ~4 s): YouTube does not.
  await yt.waitForTimeout(5000);
  await expect(mellon(yt).getByText('Sur le canapé')).toHaveCount(0);

  // A click opens the panel, which offers the room in one click.
  await yt.mouse.move(400, 300);
  await roundButton(yt).click();
  await mellon(yt).getByRole('button', { name: 'Synchroniser cet onglet' }).click();
  await expect(mellon(yt).getByText(/Sur le canapé/)).toBeVisible({ timeout: 15_000 });

  // Another video (no reload) in a tab that is not tied to a room: collapsed again.
  const alone = await host.newPage();
  await alone.goto('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await expect(roundButton(alone)).toBeVisible({ timeout: 15_000 });
  await alone.mouse.move(400, 300);
  await roundButton(alone).click();
  await expect(mellon(alone).getByRole('button', { name: 'Créer un salon' })).toBeVisible();
  await alone.getByRole('link', { name: 'Vidéo B' }).click();
  await expect(roundButton(alone)).toBeVisible({ timeout: 10_000 });
  await expect(mellon(alone).getByRole('button', { name: 'Créer un salon' })).toBeHidden();
});

/** The round button is shown (not faded out). */
const shown = (button: Locator) => button.evaluate((b) => !b.hasAttribute('data-idle') && getComputedStyle(b).visibility === 'visible');

async function expectFades(page: Page, button: Locator): Promise<void> {
  // Activity shows it; 3 s without activity hide it.
  await page.mouse.move(300, 200);
  await page.mouse.move(310, 210);
  await expect.poll(() => shown(button)).toBe(true);
  await page.waitForTimeout(2000);
  expect(await shown(button), 'still there after 2 s').toBe(true);
  await expect.poll(() => shown(button), { timeout: 3000 }).toBe(false);
  await expect(button).toBeHidden();
  // A key press shows it again.
  await page.keyboard.press('Shift');
  await expect.poll(() => shown(button)).toBe(true);
  await expect.poll(() => shown(button), { timeout: 4500 }).toBe(false);
}

for (const platform of ['YouTube', 'Netflix'] as const) {
  test(`the round button fades out after 3 s without activity (${platform})`, async () => {
    const context = await person();
    const page = await context.newPage();
    await page.goto(platform === 'YouTube' ? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' : 'https://www.netflix.com/watch/80100172');
    const button = roundButton(page);
    if (platform === 'Netflix') {
      // Netflix opens the panel by default; while it is open, there is no round button.
      const collapse = mellon(page).getByRole('button', { name: 'Réduire le panneau' });
      await collapse.click({ timeout: 15_000 });
    }
    await expect(button).toBeVisible({ timeout: 15_000 });
    await expectFades(page, button);

    // Pointer on it, or keyboard focus: it stays.
    await page.mouse.move(300, 200);
    await button.hover();
    await page.waitForTimeout(3500);
    expect(await shown(button), 'hovered').toBe(true);
    await page.mouse.move(300, 200);
    await expect.poll(() => shown(button), { timeout: 4500 }).toBe(false);
    await page.mouse.move(310, 200);
    await button.focus();
    await page.waitForTimeout(3500);
    expect(await shown(button), 'focused').toBe(true);
    await button.blur();
    await expect.poll(() => shown(button), { timeout: 4500 }).toBe(false);

    // The panel open: no round button to hide; collapsed again: back, then fades.
    await page.mouse.move(300, 200);
    await button.click();
    await expect(button).toBeHidden();
    await page.waitForTimeout(3500);
    await mellon(page).getByRole('button', { name: 'Réduire le panneau' }).click();
    await expect.poll(() => shown(button)).toBe(true);

    // Fullscreen: the button moves into the fullscreen element and behaves the same.
    await page.getByRole('button', { name: 'Plein écran' }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement?.querySelector('[data-mellon]'))).toBe(true);
    await expectFades(page, button);
    await page.evaluate(() => document.exitFullscreen());

    // Reduced motion: no fade, it disappears at once.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.mouse.move(320, 220);
    await expect.poll(() => shown(button)).toBe(true);
    expect(await button.evaluate((b) => getComputedStyle(b).transitionDuration.split(',').every((d) => parseFloat(d) === 0))).toBe(true);
    await expect.poll(() => shown(button), { timeout: 4500 }).toBe(false);
  });
}
