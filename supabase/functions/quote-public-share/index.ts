/** Public share lookup for quotes. */

import { invoiceDisplayNumber } from '../_shared/finance/documentNumber.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { withApiLogging } from '../_shared/api-logger.ts';
import { getTrustedClientIp } from '../_shared/client-ip.ts';
import { recordPageEvent } from '../_shared/document-events.ts';
import { customFieldsForSurface, customerBlockFields } from '../_shared/custom-fields-surface.ts';
import { resolveQuoteDocuments } from '../_shared/quote-documents.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { labsForProducts } from '../_shared/product-labs.ts';
import { runInBackground } from '../_shared/background.ts';

/** A draft has not been offered, and a rejected or expired one is closed; only these may be signed. */
const ACCEPTABLE_QUOTE_STATUSES = new Set(['submitted', 'quoted', 'accepted']);

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const PUBLIC_APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/** Tells the seller's admins (bell) and both parties (email) that the quote was signed. Runs once, on the transition. */
async function announceAcceptance(supabase: any, quote: any, p: {
  token: string; signerName: string; signerEmail: string | null; grandTotal: number | null;
}): Promise<void> {
  const ref = quote.quote_number || String(quote.id).slice(0, 8);
  const [{ data: admins }, { data: fs }, party] = await Promise.all([
    supabase.from('workspace_members').select('user_id')
      .eq('workspace_id', quote.workspace_id).in('role', ['owner', 'admin']).eq('status', 'active'),
    supabase.from('finance_settings').select('business_name, contact_email, business_email')
      .eq('workspace_id', quote.workspace_id).maybeSingle(),
    quote.customer_company_id
      ? supabase.from('crm_companies').select('name, email').eq('id', quote.customer_company_id).maybeSingle()
      : quote.customer_contact_id
        ? supabase.from('crm_contacts').select('name, email').eq('id', quote.customer_contact_id).maybeSingle()
        : Promise.resolve({ data: null }),
  ]);
  const adminIds = [...new Set(((admins ?? []) as Array<{ user_id: string }>).map((m) => m.user_id))];
  const customerName = (party as any)?.data?.name ?? p.signerName;

  await emitFlowEvent('quote_approved', {
    quote_id: quote.id,
    user_id: quote.user_id,
    workspace_id: quote.workspace_id,
    admin_ids: adminIds,
    type: 'quote_accepted',
    title: `Quote ${ref} accepted`,
    body: `${p.signerName} signed and accepted the quote${customerName && customerName !== p.signerName ? ` for ${customerName}` : ''}.`,
    action_url: `/quotes/${quote.id}`,
  });

  let sellerEmail: string | null = (fs as any)?.contact_email || (fs as any)?.business_email || null;
  if (!sellerEmail && quote.user_id) {
    const { data: owner } = await supabase.auth.admin.getUserById(quote.user_id);
    sellerEmail = owner?.user?.email ?? null;
  }
  const customerEmail = [p.signerEmail, (party as any)?.data?.email]
    .map((e) => String(e ?? '').trim()).find((e) => EMAIL_RE.test(e)) ?? null;
  const total = p.grandTotal != null
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: quote.currency || 'EUR' }).format(p.grandTotal)
    : '';

  await emitFlowEvent('quote_acceptance_confirmed', {
    type: 'quote_accepted',
    workspace_id: quote.workspace_id,
    user_id: quote.user_id,
    quote_id: quote.id,
    quote_ref: ref,
    quote_title: quote.name || `Quote ${ref}`,
    total,
    customer_email: customerEmail,
    customer_name: customerName,
    signer_name: p.signerName,
    seller_name: (fs as any)?.business_name ?? '',
    seller_email: sellerEmail,
    view_url: `${PUBLIC_APP_URL}/q/${p.token}`,
    admin_url: `${PUBLIC_APP_URL}/quotes/${quote.id}`,
    title: `Quote ${ref} accepted`,
    body: `${p.signerName} signed and accepted quote ${ref}.`,
    action_url: `/quotes/${quote.id}`,
  });
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(withApiLogging('quote-public-share', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'POST only' }, 405);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { token, event, session_id, signer_name, signer_email, values, party, version_hash: body_version_hash } = await req.json().catch(() => ({}));

  if (!token || typeof token !== 'string' || token.length < 32) {
    return jsonResponse({ error: 'Invalid token' }, 400);
  }

  // Validate the token + that sharing is currently enabled.
  const { data: quote, error } = await supabase
    .from('quotes')
    .select('id, user_id, name, quote_number, status, currency, vat_rate, cash_discount_pct, expires_at, created_at, pdf_storage_path, public_share_enabled, show_prices_incl_vat, customer_company_id, customer_contact_id, workspace_id, notes, terms')
    .eq('public_share_token', token)
    .maybeSingle();

  if (error || !quote || !quote.public_share_enabled) {
    return jsonResponse({ quote: null, pdf_url: null, not_found: true });
  }

  // ── The customer answers the quote's customer-fillable fields (#290 phase 8) ──
  // set_customer_custom_fields writes ONLY those keys on THIS quote and refuses anything else.
  if (event === 'custom_fields') {
    if (!values || typeof values !== 'object' || Array.isArray(values)) return jsonResponse({ error: 'values must be an object' }, 400);
    const { data: allowed, error: limitErr } = await supabase.rpc('consume_user_rate_limit', {
      p_user_id: quote.id, p_bucket: 'quote_customer_fields', p_limit: 30, p_window_seconds: 600,
    });
    if (limitErr) return jsonResponse({ error: 'Your answer could not be saved just now. Please try again.' }, 503);
    if (allowed !== true) return jsonResponse({ error: 'Too many changes in a short time. Please try again in a few minutes.' }, 429);
    const { data: form, error: saveErr } = await supabase.rpc('set_customer_custom_fields', {
      p_record_type: 'quote', p_record_id: quote.id, p_values: values,
    });
    if (saveErr) {
      const status = saveErr.code === '42501' ? 403 : saveErr.code === 'P0002' ? 404 : 400;
      return jsonResponse({ error: saveErr.message }, status);
    }
    return jsonResponse({ customer_form: form ?? [] });
  }

  if (event === 'billing_details') {
    if (!party || typeof party !== 'object' || Array.isArray(party)) return jsonResponse({ error: 'party must be an object' }, 400);
    const { data: allowed, error: limitErr } = await supabase.rpc('consume_user_rate_limit', {
      p_user_id: quote.id, p_bucket: 'quote_billing_details', p_limit: 10, p_window_seconds: 600,
    });
    if (limitErr) return jsonResponse({ error: 'Your details could not be saved just now. Please try again.' }, 503);
    if (allowed !== true) return jsonResponse({ error: 'Too many attempts in a short time. Please try again in a few minutes.' }, 429);
    const p = party as Record<string, unknown>;
    const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string).slice(0, 300) : null);
    const { data: res, error: attachErr } = await supabase.rpc('attach_quote_billing_party', {
      p_share_token: token,
      p_party: {
        kind: str('kind'), name: str('name'), vat_number: str('vat_number'), tax_office: str('tax_office'),
        street: str('street'), street_number: str('street_number'), postal_code: str('postal_code'),
        city: str('city'), country_code: str('country_code'), email: str('email'), phone: str('phone'),
      },
    });
    if (attachErr) {
      if (attachErr.code === '22023') return jsonResponse({ error: attachErr.message }, 400);
      if (attachErr.code === 'P0002') return jsonResponse({ error: 'Quote not found' }, 404);
      console.error('[quote-public-share] billing details failed', attachErr.message);
      return jsonResponse({ error: 'Your details could not be saved. Please try again or contact the sender.' }, 500);
    }
    return jsonResponse({ ok: true, ...(res as Record<string, unknown>) });
  }

  // Fetch items (catalog + custom).
  const { data: rawItems } = await supabase
    .from('quote_items')
    .select('id, product_id, quantity, selected_size, selected_color, selected_attributes, unit_price, discounted_price, line_total, gross_unit_price, line_total_gross, custom_product_name, custom_unit, custom_image_url, room, dimensions, products ( name, sku, unit:metadata->>unit )')
    .eq('quote_id', quote.id)
    .order('added_at', { ascending: true });

  // The one derivation of this quote's money. Fetched here rather than at render time because the
  // signature hash below has to cover the SAME numbers the signer was shown (#358 PQ-6).
  const { data: totalsRows } = await supabase.rpc('get_quote_totals', { p_quote_ids: [quote.id] });
  const totals = (Array.isArray(totalsRows) ? totalsRows[0] : null) as {
    subtotal?: number; cash_discount_pct?: number; extras_total?: number;
    vat_rate?: number; vat_amount?: number; grand_total?: number;
  } | null;

  // #374 Phase 6 — the whole chosen variant, derived in SQL so the per-key internal gate runs.
  // This page is reachable by an anonymous visitor, so that gate is the thing that keeps a
  // stray cost or supplier key out of a public document. Best-effort: the quote still renders.
  //
  // NB the acceptance hash below covers [id, line_total] and the totals, NOT the variant, so
  // adding this changes nothing a previously-signed quote is verified against.
  const variantLabels: Record<string, string> = {};
  // The canonical KEY, for the acceptance hash below. Not the label: a label is derived from
  // the field registry, which an admin can edit, so hashing it would silently invalidate every
  // past signature the next time somebody renamed a field.
  const variantKeys: Record<string, string | null> = {};
  try {
    const { data: labels } = await supabase.rpc('get_variant_labels', {
      p_rows: (rawItems ?? []).map((it: any) => ({
        key: it.id, product_id: it.product_id ?? null, attributes: it.selected_attributes ?? {},
      })),
    });
    for (const r of (labels ?? []) as Array<{ row_key: string; label: string | null; variant_key: string | null }>) {
      if (r.label) variantLabels[r.row_key] = r.label;
      variantKeys[r.row_key] = r.variant_key ?? null;
    }
  } catch { /* a missing label must never stop a customer opening their quote */ }

  // Series + chosen variant, derived by SQL `compose_line_name` like every order/invoice line.
  const lineNames: Record<string, string> = {};
  try {
    const { data: names } = await supabase.rpc('get_line_names', {
      p_rows: (rawItems ?? []).map((it: any) => ({
        key: it.id, product_id: it.product_id ?? null, attributes: it.selected_attributes ?? {},
        name: it.custom_product_name || it.products?.name || null,
      })),
    });
    for (const r of (names ?? []) as Array<{ row_key: string; line_name: string | null }>) {
      if (r.line_name) lineNames[r.row_key] = r.line_name;
    }
  } catch { /* falls back to the bare name */ }

  const lineImages: Record<string, string> = {};
  await Promise.all((rawItems ?? []).filter((it: any) => !it.custom_image_url && it.product_id).map(async (it: any) => {
    try {
      const { data: imageRows } = await supabase.rpc('get_product_variant_images', {
        p_pairs: [{ product_id: it.product_id, attributes: it.selected_attributes ?? {}, color: it.selected_color ?? null, size: it.selected_size ?? null }],
      });
      const url = ((imageRows ?? []) as Array<{ image_url: string | null }>)[0]?.image_url;
      if (url) lineImages[it.id] = url;
    } catch { /* a missing photo never stops the page */ }
  }));

  const { labs, byProduct: labsByProduct } = await labsForProducts(
    supabase, [...new Set((rawItems ?? []).map((it: any) => it.product_id).filter(Boolean))] as string[],
  ).catch((e) => { console.error('[quote-public-share] labs failed', e); return { labs: [], byProduct: {} as Record<string, never> }; });

  const inclVat = quote.show_prices_incl_vat === true;
  const vatFactor = 1 + Number(totals?.vat_rate ?? quote.vat_rate ?? 0) / 100;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const grossLine = (it: any) => {
    const net = it.discounted_price ?? it.unit_price;
    return {
      unit_price: it.gross_unit_price != null ? Number(it.gross_unit_price) : (net != null ? r2(Number(net) * vatFactor) : null),
      discounted_price: null,
      line_total: it.line_total_gross != null ? Number(it.line_total_gross)
        : (it.line_total != null ? r2(Number(it.line_total) * vatFactor) : null),
    };
  };

  const items = (rawItems ?? []).map((it: any) => {
    const product = it.products;
    const isCustom = !product;
    return {
      id: it.id,
      name: lineNames[it.id] || (isCustom ? (it.custom_product_name || 'Custom Item') : (product?.name || 'Product')),
      sku: isCustom ? null : (product?.sku ?? null),
      image_url: it.custom_image_url || lineImages[it.id] || null,
      unit: it.custom_unit || (isCustom ? null : (it.selected_attributes?.piece_type ? '—' : (product?.unit || null))),
      quantity: it.quantity,
      selected_size: it.selected_size ?? null,
      selected_color: it.selected_color ?? null,
      variant_label: variantLabels[it.id] ?? null,
      room: it.room ?? null,
      dimensions: it.dimensions ?? null,
      labs: labsByProduct[it.product_id] ?? [],
      ...(inclVat ? grossLine(it) : {
        unit_price: it.unit_price != null ? Number(it.unit_price) : null,
        discounted_price: it.discounted_price != null ? Number(it.discounted_price) : null,
        line_total: it.line_total != null ? Number(it.line_total) : null,
      }),
    };
  });

  // #374 — the signed content pins WHICH VARIANT, not just the money.
  //
  // This covered [line id, line total] only, so a customer could sign for "Nero 60x60" and
  // the line could later be changed to Bianco at the same price with the signature still
  // verifying. An e-signature whose subject can be swapped underneath it is not evidence of
  // what was agreed. The variant KEY is hashed rather than the rendered label, so an admin
  // editing a field's display name in the registry cannot invalidate signatures already given.
  const canonical = JSON.stringify({
    id: quote.id,
    grand_total: totals?.grand_total ?? null,
    subtotal: totals?.subtotal ?? null,
    items: (rawItems ?? []).map((it: any) => [it.id, it.line_total, variantKeys[it.id] ?? null]),
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  const version_hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');

  // ── Sign & Accept (e-sign + immutable audit trail) ──
  // The client signs the estimate on the public page. We capture signer + IP + UA
  // + a content hash of exactly what was signed, flip the quote to accepted, and
  // return early. The page re-fetches (no event) to render the accepted state.
  if (event === 'accept') {
    if (!signer_name || typeof signer_name !== 'string' || signer_name.trim().length < 2) {
      return jsonResponse({ error: 'A signer name is required to accept.' }, 400);
    }

    // Mirror the in-app acceptQuote guards — a public signer must not be able to accept a quote the
    // app would refuse. Without these, the accept trigger materializes an order + pre-invoice off
    // incomplete totals (expired offer, unpriced "call for price" lines, or undecided upsells).
    {
      const { data: gq } = await supabase.from('quotes').select('status, expires_at').eq('id', quote.id).maybeSingle();
      const g = gq as { status?: string; expires_at?: string } | null;
      if (g?.status === 'expired' || (g?.expires_at && new Date(g.expires_at).getTime() < Date.now())) {
        return jsonResponse({ error: 'This quote has expired. Please request an updated quote.' }, 409);
      }
      if (!g?.status || !ACCEPTABLE_QUOTE_STATUSES.has(g.status)) {
        return jsonResponse({ error: 'This quote is not open for acceptance. Please contact the sender.' }, 409);
      }
      const { count: unpriced } = await supabase.from('quote_items')
        .select('id', { count: 'exact', head: true }).eq('quote_id', quote.id).neq('pricing_status', 'priced');
      if ((unpriced ?? 0) > 0) {
        return jsonResponse({ error: 'This quote has line(s) awaiting a price and cannot be accepted yet. Please contact the sender.' }, 409);
      }
      const { count: pendingUpsells } = await supabase.from('quote_upsells')
        .select('id', { count: 'exact', head: true }).eq('quote_id', quote.id).is('customer_accepted', null);
      if ((pendingUpsells ?? 0) > 0) {
        return jsonResponse({ error: 'This quote has optional extra(s) still to be decided. Please contact the sender.' }, 409);
      }
    }
    if (String(body_version_hash ?? '') !== version_hash) {
      return jsonResponse({ error: 'This quote changed after you opened it. Reload the page to review the current version before accepting.', code: 'quote_changed' }, 409);
    }
    const ip = getTrustedClientIp(req);

    // link the originating plan, if any
    const { data: plan } = await supabase.from('project_plans').select('id').eq('quote_id', quote.id).maybeSingle();

    const { data: appr, error: apprErr } = await supabase.from('quote_approvals').insert({
      quote_id: quote.id,
      plan_id: plan?.id ?? null,
      signer_name: signer_name.trim(),
      signer_email: (typeof signer_email === 'string' && signer_email.trim()) ? signer_email.trim() : null,
      ip_address: ip,
      user_agent: req.headers.get('user-agent') ?? null,
      version_hash,
    }).select('id').single();
    if (apprErr || !appr) {
      console.error(`[quote-public-share] approval insert failed: ${apprErr?.code ?? ''} ${apprErr?.message ?? 'no row returned'}`);
      return jsonResponse({ error: 'Failed to record approval' }, 500);
    }

    const { data: accepted, error: acceptErr } = await supabase.rpc('accept_quote', {
      p_quote_id: quote.id, p_share_token: token,
    });
    if (acceptErr || !(accepted as any)?.accepted) {
      await supabase.from('quote_approvals').delete().eq('id', (appr as any).id);
      const refused = acceptErr?.code === '22023';
      return jsonResponse({
        error: refused ? acceptErr!.message : 'The quote could not be accepted. Nothing was changed; please try again or contact the sender.',
      }, refused ? 409 : 500);
    }

    // Terminal outcome on the trail. Ranks above every view, so a signed quote
    // shows "Accepted" in the list rather than "viewed 5x".
    recordPageEvent(supabase, req, 'accepted', {
      entityType: 'quote',
      entityId: quote.id,
      workspaceId: quote.workspace_id,
      actorEmail: (typeof signer_email === 'string' && signer_email.trim()) ? signer_email.trim() : null,
      metadata: { signer_name: signer_name.trim(), version_hash },
    }).catch(() => {});

    if (!(accepted as any).already) {
      if (plan?.id) await supabase.from('project_plans').update({ status: 'approved' }).eq('id', plan.id);
      await runInBackground(announceAcceptance(supabase, quote, {
        token,
        signerName: signer_name.trim(),
        signerEmail: (typeof signer_email === 'string' && signer_email.trim()) ? signer_email.trim() : null,
        grandTotal: totals?.grand_total != null ? Number(totals.grand_total) : null,
      }), 'quote-accepted');
    }
    return jsonResponse({ ok: true, accepted: true, signed_at: new Date().toISOString() });
  }

  // Bill-to name + email pre-fill the signature form; no other contact detail leaves this function.
  let client_name: string | null = null;
  let client_email: string | null = null;
  let prices_vat_inclusive = false;
  if (quote.customer_company_id) {
    const { data: c } = await supabase
      .from('crm_companies').select('name, email, prices_vat_inclusive').eq('id', quote.customer_company_id).maybeSingle();
    client_name = c?.name ?? null;
    client_email = c?.email ?? null;
    prices_vat_inclusive = !!c?.prices_vat_inclusive;
  } else if (quote.customer_contact_id) {
    const { data: c } = await supabase
      .from('crm_contacts').select('name, email, prices_vat_inclusive').eq('id', quote.customer_contact_id).maybeSingle();
    client_name = c?.name ?? null;
    client_email = c?.email ?? null;
    prices_vat_inclusive = !!c?.prices_vat_inclusive;
  }

  // white-label: render the public quote under the seller workspace's identity
  // (business name + logo + contact) instead of the platform default.
  let seller: any = null;
  if (quote.workspace_id) {
    const { data: fs } = await supabase
      .from('finance_settings')
      .select('business_name, business_logo_path, contact_website, contact_phone, contact_email, business_email, business_phone')
      .eq('workspace_id', quote.workspace_id)
      .maybeSingle();
    if (fs?.business_name) {
      let logo_url: string | null = null;
      if (fs.business_logo_path) {
        const { data: pub } = supabase.storage.from('generation-images').getPublicUrl(fs.business_logo_path);
        logo_url = pub?.publicUrl ?? null;
      }
      seller = {
        name: fs.business_name,
        logo_url,
        website: fs.contact_website ?? null,
        phone: fs.contact_phone ?? fs.business_phone ?? null,
        email: fs.contact_email ?? fs.business_email ?? null,
      };
    }
  }

  // Log the public event (best-effort — never block the response).
  const eventType = event === 'download' ? 'downloaded' : 'viewed';
  const sid = (typeof session_id === 'string' && session_id.length > 0)
    ? session_id
    : crypto.randomUUID();

  // Delivery trail — the source the quote LIST reads. Bot filtering and the
  // 30-minute collapse happen inside record_document_event, so a mail scanner
  // following the share link no longer reads as the customer opening it.
  recordPageEvent(supabase, req, eventType, {
    entityType: 'quote',
    entityId: quote.id,
    workspaceId: quote.workspace_id,
    metadata: { surface: 'public_share', session_id: sid },
  }).catch(() => {});

  // `quote_analytics_events` stays as the quote module's own funnel analytics
  // (view_context, source_page, session stitching) — a different question from
  // "did the customer open it", which now has exactly one answer.
  supabase
    .from('quote_analytics_events')
    .insert({
      event_type: eventType,
      view_context: 'public',
      quote_id: quote.id,
      user_id: null,
      session_id: sid,
      source_page: `/q/${token.slice(0, 8)}…`,
      metadata: {
        user_agent: req.headers.get('user-agent') ?? null,
        method: eventType === 'downloaded' ? 'public_pdf' : undefined,
      },
    })
    .then(() => {});

  // A download asks the renderer, which re-renders only when the quote changed since the stored PDF.
  let pdf_url: string | null = null;
  let pdfPath: string | null = quote.pdf_storage_path;
  if (event === 'download') {
    try {
      await fetch(`${SUPABASE_URL}/functions/v1/generate-quote-pdf`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({ quote_id: quote.id }),
      });
      const { data: fresh } = await supabase
        .from('quotes').select('pdf_storage_path').eq('id', quote.id).maybeSingle();
      pdfPath = fresh?.pdf_storage_path ?? null;
    } catch (_) {
      /* best-effort — page still works without the PDF */
    }
  }
  if (pdfPath) {
    const { data: signed } = await supabase.storage
      .from('pdf-documents')
      .createSignedUrl(pdfPath, 60 * 60);
    pdf_url = signed?.signedUrl ?? null;
  }

  // Has an invoice / retail receipt been issued from this quote yet? (invoices.quote_id)
  // Surface it so the customer can grab the final document straight from the shared quote.
  let issued_document: any = null;
  {
    const { data: inv } = await supabase
      .from('invoices')
      .select('id, internal_number, display_number, document_type, status, total, amount_due, currency, issued_at, pdf_storage_path')
      .eq('quote_id', quote.id)
      .neq('status', 'void')
      .neq('status', 'draft')
      .order('issued_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (inv) {
      let doc_pdf_url: string | null = null;
      if (inv.pdf_storage_path) {
        const { data: s } = await supabase.storage.from('pdf-documents').createSignedUrl(inv.pdf_storage_path, 60 * 60);
        doc_pdf_url = s?.signedUrl ?? null;
      }
      issued_document = {
        kind: String(inv.document_type ?? '').startsWith('11') ? 'receipt' : 'invoice',
        number: invoiceDisplayNumber(inv),
        status: inv.status,
        total: inv.total != null ? Number(inv.total) : null,
        amount_due: inv.amount_due != null ? Number(inv.amount_due) : null,
        currency: inv.currency ?? 'EUR',
        issued_at: inv.issued_at,
        pdf_url: doc_pdf_url,
      };
    }
  }

  // The quote's invoice (a draft pre-invoice is created on acceptance) carries its own pay_token,
  // so the signed quote is paid from this page. Surfaced only while there is a balance to collect.
  const needsBilling = !quote.customer_company_id && !quote.customer_contact_id;
  let payable: any = null;
  if (!needsBilling) {
    const { data: pre } = await supabase
      .from('invoices')
      .select('id, internal_number:display_number, currency, total, amount_due, deposit_pct, pay_token, pay_token_expires_at')
      .eq('quote_id', quote.id)
      .not('status', 'in', '(void,credit_noted)')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const notExpired = !pre?.pay_token_expires_at || new Date(pre.pay_token_expires_at) > new Date();
    if (pre?.pay_token && notExpired && Number(pre.amount_due ?? 0) > 0) {
      const total = Number(pre.total ?? 0);
      const due = Number(pre.amount_due ?? 0);
      const pct = pre.deposit_pct != null ? Number(pre.deposit_pct) : null;
      const untouched = due >= total - 0.005;
      payable = {
        pay_token: pre.pay_token,
        number: pre.internal_number ?? '',
        currency: pre.currency ?? 'EUR',
        total,
        amount_due: due,
        deposit_pct: pct,
        deposit_amount: pct && untouched ? Math.round(total * pct) / 100 : null,
      };
    }
  }

  // After acceptance: the order's delivery and ledger-derived payment, from the one SQL derivation.
  let progress: Record<string, unknown> | null = null;
  {
    const { data: prog, error: progErr } = await supabase.rpc('get_quote_progress', { p_quote_ids: [quote.id] });
    if (progErr) console.error('[quote-public-share] progress failed', progErr.message);
    const row = Array.isArray(prog) ? prog[0] : null;
    if (row && row.order_id) {
      progress = {
        stage: row.stage,
        order_number: row.order_number,
        lines: Number(row.lines ?? 0),
        lines_delivered: Number(row.lines_delivered ?? 0),
        last_delivery_on: row.last_delivery_on,
        payment_status: row.payment_status,
        outstanding: row.outstanding != null ? Number(row.outstanding) : null,
        currency: row.currency ?? 'EUR',
      };
    }
  }

  // The quote's timeline, with the steps the order decides read off the order.
  let timeline: Array<{ name: string; description: string | null; status: string; completed_at: string | null; notes: string | null; item: string | null }> = [];
  if (quote.status === 'accepted') {
    const [{ data: rows, error: rowsErr }, { data: facts, error: factsErr }] = await Promise.all([
      supabase.from('quote_timeline')
        .select('id, status, completed_at, notes, step_order, created_at, timeline_step:timeline_steps(name, description), quote_item:quote_items(custom_product_name, product:products(name))')
        .eq('quote_id', quote.id)
        .order('created_at', { ascending: true }),
      supabase.rpc('get_quote_timeline_facts', { p_quote_id: quote.id }),
    ]);
    if (rowsErr) console.error('[quote-public-share] timeline failed', rowsErr.message);
    if (factsErr) console.error('[quote-public-share] timeline facts failed', factsErr.message);
    const byId = new Map(((facts ?? []) as any[]).map((f) => [f.quote_timeline_id, f]));
    timeline = ((rows ?? []) as any[])
      .map((r) => {
        const f = byId.get(r.id);
        return {
          name: r.timeline_step?.name ?? 'Step',
          description: r.timeline_step?.description ?? null,
          status: f?.status ?? r.status,
          completed_at: f ? (f.completed_at ?? null) : (r.completed_at ?? null),
          notes: r.notes ?? null,
          item: r.quote_item?.product?.name ?? r.quote_item?.custom_product_name ?? null,
        };
      })
      .filter((t) => t.status !== 'skipped');
  }

  // Latest signature (if accepted) — for the public "Accepted" banner.
  let signed_by: string | null = null;
  let signed_at: string | null = null;
  let signed_email: string | null = null;
  {
    const { data: appr } = await supabase
      .from('quote_approvals')
      .select('signer_name, signer_email, signed_at')
      .eq('quote_id', quote.id)
      .order('signed_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (appr) { signed_by = appr.signer_name; signed_at = appr.signed_at; signed_email = appr.signer_email ?? null; }
  }

  const [custom_fields, customer_fields, customerForm] = await Promise.all([
    customFieldsForSurface(supabase, 'quote', quote.id, 'quote_public_page'),
    customerBlockFields(supabase, quote.customer_company_id, quote.customer_contact_id),
    supabase.rpc('custom_fields_customer_form', { p_record_type: 'quote', p_record_id: quote.id, p_lang: 'en' }),
  ]);
  if (customerForm.error) console.error('[quote-public-share] customer form failed', customerForm.error.message);

  let documents: Array<{ title: string; file_name: string; url: string | null; error: string | null; kb_slug: string | null }> = [];
  try {
    documents = (await resolveQuoteDocuments(supabase, quote.id, { clientOnly: true, signSeconds: 60 * 60 }))
      .map((d) => ({ title: d.title, file_name: d.file_name, url: d.url, error: d.error ? 'This document is temporarily unavailable.' : null, kb_slug: d.kb_slug }));
  } catch (err) {
    console.error('[quote-public-share] documents failed', err instanceof Error ? err.message : err);
  }

  return jsonResponse({
    quote: {
      id: quote.id,
      name: quote.name,
      quote_number: quote.quote_number,
      status: quote.status,
      can_accept: ['submitted', 'quoted'].includes(quote.status)
        && !(quote.expires_at && new Date(quote.expires_at).getTime() < Date.now()),
      signed_by,
      signed_at,
      currency: quote.currency || 'EUR',
      // DERIVED, not the stamped columns on the quote row: `get_quote_totals` is the single source
      // for quote money, and the row's cached copies are only as fresh as the last reprice. The
      // page a customer signs must not show a figure the invoice will disagree with (#358 PQ-6).
      subtotal: totals?.subtotal != null ? Number(totals.subtotal) : null,
      vat_rate: totals?.vat_rate != null ? Number(totals.vat_rate) : (quote.vat_rate != null ? Number(quote.vat_rate) : null),
      vat_amount: totals?.vat_amount != null ? Number(totals.vat_amount) : null,
      grand_total: totals?.grand_total != null ? Number(totals.grand_total) : null,
      extras_total: totals?.extras_total != null ? Number(totals.extras_total) : null,
      cash_discount_pct: totals?.cash_discount_pct != null ? Number(totals.cash_discount_pct)
        : (quote.cash_discount_pct != null ? Number(quote.cash_discount_pct) : 0),
      prices_vat_inclusive: prices_vat_inclusive || inclVat,
      prices_include_vat: inclVat,
      expires_at: quote.expires_at,
      created_at: quote.created_at,
      client_name,
      client_email,
      customer_fields,
      custom_fields,
      customer_form: customerForm.data ?? [],
      notes: quote.notes ?? null,
      terms: quote.terms ?? null,
      items,
      labs,
      version_hash,
    },
    seller,
    pdf_url,
    documents,
    issued_document,
    payable,
    progress,
    timeline,
    billing: {
      required: needsBilling,
      prefill: needsBilling ? { name: signed_by, email: signed_email } : null,
    },
    not_found: false,
  });
}));

function jsonResponse(body: any, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
