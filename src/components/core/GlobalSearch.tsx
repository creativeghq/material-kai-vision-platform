import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Briefcase, CornerDownLeft, Factory, Package, Search, Sparkles, User, UserPlus } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/core/ui/dialog';
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from '@/components/core/ui/command';
import { Badge } from '@/components/core/ui/badge';
import { useFactoryRole } from '@/hooks/useFactoryRole';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { HUBS, SIDEBAR_NAV_ITEMS, filterNavItems, type SidebarNavItem } from '@/config/nav-items';
import { PRODUCT_BROWSE_ANY } from '@/auth/capabilities';
import {
  allowedSearchKinds,
  attachProductImages,
  globalSearch,
  groupHits,
  MIN_QUERY_LENGTH,
  type GlobalSearchGroup,
  type GlobalSearchHit,
} from '@/services/globalSearchService';
import { alreadyInCrm, detectSearchIntents, type SearchIntent } from '@/config/searchIntent';
import { providerFor } from '@/services/identity/providers';
import type { NewPartyKindId } from '@/modules/crm/contactType';
import { lazyWithRetry } from '@/utils/lazyWithRetry';

const AddPartyModal = lazyWithRetry(() => import('@/modules/crm/components/AddPartyModal'));

interface AddSeed {
  intent: SearchIntent;
  kindId?: NewPartyKindId;
}

function addPartyProps({ intent, kindId }: AddSeed) {
  if (intent.type === 'vat') {
    return { initialKindId: kindId, initialIdentity: { vatNumber: intent.vatNumber, countryCode: intent.countryCode } };
  }
  const scope: Record<string, unknown> = intent.type === 'phone' ? { phone: intent.phone }
    : intent.type === 'email' ? { email: intent.email } : { name: intent.name };
  return {
    contactScope: scope,
    companyScope: scope,
    initialIdentity: intent.type === 'name' ? { name: intent.name } : {},
  };
}

interface GlobalSearchProps {
  /** `nav` → last item of the top menu (desktop); `icon` → icon-only trigger (mobile top bar). */
  variant?: 'nav' | 'icon';
}

export const GlobalSearch: React.FC<GlobalSearchProps> = ({ variant = 'nav' }) => {
  const navigate = useNavigate();
  const { isAdmin, isPlatformOperator, isSupplierWorkspace } = useFactoryRole();
  const { can, isAccountant, isSalesRep, isRealEstateAgent, isGuest, isWorkspaceManager } = usePermissions();
  const { isModuleAvailable } = useEntitlements();
  const { activeWorkspaceId } = useWorkspace();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState<GlobalSearchGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [answered, setAnswered] = useState<{ query: string; ok: boolean } | null>(null);
  const [adding, setAdding] = useState<AddSeed | null>(null);

  // The deep 7-vector material search lands on Discover → Products, so it is offered to anyone
  // who works with the catalog (marketplace buyers + clients building moodboards/quotes).
  const browseOk = PRODUCT_BROWSE_ANY.some(can);

  // Only the kinds this persona actually has a surface for — a result that opens onto a
  // permission wall is its own broken process.
  const kinds = useMemo(
    () => allowedSearchKinds({ can, isModuleAvailable, isWorkspaceManager }),
    [can, isModuleAvailable, isWorkspaceManager],
  );

  const routeCtx = useMemo(
    () => ({ isPlatformOperator, isWorkspaceManager }),
    [isPlatformOperator, isWorkspaceManager],
  );

  // ── ⌘K / Ctrl+K toggles the palette anywhere. Only one GlobalSearch mounts at a time
  //    (Sidebar renders either the desktop bar OR the mobile icon), so no double-binding. ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setGroups([]);
      setAnswered(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < MIN_QUERY_LENGTH) {
      setGroups([]);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const hits = await globalSearch(activeWorkspaceId, q, kinds);
        const withImages = await attachProductImages(hits);
        if (!active) return;
        setGroups(groupHits(withImages));
        setAnswered({ query: q, ok: true });
      } catch {
        if (active) {
          setGroups([]);
          setAnswered({ query: q, ok: false });
        }
      } finally {
        if (active) setSearching(false);
      }
    }, 220);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query, open, activeWorkspaceId, kinds]);

  // Navigation targets the active persona can reach (top bar + App Launcher), plus Profile.
  const navItems = useMemo<SidebarNavItem[]>(() => {
    const gated = filterNavItems(SIDEBAR_NAV_ITEMS, {
      isAdmin,
      isPlatformOperator,
      isSupplierWorkspace,
      isAccountant,
      isSalesRep,
      isRealEstateAgent,
      isGuest,
      isModuleAvailable,
      can,
    });
    return [...gated, { id: 'profile', label: 'Profile', path: '/profile', icon: User }];
  }, [isAdmin, isPlatformOperator, isSupplierWorkspace, isAccountant, isSalesRep, isRealEstateAgent, isGuest, isModuleAvailable, can]);

  /**
   * Navigation, grouped.
   *
   * With a query it is one flat list of matches (label OR description, so "invoice" finds Finance).
   * With no query it is the persona's WHOLE reachable surface, grouped the way the App Launcher
   * groups it — an open palette should be a way to get anywhere, not a six-item teaser of a
   * thirty-eight-item nav.
   */
  const navGroups = useMemo<{ key: string; heading: string; items: SidebarNavItem[] }[]>(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const matches = navItems.filter(
        (i) => i.label.toLowerCase().includes(q) || (i.description ?? '').toLowerCase().includes(q),
      );
      return matches.length ? [{ key: 'go', heading: 'Go to', items: matches.slice(0, 10) }] : [];
    }

    const top = navItems.filter((i) => (i.surface ?? 'top') === 'top');
    const groups = top.length ? [{ key: 'top', heading: 'Go to', items: top }] : [];
    for (const hub of HUBS) {
      const items = navItems.filter((i) => i.surface === 'app' && i.hub === hub.id);
      if (items.length) groups.push({ key: hub.id, heading: hub.label, items });
    }
    // Apps with no hub — the launcher's catch-all bucket. Same convention here.
    const more = navItems.filter((i) => i.surface === 'app' && !i.hub);
    if (more.length) groups.push({ key: 'more', heading: 'More', items: more });
    return groups;
  }, [navItems, query]);

  /** Offered only once the search has ANSWERED: before that, "add" could duplicate a record. */
  const addable = useMemo<SearchIntent[]>(() => {
    if (!kinds.includes('company') || !answered?.ok || answered.query !== query.trim()) return [];
    const hits = groups.flatMap((g) => g.hits);
    return detectSearchIntents(query).filter((i) => !alreadyInCrm(i, hits));
  }, [kinds, answered, query, groups]);
  const addName = addable.find((i) => i.type === 'name');
  const addRows = useMemo(() => addable.flatMap((intent) => {
    if (intent.type === 'name') return [];
    if (intent.type !== 'vat') {
      const value = intent.type === 'phone' ? intent.phone : intent.email;
      const what = intent.type === 'email' ? 'Email address' : `Phone number${intent.country ? ` from ${intent.country}` : ''}`;
      return [{ key: `add-${intent.type}`, icon: UserPlus, title: `Add ${value} to CRM`, note: `${what}, not in your CRM yet`, seed: { intent } as AddSeed }];
    }
    const registry = providerFor(intent.countryCode)?.label;
    const note = intent.checkFailed
      ? 'Not a valid Greek VAT number (ΑΦΜ): check for a typo'
      : `VAT number from ${intent.country}, not in your CRM yet${registry ? `. Fills in the details from ${registry}` : ''}`;
    const id = `${intent.countryCode} ${intent.vatNumber}`;
    return [
      { key: `add-customer-${id}`, icon: Briefcase, title: `Add ${id} as a customer`, note, seed: { intent, kindId: 'customer_business' } as AddSeed },
      { key: `add-supplier-${id}`, icon: Factory, title: `Add ${id} as a supplier`, note, seed: { intent, kindId: 'supplier' } as AddSeed },
    ];
  }), [addable]);

  const startAdding = (seed: AddSeed) => {
    setOpen(false);
    setAdding(seed);
  };

  /** What Enter opens — driven from the DATA, not left to cmdk. */
  const topValue = useMemo(() => {
    const firstHit = groups[0]?.hits[0];
    if (firstHit) return `${groups[0].spec.kind}-${firstHit.id}`;
    if (addRows.length) return addRows[0].key;
    const firstNav = navGroups[0]?.items[0];
    if (firstNav) return `nav-${firstNav.id}`;
    return query.trim() ? '__ask_agent__' : '';
  }, [groups, addRows, navGroups, query]);

  const [selected, setSelected] = useState('');
  useEffect(() => setSelected(topValue), [topValue]);

  const go = (path: string) => {
    setOpen(false);
    setQuery('');
    navigate(path);
  };

  const openHit = (group: GlobalSearchGroup, hit: GlobalSearchHit) => {
    go(group.spec.route(hit, routeCtx));
  };

  const trimmed = query.trim();

  return (
    <>
      {variant === 'nav' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Search (Ctrl K)"
          className="flex h-[38px] items-center justify-center gap-[7px] whitespace-nowrap rounded-sm px-1.5 text-[14px] font-medium leading-none text-[hsl(var(--nav-foreground))] transition-colors hover:bg-surface-hover"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span>Search</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Search"
          className="flex min-h-9 min-w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-primary hover:text-primary-foreground transition-colors"
        >
          <Search className="w-5 h-5" />
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="overflow-hidden p-0 shadow-lg max-w-xl top-[15%] translate-y-0">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">
            Search people, customers, records and products, or jump to any page.
          </DialogDescription>
          {/* shouldFilter=false: results come pre-filtered from the DB and nav is filtered by
              us, so cmdk must not second-guess which items to hide. */}
          <Command
            value={selected}
            onValueChange={setSelected}
            shouldFilter={false}
            className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground"
          >
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search a name, VAT number, phone, record or page…"
            />
            <CommandList className="max-h-[60vh]">
              <CommandEmpty>{searching ? 'Searching…' : 'No results.'}</CommandEmpty>
              {answered && !answered.ok && !searching && (
                <p role="alert" className="px-3 py-2 text-xs text-muted-foreground">
                  The search failed, so records may be missing. Try again.
                </p>
              )}

              {/* Records first, best match at the top — this is what Enter opens. */}
              {groups.map((group) => (
                <CommandGroup key={group.spec.kind} heading={group.spec.label}>
                  {group.hits.map((hit) => (
                    <CommandItem
                      key={`${group.spec.kind}-${hit.id}`}
                      value={`${group.spec.kind}-${hit.id}`}
                      onSelect={() => openHit(group, hit)}
                    >
                      <span className="mr-2 flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-sunken">
                        {hit.imageUrl ? (
                          <img src={hit.imageUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <group.spec.icon className="h-4 w-4 text-muted-foreground" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{hit.title}</span>
                        {hit.subtitle && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {hit.subtitle}
                          </span>
                        )}
                      </span>
                      {hit.badge && (
                        <Badge variant="neutral" className="ml-2 shrink-0">
                          {hit.badge}
                        </Badge>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}

              {addRows.length > 0 && (
                <CommandGroup heading="Add to CRM">
                  {addRows.map((row) => (
                    <CommandItem key={row.key} value={row.key} onSelect={() => startAdding(row.seed)}>
                      <row.icon className="mr-2 h-4 w-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{row.title}</span>
                        <span className="block text-xs text-muted-foreground">{row.note}</span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {navGroups.map((group) => (
                <CommandGroup key={group.key} heading={group.heading}>
                  {group.items.map((item) => (
                    <CommandItem
                      key={item.id}
                      value={`nav-${item.id}`}
                      onSelect={() => go(item.path)}
                    >
                      <item.icon className="mr-2 h-4 w-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{item.label}</span>
                        {item.description && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {item.description}
                          </span>
                        )}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}

              {/*
                * Last, and each named after where it goes.
                * This palette answers LOOKUPS — a name, a title, a number — instantly and
                * deterministically. A question ("unpaid invoices over 5k", "who supplied the
                * tiles") is not a lookup, and the agent is where it belongs.
                */}
              {trimmed && (
                <CommandGroup heading="Actions">
                  <CommandItem
                    value="__ask_agent__"
                    onSelect={() => go(`/agent-hub?q=${encodeURIComponent(trimmed)}`)}
                  >
                    <Sparkles className="mr-2 h-4 w-4 text-primary" />
                    <span>
                      Ask the agent about “<span className="font-medium">{trimmed}</span>”
                    </span>
                    <CornerDownLeft className="ml-auto h-3.5 w-3.5 text-muted-foreground" />
                  </CommandItem>
                  {addName?.type === 'name' && (
                    <CommandItem value="__add_name__" onSelect={() => startAdding({ intent: addName })}>
                      <UserPlus className="mr-2 h-4 w-4 text-muted-foreground" />
                      <span>
                        Add “<span className="font-medium">{addName.name}</span>” to CRM as a person or company
                      </span>
                    </CommandItem>
                  )}
                  {browseOk && (
                    <CommandItem
                      value="__smart_search__"
                      onSelect={() =>
                        go(`/discover?tab=products&mode=smart&q=${encodeURIComponent(trimmed)}`)
                      }
                    >
                      <Package className="mr-2 h-4 w-4 text-muted-foreground" />
                      <span>
                        Deep material search for “<span className="font-medium">{trimmed}</span>” in
                        Discover
                      </span>
                    </CommandItem>
                  )}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>

      {adding && (
        <Suspense fallback={null}>
          <AddPartyModal open onOpenChange={(o) => { if (!o) setAdding(null); }} {...addPartyProps(adding)} />
        </Suspense>
      )}
    </>
  );
};
