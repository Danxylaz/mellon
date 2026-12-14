/**
 * Chat text with clickable links. React escapes every string it renders, so a message is
 * always shown as text, never interpreted as HTML (DESIGN.md › Chat message): only the
 * http(s) links found in it become <a> elements, built here.
 */
import type { ReactNode } from 'react';

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;

export function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    out.push(text.slice(last, m.index));
    out.push(
      <a
        key={m.index}
        href={m[0]}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all text-primary underline underline-offset-2 hover:text-primary-hover"
      >
        {m[0]}
      </a>,
    );
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}
