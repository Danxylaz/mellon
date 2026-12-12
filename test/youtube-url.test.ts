import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseYouTube } from '../web/src/youtube-url.ts';

test('liens YouTube reconnus', () => {
  const id = 'dQw4w9WgXcQ';
  const cases: [string, number][] = [
    [id, 0],
    [`https://www.youtube.com/watch?v=${id}`, 0],
    [`https://www.youtube.com/watch?feature=share&v=${id}&t=1m30s`, 90],
    [`youtube.com/watch?v=${id}`, 0],
    [`https://youtu.be/${id}?t=42`, 42],
    [`https://m.youtube.com/watch?v=${id}`, 0],
    [`https://music.youtube.com/watch?v=${id}&list=x`, 0],
    [`https://www.youtube.com/shorts/${id}`, 0],
    [`https://www.youtube.com/embed/${id}?start=10`, 10],
    [`https://www.youtube.com/live/${id}`, 0],
    [`https://www.youtube-nocookie.com/embed/${id}`, 0],
  ];
  for (const [input, start] of cases) assert.deepEqual(parseYouTube(input), { id, start }, input);
});

test('liens refusés', () => {
  for (const bad of ['', 'bonjour', 'https://vimeo.com/123', 'https://www.youtube.com/watch?v=court', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/@chaine']) {
    assert.equal(parseYouTube(bad), null, bad);
  }
});
