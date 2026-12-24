/** Keyboard shortcuts for the home tour, the sheet that lists them, and the save-a-view form for an editor. */
import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Eye, Loader2, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { TOUR_SHORTCUTS, tourKey, type Shortcut } from '@/lib/scene/tourShortcuts';
import type { Explore } from '@/components/features/scenestudio/WalkthroughExplore';

export const toggleFullScreen = () => {
  if (!document.fullscreenEnabled) return;
  void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);
};

interface TourHandlers { sheet(): void; inset(): void; chrome(): void; save: (() => void) | null; closeSheet: (() => void) | null }

export function useTourShortcuts(explore: Explore, on: TourHandlers) {
  const latest = useRef({ explore, on });
  latest.current = { explore, on };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { explore: x, on: h } = latest.current;
      if (e.key === 'Escape' && h.closeSheet) { e.preventDefault(); e.stopImmediatePropagation(); h.closeSheet(); return; }
      if (e.defaultPrevented) return;
      const key = tourKey(e, x.state.mode === 'walk');
      if (!key) return;
      const { mode } = x.state;
      switch (key.kind) {
        case 'room': { const r = x.plan.rooms[key.index]; if (!r) return; x.go({ type: 'room', id: r.id }); break; }
        case 'plan': x.go({ type: 'mode', mode: mode === 'plan' ? 'home' : 'plan' }); break;
        case 'inset': if (mode === 'plan') return; h.inset(); break;
        case 'chrome': h.chrome(); break;
        case 'fullscreen': toggleFullScreen(); break;
        case 'reset': if (mode === 'plan') return; x.reset(); break;
        case 'sheet': h.sheet(); break;
        case 'save': if (!h.save || mode === 'plan') return; h.save(); break;
        case 'turn': if (mode !== 'home') return; x.turn(key.step); break;
        case 'zoom': if (mode === 'plan') return; x.zoom(key.step); break;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

const Keys: React.FC<{ keys: string[] }> = ({ keys }) => (
  <span className="flex shrink-0 flex-wrap justify-end gap-1">
    {keys.map((k) => <kbd key={k} className="min-w-[1.75rem] rounded-xs border border-hairline bg-surface-sunken px-1.5 py-0.5 text-center font-sans text-xs font-semibold text-foreground">{k}</kbd>)}
  </span>
);

export const ShortcutList: React.FC<{ items: Shortcut[] }> = ({ items }) => (
  <dl className="divide-y divide-hairline">
    {items.map((s) => (
      <div key={s.label} className="flex items-center justify-between gap-4 py-2">
        <dt className="text-sm text-foreground">{s.label}</dt>
        <dd><Keys keys={s.keys} /></dd>
      </div>
    ))}
  </dl>
);

export const ShortcutSheet: React.FC<{ walking: boolean; canSave: boolean; onClose(): void; className?: string }> = ({ walking, canSave, onClose, className }) => {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { close.current?.focus(); }, []);
  const items = TOUR_SHORTCUTS.filter((s) => (!s.only || (s.only === 'walk') === walking) && (!s.editorOnly || canSave));
  return (
    <div role="dialog" aria-label="Keyboard Shortcuts" className={cn('pointer-events-auto flex max-h-full w-[22rem] max-w-full flex-col rounded-md border border-hairline bg-card shadow-overlay', className)}>
      <div className="flex items-center justify-between border-b border-hairline py-1 pl-4 pr-1">
        <h3 className="text-sm font-semibold">Keyboard Shortcuts</h3>
        <button ref={close} type="button" aria-label="Close Shortcuts" onClick={onClose}
          className="inline-flex h-9 w-9 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto px-4 pb-2">
        <p className="pt-3 text-xs text-muted-foreground">{walking ? 'In Walk.' : 'In 3D View. Switch to Walk to move on foot.'}</p>
        <ShortcutList items={items} />
      </div>
    </div>
  );
};

export const ShowControls: React.FC<{ onShow(): void }> = ({ onShow }) => {
  const [faded, setFaded] = useState(false);
  useEffect(() => { const t = setTimeout(() => setFaded(true), 2500); return () => clearTimeout(t); }, []);
  return (
    <button type="button" onClick={onShow} aria-keyshortcuts="H"
      className={cn('pointer-events-auto absolute bottom-3 right-3 flex h-9 items-center gap-2 rounded-sm border border-hairline bg-card px-3 text-xs text-foreground shadow-overlay transition-opacity duration-500 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none', faded && 'opacity-0')}>
      <Eye className="h-4 w-4" />Show controls
    </button>
  );
};

export type SaveTourView = (name: string) => Promise<void>;

export const SaveViewForm: React.FC<{ save: SaveTourView; suggested: string; onDone(saved: string | null): void; className?: string }> = ({ save, suggested, onDone, className }) => {
  const [name, setName] = useState(suggested);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.select(); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setError(null);
    try { await save(name.trim()); onDone(name.trim()); } catch (err) { setError(err instanceof Error ? err.message : 'The view could not be saved.'); setBusy(false); }
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Save View" className={cn('pointer-events-auto w-72 max-w-full space-y-2 rounded-md border border-hairline bg-card p-3 shadow-overlay', className)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(null); } }}>
      <label htmlFor="tour-view-name" className="block text-xs font-medium text-foreground">View Name</label>
      <input id="tour-view-name" ref={input} value={name} maxLength={80} onChange={(e) => setName(e.target.value)}
        className="h-9 w-full rounded-sm border border-hairline bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <p className="text-xs text-muted-foreground">Saved to this design for everyone who sees the tour.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone(null)} className="h-9 rounded-sm px-3 text-sm text-foreground hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Cancel</button>
        <button type="submit" disabled={busy || !name.trim()} className="inline-flex h-9 items-center gap-2 rounded-sm bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Bookmark className="h-4 w-4" />}Save view
        </button>
      </div>
    </form>
  );
};
