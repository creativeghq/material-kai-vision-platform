import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Images, Loader2, Plus } from 'lucide-react';

import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { HubDataTable, HubEmptyState, type HubColumn } from '@/components/core/hub';

import { createScene, listScenes, publicUrl, type SceneSummary } from '../services/showroomScenesService';

const COLUMNS: HubColumn<SceneSummary>[] = [
  {
    id: 'name',
    header: 'Scene',
    cell: (s) => (
      <div className="flex items-center gap-3">
        <img src={publicUrl(s.storage_bucket, s.storage_object_path)} alt="" loading="lazy" className="h-10 w-14 rounded-sm border border-hairline object-cover" />
        <span className="font-medium">{s.name}</span>
      </div>
    ),
  },
  { id: 'category', header: 'Category', cell: (s) => s.category ?? '—', hideBelow: 'md' },
  { id: 'zones', header: 'Areas', cell: (s) => s.zones, align: 'right' },
  { id: 'renders', header: 'Rendered', cell: (s) => `${s.variants_ok} of ${s.variants_total}`, align: 'right' },
  {
    id: 'status',
    header: 'Status',
    cell: (s) => <Badge variant={s.status === 'published' ? 'success' : 'neutral'}>{s.status === 'published' ? 'Published' : 'Draft'}</Badge>,
  },
];

export const ShowroomScenesPage: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [scenes, setScenes] = useState<SceneSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      setScenes(await listScenes(activeWorkspaceId));
    } catch (err) {
      toast({ title: 'Could not load scenes', description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, toast]);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (!activeWorkspaceId || !file || !name.trim()) return;
    setSaving(true);
    try {
      const scene = await createScene({ workspaceId: activeWorkspaceId, name, category: category || null, file });
      setOpen(false);
      setName(''); setCategory(''); setFile(null);
      navigate(`/showroom-scenes/${scene.id}`);
    } catch (err) {
      toast({ title: 'Could not create the scene', description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const newButton = <Button size="sm" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" />New scene</Button>;

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Images}
        title="Showroom Scenes"
        subtitle="One photographed scene, rendered once with each of your products. Visitors swap finishes instantly."
        actions={newButton}
      />
      <div className="p-3 sm:p-6">
        <Card className="overflow-hidden">
          {!activeWorkspaceId ? (
            <HubEmptyState icon={Images} title="No workspace selected" description="Choose a workspace to see its scenes." />
          ) : (
            <HubDataTable
              rows={scenes}
              columns={COLUMNS}
              rowId={(s) => s.id}
              loading={loading}
              onRowClick={(s) => navigate(`/showroom-scenes/${s.id}`)}
              empty={(
                <HubEmptyState
                  icon={Images}
                  title="No scenes yet"
                  description="Upload one photo of a room, mark the areas that change, and render it once per product."
                  action={newButton}
                />
              )}
              footer={<span className="text-xs text-muted-foreground">{scenes.length} {scenes.length === 1 ? 'scene' : 'scenes'}</span>}
            />
          )}
        </Card>
      </div>

      <Dialog open={open} onOpenChange={(o) => { if (!saving) setOpen(o); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>New Scene</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="scene-name">Name</Label>
              <Input id="scene-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Bathroom, Walk-in Shower" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="scene-category">Category (optional)</Label>
              <Input id="scene-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Tiles" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="scene-photo">Photo</Label>
              <Input id="scene-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-xs text-muted-foreground">Use one level, straight-on photo. Every variant is edited from this exact image.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={create} disabled={saving || !file || !name.trim()}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Create scene
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ShowroomScenesPage;
