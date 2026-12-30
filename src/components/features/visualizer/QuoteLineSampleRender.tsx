import React, { useState } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { quotesService, type QuoteSampleRender } from '@/modules/quotes/services/QuotesService';
import { getErrorMessage } from '@/utils/errorText';

/** The line's sample render, printed on its own page of the quote PDF; the operator can open or drop it. */
export const QuoteLineSampleRender: React.FC<{ itemId: string; render: QuoteSampleRender }> = ({ itemId, render }) => {
  const { toast } = useToast();
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (gone) return null;
  const url = supabase.storage.from('generation-images').getPublicUrl(render.path).data.publicUrl;
  const remove = async () => {
    setBusy(true);
    try {
      await quotesService.setSampleRender(itemId, null);
      setGone(true);
      toast({ title: 'Sample render removed', description: 'The quote PDF no longer prints it once regenerated.' });
    } catch (e) {
      toast({ title: 'The sample render could not be removed', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="mt-0.5 inline-flex items-center gap-1 text-xs">
      <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-primary hover:underline">
        <ImageIcon className="h-3 w-3" />Sample render (in the PDF)
      </a>
      <button
        type="button" aria-label="Remove the sample render" disabled={busy}
        onClick={(e) => { e.stopPropagation(); void remove(); }}
        className="rounded-sm p-0.5 text-muted-foreground hover:bg-surface-sunken hover:text-foreground disabled:opacity-40"
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
};
