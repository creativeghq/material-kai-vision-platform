import { useCallback, useEffect, useState } from 'react';

const KEY = 'inbox.details.docked';
const WIDE = '(min-width: 1536px)';

/** On a wide screen the customer's details stand beside the conversation; below that they slide over it. */
export function useDetailsDock(): { wide: boolean; open: boolean; toggle: () => void } {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(WIDE).matches);
  const [closed, setClosed] = useState(() => {
    try { return localStorage.getItem(KEY) === 'closed'; } catch { return false; }
  });
  useEffect(() => {
    const mql = window.matchMedia?.(WIDE);
    if (!mql) return;
    const onChange = () => setWide(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  const toggle = useCallback(() => setClosed((v) => {
    try { localStorage.setItem(KEY, v ? 'open' : 'closed'); } catch { /* per-viewer convenience only */ }
    return !v;
  }), []);
  return { wide, open: !closed, toggle };
}
