import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** A tab kept in `?tab=` (or `param`), so a menu can deep-link it. An unknown value falls back to the landing tab. */
export function useUrlTab<T extends string>(tabs: readonly T[], landing: T, param = 'tab'): [T, (next: string) => void] {
  const [params, setParams] = useSearchParams();
  const requested = params.get(param);
  const active = (tabs as readonly string[]).includes(requested ?? '') ? (requested as T) : landing;
  const select = useCallback((next: string) => {
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (next === landing) p.delete(param); else p.set(param, next);
      return p;
    }, { replace: true });
  }, [setParams, landing, param]);
  return [active, select];
}
