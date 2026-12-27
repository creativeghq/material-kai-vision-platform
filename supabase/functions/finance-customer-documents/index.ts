// deno-lint-ignore-file no-explicit-any
// Customer self-service account (#614). A signed-in buyer sees THEIR OWN quotes, orders,
// invoices, receipts, credit and delivery notes per supplier, with fresh signed PDF links.
// Why an edge function (not direct table reads): the invoices RLS is
// `is_workspace_member(workspace_id)` — a customer is NOT a workspace member, so they
// can't read the table directly. The overview lists come from `my_customer_*` RPCs that
// scope themselves from auth.uid() (the caller's own linked CRM contacts + those contacts'
// companies); the service-role client is used only for PDF signing and `order_detail`,
// which does its own explicit ownership check.
import { countOf } from '../_shared/countOf.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate } from '../_shared/auth.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { emitFlowEventToWorkspaceRoles } from '../_shared/flow-events.ts';
import { WARRANTY_BUCKET, fileBytes, imageTypeOf, warrantyObjectRef } from '../_shared/warranty-files.ts';


const APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isReceiptDoc = (dt: string | null) => String(dt ?? '').startsWith('11');

// ── Paging ──────────────────────────────────────────────────────────────────
// Each of the three lists (orders / invoices / receipts) is paged independently by the client.
// Paging is PRESENTATION ONLY: it never touches the scoping, which the RPCs derive from
// auth.uid() server-side (the caller's own crm_contacts + the companies those contacts link to).
const MAX_PAGE_SIZE = 500;
const REPORT_PHOTO_LIMIT = 6;
const CERTIFICATE_URL_TTL_SECONDS = 300;
const DEFAULT_PAGE_SIZE = 200; // == the previous hard cap, so a caller that sends nothing is unchanged
const MAX_OFFSET = 1_000_000; // sanity bound only — the union is no longer capped

const clampInt = (v: unknown, min: number, max: number, dflt: number): number => {
  // NB: absent must mean "default", not 0 — `Number(null)` is 0, which would silently clamp to `min`.
  if (v === null || v === undefined || v === '') return dflt;
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

/** `total_count` is identical on every row of an RPC page; 0 rows ⇒ nothing matched. */
const totalOf = (rows: any[] | null): number => Number(rows?.[0]?.total_count ?? 0);

Deno.serve(withApiLogging('finance-customer-documents', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);

  // Any authenticated user — this is a customer-facing surface, not admin-gated.
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error ?? 'Unauthorized' }, 401);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // The `my_customer_*` RPCs scope themselves from auth.uid(), so they MUST run as the caller —
  // under service role auth.uid() is NULL and every list would come back empty. Storage signing
  // and the order_detail reads stay on the service-role client above (the customer is not a
  // workspace member, so those tables are not readable under their own RLS).
  const asUser = auth.supabaseAsUser ?? createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Optional action: 'overview' (default — summary + orders + documents) or
  // 'order_detail' (line items for a single owned order).
  let action = 'overview';
  let orderId: string | null = null;
  let body: any = null;
  if (req.method === 'POST') {
    try { body = await req.json(); action = body?.action ?? 'overview'; orderId = body?.order_id ?? null; } catch { /* no body */ }
  }

  // Page size + per-list offsets, from the body (POST) or the query string (GET). These are
  // clamped numbers and are used ONLY to slice already-scoped results — never as a filter.
  const qp = new URL(req.url).searchParams;
  const pageSize = clampInt(body?.limit ?? qp.get('limit'), 1, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE);
  const offsets = {
    orders: clampInt(body?.orders_offset ?? qp.get('orders_offset'), 0, MAX_OFFSET, 0),
    invoices: clampInt(body?.invoices_offset ?? qp.get('invoices_offset'), 0, MAX_OFFSET, 0),
    receipts: clampInt(body?.receipts_offset ?? qp.get('receipts_offset'), 0, MAX_OFFSET, 0),
    quotes: clampInt(body?.quotes_offset ?? qp.get('quotes_offset'), 0, MAX_OFFSET, 0),
    credit_notes: clampInt(body?.credit_notes_offset ?? qp.get('credit_notes_offset'), 0, MAX_OFFSET, 0),
    delivery_notes: clampInt(body?.delivery_notes_offset ?? qp.get('delivery_notes_offset'), 0, MAX_OFFSET, 0),
  };
  // A FILTER inside the caller's own scope, never a grant: every RPC below scopes itself from auth.uid().
  const rawWs = body?.workspace_id ?? qp.get('workspace_id');
  const workspaceFilter = typeof rawWs === 'string' && UUID_RE.test(rawWs) ? rawWs : null;

  // The caller's parties: contacts linked to them or carrying their CONFIRMED login email, those
  // contacts' companies, companies under that email, and (for a business on the platform) companies
  // matching its AADE-proven ΑΦΜ. Derived in SQL by my_customer_scope, never from the body.
  const { data: scopeRows, error: scopeErr } = await asUser.rpc('my_customer_scope');
  if (scopeErr) throw new Error(`Could not resolve your account: ${scopeErr.message}`);
  const scope = ((Array.isArray(scopeRows) ? scopeRows[0] : scopeRows) ?? {}) as any;
  const contactIds: string[] = scope.contact_ids ?? [];
  const companyIds: string[] = scope.company_ids ?? [];

  // ── action: order_detail — line items for a single order the caller owns ──
  if (action === 'order_detail') {
    if (!orderId) return json({ error: 'order_id required' }, 400);
    const { data: order } = await supabase
      .from('orders')
      .select('id, order_number, order_type, status, payment_status, total, subtotal_net, vat_amount, currency, notes, created_at, customer_contact_id, customer_company_id')
      .eq('id', orderId)
      .maybeSingle();
    const owns = order
      && order.order_type === 'sales'
      && ((order.customer_contact_id && contactIds.includes(order.customer_contact_id))
        || (order.customer_company_id && companyIds.includes(order.customer_company_id)));
    if (!owns) return json({ error: 'Not found' }, 404);
    const { data: items } = await supabase
      .from('order_items')
      .select('id, description, quantity, unit_price, net_value, vat_amount, line_total, quantity_delivered, sort_order')
      .eq('order_id', orderId)
      .order('sort_order', { ascending: true });
    return json({ ok: true, order, items: items ?? [] });
  }

  // ── action: reorder — "Order again": clone an owned order into a NEW DRAFT the business reviews ──
  if (action === 'reorder') {
    if (!orderId) return json({ error: 'order_id required' }, 400);
    const { data: src } = await supabase
      .from('orders')
      .select('id, order_number, workspace_id, order_type, currency, project_id, customer_contact_id, customer_company_id')
      .eq('id', orderId)
      .maybeSingle();
    const owns = src
      && src.order_type === 'sales'
      && ((src.customer_contact_id && contactIds.includes(src.customer_contact_id))
        || (src.customer_company_id && companyIds.includes(src.customer_company_id)));
    if (!owns) return json({ error: 'Not found' }, 404); // 404 (not 403) — no order-id enumeration

    const { data: items } = await supabase
      .from('order_items')
      .select('product_id, description, quantity, unit_price, unit_cost, supplier_company_id, measurement_unit_code, vat_percent, vat_category, net_value, vat_amount, line_total, discount_pct, update_warehouse, sort_order')
      .eq('order_id', orderId)
      .order('sort_order', { ascending: true });
    if (!items || items.length === 0) return json({ ok: false, error: 'This order has no items to reorder.' }, 400);

    const r2 = (n: number) => Math.round(n * 100) / 100;

    // Re-price at TODAY's customer-aware prices (fair to both sides) — default on; opt out with
    // reprice:false to repeat the exact historical prices. Only catalog lines (product_id) can be
    // re-priced; ad-hoc lines keep their price. The customer's discount level/override is applied via
    // the source order's party ids. An unpriced product falls back to the old price (never blocks).
    const reprice = body?.reprice !== false;
    const repriced: Array<{ description: string; old_unit_price: number; new_unit_price: number; changed: boolean }> = [];
    const priced = await Promise.all((items as any[]).map(async (it) => {
      const oldPrice = Number(it.unit_price || 0);
      let unitPrice = oldPrice;
      let discountPct = Number(it.discount_pct || 0);
      let net = Number(it.net_value || 0);
      let vatAmt = Number(it.vat_amount || 0);
      let lineTotal = Number(it.line_total || 0);
      let changed = false;
      if (reprice && it.product_id) {
        // Quantity + unit so a volume break can apply (#332 step 1c). A reorder is precisely
        // where this matters: the customer is repeating a quantity that may cross a threshold,
        // and without these the "re-price at today's prices" promise quietly excluded the one
        // discount that depends on how much they are buying.
        const lineQty = Number(it.quantity || 0);
        const lineUnit = (it.measurement_unit_code as string | null) || null;
        const breakArgs = lineUnit && lineQty > 0 ? { p_quantity: lineQty, p_unit: lineUnit } : {};
        const { data: pr } = await supabase.rpc('get_product_price_for_workspace', {
          p_workspace_id: src.workspace_id, p_product_id: it.product_id,
          p_company_id: src.customer_company_id, p_contact_id: src.customer_contact_id, p_audience: 'seller',
          ...breakArgs,
        });
        const finalSell = pr && (pr as any).final_sell != null ? Number((pr as any).final_sell) : null;
        if (finalSell != null) {
          changed = Math.abs(finalSell - oldPrice) > 0.005;
          unitPrice = finalSell;
          discountPct = 0; // the current price is already the discounted (final_sell) figure
          net = r2(Number(it.quantity || 0) * finalSell);
          vatAmt = r2(net * Number(it.vat_percent || 0) / 100);
          lineTotal = net;
        }
      }
      repriced.push({ description: it.description, old_unit_price: oldPrice, new_unit_price: unitPrice, changed });
      return { ...it, unit_price: unitPrice, discount_pct: discountPct, net_value: net, vat_amount: vatAmt, line_total: lineTotal };
    }));
    const changedCount = repriced.filter((r) => r.changed).length;

    const subtotal = r2(priced.reduce((a: number, it: any) => a + Number(it.net_value || 0), 0));
    const vat = r2(priced.reduce((a: number, it: any) => a + Number(it.vat_amount || 0), 0));
    const total = r2(subtotal + vat);

    // Preview: return what the reorder WOULD cost at today's prices without creating anything, so the
    // customer can review price changes before committing (nothing is written).
    if (body?.preview === true) {
      return json({
        ok: true, preview: true, total, currency: src.currency, source_order_number: src.order_number ?? null,
        reprice: { applied: reprice, changed: changedCount, lines: repriced },
      });
    }

    const { data: limitCfg, error: limitCfgErr } = await supabase.from('system_settings')
      .select('setting_value').eq('setting_key', 'customer_reorder_rate_limit').maybeSingle();
    const perWindow = Number(limitCfg?.setting_value?.per_window);
    const windowSeconds = Number(limitCfg?.setting_value?.window_seconds);
    if (limitCfgErr || !(perWindow > 0) || !(windowSeconds > 0)) {
      return json({ ok: false, error: 'Order again is unavailable right now.' }, 503);
    }
    const { data: withinLimit, error: limitErr } = await supabase.rpc('consume_user_rate_limit', {
      p_user_id: auth.userId, p_bucket: 'customer-reorder', p_limit: perWindow, p_window_seconds: windowSeconds,
    });
    if (limitErr) return json({ ok: false, error: 'Order again is unavailable right now.' }, 503);
    if (withinLimit !== true) {
      return json({ ok: false, error: 'You have placed several reorders in a short time. Please try again later.' }, 429);
    }

    // Born as a DRAFT; identity fields come from the SOURCE order, never the request body.
    const { data: created, error: cErr } = await supabase
      .from('orders')
      .insert({
        workspace_id: src.workspace_id, order_type: 'sales', status: 'draft',
        customer_contact_id: src.customer_contact_id, customer_company_id: src.customer_company_id,
        project_id: src.project_id, currency: src.currency,
        subtotal_net: subtotal, vat_amount: vat, total,
        notes: `Reorder requested by customer${src.order_number ? ` (from order ${src.order_number})` : ''}.`
          + (changedCount > 0 ? ` Prices updated to current for ${countOf(changedCount, 'line')}.` : ''),
      })
      .select('id, order_number')
      .single();
    if (cErr || !created) return json({ ok: false, error: cErr?.message ?? 'Could not create the reorder.' }, 400);

    const rows = priced.map((it: any, i: number) => ({
      order_id: created.id, workspace_id: src.workspace_id,
      product_id: it.product_id ?? null, description: it.description,
      quantity: it.quantity, unit_price: it.unit_price, unit_cost: it.unit_cost ?? null,
      supplier_company_id: it.supplier_company_id ?? null,
      measurement_unit_code: it.measurement_unit_code ?? null,
      vat_percent: it.vat_percent ?? null, vat_category: it.vat_category ?? null,
      net_value: it.net_value ?? 0, vat_amount: it.vat_amount ?? 0, line_total: it.line_total ?? 0,
      discount_pct: it.discount_pct ?? 0, update_warehouse: it.update_warehouse ?? true, sort_order: it.sort_order ?? i,
    }));
    const { error: iErr } = await supabase.from('order_items').insert(rows);
    if (iErr) return json({ ok: false, error: iErr.message }, 400);

    // Tell the business (owners/admins) a customer wants to order again — a draft awaits review.
    await emitFlowEventToWorkspaceRoles(src.workspace_id, ['owner', 'admin'], 'order_created', (uid) => ({
      user_id: uid, type: 'order_created', workspace_id: src.workspace_id,
      order_id: created.id, order_number: created.order_number ?? null, order_type: 'sales', status: 'draft',
      total, currency: src.currency,
      customer_company_id: src.customer_company_id, customer_contact_id: src.customer_contact_id,
      title: `Customer reorder request${created.order_number ? ` #${created.order_number}` : ''}`,
      body: `A customer asked to order again (${total.toFixed(2)} ${src.currency}). A draft order is ready to review.`,
      action_url: `/finance/orders/${created.id}`,
    }));

    return json({
      ok: true, order_id: created.id, order_number: created.order_number ?? null,
      total, currency: src.currency,
      reprice: { applied: reprice, changed: changedCount, lines: repriced },
    });
  }

  const inScope = (row: { customer_contact_id: string | null; customer_company_id: string | null } | null | undefined) => !!row
    && ((!!row.customer_contact_id && contactIds.includes(row.customer_contact_id))
      || (!!row.customer_company_id && companyIds.includes(row.customer_company_id)));

  if (action === 'warranties') {
    const unitsOffset = clampInt(body?.units_offset, 0, MAX_OFFSET, 0);
    const reportsOffset = clampInt(body?.reports_offset, 0, MAX_OFFSET, 0);
    const [units, reports] = await Promise.all([
      asUser.rpc('my_customer_warranties', { p_limit: pageSize, p_offset: unitsOffset, p_workspace_id: workspaceFilter }),
      asUser.rpc('my_customer_problem_reports', { p_limit: pageSize, p_offset: reportsOffset, p_workspace_id: workspaceFilter }),
    ]);
    const readErr = units.error ?? reports.error;
    if (readErr) throw new Error(`Could not read your warranties: ${readErr.message}`);
    const strip = (rows: any[] | null) => (rows ?? []).map(({ total_count: _t, ...row }: any) => row);
    return json({
      ok: true, units: strip(units.data), reports: strip(reports.data),
      paging: {
        limit: pageSize,
        units: { offset: unitsOffset, total: totalOf(units.data) },
        reports: { offset: reportsOffset, total: totalOf(reports.data) },
      },
    });
  }

  if (action === 'warranty_document') {
    const warrantyId = String(body?.warranty_id ?? '');
    if (!UUID_RE.test(warrantyId)) return json({ error: 'warranty_id required' }, 400);
    const { data: row, error } = await supabase.from('customer_asset_warranties')
      .select('workspace_id, document_bucket, document_path, asset:customer_assets!inner(status, customer_contact_id, customer_company_id)')
      .eq('id', warrantyId).maybeSingle();
    if (error) throw new Error(`Could not read the certificate: ${error.message}`);
    const asset = (row as any)?.asset;
    const ref = row && asset?.status === 'active' && inScope(asset) ? warrantyObjectRef(row as any, (row as any).workspace_id) : null;
    if (!ref) return json({ error: 'Not found' }, 404);
    const { data: signed, error: signErr } = await supabase.storage.from(ref.bucket).createSignedUrl(ref.path, CERTIFICATE_URL_TTL_SECONDS);
    if (signErr || !signed?.signedUrl) return json({ error: 'The certificate could not be opened. Please try again.' }, 502);
    return json({ ok: true, url: signed.signedUrl, expires_in: CERTIFICATE_URL_TTL_SECONDS });
  }

  if (action === 'report_problem') {
    const assetId = String(body?.asset_id ?? '');
    const clientToken = String(body?.client_token ?? '');
    if (!UUID_RE.test(assetId) || !UUID_RE.test(clientToken)) return json({ error: 'asset_id and client_token are required' }, 400);
    const { data: made, error: madeErr } = await asUser.rpc('my_customer_report_problem', {
      p_asset_id: assetId, p_description: String(body?.description ?? ''), p_client_token: clientToken,
    });
    if (madeErr) {
      if (madeErr.code === 'P0002') return json({ error: 'Not found' }, 404);
      if (madeErr.code === '22023') return json({ error: madeErr.message }, 400);
      if (madeErr.message.includes('rate_limited')) return json({ error: 'You have sent several reports in a short time. Please try again later.' }, 429);
      console.error('[finance-customer-documents] report_problem:', madeErr.message);
      return json({ error: 'Your report could not be sent right now. Please try again.' }, 503);
    }
    const claimId = (made as { claim_id: string }).claim_id;

    const { data: claim, error: claimReadErr } = await supabase.from('warranty_claims')
      .select('id, workspace_id, description, customer_company_id, customer_contact_id, team_notified_at, asset:customer_assets(name)')
      .eq('id', claimId).maybeSingle();
    if (claimReadErr) console.error('[finance-customer-documents] report not announced:', claimReadErr.message);
    const c = claim as any;
    if (c && !c.team_notified_at) {
      const unitName = c.asset?.name ?? 'a unit';
      const sent = await emitFlowEventToWorkspaceRoles(c.workspace_id, ['owner', 'admin', 'support'], 'asset.problem_reported', (uid) => ({
        user_id: uid, type: 'asset.problem_reported', workspace_id: c.workspace_id,
        claim_id: c.id, asset_id: assetId, asset_name: unitName,
        customer_company_id: c.customer_company_id, customer_contact_id: c.customer_contact_id,
        title: `A customer reported a problem: ${unitName}`,
        body: c.description.length > 240 ? `${c.description.slice(0, 237)}...` : c.description,
        action_url: c.customer_company_id ? `/crm/companies/${c.customer_company_id}?tab=warranties` : `/crm/contacts/${c.customer_contact_id}?tab=warranties`,
      }));
      if (sent.ok) {
        const { error: stampErr } = await supabase.from('warranty_claims').update({ team_notified_at: new Date().toISOString() }).eq('id', c.id);
        if (stampErr) console.error('[finance-customer-documents] report announced but not stamped:', stampErr.message);
      }
    }
    return json({ ok: true, claim_id: claimId });
  }

  if (action === 'report_photo') {
    const claimId = String(body?.claim_id ?? '');
    const photoToken = String(body?.photo_token ?? '');
    if (!UUID_RE.test(claimId) || !UUID_RE.test(photoToken)) return json({ error: 'claim_id and photo_token are required' }, 400);
    const { data: claim, error: claimReadErr } = await supabase.from('warranty_claims')
      .select('id, workspace_id, status, customer_contact_id, customer_company_id')
      .eq('id', claimId).eq('created_by', auth.userId).eq('source', 'customer').maybeSingle();
    if (claimReadErr) throw new Error(`Could not read your report: ${claimReadErr.message}`);
    if (!claim || !inScope(claim as any)) return json({ error: 'Not found' }, 404);
    if (claim.status !== 'reported') return json({ error: 'This report is already being handled, so photos can no longer be added here.' }, 409);

    const { data: existing, error: photosErr } = await supabase.from('warranty_claim_photos').select('id').eq('claim_id', claimId);
    if (photosErr) throw new Error(`Could not read your photos: ${photosErr.message}`);
    if ((existing ?? []).some((p: any) => p.id === photoToken)) return json({ ok: true, photo_id: photoToken });
    if ((existing ?? []).length >= REPORT_PHOTO_LIMIT) return json({ error: `A report can carry up to ${REPORT_PHOTO_LIMIT} photos.` }, 400);

    const bytes = fileBytes(body);
    const contentType = imageTypeOf(bytes);
    if (!contentType) return json({ error: 'A photo must be a JPEG, PNG or WebP image.' }, 400);
    const path = `warranties/${claim.workspace_id}/claims/${claimId}/${photoToken}-photo.${contentType === 'image/jpeg' ? 'jpg' : contentType.slice(6)}`;
    const { error: upErr } = await supabase.storage.from(WARRANTY_BUCKET).upload(path, bytes, { contentType, upsert: false });
    if (upErr && !/exists/i.test(upErr.message)) return json({ error: 'The photo could not be uploaded. Please try again.' }, 502);
    const { error: rowErr } = await supabase.from('warranty_claim_photos').insert({
      id: photoToken, workspace_id: claim.workspace_id, claim_id: claimId, kind: 'failure',
      storage_bucket: WARRANTY_BUCKET, storage_object_path: path, uploaded_by: auth.userId,
    });
    if (rowErr && rowErr.code !== '23505') {
      console.error('[finance-customer-documents] report_photo:', rowErr.message);
      return json({ error: 'The photo could not be saved. Please try again.' }, 502);
    }
    return json({ ok: true, photo_id: photoToken });
  }

  const { error: claimErr } = await asUser.rpc('claim_my_trade_access');
  if (claimErr) console.warn('[finance-customer-documents] trade access not claimed:', claimErr.message);
  const { data: accountRows, error: accountsErr } = await asUser.rpc('my_customer_accounts');
  if (accountsErr) throw new Error(`Could not read your accounts: ${accountsErr.message}`);
  const accounts = ((accountRows ?? []) as any[]).map((a: any) => ({
    workspace_id: a.workspace_id,
    supplier_name: a.supplier_name ?? 'Supplier',
    trade_account_id: a.trade_account_id ?? null,
    trade_role: a.trade_role ?? null,
  }));
  if (accounts.length === 0) {
    return json({ ok: true, linked: false, accounts: [], summary: [], orders: [], invoices: [], receipts: [], quotes: [], credit_notes: [], delivery_notes: [] });
  }

  const sign = async (path: string | null): Promise<string | null> => {
    if (!path) return null;
    const { data } = await supabase.storage.from('pdf-documents').createSignedUrl(path, 60 * 60 * 24 * 7);
    return data?.signedUrl ?? null;
  };

  // 2. Issued documents (invoices + retail receipts) addressed to the caller's contact
  //    OR their linked business. The RPC unions both in SQL and takes no identity argument,
  //    so there is nothing a caller could forge — and the page is exact.
  const { data: invRows, error: invErr } = await asUser.rpc('my_customer_invoices', {
    p_limit: pageSize,
    p_offset: offsets.invoices,
    p_workspace_id: workspaceFilter,
  });
  if (invErr) throw new Error(`Could not read your invoices: ${invErr.message}`);

  const invoices = await Promise.all(((invRows ?? []) as any[]).map(async (r: any) => ({
    id: r.id,
    kind: isReceiptDoc(r.document_type) ? 'receipt' : 'invoice',
    number: r.display_number ?? r.internal_number ?? '',
    document_type: r.document_type,
    status: r.status,
    total: Number(r.total ?? 0),
    amount_due: Number(r.amount_due ?? 0),
    currency: r.currency ?? 'EUR',
    issued_at: r.issued_at,
    due_at: r.due_at,
    pdf_url: await sign(r.pdf_storage_path),
    pay_url: r.pay_token ? `${APP_URL}/pay/${r.pay_token}` : null,
    workspace_id: r.workspace_id,
  })));

  // 3. Payment receipts (απόδειξη είσπραξης) for money the caller (or their business) paid.
  const { data: payRows, error: payErr } = await asUser.rpc('my_customer_payments', {
    p_limit: pageSize,
    p_offset: offsets.receipts,
    p_workspace_id: workspaceFilter,
  });
  if (payErr) throw new Error(`Could not read your payments: ${payErr.message}`);

  const receipts = await Promise.all(((payRows ?? []) as any[]).map(async (r: any) => ({
    id: r.id,
    number: r.receipt_number ?? `PR-${String(r.id).slice(0, 8).toUpperCase()}`,
    amount: Number(r.amount ?? 0),
    currency: r.currency ?? 'EUR',
    method: r.method,
    paid_at: r.paid_at,
    pdf_url: await sign(r.pdf_storage_path),
    workspace_id: r.workspace_id,
  })));

  // 4. Sales orders placed by the caller (or their business) — status + payment state.
  const { data: orderRows, error: orderErr } = await asUser.rpc('my_customer_orders', {
    p_limit: pageSize,
    p_offset: offsets.orders,
    p_workspace_id: workspaceFilter,
  });
  if (orderErr) throw new Error(`Could not read your orders: ${orderErr.message}`);
  const orders = ((orderRows ?? []) as any[]).map((o: any) => ({
    id: o.id,
    order_number: o.order_number,
    status: o.status,
    payment_status: o.payment_status,
    total: Number(o.total ?? 0),
    currency: o.currency ?? 'EUR',
    created_at: o.created_at,
    workspace_id: o.workspace_id,
  }));

  // 5. Account summary — billed / paid / outstanding per currency. Aggregated in SQL over the
  //    WHOLE account (all pages), so "total spent" doesn't change when the customer turns a page.
  //    `paid` is the money allocated to invoices, so a credit note never reads as spent.
  const { data: summaryRows, error: summaryErr } = await asUser.rpc('my_customer_account_summary', { p_workspace_id: workspaceFilter });
  if (summaryErr) throw new Error(`Could not read your account summary: ${summaryErr.message}`);
  const summary = ((summaryRows ?? []) as any[]).map((c: any) => ({
    workspace_id: c.workspace_id,
    currency: c.currency ?? 'EUR',
    billed: Math.round(Number(c.billed ?? 0) * 100) / 100,
    paid: Math.round(Number(c.paid ?? 0) * 100) / 100,
    outstanding: Math.round(Number(c.outstanding ?? 0) * 100) / 100,
    doc_count: Number(c.doc_count ?? 0),
    order_count: Number(c.order_count ?? 0),
  }));

  const listArgs = (offset: number) => ({ p_limit: pageSize, p_offset: offset, p_workspace_id: workspaceFilter });
  const [
    { data: quoteRows, error: quoteErr }, { data: cnRows, error: cnErr }, { data: dnRows, error: dnErr },
  ] = await Promise.all([
    asUser.rpc('my_customer_quotes', listArgs(offsets.quotes)),
    asUser.rpc('my_customer_credit_notes', listArgs(offsets.credit_notes)),
    asUser.rpc('my_customer_delivery_notes', listArgs(offsets.delivery_notes)),
  ]);
  const listErr = quoteErr ?? cnErr ?? dnErr;
  if (listErr) throw new Error(`Could not read your quotes, credit notes or delivery notes: ${listErr.message}`);
  // Ids come from the customer-scoped RPC above, so the service-role read adds no reach.
  const quoteIds = ((quoteRows ?? []) as any[]).map((q: any) => q.id);
  const progressById = new Map<string, any>();
  if (quoteIds.length) {
    const { data: prog, error: progErr } = await supabase.rpc('get_quote_progress', { p_quote_ids: quoteIds });
    if (progErr) console.error('[finance-customer-documents] quote progress failed', progErr.message);
    for (const r of (prog ?? []) as any[]) if (r.order_id) progressById.set(r.quote_id, r);
  }
  const quotes = await Promise.all(((quoteRows ?? []) as any[]).map(async (q: any) => ({
    id: q.id,
    workspace_id: q.workspace_id,
    number: q.quote_number ?? '',
    name: q.name ?? null,
    status: q.status,
    revision_number: q.revision_number ?? null,
    total: q.grand_total == null ? null : Number(q.grand_total),
    currency: q.currency ?? 'EUR',
    created_at: q.created_at,
    expires_at: q.expires_at,
    accepted_at: q.accepted_at,
    progress: progressById.has(q.id) ? {
      stage: progressById.get(q.id).stage,
      order_number: progressById.get(q.id).order_number,
      lines: Number(progressById.get(q.id).lines ?? 0),
      lines_delivered: Number(progressById.get(q.id).lines_delivered ?? 0),
      payment_status: progressById.get(q.id).payment_status,
    } : null,
    view_url: q.share_token ? `${APP_URL}/q/${q.share_token}` : null,
    pdf_url: await sign(q.pdf_storage_path),
  })));
  const creditNotes = await Promise.all(((cnRows ?? []) as any[]).map(async (c: any) => ({
    id: c.id,
    workspace_id: c.workspace_id,
    number: c.credit_note_number ?? '',
    invoice_number: c.invoice_number ?? null,
    total: Number(c.total ?? 0),
    currency: c.currency ?? 'EUR',
    issued_at: c.issued_at,
    view_url: c.share_token ? `${APP_URL}/d/${c.share_token}` : null,
    pdf_url: await sign(c.pdf_storage_path),
  })));
  const deliveryNotes = await Promise.all(((dnRows ?? []) as any[]).map(async (d: any) => ({
    id: d.id,
    workspace_id: d.workspace_id,
    number: d.delivery_note_number ?? '',
    issued_at: d.issued_at,
    transport_date: d.transport_date,
    status: d.status,
    view_url: d.share_token ? `${APP_URL}/d/${d.share_token}` : null,
    pdf_url: await sign(d.pdf_storage_path),
  })));

  return json({
    ok: true, linked: true, accounts, summary, orders, invoices, receipts,
    quotes, credit_notes: creditNotes, delivery_notes: deliveryNotes,
    paging: {
      limit: pageSize,
      orders: { offset: offsets.orders, total: totalOf(orderRows as any[]) },
      invoices: { offset: offsets.invoices, total: totalOf(invRows as any[]) },
      receipts: { offset: offsets.receipts, total: totalOf(payRows as any[]) },
      quotes: { offset: offsets.quotes, total: totalOf(quoteRows as any[]) },
      credit_notes: { offset: offsets.credit_notes, total: totalOf(cnRows as any[]) },
      delivery_notes: { offset: offsets.delivery_notes, total: totalOf(dnRows as any[]) },
    },
  });
}));
