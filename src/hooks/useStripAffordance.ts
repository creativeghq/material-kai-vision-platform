import * as React from 'react';

/** Keeps the active item of a sideways-scrolling strip in view and reports which edge still has more. */
export function useStripAffordance(
  elRef: React.RefObject<HTMLElement | null>,
  /** How to find the selected item. Radix stamps `data-state`; section tabs `data-active`. */
  activeSelector = '[role="tab"][data-state="active"]',
) {
  const [overflow, setOverflow] = React.useState<'none' | 'left' | 'right' | 'both'>('none');

  const measure = React.useCallback(() => {
    const el = elRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) {
      setOverflow('none');
      return;
    }
    const atStart = el.scrollLeft <= 1;
    const atEnd = el.scrollLeft >= max - 1;
    setOverflow(!atStart && !atEnd ? 'both' : atStart ? 'right' : 'left');
  }, [elRef]);

  const centerActive = React.useCallback(() => {
    const el = elRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) return;
    const active = el.querySelector<HTMLElement>(activeSelector);
    if (!active) return;
    const er = el.getBoundingClientRect();
    const ar = active.getBoundingClientRect();
    // Already fully in view → leave it: a leading item rests at the start.
    if (ar.left >= er.left && ar.right <= er.right) return;
    const target = el.scrollLeft + (ar.left - er.left) - (el.clientWidth - ar.width) / 2;
    el.scrollLeft = Math.max(0, Math.min(target, max));
  }, [elRef, activeSelector]);

  React.useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    centerActive();
    measure();

    const onScroll = () => measure();
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => {
      centerActive();
      measure();
    });
    // The items too: a late font or a count widens them while the strip's own box stays the same.
    const watch = () => { ro.observe(el); Array.from(el.children).forEach((c) => ro.observe(c)); };
    watch();
    // `data-active` = section tabs, `data-state` = Radix. `childList` because a strip gated on
    // permissions grows 2 → 11 after mount, and its own box never changes, so RO misses it.
    const mo = new MutationObserver(() => {
      watch();
      centerActive();
      measure();
    });
    mo.observe(el, {
      attributes: true,
      subtree: true,
      childList: true,
      attributeFilter: ['data-state', 'data-active'],
    });

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      mo.disconnect();
    };
  }, [centerActive, measure, elRef]);

  return overflow;
}
