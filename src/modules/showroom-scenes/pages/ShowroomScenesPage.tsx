import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Images, Loader2, Plus, X } from 'lucide-react';

import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { HubEmptyState } from '@/components/core/hub';

import { createScene, listScenes, publicUrl, type SceneSummary } from '../services/showroomScenesService';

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
        figures={scenes.length > 0 ? [
          { label: 'Scenes', value: scenes.length },
          { label: 'Published', value: scenes.filter((s) => s.status === 'published').length },
        ] : undefined}
        actions={newButton}
      />
      <div className="p-3 sm:p-6">
        {!activeWorkspaceId ? (
          <HubEmptyState icon={Images} title="No workspace selected" description="Choose a workspace to see its scenes." />
        ) : loading ? (
          <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading scenes</div>
        ) : scenes.length === 0 ? (
          <HubEmptyState
            icon={Images}
            title="No scenes yet"
            description="Upload one photo of a room, mark the areas that change, and render it once per product."
            action={newButton}
          />
        ) : (
          <div className="grid gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {scenes.map((s) => (
              <Link key={s.id} to={`/showroom-scenes/${s.id}`} className="group block rounded-lg">
                <img src={publicUrl(s.storage_bucket, s.storage_object_path)} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-lg bg-tile object-cover" />
                <div className="mt-3 flex items-start justify-between gap-2">
                  <h2 className="min-w-0 truncate text-base font-medium group-hover:underline">{s.name}</h2>
                  <Badge variant={s.status === 'published' ? 'success' : 'neutral'} className="shrink-0">{s.status === 'published' ? 'Published' : 'Draft'}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {[s.category, `${s.zones} ${s.zones === 1 ? 'area' : 'areas'}`, `${s.variants_ok} of ${s.variants_total} rendered`].filter(Boolean).join(' · ')}
                </p>
              </Link>
            ))}
          </div>
        )}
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
              <Input id="scene-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Product category" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="scene-photo">Photo</Label>
              <Input id="scene-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-xs text-muted-foreground">Use one level, straight-on photo. Every variant is edited from this exact image.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X />Cancel</Button>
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
