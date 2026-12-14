import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge must know our custom font sizes (DESIGN.md typography): otherwise it
 * takes `text-title` for a color and drops it when merged with `text-foreground`.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ['display', 'title', 'logo', 'body', 'body-sm', 'label', 'caption', 'code'] },
  },
});

/**
 * Joins class names and resolves Tailwind conflicts: cn('px-2', cond && 'px-4') → 'px-4'.
 * Every shadcn/ui component uses it to merge its own classes with the caller's.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
