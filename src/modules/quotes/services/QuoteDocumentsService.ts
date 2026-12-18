import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import { kbDocPdfUrl } from '@/services/kbDocPdf';
import { warrantyProgramsService } from '@/services/warrantyProgramsService';

export type QuoteDocument = Database['public']['Functions']['get_quote_documents']['Returns'][number] & {
  source: 'default' | 'linked' | 'upload' | 'warranty';
};

export interface LinkableKbDoc {
  id: string;
  title: string;
  category: string | null;
}

const BUCKET = 'pdf-documents';
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_DEFAULT_BYTES = 10 * 1024 * 1024;

function safeFileName(name: string): string {
  return name.normalize('NFKD').replace(/[^\w.\-]+/g, '-').replace(/-+/g, '-').slice(-120) || 'file';
}

export const QuoteDocumentsService = {
  async list(quoteId: string): Promise<QuoteDocument[]> {
    const { data, error } = await supabase.rpc('get_quote_documents', { p_quote_id: quoteId });
    if (error) throw new Error(error.message);
    return (data ?? []) as QuoteDocument[];
  },

  async linkableKbDocs(workspaceId: string): Promise<LinkableKbDoc[]> {
    const { data, error } = await supabase
      .from('kb_docs')
      .select('id, title, kb_categories(name)')
      .eq('workspace_id', workspaceId)
      .eq('status', 'published')
      .order('title')
      .limit(500);
    if (error) throw new Error(error.message);
    return (data ?? []).map((d) => ({
      id: d.id,
      title: d.title,
      category: (d.kb_categories as { name: string } | null)?.name ?? null,
    }));
  },

  async linkKbDoc(quoteId: string, workspaceId: string, doc: { id: string; title: string }): Promise<void> {
    const { error } = await supabase.from('quote_documents').insert({
      quote_id: quoteId, workspace_id: workspaceId, kb_doc_id: doc.id, title: doc.title,
    });
    if (error) throw new Error(error.code === '23505' ? 'That document is already on this quote.' : error.message);
  },

  async upload(quoteId: string, workspaceId: string, file: File): Promise<void> {
    if (file.size > MAX_UPLOAD_BYTES) throw new Error('Files up to 25 MB can be attached to a quote.');
    const path = `quote-documents/${workspaceId}/${quoteId}/${crypto.randomUUID()}-${safeFileName(file.name)}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (upErr) throw new Error(upErr.message);
    const { error } = await supabase.from('quote_documents').insert({
      quote_id: quoteId, workspace_id: workspaceId, title: file.name.replace(/\.[^.]+$/, '') || file.name,
      storage_bucket: BUCKET, storage_object_path: path, file_name: file.name,
      mime_type: file.type || null, size_bytes: file.size,
    });
    if (error) {
      await supabase.storage.from(BUCKET).remove([path]);
      throw new Error(error.message);
    }
  },

  async remove(doc: QuoteDocument): Promise<void> {
    if (!doc.quote_document_id) throw new Error('A document every quote carries is removed from the workspace defaults, not from one quote.');
    const { error } = await supabase.from('quote_documents').delete().eq('id', doc.quote_document_id);
    if (error) throw new Error(error.message);
    if (doc.storage_bucket && doc.storage_object_path) {
      await supabase.storage.from(doc.storage_bucket).remove([doc.storage_object_path]);
    }
  },

  async setClientVisible(doc: QuoteDocument, visible: boolean): Promise<void> {
    if (!doc.quote_document_id) return;
    const { error } = await supabase.from('quote_documents').update({ client_visible: visible }).eq('id', doc.quote_document_id);
    if (error) throw new Error(error.message);
  },

  async setWorkspaceDefault(workspaceId: string, kbDocId: string, on: boolean): Promise<void> {
    const { error } = on
      ? await supabase.from('quote_default_documents').insert({ workspace_id: workspaceId, kb_doc_id: kbDocId })
      : await supabase.from('quote_default_documents').delete().eq('workspace_id', workspaceId).eq('kb_doc_id', kbDocId);
    if (error && error.code !== '23505') throw new Error(error.message);
  },

  async uploadWorkspaceDefault(workspaceId: string, file: File): Promise<void> {
    if (file.size > MAX_DEFAULT_BYTES) throw new Error('A file every quote carries can be up to 10 MB, so it still fits in the email.');
    const path = `company-documents/${workspaceId}/${crypto.randomUUID()}-${safeFileName(file.name)}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (upErr) throw new Error(upErr.message);
    const { error } = await supabase.from('quote_default_documents').insert({
      workspace_id: workspaceId, title: file.name.replace(/\.[^.]+$/, '') || file.name,
      storage_bucket: BUCKET, storage_object_path: path, file_name: file.name,
      mime_type: file.type || null, size_bytes: file.size,
    });
    if (error) throw new Error(error.message);
  },

  async removeWorkspaceDefaultFile(workspaceId: string, storagePath: string): Promise<void> {
    const { error } = await supabase.from('quote_default_documents').delete()
      .eq('workspace_id', workspaceId).eq('storage_object_path', storagePath);
    if (error) throw new Error(error.message);
  },

  async openUrl(quoteId: string, workspaceId: string, doc: QuoteDocument, download = false): Promise<string> {
    if (doc.kb_doc_id) return kbDocPdfUrl(doc.kb_doc_id, download, quoteId);
    if (doc.warranty_program_id) return warrantyProgramsService.termsUrl(workspaceId, doc.warranty_program_id, download);
    if (!doc.storage_bucket || !doc.storage_object_path) throw new Error('No file is stored for this document.');
    const { data, error } = await supabase.storage
      .from(doc.storage_bucket)
      .createSignedUrl(doc.storage_object_path, 60 * 30, download ? { download: doc.file_name || true } : undefined);
    if (error || !data?.signedUrl) throw new Error(error?.message || 'Could not open the file.');
    return data.signedUrl;
  },
};
