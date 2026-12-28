import { expect, test } from '@playwright/test';
import { expectNoHorizontalScroll, markInstalled, open } from './helpers.ts';

test('extension page', async ({ page }) => {
  await open(page, '/extension');
  await expect(page.getByRole('heading', { name: 'L’extension Mellon' })).toBeVisible();
  await expect(page.getByText(/^Dernière version/)).toBeVisible();
  for (const name of ['Télécharger pour Chrome', 'Télécharger pour Firefox']) {
    const href = await page.getByRole('link', { name }).getAttribute('href');
    expect((await page.request.get(href!)).status(), href!).toBe(200);
  }
  await expectNoHorizontalScroll(page);
  // The version number changes with every release: show a fixed one.
  await page.getByText(/^Dernière version/).evaluate((p) => (p.textContent = 'Dernière version : 1.2.3'));
  await expect(page).toHaveScreenshot('extension.png', { fullPage: true });
});

test('extension installed and up to date', async ({ page }) => {
  const latest = (await (await page.request.get('/api/extension')).json()) as { version: string };
  await page.addInitScript(markInstalled(latest.version));
  await open(page, '/extension');
  await expect(page.getByText(`L’extension Mellon ${latest.version} est installée dans ce navigateur.`)).toBeVisible();
});

test('extension out of date', async ({ page }) => {
  await page.addInitScript(markInstalled('0.0.1'));
  await open(page, '/extension');
  await expect(page.getByRole('status')).toContainText('Ton extension Mellon (0.0.1) n’est pas à jour');
});
