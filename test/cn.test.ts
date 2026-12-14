/**
 * The site's cn() (web/src/lib/utils.ts) must know the DESIGN.md font sizes: out of the box,
 * the "cn" package takes `text-title` for a color and drops it next to `text-foreground`,
 * which silently breaks the typography of every shadcn/ui component.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cn } from '../web/src/lib/utils.ts';

test('cn keeps a DESIGN.md font size next to a text color', () => {
  for (const size of ['display', 'display-sm', 'title', 'logo', 'body', 'body-sm', 'label', 'caption', 'code']) {
    assert.equal(cn(`text-${size}`, 'text-foreground'), `text-${size} text-foreground`);
    assert.equal(cn('text-muted-foreground', `text-${size}`), `text-muted-foreground text-${size}`);
  }
});

test('cn still resolves real conflicts', () => {
  assert.equal(cn('text-title', 'text-caption'), 'text-caption');
  assert.equal(cn('text-foreground', 'text-primary'), 'text-primary');
  assert.equal(cn('bg-primary', false, 'bg-primary-hover'), 'bg-primary-hover');
  assert.equal(cn('px-2', { 'px-4': true }), 'px-4');
});
