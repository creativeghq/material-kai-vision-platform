/** Warranty certificates from a KB template: the terms that travel with a quote, and the certificate issued on a sale. */
import type { DbClient } from './supabase-client.ts';
import { HttpError } from './api-logger.ts';
import { renderWarrantyPdf } from './pdf/warranty.ts';
import { WARRANTY_BUCKET, safeFilename } from './warranty-files.ts';
import {
  coverWords, fillTemplate, greekDate, isSaleKey, templateFields, WarrantyFieldsMissing, type TemplateField,
} from './warranty-template.ts';

// Bump when the layout or the fill rules change: stored terms are reused while their fingerprint matches.
const RENDER_REVISION = '2026-12-18a';

export const PROGRAM_SELECT = 'id, workspace_id, name, brand, model_terms, kb_doc_id, guarantor_company_id, brand_company_id, cover_months, '
  + 'service_interval_months, service_title, logo_path, seller_logo_path, field_values, is_active, attach_to_quotes, created_at, updated_at';

export interface WarrantyProgram {
  id: string; workspace_id: string; name: string; brand: string; model_terms: string[];
  kb_doc_id: string; guarantor_company_id: string | null; brand_company_id: string | null; cover_months: number;
  service_interval_months: number | null; service_title: string | null;
  logo_path: string | null; seller_logo_path: string | null;
  field_values: Record<string, string>; is_active: boolean; attach_to_quotes: boolean;
}

interface Template { id: string; title: string; status: string; markdown: string; openValue: string; labels: Record<string, string> }
type Values = Record<string, string | null>;
type Row = Record<string, string | null>;

export async function loadProgram(svc: DbClient, workspaceId: string, programId: string): Promise<WarrantyProgram> {
  const { data, error } = await svc.from('warranty_programs').select(PROGRAM_SELECT)
    .eq('id', programId).eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new Error(`warranty_programs read failed: ${error.message}`);
  if (!data) throw new HttpError(404, 'not found');
  return data as unknown as WarrantyProgram;
}

async function loadTemplate(svc: DbClient, workspaceId: string, docId: string): Promise<Template> {
  const { data, error } = await svc.from('kb_docs')
    .select('id, title, status, content, content_markdown, metadata').eq('id', docId).eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new Error(`kb_docs read failed: ${error.message}`);
  if (!data) throw new HttpError(404, 'The warranty text is not in the knowledge base any more.');
  const d = data as { id: string; title: string; status: string; content: string | null; content_markdown: string | null; metadata: Record<string, unknown> | null };
  const meta = d.metadata ?? {};
  return {
    id: d.id, title: d.title, status: d.status, markdown: d.content_markdown || d.content || '',
    openValue: typeof meta.open_value === 'string' ? meta.open_value : '…',
    labels: (meta.field_labels ?? {}) as Record<string, string>,
  };
}

const join = (parts: Array<string | null | undefined>, sep: string) => parts.map((p) => (p ?? '').trim()).filter(Boolean).join(sep) || null;
const bareVat = (v: string | null | undefined) => (v ? v.replace(/^EL/i, '').trim() || null : null);
const bareUrl = (v: string | null | undefined) => (v ? v.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || null : null);
const streetNo = (v: string | null | undefined) => (v && v !== '0' ? v : null);
const addressOf = (r: Row) => join([join([r.street, streetNo(r.street_number)], ' '), join([r.postal_code, r.city], ' ')], ', ');

async function sellerValues(svc: DbClient, workspaceId: string): Promise<Values> {
  const { data, error } = await svc.from('finance_settings')
    .select('business_name, business_vat, business_tax_office, business_gemi, business_address, business_street_number, business_postal_code, business_city, business_phone, business_email, business_website, responsible_name')
    .eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new Error(`finance_settings read failed: ${error.message}`);
  const f = (data ?? {}) as Row;
  return {
    'seller.name': f.business_name, 'seller.vat': bareVat(f.business_vat), 'seller.tax_office': f.business_tax_office, 'seller.gemi': f.business_gemi,
    'seller.address': addressOf({ street: f.business_address, street_number: f.business_street_number, postal_code: f.business_postal_code, city: f.business_city }),
    'seller.city': f.business_city, 'seller.phone': f.business_phone, 'seller.email': f.business_email,
    'seller.website': bareUrl(f.business_website), 'seller.signatory': f.responsible_name,
  };
}

async function guarantorValues(svc: DbClient, program: WarrantyProgram): Promise<Values> {
  if (!program.guarantor_company_id) return {};
  const { data, error } = await svc.from('crm_companies')
    .select('name, commercial_title, vat_number, tax_office, gemi_number, street, street_number, postal_code, city, phone, email, website')
    .eq('id', program.guarantor_company_id).eq('workspace_id', program.workspace_id).maybeSingle();
  if (error) throw new Error(`crm_companies read failed: ${error.message}`);
  const c = (data ?? {}) as Row;
  return {
    'guarantor.name': c.name, 'guarantor.trade_name': c.commercial_title || c.name, 'guarantor.vat': bareVat(c.vat_number), 'guarantor.tax_office': c.tax_office,
    'guarantor.gemi': c.gemi_number, 'guarantor.phone': c.phone, 'guarantor.email': c.email, 'guarantor.website': bareUrl(c.website),
    'guarantor.address': addressOf(c),
  };
}

/** Our settings and the guarantor's CRM record, overridden by whatever the program states itself. */
async function baseValues(svc: DbClient, program: WarrantyProgram): Promise<Values> {
  const [seller, guarantor] = await Promise.all([sellerValues(svc, program.workspace_id), guarantorValues(svc, program)]);
  const own = Object.fromEntries(Object.entries(program.field_values ?? {}).filter(([k, v]) => !isSaleKey(k) && String(v ?? '').trim()));
  const merged: Values = { 'product.brand': program.brand, ...seller, ...guarantor, ...own };
  merged['seller.trade_name'] ??= merged['seller.name'];
  merged['guarantor.short_name'] ??= merged['guarantor.name'] ?? null;
  const cover = coverWords(program.cover_months);
  return { ...merged, 'cover.title': cover.title, 'cover.period': cover.period };
}

export interface ProgramField extends TemplateField { label: string; value: string; derived: string | null }

/** Every field the program may state, and what still stops a document from being made. */
export async function describeProgram(svc: DbClient, program: WarrantyProgram): Promise<{ fields: ProgramField[]; problem: string | null }> {
  const template = await loadTemplate(svc, program.workspace_id, program.kb_doc_id);
  const derived = await baseValues(svc, { ...program, field_values: {} });
  const fields = templateFields(template.markdown).filter((f) => !isSaleKey(f.key)).map((f) => ({
    ...f, label: template.labels[f.key] ?? f.key, value: program.field_values?.[f.key] ?? '', derived: derived[f.key] ?? f.fallback,
  }));
  const missing = fields.filter((f) => !f.optional && !f.value.trim() && !f.derived).map((f) => f.label);
  const problem = template.status !== 'published' ? `"${template.title}" is not published in the knowledge base.`
    : missing.length ? `Still missing: ${missing.join(', ')}.` : null;
  return { fields, problem };
}

async function logoBytes(svc: DbClient, path: string | null, bucket = WARRANTY_BUCKET): Promise<Uint8Array | null> {
  if (!path) return null;
  const { data, error } = await svc.storage.from(bucket).download(path);
  // A certificate without the logo it was given is a wrong document, so this is never quietly skipped.
  if (error || !data) throw new Error('The warranty logo could not be read.');
  return new Uint8Array(await data.arrayBuffer());
}

async function sellerLogo(svc: DbClient, program: WarrantyProgram): Promise<Uint8Array | null> {
  if (program.seller_logo_path) return logoBytes(svc, program.seller_logo_path);
  const { data } = await svc.from('finance_settings').select('business_logo_path').eq('workspace_id', program.workspace_id).maybeSingle();
  const path = (data as { business_logo_path: string | null } | null)?.business_logo_path ?? null;
  return /\.(png|jpe?g)$/i.test(path ?? '') ? logoBytes(svc, path, 'generation-images') : null;
}

/** The program's own logo, else the one on the brand's CRM record. */
async function brandLogo(svc: DbClient, program: WarrantyProgram): Promise<{ path: string; bucket: string } | null> {
  if (program.logo_path) return { path: program.logo_path, bucket: WARRANTY_BUCKET };
  if (!program.brand_company_id) return null;
  const { data, error } = await svc.from('crm_companies').select('logo_path')
    .eq('id', program.brand_company_id).eq('workspace_id', program.workspace_id).maybeSingle();
  if (error) throw new Error(`crm_companies read failed: ${error.message}`);
  const path = (data as { logo_path: string | null } | null)?.logo_path;
  return path ? { path, bucket: 'generation-images' } : null;
}

async function render(svc: DbClient, program: WarrantyProgram, markdown: string, values: Values): Promise<Uint8Array> {
  const [seller, brand] = await Promise.all([sellerLogo(svc, program), brandLogo(svc, program).then((l) => (l ? logoBytes(svc, l.path, l.bucket) : null))]);
  const name = values['seller.name'], trade = values['seller.trade_name'];
  const footer = [trade && trade !== name ? `${name} (${trade})` : name, values['guarantor.short_name']].filter(Boolean).join(' · ');
  const { bytes } = await renderWarrantyPdf({
    markdown, title: program.name, brandName: program.brand, sellerName: trade ?? '', footer, sellerLogo: seller, brandLogo: brand,
  });
  return bytes;
}

async function fingerprint(value: unknown): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))));
  return Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

function filled(template: Template, input: Parameters<typeof fillTemplate>[1]): string {
  try {
    return fillTemplate(template.markdown, input);
  } catch (e) {
    if (e instanceof WarrantyFieldsMissing) {
      throw new HttpError(400, `The warranty is missing: ${e.fields.map((f) => template.labels[f] ?? f).join(', ')}.`);
    }
    throw e;
  }
}

/** The program's terms with the sale left open — what a quote carries. Rendered once per change. */
export async function ensureWarrantyTermsPdf(svc: DbClient, workspaceId: string, programId: string): Promise<{ path: string; fileName: string }> {
  const program = await loadProgram(svc, workspaceId, programId);
  const template = await loadTemplate(svc, workspaceId, program.kb_doc_id);
  const values = await baseValues(svc, program);
  const markdown = filled(template, { mode: 'terms', values, coverMonths: program.cover_months, startsOn: null, openValue: template.openValue });
  const fp = await fingerprint({ r: RENDER_REVISION, markdown, logos: [(await brandLogo(svc, program))?.path ?? null, program.seller_logo_path], name: program.name, brand: program.brand });
  const folder = `company-documents/${workspaceId}/warranty-terms/${program.id}`;
  const path = `${folder}/${fp}.pdf`;
  const result = { path, fileName: `${program.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')}.pdf` };
  const { data: existing } = await svc.storage.from(WARRANTY_BUCKET).list(folder, { limit: 100 });
  if ((existing ?? []).some((o) => o.name === `${fp}.pdf`)) return result;
  const bytes = await render(svc, program, markdown, values);
  const { error } = await svc.storage.from(WARRANTY_BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`PDF upload failed: ${error.message}`);
  const stale = (existing ?? []).map((o) => `${folder}/${o.name}`).filter((p) => p !== path);
  if (stale.length) await svc.storage.from(WARRANTY_BUCKET).remove(stale);
  return result;
}

interface AssetRow {
  id: string; workspace_id: string; name: string; brand: string | null; model: string | null; serial_number: string | null;
  purchased_on: string | null; delivered_on: string | null; installed_on: string | null;
  customer_company_id: string | null; customer_contact_id: string | null; product: { sku: string | null } | null;
}

async function loadAsset(db: DbClient, workspaceId: string, assetId: string): Promise<AssetRow> {
  const { data, error } = await db.from('customer_assets')
    .select('id, workspace_id, name, brand, model, serial_number, purchased_on, delivered_on, installed_on, customer_company_id, customer_contact_id, product:products(sku)')
    .eq('id', assetId).eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new HttpError(400, error.message);
  if (!data) throw new HttpError(404, 'not found');
  return data as unknown as AssetRow;
}

async function customerValues(svc: DbClient, asset: AssetRow): Promise<Values> {
  const { data, error } = await svc.from(asset.customer_company_id ? 'crm_companies' : 'crm_contacts')
    .select('name, vat_number, billing_name, billing_vat, street, street_number, postal_code, city')
    .eq('id', (asset.customer_company_id ?? asset.customer_contact_id) as string).eq('workspace_id', asset.workspace_id).maybeSingle();
  if (error) throw new Error(`customer read failed: ${error.message}`);
  const c = (data ?? {}) as Row;
  return { 'customer.name': c.billing_name || c.name, 'customer.vat': bareVat(c.billing_vat || c.vat_number), 'customer.address': addressOf(c) };
}

export interface CertificateDraft {
  asset_id: string; unit: string; program_id: string | null; purchased_on: string | null; serial_number: string | null;
  customer_name: string | null; customer_vat: string | null; customer_address: string | null;
}

/** Everything the operator checks before a certificate is made. `db` is the caller's own client. */
export async function prepareCertificate(db: DbClient, svc: DbClient, workspaceId: string, assetId: string): Promise<CertificateDraft> {
  const asset = await loadAsset(db, workspaceId, assetId);
  const [{ data: match, error }, customer] = await Promise.all([
    svc.rpc('match_warranty_program', { p_workspace_id: workspaceId, p_text: join([asset.name, asset.brand, asset.model], ' ') }),
    customerValues(svc, asset),
  ]);
  if (error) throw new Error(`match_warranty_program failed: ${error.message}`);
  return {
    asset_id: asset.id, unit: asset.name, program_id: (match as string | null) ?? null,
    purchased_on: asset.purchased_on ?? asset.delivered_on ?? asset.installed_on, serial_number: asset.serial_number,
    customer_name: customer['customer.name'], customer_vat: customer['customer.vat'], customer_address: customer['customer.address'],
  };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Makes the PDF, then records it, the cover it states and the yearly check in one transaction. */
export async function issueCertificate(db: DbClient, svc: DbClient, input: {
  workspaceId: string; userId: string; assetId: string; programId: string; purchasedOn: string; issuedOn: string;
  serialNumber: string | null; customerAddress: string | null;
}): Promise<{ warranty_id: string; starts_on: string; ends_on: string; path: string; file_name: string }> {
  if (!ISO.test(input.purchasedOn) || !ISO.test(input.issuedOn)) throw new HttpError(400, 'The purchase date and the issue date are required.');
  const asset = await loadAsset(db, input.workspaceId, input.assetId);
  const program = await loadProgram(svc, input.workspaceId, input.programId);
  if (!program.is_active) throw new HttpError(400, 'This warranty program is not active.');
  const template = await loadTemplate(svc, input.workspaceId, program.kb_doc_id);
  if (template.status !== 'published') throw new HttpError(400, `"${template.title}" is not published in the knowledge base.`);

  const { data: endsOn, error: endErr } = await svc.rpc('warranty_end_date', { p_start: input.purchasedOn, p_months: program.cover_months });
  if (endErr || !endsOn) throw new Error(endErr?.message ?? 'The end date could not be worked out.');
  const [base, customer] = await Promise.all([baseValues(svc, program), customerValues(svc, asset)]);
  const values: Values = {
    'product.title': asset.name, 'product.description': asset.name, 'product.code': asset.product?.sku ?? null,
    ...base, ...customer,
    'customer.address': input.customerAddress ?? customer['customer.address'],
    'product.serial': input.serialNumber ?? asset.serial_number,
    'dates.issue': greekDate(input.issuedOn), 'dates.purchase': greekDate(input.purchasedOn), 'dates.end': greekDate(String(endsOn)),
  };
  const markdown = filled(template, { mode: 'certificate', values, coverMonths: program.cover_months, startsOn: input.purchasedOn, openValue: '' });
  const bytes = await render(svc, program, markdown, values);
  const fileName = safeFilename(`warranty-${program.brand}-${input.purchasedOn}.pdf`);
  const path = `warranties/${input.workspaceId}/${asset.id}/${crypto.randomUUID()}-${fileName}`;
  const { error: upErr } = await svc.storage.from(WARRANTY_BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (upErr) throw new Error(`PDF upload failed: ${upErr.message}`);

  const { data, error } = await svc.rpc('record_warranty_certificate', {
    p_asset_id: asset.id, p_program_id: program.id, p_purchased_on: input.purchasedOn, p_issued_on: input.issuedOn,
    p_serial_number: input.serialNumber, p_document_path: path, p_created_by: input.userId,
  });
  if (error) {
    await svc.storage.from(WARRANTY_BUCKET).remove([path]);
    throw new HttpError(400, error.message);
  }
  const row = data as { warranty_id: string; starts_on: string; ends_on: string; previous_path: string | null };
  if (row.previous_path?.startsWith(`warranties/${input.workspaceId}/`)) await svc.storage.from(WARRANTY_BUCKET).remove([row.previous_path]);
  return { warranty_id: row.warranty_id, starts_on: row.starts_on, ends_on: row.ends_on, path, file_name: fileName };
}
