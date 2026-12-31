import React, { useId, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Loader2, Plus, ClipboardList, FileText, Save, History, LayoutTemplate, Trash2, Sparkles, RefreshCw, Package,
  MoreHorizontal, X,
} from 'lucide-react';

import { Card } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { formatMoney } from '@/utils/decimal';
import { Input } from '@/components/core/ui/input';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { ToastAction } from '@/components/core/ui/toast';
import { Label } from '@/components/core/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';

import { DimensionsPanel } from '@/components/features/blueprint/DimensionsPanel';
import { ZoneConfigurator } from '@/components/features/blueprint/ZoneConfigurator';
import { derivePlanComposition, hasComposition, rateItemsFromTables } from '@/utils/blueprintComposition';
import type { Composition, PlanComposition } from '@/utils/blueprintComposition';
import { PlanTreeEditor } from '@/components/features/blueprint/PlanTreeEditor';
import { BlueprintPickerDialog } from '@/components/features/blueprint/BlueprintPickerDialog';
import { SectionLibraryPicker } from '@/components/features/blueprint/SectionLibraryPicker';
import { PlanVersionHistory } from '@/components/features/blueprint/PlanVersionHistory';
import { blueprintsService, type DimensionDef } from '@/services/blueprintsService';
import {
  projectPlansService, type ProjectPlan, type ProjectPlanItem,
} from '@/services/projectPlansService';
import { goToSectionLabel, projectSectionPath } from '../../projectSections';

interface PlanTabProps {
  projectId: string;
  workspaceId: string;
  currency: string;
}

export function PlanTab({ projectId, workspaceId, currency }: PlanTabProps) {
  const uid = useId();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [plans, setPlans] = useState<ProjectPlan[]>([]);
  const [plan, setPlan] = useState<ProjectPlan | null>(null);
  const [items, setItems] = useState<ProjectPlanItem[]>([]);
  const [schema, setSchema] = useState<DimensionDef[]>([]);
  const [dims, setDims] = useState<Record<string, number>>({});

  const [pickerOpen, setPickerOpen] = useState(false);
  const [sectionPickerOpen, setSectionPickerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsTitle, setSaveAsTitle] = useState('');
  const rescaleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRescale = useRef<{ planId: string; dims: Record<string, number>; config?: Composition } | null>(null);

  const loadPlanFull = useCallback(async (p: ProjectPlan) => {
    setPlan(p);
    setDims(p.dimensions ?? {});
    const [planItems, bp] = await Promise.all([
      projectPlansService.listItems(p.id),
      p.blueprint_id ? blueprintsService.get(p.blueprint_id) : Promise.resolve(null),
    ]);
    setItems(planItems);
    if (bp?.dimensions_schema?.length) {
      setSchema(bp.dimensions_schema);
    } else {
      // blueprint gone — derive a bare schema from the plan's dimension keys
      setSchema(Object.keys(p.dimensions ?? {}).map((key) => ({ key, label: key })));
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await projectPlansService.listForProject(projectId);
      setPlans(list);
      if (list.length) await loadPlanFull(list[0]);
      else { setPlan(null); setItems([]); }
    } catch (e) {
      toast({ title: 'Failed to load plans', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [projectId, loadPlanFull, toast]);

  useEffect(() => { load(); }, [load]);

  const refreshItems = (next: { plan: ProjectPlan; items: ProjectPlanItem[] }) => {
    setPlan(next.plan);
    setItems(next.items);
    setDims(next.plan.dimensions ?? {});
  };

  // The plan carries its own zones and its own FROZEN rate tables — a quote must re-price on the
  // rates it was quoted at, so nothing here reads back to the blueprint.
  const planComp = (plan?.composition ?? {}) as PlanComposition;
  const zoned = hasComposition(planComp.schema);
  const derivedComp = useMemo(() => (zoned ? derivePlanComposition(planComp) : null), [zoned, planComp]);
  const compRateItems = useMemo(() => rateItemsFromTables(planComp.rate_tables), [planComp]);

  const flushRescale = async (): Promise<boolean> => {
    if (rescaleTimer.current) clearTimeout(rescaleTimer.current);
    const waiting = pendingRescale.current;
    if (!waiting) return true;
    pendingRescale.current = null;
    setBusy(true);
    try {
      refreshItems(await projectPlansService.rescale(waiting.planId, waiting.dims, waiting.config));
      return true;
    } catch (e) {
      pendingRescale.current ??= waiting;
      toast({ title: 'Update failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
      return false;
    } finally { setBusy(false); }
  };

  const queueRescale = (nextDims: Record<string, number>, config?: Composition) => {
    if (!plan) return;
    pendingRescale.current = { planId: plan.id, dims: nextDims, config };
    if (rescaleTimer.current) clearTimeout(rescaleTimer.current);
    rescaleTimer.current = setTimeout(() => void flushRescale(), 500);
  };

  /** A zone edit is a rescale: the engine re-derives the metres and regenerates the zone lines. */
  const onCompositionChange = (next: Composition) => {
    if (!plan) return;
    setPlan({ ...plan, composition: { ...planComp, config: next } });
    queueRescale(dims, next);
  };

  const importBlueprint = async (blueprintId: string) => {
    setBusy(true);
    try {
      const res = await projectPlansService.createFromBlueprint({ project_id: projectId, blueprint_id: blueprintId });
      setPlans((prev) => [res.plan, ...prev]);
      await loadPlanFull(res.plan);
      toast({ title: 'Plan created', description: 'Adjust the measurements and line items, then create a quote.' });
    } catch (e) {
      toast({ title: 'Import failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const onDimsChange = (next: Record<string, number>) => {
    setDims(next);
    if (!plan) return;
    queueRescale(next, zoned ? planComp.config : undefined);
  };

  const patchItem = async (id: string, patch: Partial<ProjectPlanItem>) => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      const res = await projectPlansService.updateItems(plan.id, [{ id, ...patch }]);
      refreshItems(res);
    } catch (e) {
      toast({ title: 'Update failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const deleteItem = async (id: string) => {
    if (!plan || !confirm('Delete this from the estimate? A section goes with everything in it.') || !(await flushRescale())) return;
    setBusy(true);
    try {
      await projectPlansService.deleteItem(plan.id, id);
      refreshItems(await projectPlansService.reprice(plan.id));
    } catch (e) {
      toast({ title: 'Delete failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const addItem = async (kind: 'section' | 'task', parentId?: string) => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      const siblings = items.filter((i) => i.kind === kind && (kind === 'section' ? true : i.parent_id === parentId));
      await projectPlansService.addItem(plan.id, {
        kind,
        label: kind === 'section' ? 'New section' : 'New task',
        parent_id: parentId ?? null,
        unit: kind === 'task' ? 'item' : null,
        sort_order: siblings.length,
      });
      refreshItems(await projectPlansService.reprice(plan.id));
    } catch (e) {
      toast({ title: 'Add failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const startBlankPlan = async () => {
    setBusy(true);
    try {
      const p = await projectPlansService.createBlank({ project_id: projectId, workspace_id: workspaceId, title: 'Project plan', source_currency: currency || undefined });
      setPlans((prev) => [p, ...prev]);
      await loadPlanFull(p);
      toast({ title: 'Blank plan created', description: 'Add sections from the library, or build your own.' });
    } catch (e) {
      toast({ title: 'Could not create plan', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const addSectionFromLibrary = async (blueprintId: string, sectionId: string) => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      refreshItems(await projectPlansService.addSectionFromBlueprint(plan.id, blueprintId, sectionId));
    } catch (e) {
      toast({ title: 'Could not add section', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const selectOption = async (item: ProjectPlanItem) => {
    if (!plan || !item.option_group || !(await flushRescale())) return;
    const group = items.filter((i) => i.option_group === item.option_group);
    setBusy(true);
    try {
      const res = await projectPlansService.updateItems(plan.id, group.map((i) => ({ id: i.id, is_selected: i.id === item.id })));
      refreshItems(res);
    } catch (e) {
      toast({ title: 'Update failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const refreshPricing = async () => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      refreshItems(await projectPlansService.reprice(plan.id));
      toast({ title: 'Pricing refreshed', description: 'Re-applied current service-catalog rates.' });
    } catch (e) {
      toast({ title: 'Refresh failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const saveVersion = async () => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      const v = await projectPlansService.saveVersion(plan.id);
      toast({ title: `Saved version ${v}` });
    } catch (e) {
      toast({ title: 'Save failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const createQuote = async () => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      const quoteId = await projectPlansService.createQuote(plan.id);
      toast({ title: 'Quote created from plan' });
      navigate(`/quotes/manage/${quoteId}`);
    } catch (e) {
      toast({ title: 'Quote creation failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const generateMaterialList = async () => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      const n = await projectPlansService.generateMaterialList(plan.id);
      toast({
        title: `Added ${n} material item${n === 1 ? '' : 's'}`,
        description: 'They are listed under Purchases → Made to order.',
        action: (
          <ToastAction altText={goToSectionLabel('purchases')} onClick={() => navigate(projectSectionPath(projectId, 'purchases'))}>
            {goToSectionLabel('purchases')}
          </ToastAction>
        ),
      });
    } catch (e) {
      toast({ title: 'Material list failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const createChangeOrder = async () => {
    if (!plan || !(await flushRescale())) return;
    setBusy(true);
    try {
      const { quoteId, variation } = await projectPlansService.createChangeOrder(plan.id);
      toast({
        title: 'Change order created',
        description: variation
          ? `Recorded as ${variation.reference ?? 'a variation'} (${formatMoney(variation.value, plan.source_currency || currency || 'EUR')}) under Changes. It reaches the cost report once approved there.`
          : undefined,
        action: (
          <ToastAction altText={goToSectionLabel('changes')} onClick={() => navigate(projectSectionPath(projectId, 'changes'))}>
            {goToSectionLabel('changes')}
          </ToastAction>
        ),
      });
      navigate(`/quotes/manage/${quoteId}`);
    } catch (e) {
      toast({ title: 'Change order failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const saveAsBlueprint = async () => {
    if (!plan || !saveAsTitle.trim() || !(await flushRescale())) return;
    setBusy(true);
    try {
      await blueprintsService.createFromPlan({ workspace_id: workspaceId, plan_id: plan.id, title: saveAsTitle.trim(), project_type: plan.title });
      toast({ title: 'Saved as blueprint', description: 'Reuse it from the Blueprint Library on your next project.' });
      setSaveAsOpen(false); setSaveAsTitle('');
    } catch (e) {
      toast({ title: 'Save failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const deletePlan = async () => {
    if (!plan) return;
    if (!confirm('Delete this plan? This cannot be undone.')) return;
    setBusy(true);
    try {
      await projectPlansService.remove(plan.id);
      toast({ title: 'Plan deleted' });
      await load();
    } catch (e) {
      toast({ title: 'Delete failed', description: String((e as Error)?.message ?? e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  if (loading) {
    return <div className="py-16 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  // Empty state
  if (!plan) {
    return (
      <>
        <Card className="p-0">
          <HubEmptyState
            icon={ClipboardList}
            title="Build a project plan"
            description="Start from a reusable blueprint — a structured scope of works. Enter a few measurements and it prices itself; then turn it into a quote in one click. A blank plan lets you add only the sections you need from the library."
            action={(
              <>
                <Button onClick={() => setPickerOpen(true)}>
                  <Plus className="h-4 w-4 mr-1" /> Import a blueprint
                </Button>
                <Button variant="outline" disabled={busy} onClick={startBlankPlan}>
                  <ClipboardList className="h-4 w-4 mr-1" /> Start a blank plan
                </Button>
              </>
            )}
          />
        </Card>
        <BlueprintPickerDialog open={pickerOpen} onOpenChange={setPickerOpen} workspaceId={workspaceId} onPick={importBlueprint} />
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 mr-auto min-w-0">
          <LayoutTemplate className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="font-medium truncate">{plan.title}</span>
          <Badge variant="outline" className="text-xs h-5 capitalize">{plan.status}</Badge>
          {plans.length > 1 && (
            <select
              className="ml-2 text-xs bg-transparent border border-border rounded-md px-2 py-1"
              value={plan.id}
              onChange={(e) => { const p = plans.find((x) => x.id === e.target.value); if (p) void flushRescale().then(() => loadPlanFull(p)); }}
            >
              {plans.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          )}
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setPickerOpen(true)}>
          <Plus className="h-3.5 w-3.5 mr-1" /> New
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={refreshPricing}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh pricing
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={busy}>
              <MoreHorizontal className="h-3.5 w-3.5 mr-1" /> More
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void saveVersion()}>
              <Save className="h-3.5 w-3.5 mr-2" /> Save version
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setHistoryOpen(true)}>
              <History className="h-3.5 w-3.5 mr-2" /> Version history
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { setSaveAsTitle(plan.title); setSaveAsOpen(true); }}>
              <Sparkles className="h-3.5 w-3.5 mr-2" /> Save as blueprint
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void generateMaterialList()}>
              <Package className="h-3.5 w-3.5 mr-2" /> Generate material list
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void deletePlan()}>
              <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete plan
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {plan.status === 'approved' ? (
          <Button size="sm" disabled={busy} onClick={createChangeOrder}>
            <FileText className="h-3.5 w-3.5 mr-1" /> Change order
          </Button>
        ) : (
          <Button size="sm" disabled={busy} onClick={createQuote}>
            <FileText className="h-3.5 w-3.5 mr-1" /> Create quote
          </Button>
        )}
      </div>

      {busy && (
        <div className="text-xs text-muted-foreground flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Updating…
        </div>
      )}

      {zoned && (
        <ZoneConfigurator
          schema={planComp.schema}
          config={planComp.config ?? {}}
          rateItems={compRateItems}
          derived={derivedComp}
          currency={plan.source_currency || currency || 'EUR'}
          readOnly={busy}
          onChange={onCompositionChange}
        />
      )}

      {/* Only the measurements no zone derives — two controls for one number is a bug, not a choice. */}
      <DimensionsPanel
        schema={schema.filter((d) => !(d.key in (derivedComp?.vars ?? {})))}
        values={dims}
        onChange={onDimsChange}
        disabled={busy}
      />

      <PlanTreeEditor
        items={items}
        currency={plan.source_currency || currency || 'EUR'}
        subtotal={plan.subtotal}
        busy={busy}
        onPatch={patchItem}
        onDelete={deleteItem}
        onAddTask={(sectionId) => addItem('task', sectionId)}
        onAddSection={() => addItem('section')}
        onSelectOption={selectOption}
        onAddFromLibrary={() => setSectionPickerOpen(true)}
        vars={{ ...dims, ...(derivedComp?.vars ?? {}) }}
      />

      <BlueprintPickerDialog open={pickerOpen} onOpenChange={setPickerOpen} workspaceId={workspaceId} onPick={importBlueprint} />
      <SectionLibraryPicker open={sectionPickerOpen} onOpenChange={setSectionPickerOpen} onPick={(bpId, secId) => addSectionFromLibrary(bpId, secId)} />
      <PlanVersionHistory open={historyOpen} onOpenChange={setHistoryOpen} planId={plan.id} onRestored={() => load()} />

      <Dialog open={saveAsOpen} onOpenChange={setSaveAsOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Save as Blueprint</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`${uid}-save-as-title`} className="text-xs text-muted-foreground">Blueprint Name</Label>
            <Input id={`${uid}-save-as-title`} value={saveAsTitle} onChange={(e) => setSaveAsTitle(e.target.value)} placeholder="e.g. Standard Bathroom Reno" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveAsOpen(false)}><X />Cancel</Button>
            <Button disabled={busy || !saveAsTitle.trim()} onClick={saveAsBlueprint}><Save />Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
