/** A KB doc rendered to PDF through the workspace's branded template. The KB row is the only copy of the text. */
import type { DbClient } from './supabase-client.ts';
import { fetchBrandingConfig, fetchTemplateImage } from './pdf/branding.ts';
import { renderBrandedDocument, type BrandedDoc } from './pdf/document.ts';

const BUCKET = 'pdf-documents';
// Bump when the prose layout changes: a stored PDF is reused while its fingerprint matches.
const RENDER_REVISION = '2026-12-01d';

export interface KbDocPdf {
  docId: string;
  title: string;
  fileName: string;
  path: string;
}

export class KbDocNotFound extends Error {}

export function kbDocPdfFileName(title: string): string {
  const base = String(title || 'document').normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${base || 'document'}.pdf`;
}

async function fingerprint(value: unknown): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))));
  return Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function download(svc: DbClient, bucket: string, path: string | null | undefined): Promise<Uint8Array | null> {
  if (!path) return null;
  const { data, error } = await svc.storage.from(bucket).download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/** Returns the stored PDF for the doc's current text + template, rendering it only when either changed. */
export async function ensureKbDocPdf(svc: DbClient, docId: string): Promise<KbDocPdf> {
  const { data: doc, error } = await svc
    .from('kb_docs')
    .select('id, workspace_id, title, content_markdown, content')
    .eq('id', docId)
    .maybeSingle();
  if (error) throw new Error(`kb_docs read failed: ${error.message}`);
  if (!doc) throw new KbDocNotFound(docId);

  const branding = await fetchBrandingConfig(svc, doc.workspace_id);
  const { data: fs } = await svc.from('finance_settings').select('business_logo_path').eq('workspace_id', doc.workspace_id).maybeSingle();
  const logoPath: string | null = (fs as { business_logo_path?: string | null } | null)?.business_logo_path ?? null;

  const text = String(doc.content_markdown || doc.content || '');
  // Every document opens with its title; a KB body that starts at its first section gets the doc title as H1.
  const body = /^\s*#\s/.test(text) ? text : `# ${doc.title}\n\n${text}`;
  const branded: BrandedDoc = {
    doc_label: doc.title,
    currency: 'EUR',
    layout: 'prose',
    body_markdown: body,
    company: {
      name: branding.company_name, address: branding.company_address, phone: branding.company_phone,
      email: branding.company_email, vat: branding.company_vat,
    },
    sections: [],
    cover_optional: true,
    page_width: branding.cover_width ?? null,
    page_height: branding.cover_height ?? null,
  };

  const fileName = kbDocPdfFileName(doc.title);
  const fp = await fingerprint({
    r: RENDER_REVISION, branded,
    assets: [branding.cover_image_path, branding.intro_page_path, branding.content_page_path, branding.backcover_image_path, logoPath],
  });
  const folder = `kb-doc-output/${doc.id}`;
  const path = `${folder}/${fp}.pdf`;
  const result: KbDocPdf = { docId: doc.id, title: doc.title, fileName, path };

  const { data: existing } = await svc.storage.from(BUCKET).list(folder, { limit: 100 });
  if ((existing ?? []).some((o) => o.name === `${fp}.pdf`)) return result;

  const [coverBytes, introBytes, contentBgBytes, backCoverBytes, logoBytes] = await Promise.all([
    fetchTemplateImage(svc, branding.cover_image_path),
    fetchTemplateImage(svc, branding.intro_page_path),
    fetchTemplateImage(svc, branding.content_page_path),
    fetchTemplateImage(svc, branding.backcover_image_path),
    download(svc, 'generation-images', logoPath),
  ]);
  const { pdfBytes } = await renderBrandedDocument(branded, { coverBytes, introBytes, contentBgBytes, backCoverBytes, logoBytes });

  const { error: upErr } = await svc.storage.from(BUCKET).upload(path, pdfBytes, { contentType: 'application/pdf', upsert: false });
  if (upErr && !/exists|duplicate/i.test(upErr.message)) throw new Error(`PDF upload failed: ${upErr.message}`);

  const stale = (existing ?? []).map((o) => `${folder}/${o.name}`).filter((p) => p !== path);
  if (stale.length) await svc.storage.from(BUCKET).remove(stale);
  return result;
}

/** PDF bytes for attaching to an email. */
export async function kbDocPdfBytes(svc: DbClient, pdf: KbDocPdf): Promise<Uint8Array | null> {
  return download(svc, BUCKET, pdf.path);
}
