import React from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';

import { ViewPanoramaRow, type ViewPanoramas } from '@/components/features/scenestudio/ViewPanoramas';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import type { Views } from '@/components/features/scenestudio/editor/useViews';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import type { SceneView } from '@/services/sceneStudioService';

export const ViewDialogs: React.FC<{ views: SceneView[]; tour: Views; stage: Stage; panoramas: ViewPanoramas; unavailable: boolean }> = ({ views, tour, stage, panoramas, unavailable }) => {
  const { viewDialog, setViewDialog, newView, setNewView, saveView, editView, moveView, removeView } = tour;
  return (
    <>
      <Dialog open={viewDialog === 'new'} onOpenChange={(o) => { if (!o) setViewDialog(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save This View</DialogTitle>
            <DialogDescription>The camera as it is now. Saved views are the stops of the tour, in order, each with its caption.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="view-name" className="text-xs">Name</Label>
              <Input id="view-name" autoFocus maxLength={80} placeholder="e.g. Entrance" value={newView.name} onChange={(e) => setNewView({ ...newView, name: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="view-caption" className="text-xs">Caption (Optional)</Label>
              <Input id="view-caption" maxLength={280} placeholder="e.g. Pivot door onto an oak hall" value={newView.caption} onChange={(e) => setNewView({ ...newView, caption: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewDialog(null)}>Cancel</Button>
            <Button disabled={!newView.name.trim()} onClick={() => void saveView()}>Save view</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={viewDialog === 'manage'} onOpenChange={(o) => { if (!o) setViewDialog(null); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Saved Views</DialogTitle>
            <DialogDescription>The tour visits them top to bottom. Changes save as you go.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {views.map((v, i) => (
              <div key={v.id} className="space-y-1.5 rounded-sm border border-hairline p-2">
                <div className="flex items-center gap-1">
                  <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <Input aria-label="Name" className="h-8" maxLength={80} defaultValue={v.name} onBlur={(e) => { if (e.target.value.trim() !== v.name) void editView(v.id, { name: e.target.value }); }} />
                  <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0" aria-label="Move up" disabled={i === 0} onClick={() => void moveView(v.id, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0" aria-label="Move down" disabled={i === views.length - 1} onClick={() => void moveView(v.id, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0" aria-label="Delete view" onClick={() => void removeView(v.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
                <div className="flex items-center gap-1 pl-6">
                  <Input aria-label="Caption" className="h-8" maxLength={280} placeholder="Caption" defaultValue={v.caption ?? ''} onBlur={(e) => { if ((e.target.value.trim() || null) !== v.caption) void editView(v.id, { caption: e.target.value }); }} />
                  <Button size="sm" variant="outline" className="h-8 shrink-0 text-xs" disabled={stage.planView} onClick={() => { const pose = stage.canvasRef.current?.pose(); if (pose) void editView(v.id, { camera: pose }); }}>Use current view</Button>
                </div>
                <ViewPanoramaRow view={v} panoramas={panoramas} disabled={unavailable} />
              </div>
            ))}
          </div>
          <DialogFooter>
            {panoramas.staleCount > 1 && <Button variant="outline" disabled={unavailable || !!panoramas.busy} onClick={panoramas.renderStale}>Render {panoramas.staleCount} 360° views</Button>}
            <Button variant="outline" onClick={() => setViewDialog(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
