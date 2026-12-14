import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseYouTube, createRoom } from './helpers.ts';

/**
 * Personal volume (DESIGN.md › Player control bar): slider next to the sound button on
 * hover or focus, arrows ±10 %, M mutes, kept in localStorage, NEVER sent to the room.
 */
const percent = (n: number) => `${n} %`;

/** Width of the box that slides out (0 while closed). */
async function sliderWidth(volume: Locator): Promise<number> {
  return volume.evaluate((el) => el.closest('.overflow-hidden')!.getBoundingClientRect().width);
}

async function savedVolume(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem('mellon.volume'));
}

test('personal volume: slider on hover and focus, keys, kept locally, never sent', async ({ page }, testInfo) => {
  test.skip(!!testInfo.project.use.isMobile, 'Phones: the button alone (see the next test)');
  const sent: string[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
  await createRoom(page);
  await chooseYouTube(page);

  const volume = page.getByRole('slider', { name: 'Volume' });
  await expect(volume).toHaveAttribute('aria-valuetext', percent(100));
  expect(await sliderWidth(volume)).toBe(0);

  // Hover on the sound button: the slider slides out.
  await page.getByRole('button', { name: 'Couper le son' }).hover();
  await expect.poll(() => sliderWidth(volume)).toBe(96);
  await page.mouse.move(0, 0);
  await expect.poll(() => sliderWidth(volume)).toBe(0);

  // Keyboard focus opens it too; arrows on the slider move by 10 %.
  await volume.focus();
  await expect.poll(() => sliderWidth(volume)).toBe(96);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(volume).toHaveAttribute('aria-valuetext', percent(80));
  await expect(page.getByTestId('player')).toHaveScreenshot('volume-open.png');

  // Page shortcuts (focus outside the slider): ↑ ↓ by 10 %, M mutes.
  await volume.blur();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(volume).toHaveAttribute('aria-valuetext', percent(50));
  await page.keyboard.press('ArrowDown');
  await expect(volume).toHaveAttribute('aria-valuetext', percent(40));
  await page.keyboard.press('m');
  await expect(volume).toHaveAttribute('aria-valuetext', 'Son coupé');
  await expect(page.getByRole('button', { name: 'Activer le son' })).toBeVisible();
  // Unmuting brings back the last volume chosen.
  await page.getByRole('button', { name: 'Activer le son' }).click();
  await expect(volume).toHaveAttribute('aria-valuetext', percent(40));

  // Kept in this browser for the next visit…
  expect(await savedVolume(page)).toBe('0.4');
  await page.reload();
  await expect(page.getByTestId('fake-youtube')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-valuetext', percent(40));

  // …and never sent to the room.
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.filter((frame) => /volume|mute/i.test(frame))).toEqual([]);
});

test('phones: the sound button alone, no volume slider', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.use.isMobile, 'Phones only');
  await createRoom(page);
  await chooseYouTube(page);
  await expect(page.getByRole('button', { name: 'Couper le son' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Volume' })).toBeHidden();
});
