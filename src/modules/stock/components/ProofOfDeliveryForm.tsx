import React, { useRef, useState } from 'react';
import { Camera, Loader2, PenLine, ArrowRight } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { downscaleToJpeg } from '@/utils/pdfSafeImage';
import { evidenceService, DELIVERY_OUTCOME_LABEL, outcomeNeedsPhoto, type DeliveryOutcome } from '../services/evidenceService';
import { SignaturePad } from './SignaturePad';

const OUTCOMES = Object.keys(DELIVERY_OUTCOME_LABEL) as DeliveryOutcome[];

export const ProofOfDeliveryForm: React.FC<{
  noteIds: string[];
  workspaceId: string;
  initialOutcome: DeliveryOutcome;
  onDone: () => void;
}> = ({ noteIds, workspaceId, initialOutcome, onDone }) => {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const tokens = useRef<Record<string, string>>({});
  const uploaded = useRef<{ photos: string[]; signature: string | null } | null>(null);
  const [outcome, setOutcome] = useState<DeliveryOutcome>(initialOutcome);
  const [recipient, setRecipient] = useState('');
  const [notes, setNotes] = useState('');
  const [signature, setSignature] = useState<Blob | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  const missingPhoto = outcomeNeedsPhoto(outcome) && files.length === 0;
  const empty = !recipient.trim() && !signature && files.length === 0;

  const save = async () => {
    setBusy(true);
    try {
      if (!uploaded.current) {
        const photos: string[] = [];
        for (const f of files) photos.push(await evidenceService.upload(workspaceId, (await downscaleToJpeg(f)).blob));
        uploaded.current = { photos, signature: signature ? await evidenceService.upload(workspaceId, signature) : null };
      }
      for (const noteId of noteIds) {
        tokens.current[noteId] ??= crypto.randomUUID();
        await evidenceService.recordNoteProof({
          noteId, outcome, recipientName: recipient.trim() || null, notes: notes.trim() || null,
          signaturePath: uploaded.current.signature, photoPaths: uploaded.current.photos, clientToken: tokens.current[noteId],
        });
      }
      toast({ title: 'Proof of delivery saved' });
      onDone();
    } catch (e) {
      toast({ title: 'Proof of delivery not saved', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };
  const changed = () => { uploaded.current = null; };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="pod-note-outcome" className="text-xs">Outcome</Label>
        <select
          id="pod-note-outcome" className="h-12 w-full rounded-sm border border-hairline bg-background px-2 text-base"
          value={outcome} onChange={(e) => setOutcome(e.target.value as DeliveryOutcome)}
        >
          {OUTCOMES.map((o) => <option key={o} value={o}>{DELIVERY_OUTCOME_LABEL[o]}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="pod-note-recipient" className="text-xs">Received By</Label>
        <Input id="pod-note-recipient" className="h-12 text-base" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
      </div>
      <div className="space-y-1">
        <span className="flex items-center gap-1 text-xs font-medium"><PenLine className="h-3 w-3" /> Signature</span>
        <SignaturePad onChange={(b) => { changed(); setSignature(b); }} />
      </div>
      <div className="space-y-1">
        <input
          ref={input} type="file" accept="image/*" multiple className="hidden" aria-label="Photo files"
          onChange={(e) => { changed(); const picked = [...(e.target.files ?? [])]; setFiles((f) => [...f, ...picked].slice(0, 12)); e.target.value = ''; }}
        />
        <Button type="button" variant="outline" className="h-12 w-full" onClick={() => input.current?.click()}>
          <Camera className="h-4 w-4" /> {files.length ? `${files.length} photo${files.length === 1 ? '' : 's'} · add more` : 'Take a photo'}
        </Button>
        {missingPhoto && <p className="text-xs text-destructive">A short or damaged delivery needs a photo.</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="pod-note-notes" className="text-xs">Notes (optional)</Label>
        <Input id="pod-note-notes" className="h-12 text-base" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" className="h-12" disabled={busy} onClick={onDone}><ArrowRight className="h-4 w-4" />Skip</Button>
        <Button type="button" className="h-12" disabled={busy || empty || missingPhoto} onClick={() => void save()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Save proof
        </Button>
      </div>
    </div>
  );
};
