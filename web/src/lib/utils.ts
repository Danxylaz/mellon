import { createCn } from 'cn/config';

/**
 * Joins class names and resolves Tailwind conflicts: cn('px-2', cond && 'px-4') → 'px-4'.
 * Every shadcn/ui component uses it to merge its own classes with the caller's.
 *
 * It must know our custom font sizes (DESIGN.md typography): out of the box, `cn` takes
 * `text-title` for a color and drops it when merged with `text-foreground`.
 *
 * The shadcn/ui components import `cn` straight from the "cn" package. vite.config.ts and
 * tsconfig.json alias that exact import to this file, so they all get this configured
 * instance. Subpaths such as "cn/config" are not aliased.
 */
export const cn = createCn({
  extend: {
    theme: { text: ['display', 'display-sm', 'title', 'logo', 'body', 'body-sm', 'label', 'caption', 'code'] },
  },
});
