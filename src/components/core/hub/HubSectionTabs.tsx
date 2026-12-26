import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useStripAffordance } from '@/hooks/useStripAffordance';

export interface HubSectionItem {
  id: string;
  label: string;
  /** Route for a link item. Omit and pass `onSelect` for a controlled pane. */
  to?: string;
  icon?: LucideIcon;
  /** `0` renders nothing. */
  count?: number;
}

export interface HubSectionGroup {
  /** A labelled group is ONE tab whose sections open in the strip below it. */
  label?: string;
  icon?: LucideIcon;
  items: HubSectionItem[];
}

interface HubSectionTabsProps {
  groups: readonly HubSectionGroup[];
  /** Omit when every item carries `to`: the route decides. */
  activeId?: string;
  onSelect?: (id: string) => void;
  /** Right end of the tab row: a jump-off link or a small action. */
  trailing?: React.ReactNode;
  className?: string;
  'aria-label': string;
}

const STRIP = 'overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

const Entry: React.FC<{
  item: HubSectionItem;
  target: HubSectionItem;
  active: boolean;
  onSelect?: (id: string) => void;
  className: string;
}> = ({ item, target, active, onSelect, className }) => {
  const body = (
    <>
      {item.icon && <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {item.label}
      {!!item.count && <span className="tabular-nums opacity-70">{item.count}</span>}
    </>
  );
  const props = { className, 'aria-current': active ? ('page' as const) : undefined, 'data-active': active || undefined };
  return target.to ? (
    <Link to={target.to} {...props}>{body}</Link>
  ) : (
    <button type="button" onClick={() => onSelect?.(target.id)} {...props}>{body}</button>
  );
};

/** SECTION TABS: a page's sections as one floating card, an open group's own list attached beneath it. */
export const HubSectionTabs: React.FC<HubSectionTabsProps> = ({ groups, activeId, onSelect, trailing, className, 'aria-label': ariaLabel }) => {
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const subRef = React.useRef<HTMLDivElement | null>(null);
  const rowOverflow = useStripAffordance(rowRef, '[data-active]');
  const subOverflow = useStripAffordance(subRef, '[data-active]');

  const tabs = groups.flatMap((g) => {
    if (g.label && g.items.length > 1) return [{ item: { id: `group:${g.label}`, label: g.label, icon: g.icon ?? g.items[0].icon }, items: g.items }];
    return g.items.map((item) => ({ item, items: [item] }));
  });
  const { pathname } = useLocation();
  const routed = tabs.flatMap((t) => t.items)
    .filter((i) => i.to && (pathname === i.to || pathname.startsWith(`${i.to}/`)))
    .sort((a, b) => (b.to?.length ?? 0) - (a.to?.length ?? 0))[0];
  const current = activeId ?? routed?.id;
  const open = tabs.find((t) => t.items.some((i) => i.id === current));
  const nested = !!open && open.items.length > 1;

  return (
    <nav aria-label={ariaLabel} data-nested={nested || undefined} className={cn('section-menu w-full min-w-0', className)}>
      <div className="section-menu-row section-menu-main">
        <div ref={rowRef} data-overflow={rowOverflow} className={cn('flex min-w-0 flex-1 gap-1', STRIP)}>
          {tabs.map((t) => (
            <Entry
              key={t.item.id}
              item={t.item}
              target={t === open ? (t.items.find((i) => i.id === current) ?? t.items[0]) : t.items[0]}
              active={t === open}
              onSelect={onSelect}
              className="section-tab"
            />
          ))}
        </div>
        {trailing && <div className="flex shrink-0 items-center gap-2 self-center pl-2">{trailing}</div>}
      </div>
      {nested && (
        <div ref={subRef} data-overflow={subOverflow} className={cn('section-menu-row section-menu-sub', STRIP)}>
          {open.items.map((item) => (
            <Entry key={item.id} item={item} target={item} active={item.id === current} onSelect={onSelect} className="section-tab" />
          ))}
        </div>
      )}
    </nav>
  );
};
