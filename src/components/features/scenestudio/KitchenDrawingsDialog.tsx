import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileDown, FileText, Image as ImageIcon, Loader2, Printer, Sparkles, Wrench } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { AssemblySheets } from '@/components/features/scenestudio/AssemblyDrawings';
import { ElevationRenderSheets, latestElevationRenders, type ElevationRenderRow } from '@/components/features/scenestudio/ElevationRenders';
import { KitchenDrawings, type CutLine } from '@/components/features/scenestudio/KitchenDrawings';
import { useToast } from '@/hooks/use-toast';
import { elevationRenderChecks, kitchenElevations, type DrawRun } from '@/lib/scene/kitchenDrawings';
import { cabinetAssemblies, DEFAULT_CONSTRUCTION, type BoardSlot, type HingeBandsByZone } from '@/lib/scene/cabinetPanels';
import { sheetOf } from '@/lib/scene/boardDecor';
import { kitchenServices, KITCHEN_KINDS, assemblyPiecesOf, drawingChecks, servicesOnPlanChecks, type PlanScheduleLine } from '@/lib/scene/kitchenComposition';
import { projectPlansService } from '@/services/projectPlansService';
import { publicUrl, sceneStudioService, type SceneData, type SceneObject } from '@/services/sceneStudioService';
import { getErrorMessage } from '@/utils/errorText';

const PRINT_CLASS = 'print-kitchen-drawings';

export type DrawingSetKind = 'drawings' | 'assembly' | 'elevations';
export interface DrawingSetSaved { sheet_id: string | null; title: string; project_id: string | null; pdf_path: string; page_count: number; set?: DrawingSetKind; trades?: string[]; failed?: string[] }

const WORKTOP_MM = 40;

export async function sheetsToPdf(root: HTMLElement): Promise<{ pdf: Blob; pages: number }> {
  const svgs = [...root.querySelectorAll<SVGSVGElement>('.kitchen-sheet svg')];
  if (!svgs.length) throw new Error('There is nothing to draw yet.');
  const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  for (let i = 0; i < svgs.length; i++) {
    if (i) doc.addPage('a4', 'landscape');
    await doc.svg(svgs[i], { x: 0, y: 0, width: 297, height: 210 });
  }
  return { pdf: doc.output('blob'), pages: svgs.length };
}

export const KitchenDrawingsDialog: React.FC<{
  open: boolean;
  onOpenChange(open: boolean): void;
  data: SceneData;
  objects: SceneObject[];
  autoSave?: boolean;
  onSaved?(saved: DrawingSetSaved): void;
  set?: DrawingSetKind;
  onSetChange?(set: DrawingSetKind): void;
  elevationRenders?: ElevationRenderRow[];
  onRenderElevations?(): void;
  elevationProgress?: string | null;
}> = ({ open, onOpenChange, data, objects, autoSave = false, onSaved, set = 'drawings', onSetChange, elevationRenders = [], onRenderElevations, elevationProgress = null }) => {
  const { toast } = useToast();
  const [lines, setLines] = useState<CutLine[]>([]);
  const [planLines, setPlanLines] = useState<PlanScheduleLine[] | null>(null);
  const [linesReady, setLinesReady] = useState(false);
  const [company, setCompany] = useState('');
  const [saving, setSaving] = useState(false);
  const sheetRoot = useRef<HTMLDivElement>(null);
  const autoSaved = useRef(false);
  const planId = data.scene.project_plan_id;
  useEffect(() => {
    let live = true;
    setLinesReady(false);
    if (!open || !planId) { setLines([]); setPlanLines(null); setLinesReady(open); return; }
    void projectPlansService.listItems(planId)
      .then((items) => {
        if (!live) return;
        const schedule = items.filter((i) => i.kind === 'task' && i.is_schedule);
        setLines(schedule.filter((i) => Number(i.quantity) > 0).map((i) => ({ label: i.label, quantity: Number(i.quantity), unit: i.unit })));
        setPlanLines(schedule.map((i) => ({ quantity: Number(i.quantity), quantity_formula: i.quantity_formula })));
      })
      .catch(() => { if (live) { setLines([]); setPlanLines(null); } })
      .finally(() => { if (live) setLinesReady(true); });
    return () => { live = false; };
  }, [open, planId]);
  useEffect(() => {
    if (!open) return;
    void sceneStudioService.businessName(data.scene.workspace_id).then(setCompany).catch(() => setCompany(''));
  }, [open, data.scene.workspace_id]);
  const [hingeBands, setHingeBands] = useState<HingeBandsByZone>({});
  useEffect(() => {
    if (!open) return;
    void sceneStudioService.kitchenHingeBands(data.scene.workspace_id, planId ?? null).then(setHingeBands).catch(() => setHingeBands({}));
  }, [open, data.scene.workspace_id, planId]);

  const toDraw = (o: SceneObject): DrawRun => ({
    id: o.id, label: o.label, kind: o.kind, x_mm: o.x_mm, y_mm: o.y_mm, rotation_deg: o.rotation_deg,
    width_mm: o.width_mm, depth_mm: o.depth_mm, height_mm: o.height_mm, elevation_mm: o.elevation_mm, kitchen_layout: o.kitchen_layout, level_index: o.level_index ?? 0,
  });
  const live = useMemo(() => objects.filter((o) => !o.removed_at), [objects]);
  const runs = useMemo(() => live.filter((o) => KITCHEN_KINDS.has(o.kind)).map(toDraw), [live]);
  const furniture = useMemo(() => live.filter((o) => !KITCHEN_KINDS.has(o.kind)).map(toDraw), [live]);
  const drawable = data.walls.length > 0 || data.rooms.length > 0 || runs.length > 0;

  const assemblies = useMemo(() => {
    const boards = (objectId: string): Partial<Record<BoardSlot, string>> => {
      const out: Partial<Record<BoardSlot, string>> = {};
      for (const f of data.finishes.filter((x) => x.object_id === objectId)) {
        const name = f.decor_code ? [f.decor_brand, f.decor_code, f.decor_name].filter(Boolean).join(' ') : f.product_id ? data.products[f.product_id]?.name : f.colour_hex ? `Colour ${f.colour_hex}` : null;
        if (name && (f.slot === 'carcass' || f.slot === 'fronts' || f.slot === 'plinth')) out[f.slot] = name;
      }
      return out;
    };
    const sheets = (objectId: string): Partial<Record<BoardSlot, [number, number]>> => {
      const out: Partial<Record<BoardSlot, [number, number]>> = {};
      for (const f of data.finishes.filter((x) => x.object_id === objectId)) {
        const sheet = f.decor_code ? sheetOf(f.decor_sheet_mm) : null;
        if (sheet && (f.slot === 'carcass' || f.slot === 'fronts' || f.slot === 'plinth')) out[f.slot] = sheet;
      }
      return out;
    };
    const build = { plinth_mm: DEFAULT_CONSTRUCTION.plinth_mm, front_mm: DEFAULT_CONSTRUCTION.front_mm, worktop_mm: WORKTOP_MM };
    return cabinetAssemblies(runs.flatMap((r) => assemblyPiecesOf(r, build).map((p) => ({ ...p, boards: boards(r.id), sheets: sheets(r.id) }))), {}, { hinge_bands: hingeBands });
  }, [runs, data.finishes, data.products, hingeBands]);
  const assemblyView = set === 'assembly' && runs.length > 0;
  const elevationView = set === 'elevations' && runs.length > 0;
  const view: DrawingSetKind = assemblyView ? 'assembly' : elevationView ? 'elevations' : 'drawings';
  const elevationChecks = useMemo(() => {
    if (!elevationView) return [];
    const latest = latestElevationRenders(elevationRenders);
    return kitchenElevations(runs, data.walls, data.openings).flatMap((e, i) => elevationRenderChecks(e, latest.get(e.key) ?? null)
      .filter((c) => !c.ok).map((c) => `Wall ${String.fromCharCode(65 + i)}: ${c.rule}`));
  }, [elevationView, elevationRenders, runs, data.walls, data.openings]);
  const checks = useMemo(() => drawingChecks(runs.map((r) => ({ ...r, kitchen_layout: r.kitchen_layout ?? null }))), [runs]);
  const src = data.scene.source_storage_path;
  const sourceUrl = src && !src.endsWith('.pdf') && data.scene.source_kind === 'plan_image' ? publicUrl(src) : null;
  const sheets = assemblyView ? <AssemblySheets assemblies={assemblies} project={data.scene.name} company={company} /> : elevationView ? (
    <ElevationRenderSheets project={data.scene.name} company={company} runs={runs} walls={data.walls} openings={data.openings} renders={elevationRenders} />
  ) : (
    <KitchenDrawings
      project={data.scene.name} company={company} rooms={data.rooms} walls={data.walls} openings={data.openings} runs={runs} furniture={furniture} lines={lines}
      notes={data.scene.extract_notes?.assumptions ?? []} sourceUrl={sourceUrl} checks={checks} planLines={planLines}
    />
  );
  const print = () => {
    document.body.classList.add(PRINT_CLASS);
    const done = () => { document.body.classList.remove(PRINT_CLASS); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  };

  const save = async () => {
    if (!sheetRoot.current || saving) return;
    setSaving(true);
    try {
      const { pdf, pages } = await sheetsToPdf(sheetRoot.current);
      const saved = await sceneStudioService.saveDrawingSet(data.scene, pdf, pages, view);
      const services = view === 'drawings' ? kitchenServices(runs.map((r) => ({ ...r, kitchen_layout: r.kitchen_layout ?? null }))) : null;
      onSaved?.({
        ...saved, page_count: pages, set: view,
        ...(view === 'elevations' && elevationChecks.length ? { failed: elevationChecks } : {}),
        ...(services ? {
          trades: [services.electrical.title, services.plumbing.title],
          failed: [
            ...checks.filter((c) => !c.ok).map((c) => c.rule),
            ...[services.electrical, services.plumbing].flatMap((t) => t.checks.filter((c) => !c.ok).map((c) => c.rule)),
            ...(planLines ? servicesOnPlanChecks(runs, planLines).filter((c) => !c.ok).map((c) => `${c.rule} (${c.trade}): ${c.detail}`) : []),
          ],
        } : {}),
      });
      toast({ title: assemblyView ? 'Assembly sheets saved' : elevationView ? 'Rendered elevations saved' : 'Drawings saved', description: assemblyView ? `${pages} ${pages === 1 ? 'sheet' : 'sheets'} saved as a PDF in the conversation.` : saved.project_id ? `${pages} ${pages === 1 ? 'sheet' : 'sheets'} on the project, ready for the client view and the deck.` : `${pages} ${pages === 1 ? 'sheet' : 'sheets'} saved as a PDF in the conversation.` });
    } catch (e) {
      toast({ title: 'The drawings could not be saved', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!open) { autoSaved.current = false; return; }
    if (!autoSave || autoSaved.current || !linesReady || !drawable || (set === 'assembly' && !assemblies.length) || (set === 'elevations' && (!!elevationProgress || !elevationRenders.length))) return;
    autoSaved.current = true;
    const t = setTimeout(() => void save(), 400);
    return () => clearTimeout(t);
  }, [open, autoSave, linesReady, drawable, set, assemblies.length, elevationProgress, elevationRenders.length]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{assemblyView ? 'Workshop Assembly' : elevationView ? 'Rendered Elevations' : 'Drawings'}</DialogTitle>
            <DialogDescription>{elevationView ? 'One sheet per kitchen wall: a photo-real render taken square-on to the wall, above its dimensioned elevation at the same scale. The picture is an illustration; every size is on the drawing. Each wall is charged like a render.' : assemblyView ? `One sheet per distinct cabinet (${assemblies.length}): an exploded view with numbered parts, the panel list with sizes and edge banding, the hardware, and the checks before cutting. Built from the same panels as the 3D room and the cut list.` : <>
              Floor plan with wall lengths, room areas and furniture{runs.length ? `, an elevation per kitchen wall, the electrical and the plumbing drawings with their checks, and the cut list${planId ? '' : ' (price the kitchen to add it)'}, from the same units as the 3D room and the price` : ''}.
              {data.scene.project_id ? '' : ' The room is on no project, so saving puts the PDF in the conversation.'}
            </>}</DialogDescription>

          </DialogHeader>
          <div ref={sheetRoot} className="rounded-sm border border-hairline bg-surface-sunken p-3">{sheets}</div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            {runs.length > 0 && onSetChange && view !== 'drawings' && (
              <Button variant="outline" className="gap-1.5" onClick={() => onSetChange('drawings')}><FileText className="h-4 w-4" />Drawing Set</Button>
            )}
            {runs.length > 0 && onSetChange && view !== 'assembly' && (
              <Button variant="outline" className="gap-1.5" onClick={() => onSetChange('assembly')}><Wrench className="h-4 w-4" />Workshop Assembly</Button>
            )}
            {runs.length > 0 && onSetChange && view !== 'elevations' && (
              <Button variant="outline" className="gap-1.5" onClick={() => onSetChange('elevations')}><ImageIcon className="h-4 w-4" />Rendered Elevations</Button>
            )}
            {elevationView && onRenderElevations && (
              <Button variant="outline" className="gap-1.5" onClick={onRenderElevations} disabled={!!elevationProgress}>
                {elevationProgress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {elevationProgress ? `Rendering ${elevationProgress}` : elevationRenders.length ? 'Render Again' : 'Render the Walls'}
              </Button>
            )}
            <Button variant="outline" className="gap-1.5" onClick={print} disabled={!drawable}><Printer className="h-4 w-4" />Print</Button>
            <Button className="gap-1.5" onClick={() => void save()} disabled={!drawable || saving}><FileDown className="h-4 w-4" />{saving ? 'Saving…' : data.scene.project_id && !assemblyView ? 'Save to Project' : 'Save as PDF'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {open && createPortal(<div className="kitchen-drawings-print">{sheets}</div>, document.body)}
    </>
  );
};
