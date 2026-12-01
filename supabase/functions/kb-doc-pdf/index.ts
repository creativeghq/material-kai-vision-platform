/** kb-doc-pdf — a KB doc as a PDF in the workspace's branded template. Access is whatever RLS lets the caller read. */
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { authenticate, authFailureStatus } from '../_shared/auth.ts';
import { ensureKbDocPdf } from '../_shared/kb-doc-pdf.ts';
import { serviceClient } from '../_shared/supabase-client.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

Deno.serve(withApiLogging('kb-doc-pdf', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const auth = await authenticate(req, { allowAnon: true });
  if (!auth.success) return json({ error: auth.error || 'Unauthorized' }, authFailureStatus(auth));

  const body = await req.json().catch(() => ({}));
  const docId = String(body?.doc_id ?? '').trim();
  if (!UUID.test(docId)) return json({ error: 'doc_id is required' }, 400);

  // Visibility is decided by the caller's own read: a member sees workspace docs, anyone sees a published public doc.
  const reader = auth.level === 'secret' ? auth.supabase : auth.supabaseAsUser;
  if (!reader) return json({ error: 'not found' }, 404);
  const { data: visible } = await reader.from('kb_docs').select('id').eq('id', docId).maybeSingle();
  // A doc carried by a quote the caller can see is readable through that quote.
  const quoteId = String(body?.quote_id ?? '').trim();
  let viaQuote = false;
  if (!visible && UUID.test(quoteId)) {
    const { data: onQuote } = await reader.rpc('get_quote_documents', { p_quote_id: quoteId });
    viaQuote = ((onQuote ?? []) as Array<{ kb_doc_id: string | null; client_visible: boolean }>)
      .some((d) => d.kb_doc_id === docId);
  }
  if (!visible && !viaQuote) return json({ error: 'not found' }, 404);

  // `auth.supabase` is the anon client for an anonymous caller; rendering reads the template and writes the PDF.
  const svc = serviceClient();
  const pdf = await ensureKbDocPdf(svc, docId);
  const { data: signed, error } = await svc.storage
    .from('pdf-documents')
    .createSignedUrl(pdf.path, 60 * 60, body?.download === true ? { download: pdf.fileName } : undefined);
  if (error || !signed?.signedUrl) return json({ error: 'Could not sign the PDF link' }, 500);

  return json({ url: signed.signedUrl, file_name: pdf.fileName, title: pdf.title });
}));
