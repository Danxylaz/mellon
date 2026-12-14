import { Link } from 'react-router';
import { Logo } from './logo.tsx';

/**
 * The header brand: the logo mark followed by the word "Mellon" in the `logo` style,
 * linking to the home page. The mark itself lives in logo.tsx.
 */
export function Brand() {
  return (
    <Link
      to="/"
      aria-label="Mellon, accueil"
      className="inline-flex min-h-11 items-center gap-2.5 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <Logo size={26} />
      <span className="font-display text-logo text-foreground">Mellon</span>
    </Link>
  );
}
