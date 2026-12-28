import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentIdFromUrl, parsePlatformUrl, platformOfHost, primeEpisodeUrl } from '../shared/platforms.ts';
import { parseYouTube } from '../web/src/youtube-url.ts';

test('Prime : lien qui lance un épisode, sur le site de chacun', () => {
  const id = 'amzn1.dv.gti.0123abcd-4567-89ef-0123-456789abcdef';
  const cases: [string, string][] = [
    ['https://www.primevideo.com/detail/0ABCDEF/ref=atv_dp?autoplay=0', `https://www.primevideo.com/detail/${id}/?autoplay=1`],
    ['https://www.primevideo.com/region/eu/detail/0ABCDEF/', `https://www.primevideo.com/region/eu/detail/${id}/?autoplay=1`],
    ['https://www.primevideo.com/region/eu/storefront', `https://www.primevideo.com/region/eu/detail/${id}/?autoplay=1`],
    ['https://www.primevideo.com/storefront/home', `https://www.primevideo.com/detail/${id}/?autoplay=1`],
    ['https://www.amazon.fr/gp/video/detail/B0ABCDEFGH/', `https://www.amazon.fr/gp/video/detail/${id}/?autoplay=1`],
    ['https://www.amazon.fr/dp/B0ABCDEFGH', `https://www.amazon.fr/gp/video/detail/${id}/?autoplay=1`],
  ];
  for (const [page, expected] of cases) {
    assert.equal(primeEpisodeUrl(page, id), expected, page);
    // Le lien redonne le même identifiant de contenu : collé sur le site, il désigne le même épisode.
    assert.equal(contentIdFromUrl('prime', expected), `prime:${id}`, expected);
  }
  assert.equal(primeEpisodeUrl('https://www.netflix.com/watch/1', id), null);
});

test('versions de l’extension', async () => {
  const { compareVersions, isOutdated } = await import('../shared/version.ts');
  assert.equal(compareVersions('0.2.10', '0.2.9'), 1);
  assert.equal(compareVersions('0.2.3', '0.2.3'), 0);
  assert.equal(compareVersions('0.2', '0.2.0'), 0);
  assert.ok(isOutdated('0.2.2', '0.2.3'));
  assert.ok(isOutdated('0.9.9', '1.0.0'));
  assert.ok(!isOutdated('0.3.0', '0.2.9'));
});

test('YouTube : même identifiant que le lecteur du site, quel que soit le lien', () => {
  const id = 'dQw4w9WgXcQ';
  // Pages que l'extension voit dans l'onglet (youtu.be/… redirige vers watch?v=…).
  for (const url of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}&t=42s`,
    `https://www.youtube.com/watch?v=${id}&list=PL0123456789&index=3`,
    `https://www.youtube.com/watch?app=desktop&v=${id}`,
    `https://m.youtube.com/watch?v=${id}`,
  ]) assert.equal(contentIdFromUrl('youtube', url), `youtube:${id}`, url);
  // Liens collés sur le site pour créer le salon : même ID, donc même contenu.
  for (const link of [`https://youtu.be/${id}?t=90`, `https://www.youtube.com/watch?v=${id}&t=1m30s`, `youtube.com/watch?v=${id}`]) {
    assert.equal(`youtube:${parseYouTube(link)?.id}`, `youtube:${id}`, link);
  }
  // Pas une page de lecture : ni Shorts (pas pour l'instant), ni accueil, ni chaîne, ni intégration.
  for (const url of [
    `https://www.youtube.com/shorts/${id}`,
    'https://www.youtube.com/',
    'https://www.youtube.com/@chaine',
    `https://www.youtube.com/embed/${id}`,
    'https://www.youtube.com/watch?v=trop-court',
    `https://www.youtube.com.example.org/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}`,
  ]) assert.equal(contentIdFromUrl('youtube', url), null, url);
  assert.equal(platformOfHost('www.youtube.com'), 'youtube');
  assert.deepEqual(parsePlatformUrl(`https://www.youtube.com/watch?v=${id}&t=5`), { kind: 'youtube', id, url: `https://www.youtube.com/watch?v=${id}` });
});
