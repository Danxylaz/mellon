/**
 * A YouTube room and the extension, on the site's side (the extension itself is tested in
 * extension-youtube.spec.ts): « Ouvrir sur YouTube et synchroniser » with an extension that
 * syncs YouTube (0.5.0+), and the panel for videos the embedded player refuses (error 150,
 * from the fake player, see EMBED_REFUSED_ID in fake-youtube.ts).
 */
import { expect, test, type Page } from '@playwright/test';
import { EMBED_REFUSED_ID } from './fake-youtube.ts';
import { chooseYouTube, createRoom, expectNoHorizontalScroll, markInstalled } from './helpers.ts';

const OPEN = 'Ouvrir sur YouTube et synchroniser';

async function chooseRefused(page: Page): Promise<void> {
  await page.getByLabel('Lien de la vidéo').fill(`https://youtu.be/${EMBED_REFUSED_ID}`);
  await page.getByRole('button', { name: 'Regarder' }).click();
  await expect(page.getByRole('heading', { name: 'YouTube ne permet pas de lire cette vidéo ici' })).toBeVisible();
}

for (const [label, version, shown] of [['no extension', null, false], ['extension 0.4.0', '0.4.0', false], ['extension 0.5.0', '0.5.0', true]] as const) {
  test(`open on YouTube: ${label}`, async ({ page }) => {
    if (version) await page.addInitScript(markInstalled(version));
    await createRoom(page);
    await chooseYouTube(page);
    await expect(page.getByRole('button', { name: OPEN })).toHaveCount(shown ? 1 : 0);
    // The button in the title row, next to the sync pill (desktop: where the extension runs).
    if (shown && !test.info().project.use.isMobile) {
      await expect(page.getByRole('region', { name: 'Lecture' })).toHaveScreenshot('youtube-open-button.png');
    }
  });
}

test('a video the embedded player refuses, without the extension', async ({ page }) => {
  await createRoom(page);
  await chooseRefused(page);
  await expect(page.getByRole('link', { name: 'Installer l’extension Mellon' })).toHaveAttribute('href', '/extension');
  await expect(page.getByRole('link', { name: 'Regarder sur YouTube' })).toHaveAttribute('href', `https://www.youtube.com/watch?v=${EMBED_REFUSED_ID}`);
  await expect(page.getByRole('button', { name: OPEN })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expect(page.getByRole('region', { name: 'Lecture' })).toHaveScreenshot('youtube-refused.png');
});

test('a video the embedded player refuses, with the extension', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the extension runs on desktop browsers');
  await page.addInitScript(markInstalled('0.5.0'));
  await createRoom(page);
  await chooseRefused(page);
  await expect(page.getByRole('button', { name: OPEN })).toHaveCount(1); // in the panel, not again in the title row
  await expect(page.getByRole('link', { name: 'Installer l’extension Mellon' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Lecture' })).toHaveScreenshot('youtube-refused-extension.png');
});

test('a video the embedded player refuses, with an extension too old for YouTube', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the extension runs on desktop browsers');
  await page.addInitScript(markInstalled('0.4.0'));
  await createRoom(page);
  await chooseRefused(page);
  await expect(page.getByRole('link', { name: 'Mettre à jour l’extension (0.5.0 ou plus)' })).toBeVisible();
});
