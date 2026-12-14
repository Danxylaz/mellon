import { expect, test } from '@playwright/test';
import { expectNoHorizontalScroll, open } from './helpers.ts';

test('home page', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('heading', { name: 'Créer un salon' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expect(page).toHaveScreenshot('home.png', { fullPage: true });
});
