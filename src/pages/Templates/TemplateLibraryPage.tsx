import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Copy, ExternalLink, Layers, LayoutTemplate, Loader2, Pencil, Play, Plus, Sparkles, Trash2, X } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/core/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { entityTemplatesService, type EntityTemplate } from '@/services/entityTemplatesService';
import { formatDate } from '@/utils/datetime';
import {
  EXTERNAL_TEMPLATE_SOURCES, LIVE_TEMPLATE_TYPES, TEMPLATE_ADAPTERS, getAdapter,
  type LiveTemplateEntityType,
} from '@/services/templates/registry';
import { HubEmptyState, HubIconTile, HubListRow, HubSectionTabs } from '@/components/core/hub';

/** `?type=` is the tab param; the App Launcher deep-links `/templates?type=invoice`. */
const ALL_TAB = 'all';
/** Everything this workspace saved itself — the starters are the other half of the library. */
const MINE_TAB = 'mine';
const LIBRARIES_TAB = 'libraries';

/** Template Library (issue #322) — the one place that answers "what can I start from?". */
export const TemplateLibraryPage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const workspaceId = getActiveWorkspaceId(user?.id);
  const { can } = usePermissions();
  const { isModuleAvailable } = useEntitlements();
  const [searchParams, setSearchParams] = useSearchParams();

  /**
   * Types this persona can actually act on. The adapters declare a `capability` / `moduleSlug`;
   * without this they were declared and ignored, so a member with no finance access still saw
   * Invoice templates and a "Use" button that lands on a page they cannot open — the inert-UI
   * shape `navReachability.test.ts` exists to prevent elsewhere.
   */
  const usableTypes = useMemo(
    () => LIVE_TEMPLATE_TYPES.filter((t) => {
      const a = TEMPLATE_ADAPTERS[t];
      if (a.capability && !can(a.capability)) return false;
      if (a.moduleSlug && !isModuleAvailable(a.moduleSlug)) return false;
      return true;
    }),
    [can, isModuleAvailable],
  );

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<EntityTemplate[]>([]);

  /**
   * The selected rail value, DERIVED from the URL rather than mirrored into state: `usableTypes`
   * is empty until permissions and entitlements resolve, and a deep-linked `?type=invoice` has to
   * land on Invoices once they do instead of being rewritten to All on the first render. A type
   * this persona cannot use — or any junk value — falls back to All, which also stops an unknown
   * param from selecting no tab at all and painting a blank page.
   */
  const typeParam = searchParams.get('type');
  const activeTab = useMemo(() => {
    if (typeParam === LIBRARIES_TAB || typeParam === MINE_TAB) return typeParam;
    if (typeParam && (usableTypes as readonly string[]).includes(typeParam)) return typeParam;
    return ALL_TAB;
  }, [typeParam, usableTypes]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setTemplates(await entityTemplatesService.list({ workspaceId }));
    } catch (e) {
      toast({ title: 'Failed to load templates', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast, workspaceId]);

  useEffect(() => { load(); }, [load]);

  const listed = useMemo(
    () => templates.filter((t) => (usableTypes as readonly string[]).includes(t.entity_type)),
    [templates, usableTypes],
  );

  // Counted over the STARTERS only, because that is what a type tab now shows. A count that
  // includes rows the tab will not render is a number that argues with the screen.
  const countByType = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of listed) if (t.is_platform_starter) m.set(t.entity_type, (m.get(t.entity_type) ?? 0) + 1);
    return m;
  }, [listed]);
  const starterCount = useMemo(() => listed.filter((t) => t.is_platform_starter).length, [listed]);

  const visible = useMemo(() => {
    if (activeTab === MINE_TAB) return listed.filter((t) => !t.is_platform_starter);
    const catalogue = listed.filter((t) => t.is_platform_starter);
    if (activeTab === ALL_TAB || activeTab === LIBRARIES_TAB) return catalogue;
    return catalogue.filter((t) => t.entity_type === activeTab);
  }, [listed, activeTab]);
  const externalSources = useMemo(
    () => EXTERNAL_TEMPLATE_SOURCES.filter((x) => !x.moduleSlug || isModuleAvailable(x.moduleSlug)),
    [isModuleAvailable],
  );

  const activeAdapterType = (): LiveTemplateEntityType | null =>
    ((usableTypes as readonly string[]).includes(activeTab) ? activeTab as LiveTemplateEntityType : null);

  const setTab = (v: string) => {
    const p = new URLSearchParams(searchParams);
    if (v === ALL_TAB) p.delete('type'); else p.set('type', v);
    setSearchParams(p, { replace: true });
  };

  const use = async (tpl: EntityTemplate) => {
    if (!workspaceId) { toast({ title: 'No active workspace', variant: 'destructive' }); return; }
    setBusyId(tpl.id);
    try {
      const result = await entityTemplatesService.apply(tpl.id, { workspaceId });
      if (result.message) toast({ title: result.message });
      navigate(result.route);
    } catch (e) {
      toast({ title: 'Could not use this template', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const copyToWorkspace = async (tpl: EntityTemplate) => {
    if (!workspaceId) { toast({ title: 'No active workspace', variant: 'destructive' }); return; }
    setBusyId(tpl.id);
    try {
      const copy = await entityTemplatesService.duplicate(tpl.id, workspaceId);
      toast({ title: 'Copied to your templates' });
      navigate(`/templates/${copy.id}`);
    } catch (e) {
      toast({ title: 'Copy failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  /*
    Add New. Every template until now had to be born from an existing record ("Save as template"),
    which means you could not start one for a type you had no record of yet — a chicken-and-egg the
    empty state named but could not solve. This creates the row with an empty payload and opens the
    editor, where the adapter's `editableFields` are filled in. The type list is `usableTypes`, so
    it can never offer a type this persona could not then use.
  */
  const [creating, setCreating] = useState(false);
  const [newType, setNewType] = useState<string>('');
  const [newTitle, setNewTitle] = useState('');
  const [createBusy, setCreateBusy] = useState(false);

  const openCreate = () => {
    setNewType(activeAdapterType() ?? usableTypes[0] ?? '');
    setNewTitle('');
    setCreating(true);
  };

  const create = async () => {
    if (!workspaceId) { toast({ title: 'No active workspace', variant: 'destructive' }); return; }
    if (!newType || !newTitle.trim()) { toast({ title: 'Pick a type and give it a name', variant: 'destructive' }); return; }
    setCreateBusy(true);
    try {
      const tpl = await entityTemplatesService.create({
        entityType: newType as LiveTemplateEntityType,
        workspaceId,
        title: newTitle.trim(),
      });
      setCreating(false);
      navigate(`/templates/${tpl.id}`);
    } catch (e) {
      toast({ title: 'Could not create the template', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setCreateBusy(false);
    }
  };

  const remove = async (tpl: EntityTemplate) => {
    if (!confirm(`Delete template "${tpl.title}"?`)) return;
    try {
      await entityTemplatesService.remove(tpl.id);
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
    } catch (e) {
      toast({ title: 'Delete failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    }
  };

  const rows = (list: EntityTemplate[]) => (
    <div className="dashboard-card overflow-hidden p-0">
      <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="border-b border-hairline">
            <tr>
              <th className="px-4 py-3 text-left font-semibold sm:px-5">Template</th>
              <th className="px-3 py-3 text-left font-semibold">Type</th>
              <th className="px-3 py-3 text-left font-semibold">What Is Inside</th>
              <th className="px-3 py-3 text-left font-semibold">Used</th>
              <th className="px-4 py-3 text-right font-semibold sm:px-5">Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.map((tpl) => {
              const adapter = getAdapter(tpl.entity_type);
              if (!adapter) return null;
              let facts: string[] = [];
              try { facts = adapter.summary(tpl.payload as never); } catch { facts = []; }
              return (
                <tr key={tpl.id} className="border-b border-hairline transition-colors last:border-0 hover:bg-surface-hover">
                  <td className="px-4 py-3 sm:px-5">
                    <div className="flex min-w-[14rem] items-center gap-3">
                      <HubIconTile icon={adapter.icon} />
                      <span className="min-w-0">
                        <span className="block font-medium">{tpl.title}</span>
                        {tpl.description && <span className="line-clamp-2 max-w-md text-muted-foreground">{tpl.description}</span>}
                      </span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{adapter.label}</td>
                  <td className="px-3 py-3 text-muted-foreground"><span className="line-clamp-2 min-w-[10rem] max-w-xs">{facts.join(' · ') || '—'}</span></td>
                  <td className="whitespace-nowrap px-3 py-3 text-muted-foreground tabular-nums">
                    {tpl.usage_count > 0 ? `${tpl.usage_count} time${tpl.usage_count === 1 ? '' : 's'}` : '—'}
                    {tpl.usage_count > 0 && tpl.last_used_at && <span className="block">last {formatDate(tpl.last_used_at)}</span>}
                  </td>
                  <td className="px-4 py-3 sm:px-5">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button size="sm" variant="secondary" disabled={busyId === tpl.id} onClick={() => use(tpl)}>
                        {busyId === tpl.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Use
                      </Button>
                      {tpl.is_platform_starter ? (
                        <Button variant="outline" size="sm" disabled={busyId === tpl.id} onClick={() => copyToWorkspace(tpl)}>
                          <Copy className="h-4 w-4" />Copy to edit
                        </Button>
                      ) : (
                        <>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Edit ${tpl.title}`} onClick={() => navigate(`/templates/${tpl.id}`)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Delete ${tpl.title}`} onClick={() => remove(tpl)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  const activeAdapter = activeTab !== ALL_TAB && activeTab !== LIBRARIES_TAB && activeTab !== MINE_TAB
    ? TEMPLATE_ADAPTERS[activeTab as LiveTemplateEntityType]
    : null;
  const mineCount = useMemo(() => listed.filter((t) => !t.is_platform_starter).length, [listed]);

  const libraryPanel = (
    <section>
      <SectionHeader
        icon={activeAdapter?.icon ?? (activeTab === MINE_TAB ? LayoutTemplate : Layers)}
        title={activeAdapter?.plural ?? (activeTab === MINE_TAB ? 'My Templates' : 'Starter Templates')}
        subtitle={activeAdapter?.description
          ?? (activeTab === MINE_TAB
            ? 'Every template this workspace saved or built, across all types.'
            : 'Platform starters. Copy one into your workspace to edit it.')}
      />
      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : visible.length > 0 ? rows(visible) : (
        <div className="dashboard-card">
          {activeTab === MINE_TAB ? (
            <HubEmptyState
              icon={LayoutTemplate}
              title="Nothing saved yet"
              description="Open any invoice, quote, project or moodboard and choose Save as template, or start one here."
              action={<Button onClick={openCreate}><Plus className="h-4 w-4" />Add new</Button>}
            />
          ) : (
            <HubEmptyState
              icon={Layers}
              title="No starter templates for this type yet"
              description="Starters are the ready-made examples we ship. You can still build your own — save any existing record as a template and it appears under My Templates."
              action={<Button variant="outline" onClick={() => setTab(MINE_TAB)}><LayoutTemplate className="h-4 w-4" />See my templates</Button>}
            />
          )}
        </div>
      )}
    </section>
  );

  const librariesPanel = (
    <section>
      <SectionHeader
        icon={ExternalLink}
        title="Other Template Libraries"
        subtitle="These have their own editors — the links go straight there."
      />
      <div className="grid grid-cols-1 gap-x-14 md:grid-cols-2">
        {externalSources.map((s) => (
          <Link key={s.id} to={s.route} className="group rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <HubListRow
              icon={s.icon}
              title={<span className="group-hover:underline">{s.label}</span>}
              detail={<span className="line-clamp-2 whitespace-normal">{s.description}</span>}
              end={<ArrowUpRight className="h-4 w-4" />}
              className="h-full"
            />
          </Link>
        ))}
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        icon={Layers}
        title={loading || listed.length === 0 ? 'Templates' : `${listed.length} ${listed.length === 1 ? 'template' : 'templates'} to start from.`}
        subtitle={loading || listed.length === 0 ? 'Start from something you already built. Save any record as a template, or begin from a platform starter.' : 'Templates'}
        actions={<Button onClick={openCreate}><Plus className="h-4 w-4" />Add new</Button>}
      />

      <main className="space-y-6 px-4 pb-8 pt-1 sm:px-6">
        <HubSectionTabs
          aria-label="Template types"
          groups={[
            { items: [{ id: MINE_TAB, label: 'My Templates', icon: LayoutTemplate, count: mineCount }] },
            {
              label: 'Starters',
              icon: Sparkles,
              items: [
                { id: ALL_TAB, label: 'All', icon: Sparkles, count: starterCount },
                ...usableTypes.map((t: LiveTemplateEntityType) => ({
                  id: t, label: TEMPLATE_ADAPTERS[t].plural, icon: TEMPLATE_ADAPTERS[t].icon, count: countByType.get(t) ?? 0,
                })),
              ],
            },
            { items: [{ id: LIBRARIES_TAB, label: 'Other Libraries', icon: ExternalLink }] },
          ]}
          activeId={activeTab}
          onSelect={setTab}
        />
        {activeTab === LIBRARIES_TAB ? librariesPanel : libraryPanel}
      </main>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New template</DialogTitle>
            <DialogDescription>
              Pick what it makes and name it — the next screen is where you fill in the details.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="new-template-type" className="text-xs font-medium text-muted-foreground">Type</label>
              <Select value={newType} onValueChange={setNewType}>
                <SelectTrigger id="new-template-type"><SelectValue placeholder="Choose a type" /></SelectTrigger>
                <SelectContent>
                  {usableTypes.map((t: LiveTemplateEntityType) => (
                    <SelectItem key={t} value={t}>{TEMPLATE_ADAPTERS[t].label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="new-template-title" className="text-xs font-medium text-muted-foreground">Name</label>
              <Input
                id="new-template-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Standard kitchen quote"
                onKeyDown={(e) => { if (e.key === 'Enter') create(); }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button className="gap-1.5" disabled={createBusy || !newType || !newTitle.trim()} onClick={create}>
              {createBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default TemplateLibraryPage;
