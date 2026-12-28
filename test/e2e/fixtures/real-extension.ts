/**
 * The real extension, loaded in Chromium, for the tests that need it (extension-youtube.spec.ts).
 *
 * It is built here for the test server (http://localhost:3102, like MELLON_SERVER), with its
 * panels in an OPEN shadow DOM (MELLON_SHADOW=open, see extension/src/overlay.ts) so that
 * Playwright can reach them. This build never leaves dist/e2e-extension: never deploy it.
 *
 * Only Chromium loads an extension from a folder (persistent context, --load-extension);
 * Firefox is covered by the manual procedure in CLAUDE.md.
 *
 * The platforms are fake pages served by the test itself (context.route) at their real
 * addresses, so the manifest's content scripts are injected as on the real sites.
 */
import { chromium, type BrowserContext } from '@playwright/test';
import { build } from 'esbuild';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BASE_URL } from '../../../playwright.config.ts';

/** Builds into dist/e2e-extension/<name> (one folder per test worker) and returns the folder. */
export async function buildTestExtension(name: string): Promise<string> {
  const DIR = path.resolve('dist/e2e-extension', name);
  rmSync(DIR, { recursive: true, force: true });
  await build({
    entryPoints: {
      background: 'extension/src/background.ts',
      content: 'extension/src/content.ts',
      bridge: 'extension/src/bridge.ts',
      'netflix-main': 'extension/src/main-world/netflix.ts',
      'prime-main': 'extension/src/main-world/prime.ts',
      'popup/popup': 'extension/src/popup.ts',
    },
    outdir: DIR,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome111'],
    charset: 'utf8',
    loader: { '.css': 'text' },
    logLevel: 'warning',
    define: { 'process.env.MELLON_SERVER': JSON.stringify(BASE_URL), 'process.env.MELLON_SHADOW': '"open"' },
  });
  cpSync('extension/popup', `${DIR}/popup`, { recursive: true, filter: (f) => !f.endsWith('.ts') });
  cpSync('extension/icons', `${DIR}/icons`, { recursive: true });
  // Match patterns take no port: http://localhost/* covers the test server.
  const manifest = readFileSync('extension/manifest.json', 'utf8').replaceAll('__MELLON_ORIGIN__', 'http://localhost');
  writeFileSync(`${DIR}/manifest.json`, manifest);
  return DIR;
}

/** A fresh Chromium profile with the extension (one per person in the room). */
export async function launchWithExtension(dir: string): Promise<BrowserContext> {
  const profile = mkdtempSync(path.join(tmpdir(), 'mellon-e2e-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', // the full browser: the headless shell cannot load extensions
    headless: true,
    baseURL: BASE_URL,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    colorScheme: 'dark',
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--autoplay-policy=no-user-gesture-required'],
  });
  // The service worker is the extension's heart: wait until it runs.
  if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker');
  return context;
}
