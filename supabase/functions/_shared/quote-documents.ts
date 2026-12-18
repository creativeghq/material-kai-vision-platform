/** A quote's documents (get_quote_documents) resolved to signed links and, for email, PDF bytes. */
import type { DbClient } from './supabase-client.ts';
import { ensureKbDocPdf } from './kb-doc-pdf.ts';
import { ensureWarrantyTermsPdf } from './warranty-certificate.ts';

export interface QuoteDocRow {
  source: 'default' | 'linked' | 'upload' | 'warranty';
  quote_document_id: string | null;
  kb_doc_id: string | null;
  title: string;
  storage_bucket: string | null;
  storage_object_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  client_visible: boolean;
  kb_slug: string | null;
  /** The KB page is open to anyone (published, public doc, public category). */
  kb_public: boolean;
  /** The brand's warranty program a line of this quote falls under. */
  warranty_program_id: string | null;
}

export interface ResolvedQuoteDoc {
  source: QuoteDocRow['source'];
  title: string;
  file_name: string;
  url: string | null;
  /** Why there is no file, when there is none — never rendered as if the document existed. */
  error: string | null;
  bucket: string | null;
  path: string | null;
  /** Slug of the public KB page, only when a customer can open it. */
  kb_slug: string | null;
}

export async function listQuoteDocuments(svc: DbClient, quoteId: string, opts: { clientOnly: boolean }): Promise<QuoteDocRow[]> {
  const { data, error } = await svc.rpc('get_quote_documents', { p_quote_id: quoteId });
  if (error) throw new Error(`get_quote_documents failed: ${error.message}`);
  const rows = (data ?? []) as QuoteDocRow[];
  return opts.clientOnly ? rows.filter((r) => r.client_visible) : rows;
}

async function quoteWorkspace(svc: DbClient, quoteId: string): Promise<string> {
  const { data, error } = await svc.from('quotes').select('workspace_id').eq('id', quoteId).maybeSingle();
  if (error || !data) throw new Error(error?.message ?? 'quote not found');
  return (data as { workspace_id: string }).workspace_id;
}

export async function resolveQuoteDocuments(
  svc: DbClient,
  quoteId: string,
  opts: { clientOnly: boolean; signSeconds: number },
): Promise<ResolvedQuoteDoc[]> {
  const rows = await listQuoteDocuments(svc, quoteId, opts);
  return Promise.all(rows.map(async (r): Promise<ResolvedQuoteDoc> => {
    const kbSlug = r.kb_public ? r.kb_slug : null;
    let bucket = r.storage_bucket, path = r.storage_object_path, fileName = r.file_name || r.title;
    try {
      if (r.kb_doc_id) {
        const pdf = await ensureKbDocPdf(svc, r.kb_doc_id);
        bucket = 'pdf-documents'; path = pdf.path; fileName = pdf.fileName;
      } else if (r.warranty_program_id) {
        const pdf = await ensureWarrantyTermsPdf(svc, await quoteWorkspace(svc, quoteId), r.warranty_program_id);
        bucket = 'pdf-documents'; path = pdf.path; fileName = pdf.fileName;
      }
      if (!bucket || !path) return { source: r.source, title: r.title, file_name: fileName, url: null, error: 'No file stored', bucket: null, path: null, kb_slug: kbSlug };
      const { data, error } = await svc.storage.from(bucket).createSignedUrl(path, opts.signSeconds, { download: fileName });
      if (error || !data?.signedUrl) throw new Error(error?.message || 'could not sign');
      return { source: r.source, title: r.title, file_name: fileName, url: data.signedUrl, error: null, bucket, path, kb_slug: kbSlug };
    } catch (e) {
      return { source: r.source, title: r.title, file_name: fileName, url: null, error: e instanceof Error ? e.message : String(e), bucket, path, kb_slug: kbSlug };
    }
  }));
}

export async function downloadQuoteDocument(svc: DbClient, doc: ResolvedQuoteDoc): Promise<Uint8Array | null> {
  if (!doc.bucket || !doc.path) return null;
  const { data, error } = await svc.storage.from(doc.bucket).download(doc.path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}
