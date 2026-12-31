import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { customerAssetsService, type ClaimPhoto, type ClaimPhotoKind } from '@/services/customerAssetsService';
import { describePool, stockPoolService, type StockPool } from '@/modules/stock/services/stockPoolService';
import type { WarrantyClaim } from '@/modules/crm/services/warrantyClaimService';
import { getErrorMessage } from '@/utils/errorText';

const KIND_LABEL: Record<ClaimPhotoKind, string> = {
  failure: 'The Failure', receipt: 'Goods Receipt', installation: 'Installation', resolution: 'Resolution',
};
const KINDS = Object.keys(KIND_LABEL) as ClaimPhotoKind[];

export const ClaimBatch: React.FC<{
  workspaceId: string; claim: WarrantyClaim; disabled: boolean;
  onSave: (source: { stock_pool_id?: string | null; batch_code?: string | null }) => void;
}> = ({ workspaceId, claim, disabled, onSave }) => {
  const [pools, setPools] = useState<StockPool[]>([]);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState(claim.batch_code ?? '');

  useEffect(() => {
    let live = true;
    setPools([]); setFailed(false);
    if (!claim.product_id) return;
    stockPoolService.batchesForProduct(workspaceId, claim.product_id)
      .then((rows) => { if (live) setPools(rows); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [workspaceId, claim.product_id]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>Batch</span>
      {pools.length > 0 && (
        <Select value={claim.stock_pool_id ?? 'none'} disabled={disabled}
          onValueChange={(v) => onSave({ stock_pool_id: v === 'none' ? null : v })}>
          <SelectTrigger className="h-8 w-64 text-xs" aria-label={`Batch of ${claim.description}`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not Chosen</SelectItem>
            {pools.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {describePool({ status: 'ok', reason: '', lot: p.lot_code, tone: p.tone_code, calibre: p.calibre_code, grade: p.grade }) || 'Batch With No Codes'}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Input className="h-8 w-56 text-xs" value={code} disabled={disabled} maxLength={120}
        aria-label={`Batch code printed on the box of ${claim.description}`} placeholder="Code printed on the box"
        onChange={(e) => setCode(e.target.value)}
        onBlur={() => { if (code.trim() !== (claim.batch_code ?? '')) onSave({ batch_code: code }); }} />
      {failed && <span>The recorded batches could not be read just now.</span>}
    </div>
  );
};

export const ClaimPhotos: React.FC<{ claimId: string; label: string; onChanged: () => void }> = ({ claimId, label, onChanged }) => {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<ClaimPhoto[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<ClaimPhotoKind>('failure');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setPhotos(await customerAssetsService.claimPhotos(claimId)); setFailed(false); } catch { setFailed(true); }
  }, [claimId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, title: string) => {
    setBusy(true);
    try { await fn(); } catch (err) {
      toast({ title, description: getErrorMessage(err), variant: 'destructive' });
    } finally { await load(); setBusy(false); onChanged(); }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span>Photos</span>
        <Select value={kind} disabled={busy} onValueChange={(v) => setKind(v as ClaimPhotoKind)}>
          <SelectTrigger className="h-8 w-40 text-xs" aria-label={`What the next photo of ${label} shows`}><SelectValue /></SelectTrigger>
          <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{KIND_LABEL[k]}</SelectItem>)}</SelectContent>
        </Select>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void run(async () => {
              for (const f of files) await customerAssetsService.uploadClaimPhoto(claimId, kind, f);
            }, 'Could not add the photo');
          }} />
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Camera className="mr-1 h-3.5 w-3.5" />} Add Photos
        </Button>
        {failed && <span>The photos could not be read just now.</span>}
      </div>
      {photos && photos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <li key={p.id} className="relative w-24">
              {p.url ? (
                <a href={p.url} target="_blank" rel="noreferrer">
                  <img src={p.url} alt={`${KIND_LABEL[p.kind]} of ${label}`} className="h-20 w-24 rounded-sm border border-hairline object-cover" />
                </a>
              ) : <div className="flex h-20 w-24 items-center rounded-sm border border-hairline p-1">Not available</div>}
              <span className="block truncate">{KIND_LABEL[p.kind]}</span>
              <Button type="button" size="icon" variant="secondary" className="absolute right-1 top-1 h-6 w-6" disabled={busy}
                aria-label={`Remove this ${KIND_LABEL[p.kind]} photo`}
                onClick={() => void run(() => customerAssetsService.deleteClaimPhoto(p.id), 'Could not remove the photo')}>
                <X className="h-3 w-3" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
