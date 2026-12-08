import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { levelSummaries, slabUnder, type PlanLevel } from '@/lib/scene/levels';
import { STAIR_SHAPES, STAIR_SHAPE_LABELS, type StairShape } from '@/lib/scene/sceneReadSchema';
import { stairLayout, stairReport, stairRise, STAIR_DEFAULT_GOING_MM } from '@/lib/scene/stairs';
import type { PlanRoom } from '@/lib/scene/sceneGeometry';
import type { SceneObject } from '@/services/sceneStudioService';

export type LevelView = number | 'all';

export const StoreyStrip: React.FC<{
  levels: PlanLevel[]; view: LevelView; disabled?: boolean;
  onView(v: LevelView): void; onAdd(): void; onEdit(): void; onAddStairs(): void;
}> = ({ levels, view, disabled, onView, onAdd, onEdit, onAddStairs }) => (
  <>
    <span className="shrink-0 px-2 text-[11px] font-semibold text-muted-foreground">Storeys</span>
    {levels.length > 1 && (
      <Button size="sm" variant={view === 'all' ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" onClick={() => onView('all')}>Whole House</Button>
    )}
    {[...levels].reverse().map((l) => (
      <Button
        key={l.level_index}
        size="sm"
        variant={view === l.level_index || (levels.length === 1 && view === 'all') ? 'secondary' : 'ghost'}
        className="h-7 shrink-0 px-2.5 text-xs"
        title={levels.length > 1 ? `${l.name} and everything below it; the storeys above are lifted off` : undefined}
        onClick={() => onView(levels.length > 1 ? l.level_index : 'all')}
      >{l.name}</Button>
    ))}
    <Button size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2.5 text-xs" disabled={disabled} onClick={onAdd}><Plus className="h-3.5 w-3.5" />Storey</Button>
    <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2.5 text-xs" disabled={disabled} onClick={onEdit}>Edit storeys</Button>
    <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2.5 text-xs" disabled={disabled || levels.length < 2} title={levels.length < 2 ? 'Add a storey first' : undefined} onClick={onAddStairs}>Add stairs</Button>
  </>
);

const mToMm = (v: string): number | null => {
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && v.trim() ? Math.round(n * 1000) : null;
};

export const StoreysDialog: React.FC<{
  open: boolean; levels: PlanLevel[]; rooms: PlanRoom[];
  onClose(): void;
  onSaveLevel(level: Omit<PlanLevel, 'id'>): Promise<void>;
  onDeleteLevel(levelIndex: number): Promise<void>;
  onOpenToBelow(roomId: string, open: boolean): Promise<void>;
  onRoomHeight(roomId: string, heightMm: number | null): Promise<void>;
}> = ({ open, levels, rooms, onClose, onSaveLevel, onDeleteLevel, onOpenToBelow, onRoomHeight }) => {
  const [confirm, setConfirm] = useState<PlanLevel | null>(null);
  const summaries = levelSummaries(levels, rooms);
  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Storeys</DialogTitle>
            <DialogDescription>Floor level is measured from the ground floor. The slab between two storeys is whatever is left between a ceiling and the floor above it.</DialogDescription>
          </DialogHeader>
          <div className="custom-scrollbar max-h-[60vh] space-y-4 overflow-y-auto pr-1">
            {[...levels].reverse().map((l) => {
              const sum = summaries.find((x) => x.level.level_index === l.level_index);
              const slab = slabUnder(levels, l.level_index);
              const here = rooms.filter((r) => (r.level_index ?? 0) === l.level_index);
              return (
                <FormSection key={l.level_index} title={l.name} description={`${(sum?.areaM2 ?? 0).toFixed(1)} m² inside · ${here.length} ${here.length === 1 ? 'space' : 'spaces'}${slab != null ? ` · slab ${slab} mm` : ''}`}>
                  <FormGrid cols={3}>
                    <FormField label="Name" htmlFor={`lvl-name-${l.level_index}`}>
                      <Input id={`lvl-name-${l.level_index}`} maxLength={60} defaultValue={l.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) void onSaveLevel({ ...l, name: v }); }} />
                    </FormField>
                    <FormField label="Floor Level (m)" htmlFor={`lvl-elev-${l.level_index}`}>
                      <Input id={`lvl-elev-${l.level_index}`} inputMode="decimal" disabled={l.level_index === 0} defaultValue={(l.elevation_mm / 1000).toFixed(2)}
                        onBlur={(e) => { const v = mToMm(e.target.value); if (v != null && v !== l.elevation_mm) void onSaveLevel({ ...l, elevation_mm: v }); }} />
                    </FormField>
                    <FormField label="Ceiling Height (m)" htmlFor={`lvl-h-${l.level_index}`}>
                      <Input id={`lvl-h-${l.level_index}`} inputMode="decimal" defaultValue={(l.height_mm / 1000).toFixed(2)}
                        onBlur={(e) => { const v = mToMm(e.target.value); if (v != null && v >= 1800 && v <= 12000 && v !== l.height_mm) void onSaveLevel({ ...l, height_mm: v }); }} />
                    </FormField>
                  </FormGrid>
                  {here.length > 0 && (
                    <div className="space-y-1.5">
                      {here.map((r) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-sm border border-hairline px-2.5 py-1.5 text-xs">
                          <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                          {l.level_index !== Math.min(...levels.map((x) => x.level_index)) && (
                            <span className="flex items-center gap-1.5">
                              <Switch id={`void-${r.id}`} checked={!!r.floor_void} onCheckedChange={(v) => void onOpenToBelow(r.id, v)} />
                              <label htmlFor={`void-${r.id}`}>Open to Below</label>
                            </span>
                          )}
                          <span className="flex items-center gap-1.5">
                            <label htmlFor={`ceil-${r.id}`}>Ceiling (m)</label>
                            <Input id={`ceil-${r.id}`} className="h-7 w-20" inputMode="decimal" placeholder={(l.height_mm / 1000).toFixed(2)} defaultValue={r.height_mm ? (r.height_mm / 1000).toFixed(2) : ''}
                              onBlur={(e) => { const v = e.target.value.trim() ? mToMm(e.target.value) : null; if (v !== (r.height_mm ?? null) && (v == null || (v >= 1800 && v <= 12000))) void onRoomHeight(r.id, v); }} />
                          </span>
                        </div>
                      ))}
                      <p className="text-[11px] text-muted-foreground">A double-height space: give the room below a ceiling as high as both storeys and mark the space above it Open to Below.</p>
                    </div>
                  )}
                  {l.level_index !== 0 && (
                    <Button size="sm" variant="outline" className="gap-1.5 text-destructive" onClick={() => setConfirm(l)}><Trash2 className="h-3.5 w-3.5" />Delete {l.name}</Button>
                  )}
                </FormSection>
              );
            })}
          </div>
          <DialogFooter><Button variant="outline" onClick={onClose}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {confirm?.name}?</DialogTitle>
            <DialogDescription>Its spaces, walls and everything placed on it go too, and so do the stairs that lead to it. The storeys above keep their height.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>Keep it</Button>
            <Button variant="destructive" onClick={() => { const l = confirm; setConfirm(null); if (l) void onDeleteLevel(l.level_index); }}>Delete storey</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export const StairCard: React.FC<{ obj: SceneObject; levels: PlanLevel[]; onChange(patch: Partial<SceneObject>): void }> = ({ obj, levels, onChange }) => {
  const shape = (obj.stair_shape ?? 'straight') as StairShape;
  const from = obj.level_index ?? 0;
  const going = obj.stair_going_mm ?? STAIR_DEFAULT_GOING_MM;
  const rise = obj.stair_to_level == null ? null : stairRise(obj, levels);
  const report = rise ? stairReport(stairLayout(shape, obj.width_mm, going, rise)) : null;
  const targets = levels.filter((l) => l.level_index !== from);
  return (
    <Card>
      <CardContent className="space-y-3 p-3 text-xs">
        <p className="text-sm font-semibold">Stairs</p>
        <FormGrid>
          <FormField label="Shape">
            <Select value={shape} onValueChange={(v) => onChange({ stair_shape: v as StairShape, stair_to_level: obj.stair_to_level ?? targets[0]?.level_index ?? null, stair_going_mm: going })}>
              <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent>{STAIR_SHAPES.map((s) => <SelectItem key={s} value={s}>{STAIR_SHAPE_LABELS[s]}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Leads To">
            <Select value={obj.stair_to_level == null ? '' : String(obj.stair_to_level)} onValueChange={(v) => onChange({ stair_to_level: Number(v), stair_shape: shape, stair_going_mm: going })}>
              <SelectTrigger className="h-8"><SelectValue placeholder="Choose a storey" /></SelectTrigger>
              <SelectContent>{targets.map((l) => <SelectItem key={l.level_index} value={String(l.level_index)}>{l.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Width (cm)" htmlFor={`stair-w-${obj.id}`}>
            <Input key={`w${obj.id}${obj.width_mm}`} id={`stair-w-${obj.id}`} inputMode="numeric" defaultValue={Math.round(obj.width_mm / 10)}
              onBlur={(e) => { const v = Number(e.target.value) * 10; if (v >= 600 && v <= 2000 && v !== obj.width_mm) onChange({ width_mm: v }); }} />
          </FormField>
          <FormField label="Going per Tread (mm)" htmlFor={`stair-g-${obj.id}`}>
            <Input key={`g${obj.id}${going}`} id={`stair-g-${obj.id}`} inputMode="numeric" defaultValue={going}
              onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 200 && v <= 400 && v !== going) onChange({ stair_going_mm: v }); }} />
          </FormField>
        </FormGrid>
        {report ? (
          <p className={report.steep ? 'text-destructive' : 'text-muted-foreground'}>
            {report.risers} risers of {report.riserMm} mm, pitch {report.pitchDeg}°{report.steep ? ': steeper than a home stair should be; give each tread more going.' : '.'} Walk mode climbs it.
          </p>
        ) : (
          <p className="text-muted-foreground">Choose the storey it leads to; its height comes from the two storeys.</p>
        )}
      </CardContent>
    </Card>
  );
};
