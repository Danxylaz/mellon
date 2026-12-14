/**
 * The Mellon logo mark, alone (DESIGN.md › Shapes): a thin gold arched door with a solid
 * "play" triangle. PROVISIONAL: the final logo is not chosen yet. When it is, replace the
 * SVG below (and web/public/favicon.svg, which draws the same mark); nothing else should
 * need to change.
 *
 * `size` is the height in pixels; the width follows the mark's proportions. The colors use
 * `currentColor`, so the caller's text color applies (gold by default, through
 * `text-primary`), and the SVG never carries a hard-coded hex value.
 */
const VIEW_WIDTH = 22;
const VIEW_HEIGHT = 26;

export interface LogoProps {
  /** Height in pixels. Default: 26, the size used in the header. */
  size?: number;
  /** Accessible name. Leave it out when the logo sits next to the word "Mellon". */
  title?: string;
}

export function Logo({ size = VIEW_HEIGHT, title }: LogoProps) {
  return (
    <svg
      width={(size * VIEW_WIDTH) / VIEW_HEIGHT}
      height={size}
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      className="shrink-0 text-primary"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path d="M2 25V11a9 9 0 0 1 18 0v14" />
      <path d="M9 12.5v7l5.5-3.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}
