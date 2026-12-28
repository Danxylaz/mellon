/**
 * Fake youtube.com and netflix.com pages for the tests with the real extension: served by
 * the test at the platforms' real addresses (context.route), so the manifest injects the
 * content scripts as on the real sites. Nothing goes to the network.
 *
 * youtube.com/watch?v=ID: a #movie_player with a <video> (the 12 s test video), titles in
 * the tab like YouTube (« Titre - YouTube »), links to other videos followed without
 * reloading (history.pushState, same <video> element: YouTube is a single-page app), and
 * window.fakeAd(true|false) to show an ad (YouTube's « ad-showing » class on the player).
 *
 * netflix.com/watch/ID: a .watch-video block with a <video>, enough for the lobby panel.
 * Both have a « Plein écran » button (fullscreen needs a click).
 */
import type { BrowserContext, Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakeYouTubeScript } from '../fake-youtube.ts';

const VIDEO = readFileSync('test/e2e/media/mire-test.webm');

export const YT_TITLES: Record<string, string> = {
  dQw4w9WgXcQ: 'Vidéo A',
  BBBBBBBBBBB: 'Vidéo B',
};

const page = (title: string, body: string, script: string) => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { margin: 0; background: #0f0f0f; color: #f1f1f1; font: 14px system-ui, sans-serif; }
  .player { position: relative; width: 854px; height: 480px; background: #000; }
  video { width: 100%; height: 100%; }
  nav { padding: 12px; display: flex; gap: 12px; }
  a, button { color: inherit; }
</style></head>
<body>${body}<script>${script}</script></body></html>`;

const youtubePage = page('YouTube', `
  <div id="movie_player" class="player html5-video-player"><video class="html5-main-video" muted playsinline preload="auto"></video></div>
  <nav><a href="/watch?v=dQw4w9WgXcQ">Vidéo A</a><a href="/watch?v=BBBBBBBBBBB">Vidéo B</a><a href="/">Accueil</a>
  <button id="fs" type="button">Plein écran</button></nav>`, `
  const TITLES = ${JSON.stringify(YT_TITLES)};
  const video = document.querySelector('video');
  function show() {
    const v = new URLSearchParams(location.search).get('v');
    document.title = (TITLES[v] || v || 'Accueil') + ' - YouTube';
    video.src = '/fake-media/mire.webm?' + v;
  }
  show();
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="/watch"]');
    if (!a) return;
    e.preventDefault();
    history.pushState({}, '', a.href);
    show();
    video.play();
  });
  document.getElementById('fs').onclick = () => document.getElementById('movie_player').requestFullscreen();
  window.fakeAd = (on) => document.getElementById('movie_player').classList.toggle('ad-showing', on);
`);

const netflixPage = page('Netflix', `
  <div class="watch-video player"><video muted playsinline preload="auto" src="/fake-media/mire.webm"></video></div>
  <nav><button id="fs" type="button">Plein écran</button></nav>`, `
  document.getElementById('fs').onclick = () => document.querySelector('.watch-video').requestFullscreen();
`);

/** The test video, with byte ranges: without them, Chromium cannot seek in it. */
function serveVideo(route: Route): Promise<void> {
  const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers()['range'] ?? '');
  if (!m) return route.fulfill({ contentType: 'video/webm', headers: { 'Accept-Ranges': 'bytes' }, body: VIDEO });
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), VIDEO.length - 1) : VIDEO.length - 1;
  return route.fulfill({
    status: 206,
    contentType: 'video/webm',
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${VIDEO.length}` },
    body: VIDEO.subarray(start, end + 1),
  });
}

/** Serves the fake platforms (and the site's fake YouTube player) in `context`; aborts the rest. */
export async function fakePlatforms(context: BrowserContext): Promise<void> {
  await context.route((url) => url.hostname !== 'localhost', (route) => {
    const url = new URL(route.request().url());
    const html = (body: string) => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    if (url.pathname.startsWith('/fake-media/')) return serveVideo(route);
    if (url.hostname === 'www.youtube.com') {
      if (url.pathname === '/iframe_api') return route.fulfill({ contentType: 'text/javascript', body: fakeYouTubeScript() });
      if (url.pathname === '/watch' || url.pathname === '/') return html(youtubePage);
    }
    if (url.hostname === 'www.netflix.com' && url.pathname.startsWith('/watch/')) return html(netflixPage);
    return route.abort();
  });
}
