import type { ReactNode } from 'react';
import { Brand } from './brand.tsx';

/**
 * The header of every page (DESIGN.md › Layout): the brand alone on the left, the page's
 * own actions on the right (`children`). A component receives what goes inside its tag as
 * `children`, like a slot. The content is at most 1440px wide and centered, like the
 * room's content; the bottom border runs the full width.
 */
export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="h-18 border-b border-border">
      <div className="mx-auto flex h-full max-w-360 items-center justify-between gap-4 px-page-x">
        <Brand />
        {children && <div className="flex min-w-0 items-center gap-3">{children}</div>}
      </div>
    </header>
  );
}
