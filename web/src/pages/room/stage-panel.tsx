/** The frame of the panels shown in place of the player (same size and shape as the player). */
import type { ReactNode } from 'react';

export function StagePanel({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-60 w-full items-center justify-center rounded-lg border border-border bg-player p-6 sm:aspect-video sm:p-10">
      <div className="flex w-full max-w-xl flex-col items-center gap-4 text-center">{children}</div>
    </div>
  );
}
