/**
 * The Mellon nickname, shared by the site's tabs and the extension (see nickname.ts).
 *
 * A hook is a function whose name starts with "use" and that calls other hooks. This one
 * keeps the nickname in React state (useState) and subscribes to changes made elsewhere
 * (useEffect). The function returned by the effect runs when the component goes away: it
 * removes the listeners, so nothing leaks from one page to the next.
 */
import { useCallback, useEffect, useState } from 'react';
import { currentNick, setNick, syncNick } from '../nickname.ts';
import { cleanNick } from '../ui.ts';

export function useNickname(): [name: string, save: (name: string) => void] {
  // Function form: read localStorage once, on the first render only.
  const [name, setName] = useState(() => currentNick()?.name ?? '');

  useEffect(() => syncNick(setName), []);

  const save = useCallback((value: string) => {
    const clean = cleanNick(value);
    if (!clean) return;
    setNick(clean);
    setName(clean);
  }, []);

  return [name, save];
}
