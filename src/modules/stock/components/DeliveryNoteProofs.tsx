import React, { useEffect, useState } from 'react';
import { Badge } from '@/components/core/ui/badge';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatDate } from '@/utils/datetime';
import { evidenceService, DELIVERY_OUTCOME_LABEL, deliveryFellShort, type DeliveryProof } from '../services/evidenceService';
import { EvidencePhotos } from './EvidencePhotos';

export const DeliveryNoteProofs: React.FC<{ noteId: string; workspaceId: string; canAdd: boolean }> = ({ noteId, workspaceId, canAdd }) => {
  const [proofs, setProofs] = useState<(DeliveryProof & { signatureUrl: string | null })[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const rows = await evidenceService.proofsForNote(noteId);
        const withUrls = await Promise.all(rows.map(async (p) => ({
          ...p, signatureUrl: p.signature_path ? await evidenceService.signedUrl(p.signature_path).catch(() => null) : null,
        })));
        if (live) setProofs(withUrls);
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; };
  }, [noteId]);

  if (failed) return <p className="text-xs text-destructive">The proof of delivery could not be read just now.</p>;
  if (!proofs) return <p className="text-xs text-muted-foreground">Loading…</p>;
  if (!proofs.length) {
    return <p className="text-xs text-muted-foreground"><NoneYet>Nothing recorded. The driver adds it by scanning this note’s QR in Warehouse → Scan.</NoneYet></p>;
  }
  return (
    <ul className="space-y-3">
      {proofs.map((p) => (
        <li key={p.id} className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={deliveryFellShort(p.outcome) ? 'error' : 'success'}>{DELIVERY_OUTCOME_LABEL[p.outcome]}</Badge>
            <span className="text-xs text-muted-foreground">{formatDate(p.delivered_at, { withTime: true })}{p.recipient_name ? ` · ${p.recipient_name}` : ''}</span>
          </div>
          {p.notes && <p className="text-xs">{p.notes}</p>}
          {p.signatureUrl && <img src={p.signatureUrl} alt="Signature" className="h-16 rounded-sm border border-hairline bg-white" />}
          <EvidencePhotos subject="delivery_proof" subjectId={p.id} workspaceId={workspaceId} canAdd={canAdd} />
        </li>
      ))}
    </ul>
  );
};
