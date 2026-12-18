import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { downscaleToJpeg } from '@/utils/pdfSafeImage';
import { formatDate } from '@/utils/datetime';
import { evidenceService, type EvidencePhoto } from '../services/evidenceService';

type Shown = EvidencePhoto & { url: string | null };

export const EvidencePhotos: React.FC<{
  subject: EvidencePhoto['subject'];
  subjectId: string;
  workspaceId: string;
  canAdd: boolean;
  size?: 'sm' | 'lg';
  onChanged?: (count: number) => void;
}> = ({ subject, subjectId, workspaceId, canAdd, size = 'sm', onChanged }) => {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<Shown[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await evidenceService.photosFor(subject, subjectId);
      setPhotos(await Promise.all(rows.map(async (r) => ({
        ...r, url: await evidenceService.signedUrl(r.storage_object_path).catch(() => null),
      }))));
      setFailed(false);
      return rows.length;
    } catch { setFailed(true); return null; }
  }, [subject, subjectId]);
  useEffect(() => { void load(); }, [load]);

  const add = async (files: FileList | null) => {
    const picked = [...(files ?? [])].slice(0, 12);
    if (!picked.length) return;
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const f of picked) paths.push(await evidenceService.upload(workspaceId, (await downscaleToJpeg(f)).blob));
      await evidenceService.attachPhotos({ workspaceId, subject, subjectId, paths });
      const n = await load();
      if (n != null) onChanged?.(n);
      toast({ title: `${paths.length} photo${paths.length === 1 ? '' : 's'} added` });
    } catch (e) {
      toast({ title: 'The photo was not saved', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-2">
      {failed && <p className="text-xs text-destructive">The photos could not be read just now.</p>}
      {!!photos?.length && (
        <div className="flex flex-wrap gap-2">
          {photos.map((p) => (p.url ? (
            <a key={p.id} href={p.url} target="_blank" rel="noreferrer" title={formatDate(p.taken_at, { withTime: true })}>
              <img src={p.url} alt="Delivery evidence" className="h-16 w-16 rounded-sm border border-hairline object-cover" />
            </a>
          ) : <span key={p.id} className="text-xs text-muted-foreground">Photo unavailable</span>))}
        </div>
      )}
      {canAdd && (
        <>
          <input
            ref={input} type="file" accept="image/*" multiple className="hidden" aria-label="Photo files"
            onChange={(e) => { void add(e.target.files); e.target.value = ''; }}
          />
          <Button
            type="button" variant="outline" size={size === 'lg' ? 'default' : 'sm'} className={size === 'lg' ? 'h-12 w-full' : undefined}
            disabled={busy} onClick={() => input.current?.click()}
          >
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}Add photo
          </Button>
        </>
      )}
    </div>
  );
};
