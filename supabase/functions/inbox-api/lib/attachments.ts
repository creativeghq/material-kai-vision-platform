import type { DbClient } from '../../_shared/supabase-client.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { publicAppUrl } from '../../_shared/zernio.ts';
import { cardPriceLine, INBOX_CARD_MAX, type InboxCard, type InboxCardKind } from '../../_shared/inbox-cards.ts';
import { isInboxCardKind } from '../../_shared/inboxCardKinds.generated.ts';
import { safeImageSrc } from '../../_shared/safeUrl.generated.ts';
import { imageFromMetadata } from '../../_shared/product-media.ts';
import { grossFromNet } from '../../_shared/money.ts';
import { threadCustomerParty } from '../../_shared/inbox-customer-party.ts';
import { defaultVatPercent, resolveLinePrice } from '../../_shared/order-intake/price.ts';
import { vatPctForCat } from '../../_shared/vatVocabulary.generated.ts';
import { ATTACHMENT_BUCKET, LEGACY_ATTACHMENT_BUCKET, type Attachment } from './config.ts';

/** A customer cannot sign a private-bucket object themselves, so the server hands them a URL. */
export async function signAttachmentsForCustomer(db: DbClient, messages: Array<Record<string, unknown>>): Promise<void> {
  await Promise.all(messages.map(async (m) => {
    if (!Array.isArray(m.attachments)) return;
    m.attachments = await Promise.all((m.attachments as Array<Record<string, unknown>>).map(async (a) => {
      const bucket = typeof a?.storage_bucket === 'string' ? a.storage_bucket : '';
      const path = typeof a?.storage_object_path === 'string' ? a.storage_object_path : '';
      if (!bucket || !path) return a;
      const { data } = await db.storage.from(bucket).createSignedUrl(path, 3600);
      return data?.signedUrl ? { ...a, url: data.signedUrl } : a;
    }));
  }));
}

/** Upload a base64 attachment to the private inbox prefix; returns the stored reference. */
async function uploadAttachment(
  db: DbClient,
  threadId: string,
  att: { filename?: string; content_type?: string; data_base64?: string } & Partial<Attachment>,
): Promise<Attachment> {
  /** An already-stored reference must be one of THIS thread's own files (#359 CM-7). */
  if (att.storage_object_path) {
    const bucket = att.storage_bucket || ATTACHMENT_BUCKET;
    const path = String(att.storage_object_path);
    if ((bucket !== ATTACHMENT_BUCKET && bucket !== LEGACY_ATTACHMENT_BUCKET) || !path.startsWith(`inbox/${threadId}/`)) {
      throw new HttpError(400, 'An attachment reference must be a file already stored on this conversation. Upload the file instead.');
    }
    return {
      storage_bucket: bucket,
      storage_object_path: path,
      name: att.name || att.filename,
      content_type: att.content_type,
      size: att.size,
    };
  }
  if (!att.data_base64) throw new HttpError(400, 'attachment requires storage_object_path or data_base64');
  const bin = atob(att.data_base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const safeName = (att.filename || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `inbox/${threadId}/${crypto.randomUUID()}-${safeName}`;
  const { error } = await db.storage
    .from(ATTACHMENT_BUCKET)
    .upload(path, bytes, { contentType: att.content_type || 'application/octet-stream', upsert: false });
  if (error) throw new HttpError(500, `Attachment upload failed: ${error.message}`);
  return {
    storage_bucket: ATTACHMENT_BUCKET,
    storage_object_path: path,
    name: att.filename,
    content_type: att.content_type,
    size: bytes.byteLength,
  };
}

export async function normalizeAttachments(
  db: DbClient,
  threadId: string,
  raw: unknown,
): Promise<Attachment[]> {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return Promise.all(raw.map((a) => uploadAttachment(db, threadId, a as never)));
}

const MAX_ATTACHMENTS = 10;

/** ~20 MB of files once base64-encoded; the composer enforces the same ceiling. */
const MAX_ATTACHMENT_BASE64 = 28 * 1024 * 1024;

/** A social reply relays text only, so a file on one would be stored and never delivered. */
export function assertAttachmentsAllowed(thread: Record<string, unknown>, messageType: string, raw: unknown): void {
  if (!Array.isArray(raw) || raw.length === 0) return;
  if (raw.length > MAX_ATTACHMENTS) throw new HttpError(400, `Up to ${MAX_ATTACHMENTS} files per message.`);
  if (thread.channel === 'social' && messageType !== 'note') {
    throw new HttpError(400, 'A social reply carries text only. Attach files to a private note instead.');
  }
  const size = raw.reduce((n: number, a) => n + String((a as { data_base64?: unknown })?.data_base64 ?? '').length, 0);
  if (size > MAX_ATTACHMENT_BASE64) throw new HttpError(413, 'Attachments exceed 20 MB for one message.');
}

/** The client's picks (a kind and a product id each) → cards the customer can be shown. */
export async function resolveInboxCards(
  db: DbClient,
  thread: Record<string, unknown>,
  raw: unknown,
): Promise<InboxCard[]> {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const ids: string[] = [];
  for (const r of raw) {
    const pick = (r || {}) as { product_id?: unknown; kind?: unknown };
    const id = String(pick.product_id ?? '');
    // The kind is checked against the mirrored vocabulary; the product's own item_type wins below.
    if (!isInboxCardKind(pick.kind) || !/^[0-9a-f-]{36}$/i.test(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= INBOX_CARD_MAX) break;
  }
  if (!ids.length) return [];

  const workspaceId = String(thread.workspace_id);
  const [{ data: rows }, party, { data: ws }, { data: store }, { data: pub }, wsVat] = await Promise.all([
    db.from('products')
      .select('id, name, description, sku, metadata, item_type, profile_user_id, mydata_vat_category')
      .eq('workspace_id', workspaceId).in('id', ids),
    threadCustomerParty(db, String(thread.id)),
    db.from('workspaces').select('slug').eq('id', workspaceId).maybeSingle(),
    db.from('workspace_storefront').select('enabled').eq('workspace_id', workspaceId).maybeSingle(),
    // The base price row only (`variant_key IS NULL`): a variant row is a different price.
    db.from('product_prices').select('product_id, unit, list_price')
      .eq('workspace_id', workspaceId).eq('storefront_published', true).is('variant_key', null)
      .not('list_price', 'is', null).in('product_id', ids),
    defaultVatPercent(db, workspaceId),
  ]);
  type ProductRow = {
    id: string; name: string; description: string | null; sku: string | null;
    metadata: unknown; item_type: string | null; profile_user_id: string | null;
    mydata_vat_category: number | null;
  };
  const byId = new Map(((rows || []) as ProductRow[]).map((r) => [r.id, r]));
  const published = new Map(
    ((pub || []) as Array<{ product_id: string; unit: string | null; list_price: number }>).map((r) => [r.product_id, r]),
  );
  const slug = (ws as { slug?: string | null } | null)?.slug || null;
  const storeOpen = !!(store as { enabled?: boolean } | null)?.enabled && !!slug;
  // Same default the storefront applies when the workspace has not set a rate.
  const workspaceVatPct = wsVat ?? 24;
  const base = publicAppUrl();

  // A listed service links to its seller's profile only if that profile is public.
  const profileIds = [...new Set(
    [...byId.values()].filter((p) => p.item_type === 'service' && p.profile_user_id).map((p) => String(p.profile_user_id)),
  )];
  const publicProfiles = new Set<string>();
  if (profileIds.length) {
    const { data: profs } = await db.from('user_profiles').select('user_id').in('user_id', profileIds).eq('is_public', true);
    for (const pr of (profs || []) as Array<{ user_id: string }>) publicProfiles.add(pr.user_id);
  }

  // Ten independent price resolutions: one wave, not ten round trips.
  const present = ids.map((id) => byId.get(id)).filter((p): p is ProductRow => !!p);
  const prices = await Promise.all(present.map((p) => resolveLinePrice(db, {
    workspaceId, productId: p.id, companyId: party.companyId, contactId: party.contactId,
  })));

  return present.map((p, i) => {
    const kind: InboxCardKind = p.item_type === 'service' ? 'service' : 'product';
    const price = prices[i];
    const net = price.unpriced ? null : price.unit_price;
    const vatPct = p.mydata_vat_category != null ? vatPctForCat(p.mydata_vat_category) ?? workspaceVatPct : workspaceVatPct;
    const shown = net == null ? null : party.isBusiness ? net : grossFromNet(net, vatPct);
    const pubRow = published.get(p.id);
    // The storefront shows and charges list price (gross at the workspace rate); link there only
    // when that is the number on the card.
    const storeShows = pubRow ? grossFromNet(pubRow.list_price, workspaceVatPct) : null;
    const storeAgrees = pubRow != null && shown != null && !party.isBusiness && storeShows === shown;
    const url = storeOpen && storeAgrees
      ? `${base}/store/${encodeURIComponent(slug!)}?product=${p.id}`
      : kind === 'service' && p.profile_user_id && publicProfiles.has(String(p.profile_user_id))
        ? `${base}/u/${p.profile_user_id}`
        : null;
    const card: Omit<InboxCard, 'price_line'> = {
      kind,
      product_id: p.id,
      name: p.name,
      description: p.description ? String(p.description).slice(0, 400) : null,
      sku: p.sku ? String(p.sku) : null,
      image_url: safeImageSrc(imageFromMetadata(p.metadata)),
      price: shown,
      currency: price.currency || 'EUR',
      unit: price.measurement_unit_code || pubRow?.unit || null,
      price_basis: net == null ? null : party.isBusiness ? 'net' : 'gross',
      url,
    };
    return { ...card, price_line: cardPriceLine(card) };
  });
}

export const ATTACHMENT_READ_LIMIT = 10 * 1024 * 1024;
