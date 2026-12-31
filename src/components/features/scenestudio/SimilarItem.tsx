import React, { useRef, useState } from 'react';
import { Loader2, Search, Upload } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { sceneStudioService, type ModelReference, type SceneObject, type SimilarPhoto } from '@/services/sceneStudioService';

interface Props {
  obj: SceneObject;
  workspaceId: string;
  /** The chosen materials in words, '' when none are chosen. */
  finish: string;
  credits: string;
  busy: boolean;
  onUpload(file: File): Promise<string>;
  onMake(reference: ModelReference): void;
}

/** For a piece the catalogue does not have: a photo of something like it gives the shape, the room's own materials give the colours. */
export const SimilarItem: React.FC<Props> = ({ obj, workspaceId, finish, credits, busy, onUpload, onMake }) => {
  const { toast } = useToast();
  const [query, setQuery] = useState(obj.kind === 'pendant' ? 'Pendant lamp' : obj.label);
  const [photos, setPhotos] = useState<SimilarPhoto[] | null>(null);
  const [picked, setPicked] = useState<SimilarPhoto | null>(null);
  const [working, setWorking] = useState<'search' | 'upload' | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const run = async (what: 'search' | 'upload', title: string, job: () => Promise<void>) => {
    setWorking(what);
    try { await job(); } catch (e) {
      toast({ title, description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally { setWorking(null); }
  };
  const search = () => run('search', 'The search did not work', async () => {
    setPicked(null);
    setPhotos(await sceneStudioService.findSimilarPhotos(workspaceId, query));
  });

  return (
    <Card>
      <CardContent className="space-y-2 p-3 text-xs">
        <Label htmlFor={`similar-${obj.id}`} className="text-xs">Find Something Similar</Label>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <Input id={`similar-${obj.id}`} value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Rattan pendant lamp" />
          <Button type="submit" size="icon" variant="outline" aria-label="Search" disabled={!query.trim() || working !== null}>
            {working === 'search' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          </Button>
          <Button type="button" size="icon" variant="outline" aria-label="Upload a photo" disabled={busy || working !== null} onClick={() => file.current?.click()}>
            {working === 'upload' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          </Button>
          <input
            ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void run('upload', 'The photo could not be uploaded', async () => {
                const path = await onUpload(f);
                const photo = { thumb: URL.createObjectURL(f), full: '', title: f.name, path };
                setPhotos((list) => [photo, ...(list ?? [])]);
                setPicked(photo);
              });
            }}
          />
        </form>
        {photos?.length === 0 && <p className="text-muted-foreground"><NoneYet>No photos found. Try other words, or upload your own photo.</NoneYet></p>}
        {!!photos?.length && (
          <div className="grid grid-cols-3 gap-1.5">
            {photos.map((p) => (
              <button
                key={p.path ?? p.full} type="button" title={p.title ?? undefined} aria-pressed={picked === p} onClick={() => setPicked(p)}
                className={cn('aspect-square overflow-hidden rounded-sm border bg-white', picked === p ? 'border-primary ring-2 ring-primary' : 'border-hairline')}
              >
                <img src={p.thumb} alt={p.title ?? 'Similar item'} className="h-full w-full object-contain" loading="lazy" />
              </button>
            ))}
          </div>
        )}
        {picked && (
          <Button size="sm" className="w-full" disabled={busy} onClick={() => onMake(picked.path ? { path: picked.path } : { url: picked.full, fallback_url: picked.thumb })}>
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Use This Shape{credits}
          </Button>
        )}
        <p className="text-muted-foreground">
          {finish ? `The shape comes from the photo, in your materials: ${finish}.` : 'The shape and colours come from the photo. Choose materials above first to have it in your own.'} A search uses 1 credit.
        </p>
      </CardContent>
    </Card>
  );
};
