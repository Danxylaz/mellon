import { Link } from 'react-router';

/**
 * The Mellon logo (DESIGN.md › Shapes): a thin gold arched door with a solid "play"
 * triangle, followed by the word in the `logo` style. It links to the home page.
 *
 * The SVG colors use `currentColor`, set by `text-primary`, so the logo stays on the token
 * instead of a hard-coded hex value.
 */
export function Logo() {
  return (
    <Link
      to="/"
      aria-label="Mellon, accueil"
      className="inline-flex min-h-11 items-center gap-2.5 rounded-sm text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <svg width="22" height="26" viewBox="0 0 22 26" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M2 25V11a9 9 0 0 1 18 0v14" />
        <path d="M9 12.5v7l5.5-3.5z" fill="currentColor" stroke="none" />
      </svg>
      <span className="font-display text-logo text-foreground">Mellon</span>
    </Link>
  );
}
