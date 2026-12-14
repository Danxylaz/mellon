import type { ReactNode } from 'react';
import { Brand } from './brand.tsx';

/**
 * The header of every page (DESIGN.md › Layout): the brand on the left, the page's own
 * actions on the right (`children`). A component receives what goes inside its tag as
 * `children`, like a slot.
 */
export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-18 items-center justify-between gap-4 border-b border-border px-page-x">
      <Brand />
      {children && <div className="flex min-w-0 items-center gap-3">{children}</div>}
    </header>
  );
}
