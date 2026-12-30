import React, { useState } from 'react';
import { FileDown, Loader2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { kbDocPdfUrl } from '@/services/kbDocPdf';
import { getErrorMessage } from '@/utils/errorText';

/** Downloads the doc as a PDF in the workspace template. Icon-only unless `label` is given. */
export const KbDocPdfButton: React.FC<{ docId: string; label?: string; variant?: 'ghost' | 'outline' }> = ({ docId, label, variant = 'ghost' }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      window.open(await kbDocPdfUrl(docId, true), '_blank', 'noopener');
    } catch (e) {
      toast({ title: 'Could not create the PDF', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant={variant} size="sm" title="Download PDF" disabled={busy} onClick={go} className={label ? 'gap-2' : undefined}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
      {label}
    </Button>
  );
};
