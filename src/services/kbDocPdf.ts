import { supabase } from '@/integrations/supabase/client';

/** Signed link to a KB doc rendered through the workspace PDF template (kb-doc-pdf). */
export async function kbDocPdfUrl(kbDocId: string, download = false, quoteId?: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('kb-doc-pdf', { body: { doc_id: kbDocId, download, ...(quoteId ? { quote_id: quoteId } : {}) } });
  if (error || !data?.url) throw new Error((data as { error?: string } | null)?.error || error?.message || 'Could not render the PDF.');
  return data.url as string;
}
