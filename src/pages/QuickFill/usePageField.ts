import { useCallback, useEffect, useRef, useState } from 'react';

export interface PageField { editable: boolean; name?: string; embedded?: boolean; selection?: string; site: string }

const isMessage = (d: unknown): d is Record<string, unknown> => typeof d === 'object' && d !== null && (d as Record<string, unknown>).quickFill === 1;

/** The field the bookmark was clicked on, in the page that opened this window. */
export function usePageField() {
  const [field, setField] = useState<PageField | null>(null);
  const origin = useRef<string | null>(null);
  const waiting = useRef(new Map<number, (ok: boolean) => void>());
  const next = useRef(0);

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== opener || !isMessage(e.data)) return;
      const d = e.data;
      if (d.type === 'target') {
        origin.current = e.origin;
        setField({
          editable: d.editable === true, embedded: d.embedded === true, site: e.origin.replace(/^https?:\/\/(www\.)?/, ''),
          name: typeof d.name === 'string' ? d.name : undefined, selection: typeof d.selection === 'string' ? d.selection : undefined,
        });
      }
      if (d.type === 'filled' && typeof d.id === 'number') waiting.current.get(d.id)?.(d.ok === true);
    };
    window.addEventListener('message', onMessage);
    // Carries nothing, so any origin may hear it; text is only ever sent to the origin that answered.
    opener.postMessage({ quickFill: 1, type: 'hello' }, '*');
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const fill = useCallback((text: string): Promise<boolean> => {
    const opener = window.opener as Window | null;
    if (!opener || !origin.current) return Promise.resolve(false);
    const id = ++next.current;
    const to = origin.current;
    return new Promise((resolve) => {
      const done = (ok: boolean) => { waiting.current.delete(id); clearTimeout(timer); resolve(ok); };
      const timer = setTimeout(() => done(false), 2000);
      waiting.current.set(id, done);
      opener.postMessage({ quickFill: 1, type: 'fill', id, text }, to);
    });
  }, []);

  return { field, fill };
}
