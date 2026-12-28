import React, { useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { inboundService, type InboundIngestResult } from '@/modules/finance/services/inboundService';

export function describeIngest(r: InboundIngestResult): { title: string; description?: string } {
  switch (r.outcome) {
    case 'matched_existing':
      return {
        title: 'Matched to a document you already have',
        description: r.lines_written
          ? 'Same supplier, date and net total as a myDATA document; the PDF is attached and its lines were added.'
          : 'Same supplier, date and net total as a myDATA document; the PDF is attached to it rather than filed twice.',
      };
    case 'already_ingested':
      return { title: 'Already in Expenses', description: 'This attachment was filed before.' };
    case 'unreadable':
      return { title: 'Nothing was filed', description: 'The totals on that document could not be read.' };
    case 'created':
      return {
        title: 'Filed for confirmation',
        description: r.lines_written
          ? 'Read from the file, with its lines. Check it and press Confirm document — it is never booked on its own.'
          : 'Read from the file. Check it and press Confirm document — the lines did not foot, so add them by hand.',
      };
    default:
      return { title: 'Supplier document attached' };
  }
}

/** Render `input` once; `pick` opens the file chooser from any button or menu entry. */
export function useSupplierInvoiceUpload(workspaceId: string | null | undefined, onDone: () => void) {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      toast(describeIngest(await inboundService.ingestSupplierDocument({ workspaceId, file })));
      onDone();
    } catch (err) {
      toast({ title: 'Could not read the document', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return {
    busy,
    pick: () => input.current?.click(),
    input: (
      <input
        ref={input}
        type="file"
        aria-label="Upload supplier invoice"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }}
      />
    ),
  };
}
