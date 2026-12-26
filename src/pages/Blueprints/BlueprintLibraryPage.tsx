import React, { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, Plus, LayoutTemplate, Sparkles, Trash2, Pencil, Copy, Eye, ChevronLeft, X } from 'lucide-react';
import { HubEmptyState, HubIconTile, HubSectionTabs } from '@/components/core/hub';

import { PageHeader } from '@/components/shared/PageHeader';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/core/ui/dialog';
import { formatDate } from '@/utils/datetime';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { blueprintsService, type Blueprint, type BlueprintItem } from '@/services/blueprintsService';
import { blueprintIcon } from '@/components/features/blueprint/blueprintIcon';
import { BlueprintScope } from '@/components/features/blueprint/BlueprintScope';

const MINE_TAB = 'mine';

/** Blueprints: the workspace's own scopes of work, and the platform starters it can copy. */
export const BlueprintLibraryPage: React.FC = () => {
  const uid = useId();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const workspaceId = getActiveWorkspaceId(user?.id);

  const [loading, setLoading] = useState(true);
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBlueprints(await blueprintsService.list({ includeStarters: true }));
    } catch (e) {
      toast({ title: 'Failed to load blueprints', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  // Import-after-signup: the public /tools/project-plan estimator stashes a chosen
  // starter + dimensions in localStorage; once the now-logged-in user lands here
  // with an active workspace, materialize it as an editable blueprint (once).
  useEffect(() => {
    const raw = (() => { try { return localStorage.getItem('mk_pending_blueprint'); } catch { return null; } })();
    if (!raw || !workspaceId) return;
    let pending: { starter_id?: string; title?: string; dimensions?: Record<string, number>; dimensions_schema?: any[]; items?: any[]; source_currency?: string };
    try { pending = JSON.parse(raw); } catch { localStorage.removeItem('mk_pending_blueprint'); return; }
    localStorage.removeItem('mk_pending_blueprint'); // consume once (guards double-invoke)
    if (!pending?.starter_id && !pending?.items?.length) return;
    (async () => {
      try {
        // If the user edited the plan on the public tool, recreate exactly what they
        // built; otherwise duplicate the starter with their entered measurements.
        const bp = pending.items?.length
          ? await blueprintsService.createFromItems({ workspace_id: workspaceId, title: pending.title || 'Imported plan', source_currency: pending.source_currency, dimensions_schema: pending.dimensions_schema, items: pending.items })
          : await blueprintsService.duplicate(pending.starter_id!, workspaceId, { title: pending.title, dimensionValues: pending.dimensions });
        toast({ title: 'Imported your plan', description: 'Your saved estimate is now an editable blueprint.' });
        navigate(`/blueprints/${bp.id}`);
      } catch (e) {
        try { localStorage.setItem('mk_pending_blueprint', raw); } catch { /* private mode */ }
        toast({ title: 'Could not import your saved plan', description: String((e as Error)?.message ?? e), variant: 'destructive' });
      }
    })();
  }, [workspaceId, navigate, toast]);

  const own = useMemo(() => blueprints.filter((b) => !b.is_platform_starter), [blueprints]);
  const starters = useMemo(() => blueprints.filter((b) => b.is_platform_starter), [blueprints]);

  // `?bp=` names the starter on show; without it the page lists the workspace's own.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('bp');
  const selected = useMemo(() => blueprints.find((b) => b.id === selectedId) ?? null, [blueprints, selectedId]);
  const [preview, setPreview] = useState<BlueprintItem[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  const openTab = (id: string) => {
    const p = new URLSearchParams(searchParams);
    if (id === MINE_TAB) p.delete('bp'); else p.set('bp', id);
    p.delete('tab');
    setSearchParams(p, { replace: true });
  };

  useEffect(() => {
    if (!selectedId) { setPreview([]); return; }
    let cancelled = false;
    setPreviewLoading(true);
    blueprintsService.listItems(selectedId)
      .then((its) => { if (!cancelled) setPreview(its); })
      .catch(() => { if (!cancelled) setPreview([]); })
      .finally(() => { if (!cancelled) setPreviewLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId]);

  const createBlueprint = async () => {
    if (!workspaceId) { toast({ title: 'No active workspace', variant: 'destructive' }); return; }
    if (!title.trim()) return;
    setBusy(true);
    try {
      const bp = await blueprintsService.create({ workspace_id: workspaceId, title: title.trim() });
      setCreateOpen(false); setTitle('');
      navigate(`/blueprints/${bp.id}`);
    } catch (e) {
      toast({ title: 'Create failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const duplicateStarter = async (starter: Blueprint) => {
    if (!workspaceId) { toast({ title: 'No active workspace', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      const bp = await blueprintsService.duplicate(starter.id, workspaceId);
      toast({ title: 'Copied to your library' });
      navigate(`/blueprints/${bp.id}`);
    } catch (e) {
      toast({ title: 'Copy failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const remove = async (bp: Blueprint) => {
    if (!confirm(`Delete blueprint "${bp.title}"?`)) return;
    try {
      await blueprintsService.remove(bp.id);
      setBlueprints((prev) => prev.filter((b) => b.id !== bp.id));
    } catch (e) {
      toast({ title: 'Delete failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    }
  };

  const rows = (list: Blueprint[]) => (
    <div className="dashboard-card overflow-hidden p-0">
      <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="border-b border-hairline">
            <tr>
              <th className="px-4 py-3 text-left font-semibold sm:px-5">Blueprint</th>
              <th className="px-3 py-3 text-left font-semibold">Currency</th>
              <th className="px-3 py-3 text-left font-semibold">Updated</th>
              <th className="px-4 py-3 text-right font-semibold sm:px-5">Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id} className="cursor-pointer border-b border-hairline transition-colors last:border-0 hover:bg-surface-hover" onClick={() => navigate(`/blueprints/${b.id}`)}>
                <td className="px-4 py-3 sm:px-5">
                  <div className="flex min-w-[14rem] items-center gap-3">
                    <HubIconTile icon={blueprintIcon(b)} />
                    <span className="min-w-0">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); navigate(`/blueprints/${b.id}`); }}
                        className="rounded text-left font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {b.title}
                      </button>
                      {b.description && <span className="line-clamp-2 max-w-xl text-muted-foreground">{b.description}</span>}
                    </span>
                  </div>
                </td>
                <td className="px-3 py-3 text-muted-foreground">{b.source_currency}</td>
                <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{formatDate(b.updated_at)}</td>
                <td className="px-4 py-3 sm:px-5" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Edit ${b.title}`} onClick={() => navigate(`/blueprints/${b.id}`)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Delete ${b.title}`} onClick={() => remove(b)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const emptyOwn = (
    <div className="dashboard-card">
      <HubEmptyState
        icon={LayoutTemplate}
        title="No blueprints yet"
        description="A blueprint turns a room into a priced plan — zones, module rows and rate tables, so a kitchen quote is derived rather than typed."
        action={<Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" />Add new</Button>}
      />
    </div>
  );

  const previewPanel = selected && (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionHeader
          icon={selected.is_platform_starter ? Sparkles : LayoutTemplate}
          title={selected.title}
          subtitle={selected.description || (selected.is_platform_starter
            ? 'A platform starter. Copy it into your library to edit it.'
            : 'Your blueprint.')}
        />
        <div className="flex shrink-0 items-center gap-2 pt-1">
          {selected.is_platform_starter ? (
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => duplicateStarter(selected)}>
              <Copy className="h-4 w-4" />Copy to my library
            </Button>
          ) : (
            <Button size="sm" onClick={() => navigate(`/blueprints/${selected.id}`)}>
              <Pencil className="h-4 w-4" />Edit
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => navigate(`/blueprints/${selected.id}`)}>
            <Eye className="h-4 w-4" />Open
          </Button>
        </div>
      </div>

      {previewLoading ? (
        <div className="py-12 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : (
        <BlueprintScope schema={selected.dimensions_schema ?? []} items={preview} readOnly />
      )}
    </>
  );

  const headline = own.length === 0 ? 'Blueprints'
    : `${own.length} ${own.length === 1 ? 'blueprint' : 'blueprints'} ready to reuse.`;

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        icon={LayoutTemplate}
        title={loading ? 'Blueprints' : headline}
        subtitle={own.length > 0 ? 'Blueprints' : 'Reusable scope-of-works templates. Build once, reuse on every project.'}
        actions={
          <>
            <Button variant="outline" onClick={() => navigate('/projects')}><ChevronLeft className="h-4 w-4" />Projects</Button>
            <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" />Add new</Button>
          </>
        }
      />

      <main className="space-y-5 px-4 pb-8 pt-1 sm:px-6">
        <HubSectionTabs
          aria-label="Blueprint sources"
          groups={[
            { items: [{ id: MINE_TAB, label: 'My Blueprints', icon: LayoutTemplate, count: own.length }] },
            { label: 'Starters', icon: Sparkles, items: starters.map((b) => ({ id: b.id, label: b.title, icon: blueprintIcon(b) })) },
          ]}
          activeId={selected?.id ?? MINE_TAB}
          onSelect={openTab}
        />
        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : selected ? previewPanel : own.length === 0 ? emptyOwn : rows(own)}
      </main>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>New Blueprint</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`${uid}-title`} className="text-xs text-muted-foreground">Name</Label>
            <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Bathroom Renovation" autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') createBlueprint(); }} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button disabled={busy || !title.trim()} onClick={createBlueprint}><Plus className="h-4 w-4" />Create</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default BlueprintLibraryPage;
