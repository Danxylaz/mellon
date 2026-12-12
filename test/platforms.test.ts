import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentIdFromUrl, primeEpisodeUrl } from '../shared/platforms.ts';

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
