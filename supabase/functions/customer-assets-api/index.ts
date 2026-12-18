// customer-assets-api — the installed base (#343): a customer's equipment, its warranties,
// and its recurring service plans.

import { createClient } from '@supabase/supabase-js';
import type { DbClient } from '../_shared/supabase-client.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, getUserId, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';

// Lazy getters — the bootstrap populates env at handler entry, so a module-load capture
// would read undefined.
const supabaseUrl = () => Deno.env.get('SUPABASE_URL') || '';
const serviceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const anonKey = () => Deno.env.get('SUPABASE_ANON_KEY') || '';

/** Invariant 8: build an allowlisted payload; never spread the request body into a write. */
function pick(body: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (body[k] !== undefined) out[k] = body[k];
  return out;
}

const ASSET_WRITABLE = [
  'name', 'brand', 'model', 'serial_number', 'quantity', 'status', 'purchased_on',
  'installed_on', 'location_note', 'notes', 'project_id', 'room_id', 'supplier_company_id',
] as const;

/** `document_bucket` / `document_path` are DELIBERATELY ABSENT (#364 EX-2). */
const WARRANTY_WRITABLE = [
  'kind', 'provider_company_id', 'provider_name', 'policy_number', 'starts_on', 'ends_on',
  'coverage_notes', 'remind_days_before',
] as const;

const PLAN_WRITABLE = [
  'title', 'instructions', 'interval_months', 'interval_days', 'lead_days',
  'assignee_user_id', 'notify_internal', 'notify_customer', 'is_active',
] as const;

const DEFAULT_WRITABLE = [
  'product_id', 'product_category', 'title', 'instructions', 'interval_months',
  'interval_days', 'lead_days', 'notify_internal', 'notify_customer', 'position', 'is_active',
] as const;

/**
 * Warranty certificates live in the PRIVATE `pdf-documents` bucket under a `warranties/`
 * top-level folder — feature identity lives in the folder, not the bucket (storage doc).
 * Writes are service-role and go through this function, so ownership is proven here rather
 * than by widening client-side storage policies. Registered in
 * `build_storage_reference_set()`, without which storage-orphan-cleanup-cron reaps them.
 */
const WARRANTY_BUCKET = 'pdf-documents';
/** Certificates are scans. Anything else is a mis-upload, not a feature request. */
const WARRANTY_MIME = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const WARRANTY_MAX_BYTES = 5 * 1024 * 1024;
const CLAIM_PHOTO_MIME = ['image/png', 'image/jpeg', 'image/webp'];
const CLAIM_PHOTO_KINDS = ['failure', 'installation', 'receipt', 'resolution'];
const CLAIM_READERS = ['crm.view', 'workspace.manage', 'warehouse.manage'] as const;
const SIGNED_URL_TTL_SECONDS = 300;

/** Keep a user-supplied filename from escaping its folder or carrying surprises. */
function safeFilename(name: string): string {
  const base = (name.split(/[\\/]/).pop() || 'document').trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(-80);
  return cleaned || 'document';
}

function fileBytes(body: Record<string, unknown>): Uint8Array {
  const b64 = String(body.data_base64 ?? '');
  if (!b64) throw new HttpError(400, 'data_base64 is required');
  let bytes: Uint8Array;
  try {
    const bin = atob(b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64);
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    throw new HttpError(400, 'data_base64 is not valid base64');
  }
  if (bytes.byteLength === 0) throw new HttpError(400, 'the file is empty');
  if (bytes.byteLength > WARRANTY_MAX_BYTES) throw new HttpError(400, 'the file is larger than 5 MB');
  return bytes;
}

interface ClaimPhotoRow { id: string; claim_id: string; kind: string; caption: string | null; storage_bucket: string; storage_object_path: string }

/** A stored path is untrusted input: only an object under this claim's own folder is signed or removed. */
function claimPhotoPath(row: ClaimPhotoRow, workspaceId: string): string | null {
  const p = row.storage_object_path;
  return row.storage_bucket === WARRANTY_BUCKET && !p.includes('..')
    && p.startsWith(`warranties/${workspaceId}/claims/${row.claim_id}/`) ? p : null;
}

/** The path `warranty.upload_document` writes, and the only shape the reads below will act on. */
function warrantyObjectPath(workspaceId: string, assetId: string, warrantyId: string, filename: string): string {
  return `warranties/${workspaceId}/${assetId}/${warrantyId}-${safeFilename(filename)}`;
}

/**
 * Resolve a stored warranty document to a (bucket, path) the SERVICE ROLE may act on — or null.
 *
 * Belt to `WARRANTY_WRITABLE`'s braces (#364 EX-2). The columns are no longer client-writable,
 * but rows written before this fix still carry whatever was set then, and a stored value is
 * untrusted input the moment it is handed to a privileged client. So the bucket must be OUR
 * bucket and the path must sit under this workspace's own warranties prefix; anything else is
 * treated as "no document" rather than signed or deleted.
 */
function warrantyObjectRef(
  row: { document_bucket: string | null; document_path: string | null },
  workspaceId: string,
): { bucket: string; path: string } | null {
  const path = row.document_path;
  if (!path) return null;
  if (row.document_bucket && row.document_bucket !== WARRANTY_BUCKET) return null;
  if (path.includes('..')) return null;
  if (!path.startsWith(`warranties/${workspaceId}/`)) return null;
  return { bucket: WARRANTY_BUCKET, path };
}

const ASSET_SELECT =
  'id, workspace_id, customer_company_id, customer_contact_id, project_id, room_id, product_id, ' +
  'name, brand, model, serial_number, quantity, status, purchased_on, delivered_on, installed_on, ' +
  'location_note, notes, source_order_id, source_order_item_id, supplier_company_id, ' +
  'created_at, updated_at, ' +
  // The order this unit came off, embedded rather than left as a bare id. The column was written
  // by the delivery trigger from day one and never read by anything, so a unit we sold was
  // indistinguishable on screen from one the customer already owned. The FK is named explicitly
  // because `customer_assets` points at `orders` only once today — and an unqualified embed turns
  // ambiguous the moment a second one is added.
  'source_order:orders!customer_assets_source_order_id_fkey(id, order_number, order_type)';

/**
 * Map a Postgres error from one of the RPCs onto an HTTP status. P0002 (the id was not in this
 * workspace) and 42501 (not a member) both become 404, never 403 — a 403 confirms the id exists
 * and hands an outsider an enumeration oracle (invariant 1).
 */
function rpcError(err: { code?: string; message?: string }): never {
  if (err.code === 'P0002' || err.code === '42501') throw new HttpError(404, 'not found');
  if (err.code === '22023') throw new HttpError(400, err.message || 'invalid request');
  throw new HttpError(400, err.message || 'request failed');
}

/** Every id an update can point a row at must live in the row's own workspace — what `register_customer_asset` checks. */
async function assertRefsInWorkspace(
  db: DbClient,
  workspaceId: string,
  patch: Record<string, unknown>,
  currentProjectId: string | null = null,
): Promise<void> {
  const id = (k: string) => (patch[k] == null || patch[k] === '' ? null : String(patch[k]));
  const exists = async (table: string, rowId: string) => {
    const { data, error } = await db.from(table).select('id')
      .eq('id', rowId).eq('workspace_id', workspaceId).maybeSingle();
    if (error) throw new HttpError(400, error.message);
    return !!data;
  };
  for (const [key, table, label] of [
    ['customer_company_id', 'crm_companies', 'company'],
    ['supplier_company_id', 'crm_companies', 'supplier'],
    ['provider_company_id', 'crm_companies', 'provider'],
    ['project_id', 'projects', 'project'],
    ['product_id', 'products', 'product'],
  ] as const) {
    const v = id(key);
    if (v && !(await exists(table, v))) throw new HttpError(404, `${label} not found`);
  }
  const roomId = id('room_id');
  if (roomId) {
    const { data: room, error } = await db.from('project_rooms')
      .select('project_id, projects!inner(workspace_id)').eq('id', roomId).maybeSingle();
    if (error) throw new HttpError(400, error.message);
    const r = room as { project_id: string; projects: { workspace_id: string } } | null;
    const projectId = 'project_id' in patch ? id('project_id') : currentProjectId;
    if (!r || r.projects.workspace_id !== workspaceId || (projectId && r.project_id !== projectId)) {
      throw new HttpError(404, 'room not found');
    }
  }
  const assignee = id('assignee_user_id');
  if (assignee) {
    const { data, error } = await db.from('workspace_members').select('user_id')
      .eq('workspace_id', workspaceId).eq('user_id', assignee).eq('status', 'active').maybeSingle();
    if (error) throw new HttpError(400, error.message);
    if (!data) throw new HttpError(404, 'assignee not found');
  }
}

/** Opens the plan's next occurrence; a failure names the half that did not happen, never a silent 200. */
async function openNextOccurrence(service: DbClient, planId: string, anchor: string): Promise<void> {
  const { error } = await service.rpc('open_next_service_event', { p_plan_id: planId, p_from: anchor });
  if (error) {
    throw new HttpError(
      502,
      `The service plan was saved, but its next occurrence could not be opened (${error.message}). ` +
        'Save the plan again to retry.',
    );
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

Deno.serve(withApiLogging('customer-assets-api', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  await bootstrapForFunction();

  const auth = await authenticate(req, { requireUser: true });
  const userId = getUserId(auth);
  if (!auth.success || !userId) throw new HttpError(401, 'Unauthorized');

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const workspaceId = body.workspace_id ? String(body.workspace_id) : '';
  if (!workspaceId) throw new HttpError(400, 'workspace_id is required');

  const service = createClient(supabaseUrl(), serviceKey()) as DbClient;
  const accepted = action === 'claim.photos' ? CLAIM_READERS : (['crm.view'] as const);
  const held = await Promise.all(accepted.map((c) => userHasWorkspaceCapability(service, userId, workspaceId, c)));
  if (!held.some(Boolean)) throw new HttpError(404, 'not found');

  // Reads and writes both run in the caller's own RLS context.
  const authHeader = req.headers.get('Authorization') ?? '';
  const db = (auth.supabaseAsUser
    ?? createClient(supabaseUrl(), anonKey(), {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    })) as DbClient;

  switch (action) {
    // ── Assets ──────────────────────────────────────────────────────────────
    case 'list': {
      // Cover periods come back WITH the list. The register is the warranty screen, so fetching
      // them per row on open would be one round trip per unit to render the column the page is
      // named after. `get` still returns its own copy for the detail dialog.
      let q = db.from('customer_assets')
        .select(
          ASSET_SELECT +
          ', warranties:customer_asset_warranties!customer_asset_warranties_asset_id_fkey' +
          '(id, kind, starts_on, ends_on, start_source)',
        )
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(Math.min(Number(body.limit ?? 200), 500));
      if (body.customer_company_id) q = q.eq('customer_company_id', String(body.customer_company_id));
      if (body.customer_contact_id) q = q.eq('customer_contact_id', String(body.customer_contact_id));
      if (body.project_id) q = q.eq('project_id', String(body.project_id));
      if (body.source_order_id) q = q.eq('source_order_id', String(body.source_order_id));
      if (body.status) q = q.eq('status', String(body.status));
      const { data, error } = await q;
      if (error) throw new HttpError(400, error.message);
      return json({ assets: data ?? [] });
    }

    /**
     * Every unit registered off one order, each with its cover periods — what the order page needs
     * to say "this line is covered until March 2028" per line, in one round trip rather than one
     * per line. Scoped by `workspace_id` on the RLS-bound client like every other read here, so an
     * order id from another tenant simply returns nothing.
     */
    case 'by_order': {
      const orderId = String(body.order_id ?? '');
      if (!orderId) throw new HttpError(400, 'order_id is required');
      const { data, error } = await db.from('customer_assets')
        .select(
          'id, name, product_id, source_order_id, source_order_item_id, status, ' +
          'customer_company_id, customer_contact_id, ' +
          'warranties:customer_asset_warranties!customer_asset_warranties_asset_id_fkey' +
          '(id, kind, starts_on, ends_on, start_source)',
        )
        .eq('workspace_id', workspaceId)
        .eq('source_order_id', orderId)
        .order('created_at', { ascending: true });
      if (error) throw new HttpError(400, error.message);
      return json({ assets: data ?? [] });
    }

    case 'get': {
      const assetId = String(body.asset_id ?? '');
      if (!assetId) throw new HttpError(400, 'asset_id is required');
      const { data: asset, error } = await db.from('customer_assets').select(ASSET_SELECT)
        .eq('id', assetId).eq('workspace_id', workspaceId).maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!asset) throw new HttpError(404, 'not found');

      const [warranties, plans, events] = await Promise.all([
        db.from('customer_asset_warranties').select('*').eq('asset_id', assetId).order('ends_on'),
        db.from('customer_asset_service_plans').select('*').eq('asset_id', assetId).order('title'),
        db.from('customer_asset_service_events').select('*').eq('asset_id', assetId)
          .order('due_on', { ascending: false }).limit(100),
      ]);
      const partErr = warranties.error ?? plans.error ?? events.error;
      if (partErr) throw new HttpError(400, partErr.message);
      return json({
        asset,
        warranties: warranties.data ?? [],
        plans: plans.data ?? [],
        events: events.data ?? [],
      });
    }

    case 'register': {
      const { data, error } = await db.rpc('register_customer_asset', {
        p_workspace_id: workspaceId,
        p_name: String(body.name ?? ''),
        p_customer_company_id: body.customer_company_id ?? null,
        p_customer_contact_id: body.customer_contact_id ?? null,
        p_project_id: body.project_id ?? null,
        p_room_id: body.room_id ?? null,
        p_product_id: body.product_id ?? null,
        p_brand: body.brand ?? null,
        p_model: body.model ?? null,
        p_serial_number: body.serial_number ?? null,
        p_quantity: body.quantity ?? 1,
        p_purchased_on: body.purchased_on ?? null,
        p_installed_on: body.installed_on ?? null,
        p_location_note: body.location_note ?? null,
        p_notes: body.notes ?? null,
        p_source_order_id: body.source_order_id ?? null,
        p_source_order_item_id: body.source_order_item_id ?? null,
        p_supplier_company_id: body.supplier_company_id ?? null,
        p_apply_defaults: body.apply_defaults ?? true,
      });
      if (error) rpcError(error);
      return json({ asset_id: data });
    }

    case 'update': {
      const assetId = String(body.asset_id ?? '');
      if (!assetId) throw new HttpError(400, 'asset_id is required');
      const patch = pick(body, ASSET_WRITABLE);
      if (Object.keys(patch).length === 0) throw new HttpError(400, 'nothing to update');
      const { data: current } = await db.from('customer_assets').select('project_id')
        .eq('id', assetId).eq('workspace_id', workspaceId).maybeSingle();
      if (!current) throw new HttpError(404, 'not found');
      await assertRefsInWorkspace(
        db, workspaceId, patch, (current as { project_id: string | null }).project_id);
      const { data, error } = await db.from('customer_assets').update(patch)
        .eq('id', assetId).eq('workspace_id', workspaceId).select(ASSET_SELECT).maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!data) throw new HttpError(404, 'not found');
      return json({ asset: data });
    }

    case 'delete': {
      const assetId = String(body.asset_id ?? '');
      if (!assetId) throw new HttpError(400, 'asset_id is required');
      const { error } = await db.from('customer_assets').delete()
        .eq('id', assetId).eq('workspace_id', workspaceId);
      if (error) {
        // `tg_block_asset_delete_with_history` refuses once a service has been logged, so the
        // record cannot be erased by accident. 409, not 400: the request is well-formed, the
        // state forbids it. Its message names the alternative (set the status instead).
        if (error.code === '23503') throw new HttpError(409, error.message);
        throw new HttpError(400, error.message);
      }
      return json({ success: true });
    }

    case 'apply_defaults': {
      // Re-run product defaults against an asset registered before those defaults existed.
      // Ownership is proven through the RLS-bound client BEFORE the definer RPC is called.
      const assetId = String(body.asset_id ?? '');
      if (!assetId) throw new HttpError(400, 'asset_id is required');
      const { data: owned } = await db.from('customer_assets').select('id')
        .eq('id', assetId).eq('workspace_id', workspaceId).maybeSingle();
      if (!owned) throw new HttpError(404, 'not found');
      const { data, error } = await service.rpc('apply_asset_service_defaults', { p_asset_id: assetId });
      if (error) throw new HttpError(400, error.message);
      return json({ created: data ?? 0 });
    }

    // ── Warranties ──────────────────────────────────────────────────────────
    case 'warranty.save': {
      const warrantyId = body.warranty_id ? String(body.warranty_id) : '';
      const patch = pick(body, WARRANTY_WRITABLE);
      if (body.provisional === true) {
        const months = Number(body.cover_months);
        if (!Number.isInteger(months) || months <= 0) throw new HttpError(400, 'a provisional cover needs cover_months');
        patch.start_source = 'order_date';
        patch.cover_months = months;
      }
      await assertRefsInWorkspace(db, workspaceId, patch);

      if (warrantyId) {
        const { data, error } = await db.from('customer_asset_warranties').update(patch)
          .eq('id', warrantyId).eq('workspace_id', workspaceId).select('*').maybeSingle();
        if (error) throw new HttpError(400, error.message);
        if (!data) throw new HttpError(404, 'not found');
        return json({ warranty: data });
      }

      const assetId = String(body.asset_id ?? '');
      if (!assetId) throw new HttpError(400, 'asset_id is required');
      const { data: owned } = await db.from('customer_assets').select('id')
        .eq('id', assetId).eq('workspace_id', workspaceId).maybeSingle();
      if (!owned) throw new HttpError(404, 'not found');
      if (!patch.starts_on || !patch.ends_on) throw new HttpError(400, 'starts_on and ends_on are required');

      const { data, error } = await db.from('customer_asset_warranties')
        .insert({ ...patch, workspace_id: workspaceId, asset_id: assetId, created_by: userId })
        .select('*').maybeSingle();
      if (error) throw new HttpError(400, error.message);
      return json({ warranty: data });
    }

    case 'warranty.upload_document': {
      const warrantyId = String(body.warranty_id ?? '');
      if (!warrantyId) throw new HttpError(400, 'warranty_id is required');

      // Ownership through the RLS-bound client BEFORE the service-role write.
      const { data: w } = await db.from('customer_asset_warranties')
        .select('id, asset_id, document_bucket, document_path')
        .eq('id', warrantyId).eq('workspace_id', workspaceId).maybeSingle();
      if (!w) throw new HttpError(404, 'not found');

      const contentType = String(body.content_type ?? '');
      if (!WARRANTY_MIME.includes(contentType)) {
        throw new HttpError(400, 'a warranty document must be a PDF or an image');
      }
      const bytes = fileBytes(body);

      const row = w as { asset_id: string; document_bucket: string | null; document_path: string | null };
      const path = warrantyObjectPath(workspaceId, row.asset_id, warrantyId, String(body.filename ?? 'certificate'));

      const { error: upErr } = await service.storage.from(WARRANTY_BUCKET)
        .upload(path, bytes, { contentType, upsert: true });
      if (upErr) throw new HttpError(400, `upload failed: ${upErr.message}`);

      const { data: updated, error } = await db.from('customer_asset_warranties')
        .update({ document_bucket: WARRANTY_BUCKET, document_path: path })
        .eq('id', warrantyId).eq('workspace_id', workspaceId).select('*').maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!updated) throw new HttpError(404, 'not found');

      // The old object goes only once the row points at the new one: an orphan is cheap, a lost row is not.
      const previous = warrantyObjectRef(row, workspaceId);
      if (previous && previous.path !== path) {
        await service.storage.from(previous.bucket)
          .remove([previous.path]).catch(() => { /* reaped by the orphan cron */ });
      }
      return json({ warranty: updated });
    }

    case 'warranty.document_url': {
      // Never persist a signed URL (pipeline convention 7) — mint one per read.
      const warrantyId = String(body.warranty_id ?? '');
      if (!warrantyId) throw new HttpError(400, 'warranty_id is required');
      const { data: w } = await db.from('customer_asset_warranties')
        .select('document_bucket, document_path')
        .eq('id', warrantyId).eq('workspace_id', workspaceId).maybeSingle();
      const row = w as { document_bucket: string | null; document_path: string | null } | null;
      const ref = row ? warrantyObjectRef(row, workspaceId) : null;
      if (!ref) throw new HttpError(404, 'not found');

      const { data: signed, error } = await service.storage
        .from(ref.bucket)
        .createSignedUrl(ref.path, SIGNED_URL_TTL_SECONDS);
      if (error || !signed?.signedUrl) throw new HttpError(400, error?.message || 'could not sign the document');
      return json({ url: signed.signedUrl, expires_in: SIGNED_URL_TTL_SECONDS });
    }

    case 'warranty.delete_document': {
      const warrantyId = String(body.warranty_id ?? '');
      if (!warrantyId) throw new HttpError(400, 'warranty_id is required');
      const { data: w } = await db.from('customer_asset_warranties')
        .select('document_bucket, document_path')
        .eq('id', warrantyId).eq('workspace_id', workspaceId).maybeSingle();
      const row = w as { document_bucket: string | null; document_path: string | null } | null;
      if (!row) throw new HttpError(404, 'not found');
      const ref = warrantyObjectRef(row, workspaceId);

      // Clear the row first. If the object removal fails the file is merely orphaned and the
      // cleanup cron takes it; clearing second could leave a row pointing at a deleted object.
      const { error } = await db.from('customer_asset_warranties')
        .update({ document_bucket: null, document_path: null })
        .eq('id', warrantyId).eq('workspace_id', workspaceId);
      if (error) throw new HttpError(400, error.message);
      // Only an object under this workspace's own warranties prefix is removed. A row carrying a
      // path from anywhere else is cleared and left alone rather than obeyed.
      if (ref) {
        await service.storage.from(ref.bucket)
          .remove([ref.path]).catch(() => { /* reaped by the orphan cron */ });
      }
      return json({ success: true });
    }

    case 'warranty.delete': {
      const id = String(body.warranty_id ?? '');
      if (!id) throw new HttpError(400, 'warranty_id is required');
      const { error } = await db.from('customer_asset_warranties').delete()
        .eq('id', id).eq('workspace_id', workspaceId);
      if (error) throw new HttpError(400, error.message);
      return json({ success: true });
    }

    case 'claim.photos': {
      const claimId = String(body.claim_id ?? '');
      if (!claimId) throw new HttpError(400, 'claim_id is required');
      const { data, error } = await db.from('warranty_claim_photos')
        .select('id, claim_id, kind, caption, storage_bucket, storage_object_path')
        .eq('claim_id', claimId).eq('workspace_id', workspaceId).order('created_at');
      if (error) throw new HttpError(400, error.message);
      const photos = await Promise.all(((data ?? []) as ClaimPhotoRow[]).map(async (row) => {
        const path = claimPhotoPath(row, workspaceId);
        const signed = path ? await service.storage.from(WARRANTY_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS) : null;
        return { id: row.id, kind: row.kind, caption: row.caption, url: signed?.data?.signedUrl ?? null };
      }));
      return json({ photos });
    }

    case 'claim.upload_photo': {
      const claimId = String(body.claim_id ?? '');
      const kind = String(body.kind ?? '');
      const contentType = String(body.content_type ?? '');
      if (!claimId) throw new HttpError(400, 'claim_id is required');
      if (!CLAIM_PHOTO_KINDS.includes(kind)) throw new HttpError(400, `kind must be one of: ${CLAIM_PHOTO_KINDS.join(', ')}`);
      if (!CLAIM_PHOTO_MIME.includes(contentType)) throw new HttpError(400, 'a claim photo must be a PNG, JPEG or WebP image');
      const { data: claim, error: claimErr } = await db.from('warranty_claims').select('id')
        .eq('id', claimId).eq('workspace_id', workspaceId).maybeSingle();
      if (claimErr) throw new HttpError(400, claimErr.message);
      if (!claim) throw new HttpError(404, 'not found');

      const bytes = fileBytes(body);
      const path = `warranties/${workspaceId}/claims/${claimId}/${crypto.randomUUID()}-${safeFilename(String(body.filename ?? 'photo'))}`;
      const { error: upErr } = await service.storage.from(WARRANTY_BUCKET).upload(path, bytes, { contentType });
      if (upErr) throw new HttpError(400, `upload failed: ${upErr.message}`);
      const { data, error } = await db.from('warranty_claim_photos').insert({
        workspace_id: workspaceId, claim_id: claimId, kind,
        storage_bucket: WARRANTY_BUCKET, storage_object_path: path,
        caption: typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim().slice(0, 300) : null,
        uploaded_by: userId,
      }).select('id').single();
      if (error) {
        await service.storage.from(WARRANTY_BUCKET).remove([path]).catch(() => { /* reaped by the orphan cron */ });
        throw new HttpError(400, error.message);
      }
      return json({ photo_id: (data as { id: string }).id });
    }

    case 'claim.delete_photo': {
      const photoId = String(body.photo_id ?? '');
      if (!photoId) throw new HttpError(400, 'photo_id is required');
      const { data, error } = await db.from('warranty_claim_photos').delete()
        .eq('id', photoId).eq('workspace_id', workspaceId)
        .select('id, claim_id, kind, caption, storage_bucket, storage_object_path').maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!data) throw new HttpError(404, 'not found');
      const path = claimPhotoPath(data as ClaimPhotoRow, workspaceId);
      if (path) await service.storage.from(WARRANTY_BUCKET).remove([path]).catch(() => { /* reaped by the orphan cron */ });
      return json({ success: true });
    }

    // ── Service plans ───────────────────────────────────────────────────────
    case 'plan.save': {
      const planId = body.plan_id ? String(body.plan_id) : '';
      const patch = pick(body, PLAN_WRITABLE);
      const askedAnchor = String(body.anchor_date ?? '');
      if (askedAnchor && !ISO_DATE.test(askedAnchor)) throw new HttpError(400, 'anchor_date must be YYYY-MM-DD');
      await assertRefsInWorkspace(db, workspaceId, patch);

      if (planId) {
        const { data, error } = await db.from('customer_asset_service_plans').update(patch)
          .eq('id', planId).eq('workspace_id', workspaceId).select('*').maybeSingle();
        if (error) throw new HttpError(400, error.message);
        if (!data) throw new HttpError(404, 'not found');
        const plan = data as { id: string; asset_id: string; is_active: boolean };
        if (plan.is_active) {
          const [{ data: last }, { data: owner }] = await Promise.all([
            db.from('customer_asset_service_events').select('completed_on, due_on')
              .eq('plan_id', plan.id).neq('status', 'due')
              .order('due_on', { ascending: false }).limit(1).maybeSingle(),
            db.from('customer_assets').select('installed_on, delivered_on, purchased_on').eq('id', plan.asset_id).maybeSingle(),
          ]);
          const l = last as { completed_on: string | null; due_on: string } | null;
          const a = owner as { installed_on: string | null; delivered_on: string | null; purchased_on: string | null } | null;
          const anchor = askedAnchor || l?.completed_on || l?.due_on || a?.installed_on || a?.delivered_on || a?.purchased_on;
          if (anchor) await openNextOccurrence(service, plan.id, anchor);
        }
        return json({ plan: data });
      }

      const assetId = String(body.asset_id ?? '');
      if (!assetId) throw new HttpError(400, 'asset_id is required');
      const { data: asset } = await db.from('customer_assets')
        .select('id, installed_on, delivered_on, purchased_on')
        .eq('id', assetId).eq('workspace_id', workspaceId).maybeSingle();
      if (!asset) throw new HttpError(404, 'not found');
      if (!patch.title) throw new HttpError(400, 'title is required');
      if ((patch.interval_months == null) === (patch.interval_days == null)) {
        throw new HttpError(400, 'exactly one of interval_months or interval_days is required');
      }

      const { data, error } = await db.from('customer_asset_service_plans')
        .insert({ ...patch, workspace_id: workspaceId, asset_id: assetId, created_by: userId })
        .select('*').maybeSingle();
      if (error) throw new HttpError(400, error.message);

      // Open the first occurrence so a brand-new plan shows on the worklist immediately —
      // a plan with no open event would sit at "never due" and remind nobody, forever.
      const dates = asset as { installed_on?: string | null; delivered_on?: string | null; purchased_on?: string | null };
      const anchor = askedAnchor
        || dates.installed_on
        || dates.delivered_on
        || dates.purchased_on
        || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date());
      await openNextOccurrence(service, (data as { id: string }).id, anchor);
      return json({ plan: data });
    }

    case 'plan.delete': {
      const id = String(body.plan_id ?? '');
      if (!id) throw new HttpError(400, 'plan_id is required');
      const { error } = await db.from('customer_asset_service_plans').delete()
        .eq('id', id).eq('workspace_id', workspaceId);
      if (error) throw new HttpError(400, error.message);
      return json({ success: true });
    }

    // ── Occurrences ─────────────────────────────────────────────────────────
    case 'service.due': {
      let q = db.from('customer_asset_service_due').select('*')
        .eq('workspace_id', workspaceId)
        .order('due_on', { ascending: true })
        .limit(Math.min(Number(body.limit ?? 200), 500));
      if (body.customer_company_id) q = q.eq('customer_company_id', String(body.customer_company_id));
      if (body.customer_contact_id) q = q.eq('customer_contact_id', String(body.customer_contact_id));
      if (body.project_id) q = q.eq('project_id', String(body.project_id));
      if (body.asset_id) q = q.eq('asset_id', String(body.asset_id));
      if (body.within_lead_time === true) q = q.eq('is_within_lead_time', true);
      const { data, error } = await q;
      if (error) throw new HttpError(400, error.message);
      return json({ due: data ?? [] });
    }

    case 'service.history': {
      // Everything ever done for this customer, across every unit they own — including work
      // whose schedule has since been deleted (the event keeps its own plan_title).
      let q = db.from('customer_asset_service_history').select('*')
        .eq('workspace_id', workspaceId)
        .order('happened_on', { ascending: false })
        .limit(Math.min(Number(body.limit ?? 200), 500));
      if (body.customer_company_id) q = q.eq('customer_company_id', String(body.customer_company_id));
      if (body.customer_contact_id) q = q.eq('customer_contact_id', String(body.customer_contact_id));
      if (body.project_id) q = q.eq('project_id', String(body.project_id));
      if (body.asset_id) q = q.eq('asset_id', String(body.asset_id));
      const { data, error } = await q;
      if (error) throw new HttpError(400, error.message);
      return json({ history: data ?? [] });
    }

    case 'service.complete':
    case 'service.skip': {
      const eventId = String(body.event_id ?? '');
      if (!eventId) throw new HttpError(400, 'event_id is required');
      const { data, error } = await db.rpc('complete_asset_service', {
        p_event_id: eventId,
        p_completed_on: body.completed_on ?? null,
        p_notes: body.notes ?? null,
        p_cost: body.cost ?? null,
        p_performed_by_name: body.performed_by_name ?? null,
        p_skip: action === 'service.skip',
      });
      if (error) rpcError(error);
      return json({ next_event_id: data });
    }

    // ── Product-level defaults ──────────────────────────────────────────────
    case 'defaults.list': {
      let q = db.from('product_service_defaults').select('*')
        .eq('workspace_id', workspaceId).order('position').order('title');
      if (body.product_id) q = q.eq('product_id', String(body.product_id));
      if (body.product_category) q = q.eq('product_category', String(body.product_category));
      const { data, error } = await q;
      if (error) throw new HttpError(400, error.message);
      return json({ defaults: data ?? [] });
    }

    case 'defaults.save': {
      const id = body.default_id ? String(body.default_id) : '';
      const patch = pick(body, DEFAULT_WRITABLE);
      await assertRefsInWorkspace(db, workspaceId, patch);
      if (id) {
        const { data, error } = await db.from('product_service_defaults').update(patch)
          .eq('id', id).eq('workspace_id', workspaceId).select('*').maybeSingle();
        if (error) throw new HttpError(400, error.message);
        if (!data) throw new HttpError(404, 'not found');
        return json({ default: data });
      }
      if (!patch.title) throw new HttpError(400, 'title is required');
      if ((patch.product_id == null) === (patch.product_category == null)) {
        throw new HttpError(400, 'set exactly one of product_id or product_category');
      }
      if ((patch.interval_months == null) === (patch.interval_days == null)) {
        throw new HttpError(400, 'exactly one of interval_months or interval_days is required');
      }
      const { data, error } = await db.from('product_service_defaults')
        .insert({ ...patch, workspace_id: workspaceId, created_by: userId })
        .select('*').maybeSingle();
      if (error) throw new HttpError(400, error.message);
      return json({ default: data });
    }

    case 'defaults.delete': {
      const id = String(body.default_id ?? '');
      if (!id) throw new HttpError(400, 'default_id is required');
      const { data, error } = await db.from('product_service_defaults').delete()
        .eq('id', id).eq('workspace_id', workspaceId).select('id').maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!data) throw new HttpError(404, 'not found');
      return json({ success: true });
    }

    default:
      throw new HttpError(400, 'unknown action: ' + (action || '(none)'));
  }
}));
