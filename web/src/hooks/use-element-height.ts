import { useEffect, useRef, useState } from 'react';

/**
 * The rendered height of an element, in px, kept up to date with a ResizeObserver (text
 * wrapping on another line, fonts loading, window resized). Attach `ref` to the element.
 */
export function useElementHeight<T extends HTMLElement>(): [React.RefObject<T | null>, number | null] {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.getBoundingClientRect().height));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, height];
}
