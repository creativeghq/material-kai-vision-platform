import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { fetchQuoteData, fetchStorageFile, fetchImageBytesFromUrl } from './data-fetcher.ts';
import type { QuotePDFRequest, QuotePDFResponse, QuoteData } from './types.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
// Unified branded-document renderer — the SAME module catalogs use, so quotes,
// catalogs (and other branded sales docs) share one control + workspace branding.
import { fetchBrandingConfig, fetchTemplateImage, type BrandingConfig } from '../_shared/pdf/branding.ts';
import { renderBrandedDocument, type BrandedDoc, type BrandedDocItem } from '../_shared/pdf/document.ts';
import { composeLineName, partsNotInName } from '../_shared/finance/line-name.ts';

/** Map a quote + resolved branding into the shared branded-document model. */
function mapQuoteToBrandedDoc(quote: QuoteData, branding: BrandingConfig): BrandedDoc {
  const gross = quote.show_prices_incl_vat === true;
  const vatFactor = 1 + Number(quote.vat_rate ?? 0) / 100;
  const items: BrandedDocItem[] = quote.items.map((it) => {
    const net = it.discounted_price ?? it.unit_price;
    const unitGross = !gross ? null
      : it.gross_unit_price != null ? it.gross_unit_price
      : net != null ? Math.round(Number(net) * vatFactor * 100) / 100 : null;
    return {
    image_key: it.image_url ? it.id : null,
    name: it.product_name,
    description: it.description,
    sku: it.sku,
    room: it.room,
    // #374 Phase 6 — the full variant when we have it, falling back to the two projected
    // columns so a legacy line with no attribute map still prints what it always did.
    size_color: it.variant_label
      || (partsNotInName(it.product_name, [it.selected_size, it.selected_color]).join(' · ') || null),
    quantity: it.quantity,
    unit: it.unit,
    unit_price: gross ? unitGross : it.unit_price,
    discounted_price: gross ? null : it.discounted_price,
    // VAT on the stored net line, not rounded-unit × qty, so the lines sum to the derived grand total.
    line_total: !gross || unitGross == null ? it.line_total
      : it.line_total_gross ?? Math.round(Number(it.line_total) * vatFactor * 100) / 100,
    pricing_status: it.pricing_status,
    installation_requirements: it.installation_requirements,
    delivery_date: it.delivery_date,
  };
  });
  const anyPriced = items.some((i) => Number(i.line_total ?? 0) > 0);
  return {
    doc_label: 'QUOTE',
    number: quote.quote_number ?? null,
    subtitle: quote.name ?? null,
    created_at: quote.created_at ?? null,
    expires_at: quote.expires_at ?? null,
    currency: quote.currency || 'EUR',
    layout: 'list',
    company: {
      name: branding.company_name || null,
      address: branding.company_address || null,
      phone: branding.company_phone || null,
      email: branding.company_email || null,
      vat: branding.company_vat || null,
    },
    client: {
      contact_name: quote.client?.contact_name ?? null,
      company_name: quote.client?.company_name ?? null,
      email: quote.client?.email ?? null,
      phone: quote.client?.phone ?? null,
      address: quote.client?.address ?? null,
      city: quote.client?.city ?? null,
      postal_code: quote.client?.postal_code ?? null,
      country: quote.client?.country ?? null,
      vat_number: quote.client?.vat_number ?? null,
      extra: (quote.client?.extra ?? []).map(({ label, value }) => ({ label, value })),
    },
    show_client_page: true,
    detail_fields: (quote.custom_fields ?? []).map(({ label, value }) => ({ label, value })),
    notes: quote.notes ?? null,
    terms: quote.terms ?? null,
    sections: [{ items }],
    illustrations: quote.items.filter((it) => it.sample_render).map((it) => ({ image_key: `sample:${it.id}`, title: it.product_name, caption: it.sample_render!.caption })),
    prices_include_vat: gross,
    totals: anyPriced ? {
      final_only: gross,
      subtotal: quote.subtotal,
      vat_rate: quote.vat_rate,
      vat_amount: quote.vat_amount,
      grand_total: quote.grand_total,
      cash_discount_pct: quote.cash_discount_pct ?? 0,
      currency: quote.currency || 'EUR',
    } : null,
    page_width: branding.cover_width ?? null,
    page_height: branding.cover_height ?? null,
  };
}

// Bump when renderBrandedDocument's output changes: a stored PDF is reused while its fingerprint matches.
const RENDER_REVISION = '2026-10-30';

async function documentFingerprint(doc: BrandedDoc, assetPaths: (string | null)[]): Promise<string> {
  const input = new TextEncoder().encode(JSON.stringify({ r: RENDER_REVISION, doc, assetPaths }));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

Deno.serve(withApiLogging('generate-quote-pdf', async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Only accept POST
  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  // Authenticate
  const auth = await authenticate(req);
  if (!auth.success) {
    return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  }

  let quoteId = '';
  let rendering = false;

  try {
    const body: QuotePDFRequest = await req.json();

    // ── Preview mode: render a sample quote with the current PDF Design Template.
    // No quote row, no DB writes — just the real template output for Quote Settings.
    if (body.preview === true) {
      const workspaceId = body.workspace_id ?? null;
      // If a workspace is named, the caller must belong to it (branding leak guard).
      if (workspaceId && auth.level !== 'secret') {
        const { data: member } = await supabase
          .from('workspace_members').select('user_id')
          .eq('workspace_id', workspaceId).eq('user_id', auth.userId ?? '').eq('status', 'active').maybeSingle();
        if (!member) return jsonResponse({ success: false, error: 'Forbidden' }, 403);
      }
      const branding = await fetchBrandingConfig(supabase, workspaceId);

      let logoPath: string | null = null;
      let defaultTerms: string | null = null;
      if (workspaceId) {
        const { data: fs } = await supabase.from('finance_settings')
          .select('business_logo_path, default_quote_terms').eq('workspace_id', workspaceId).maybeSingle();
        logoPath = fs?.business_logo_path ?? null;
        defaultTerms = fs?.default_quote_terms ?? null;
      }
      const [coverBytes, introBytes, bgBytes, backBytes, logoBytes] = await Promise.all([
        fetchTemplateImage(supabase, branding.cover_image_path),
        fetchTemplateImage(supabase, branding.intro_page_path),
        fetchTemplateImage(supabase, branding.content_page_path),
        fetchTemplateImage(supabase, branding.backcover_image_path),
        logoPath ? fetchStorageFile(supabase, 'generation-images', logoPath) : Promise.resolve(null),
      ]);

      const sample = { ...buildSampleQuote(workspaceId, Number(branding.vat_rate_default ?? 24)), terms: defaultTerms };
      const { pdfBytes } = await renderBrandedDocument(mapQuoteToBrandedDoc(sample, branding), {
        coverBytes, introBytes, contentBgBytes: bgBytes, backCoverBytes: backBytes, logoBytes,
      });

      const storagePath = `quote-output/_preview/${workspaceId ?? 'global'}.pdf`;
      const { error: upErr } = await supabase.storage.from('pdf-documents')
        .upload(storagePath, pdfBytes, { contentType: 'application/pdf', upsert: true });
      if (upErr) throw new Error(`Failed to upload preview: ${upErr.message}`);
      const { data: signedUrl } = await supabase.storage.from('pdf-documents')
        .createSignedUrl(storagePath, 60 * 30);
      return jsonResponse({ success: true, pdf_url: signedUrl?.signedUrl, pdf_storage_path: storagePath });
    }

    quoteId = body.quote_id as string;

    if (!quoteId) {
      return jsonResponse({ success: false, error: 'Missing quote_id' }, 400);
    }

    const { data: ownerRow, error: ownerErr } = await supabase
      .from('quotes')
      .select('workspace_id, user_id, pdf_storage_path, pdf_generation_status')
      .eq('id', quoteId)
      .single();
    if (ownerErr || !ownerRow) {
      return jsonResponse({ success: false, error: 'Quote not found' }, 404);
    }

    // The reader is whoever RLS lets read the quote (seller staff, or the quote's own customer).
    let isSeller = auth.level === 'secret';
    if (!isSeller) {
      const { data: readable } = auth.supabaseAsUser
        ? await auth.supabaseAsUser.from('quotes').select('id').eq('id', quoteId).maybeSingle()
        : { data: null };
      if (!readable) {
        return jsonResponse({ success: false, error: 'Quote not found' }, 404);
      }
      isSeller = await userHasWorkspaceCapability(supabase, auth.userId, ownerRow.workspace_id, 'quotes.use');
    }
    const forceRender = body.regenerate === true && isSeller;

    const quoteData = await fetchQuoteData(supabase, quoteId);
    const branding = await fetchBrandingConfig(supabase, quoteData.workspace_id ?? null);

    let logoPath: string | null = null;
    try {
      const { data: fs } = await supabase
        .from('finance_settings').select('business_logo_path')
        .eq('workspace_id', quoteData.workspace_id ?? '').maybeSingle();
      logoPath = fs?.business_logo_path ?? null;
    } catch { /* logo optional */ }

    const outputPath = async () => {
      const fingerprint = await documentFingerprint(mapQuoteToBrandedDoc(quoteData, branding), [
        branding.cover_image_path, branding.intro_page_path, branding.content_page_path,
        branding.backcover_image_path, logoPath, ...quoteData.items.map((it) => it.image_url), ...quoteData.items.map((it) => it.sample_render?.path ?? null),
      ]);
      return `quote-output/${quoteId}/quote-${quoteData.quote_number || quoteId}-${fingerprint}.pdf`;
    };

    const previousPath: string | null = ownerRow.pdf_storage_path ?? null;
    let storagePath = await outputPath();
    if (!forceRender && quoteData.quote_number && previousPath === storagePath
      && ownerRow.pdf_generation_status === 'completed') {
      const { data: cached } = await supabase.storage
        .from('pdf-documents')
        .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
      if (cached?.signedUrl) {
        return jsonResponse({
          success: true,
          quote_number: quoteData.quote_number,
          pdf_url: cached.signedUrl,
          pdf_storage_path: storagePath,
        });
      }
    }

    rendering = true;
    // Mark as generating (this also triggers the quote_number auto-generation)
    await supabase
      .from('quotes')
      .update({
        pdf_generation_status: 'generating',
        updated_at: new Date().toISOString(),
      })
      .eq('id', quoteId);

    const { data: updatedQuote } = await supabase
      .from('quotes')
      .select('quote_number')
      .eq('id', quoteId)
      .single();
    if (updatedQuote?.quote_number && updatedQuote.quote_number !== quoteData.quote_number) {
      quoteData.quote_number = updatedQuote.quote_number;
      storagePath = await outputPath();
    }

    // Fetch template images (+ optional workspace logo) in parallel
    const [coverBytes, introBytes, bgBytes, backBytes, logoBytes] = await Promise.all([
      fetchTemplateImage(supabase, branding.cover_image_path),
      fetchTemplateImage(supabase, branding.intro_page_path),
      fetchTemplateImage(supabase, branding.content_page_path),
      fetchTemplateImage(supabase, branding.backcover_image_path),
      logoPath ? fetchStorageFile(supabase, 'generation-images', logoPath) : Promise.resolve(null),
    ]);

    // Fetch per-item thumbnails (catalog product image or custom_image_url), in
    // parallel. Each is optional — a failure renders a blank cell, never fails.
    const itemImageBytes: Record<string, Uint8Array> = {};
    await Promise.all(
      quoteData.items
        .filter((it) => it.image_url)
        .map(async (it) => {
          const bytes = await fetchImageBytesFromUrl(it.image_url as string);
          if (bytes) itemImageBytes[it.id] = bytes;
        }),
    );

    const illustrationImages: Record<string, Uint8Array> = {};
    await Promise.all(
      quoteData.items
        .filter((it) => it.sample_render)
        .map(async (it) => {
          const bytes = await fetchStorageFile(supabase, 'generation-images', it.sample_render!.path);
          if (bytes) illustrationImages[`sample:${it.id}`] = bytes;
        }),
    );

    // Build the PDF via the unified branded-document renderer.
    const { pdfBytes } = await renderBrandedDocument(mapQuoteToBrandedDoc(quoteData, branding), {
      coverBytes, introBytes, contentBgBytes: bgBytes, backCoverBytes: backBytes, logoBytes,
      itemImages: itemImageBytes, illustrationImages,
    });

    const { error: uploadError } = await supabase.storage
      .from('pdf-documents')
      .upload(storagePath, pdfBytes, {
        contentType: 'application/pdf',
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Failed to upload PDF: ${uploadError.message}`);
    }

    // Generate signed URL (7-day expiry)
    const { data: signedUrl } = await supabase.storage
      .from('pdf-documents')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7);

    // Update quote record
    await supabase
      .from('quotes')
      .update({
        pdf_storage_path: storagePath,
        pdf_generated_at: new Date().toISOString(),
        pdf_generation_status: 'completed',
        updated_at: new Date().toISOString(),
      })
      .eq('id', quoteId);

    supabase.from('quote_analytics_events').insert({
      event_type: 'downloaded',
      view_context: isSeller ? 'admin' : 'customer',
      quote_id: quoteId,
      user_id: auth.userId ?? null,
      session_id: auth.userId ?? 'server',
      source_page: 'generate-quote-pdf',
      metadata: { method: 'server_generate', quote_number: quoteData.quote_number ?? null },
    }).then(() => {});

    if (storagePath !== previousPath && ownerRow.user_id) {
      emitFlowEvent('quote_pdf_generated', {
        user_id: ownerRow.user_id,
        workspace_id: ownerRow.workspace_id ?? null,
        type: 'pdf_ready',
        title: 'Your quote PDF is ready',
        body: `Quote ${quoteData.quote_number || ''} PDF has been generated and is ready to download.`,
        action_url: `/quotes/${quoteId}`,
        quote_id: quoteId,
      }).catch(() => {});
    }

    const response: QuotePDFResponse = {
      success: true,
      quote_number: quoteData.quote_number || undefined,
      pdf_url: signedUrl?.signedUrl,
      pdf_storage_path: storagePath,
    };

    return jsonResponse(response);
  } catch (error) {
    console.error('PDF generation error:', error);

    if (rendering) {
      await supabase
        .from('quotes')
        .update({
          pdf_generation_status: 'failed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', quoteId);
    }

    // Honor HttpError status (e.g. 400 for "quote has no items" / unpriced items) so
    // genuine client errors aren't reported as 500s / Sentry noise.
    const status = (error as any)?.status && Number.isInteger((error as any).status) ? (error as any).status : 500;
    return jsonResponse(
      {
        success: false,
        error: error instanceof Error ? error.message : 'PDF generation failed',
      },
      status
    );
  }
}));

// A representative sample quote for the PDF Design Template preview. Covers the
// visible surfaces (multiple line items, FF&E fields, discount, VAT, notes) so the
// admin sees a faithful render of the template without a real quote.
function buildSampleQuote(workspaceId: string | null, vatRate: number): QuoteData {
  const items = [
    // #374 — the samples carry a third axis so the admin previewing a template sees what a real
    // variant line looks like. Before Phase 6 a document could only ever show size and colour,
    // so a preview built from those two flattered every template.
    { name: 'Porcelain Tile — Carrara', sku: 'TIL-CAR-60', size: '60×60 cm', color: 'White', extra: 'Matt', qty: 40, unit: 'm²', price: 28.5, room: 'Bathroom' },
    { name: 'Oak Engineered Flooring', sku: 'FLR-OAK-14', size: '1900×190 mm', color: 'Natural', extra: 'Brushed & oiled', qty: 55, unit: 'm²', price: 42.0, room: 'Living room' },
    { name: 'Matt Black Mixer Tap', sku: 'TAP-BLK-01', size: null, color: 'Matt black', extra: null, qty: 3, unit: 'pcs', price: 89.0, room: 'Kitchen' },
  ];
  let subtotal = 0;
  const itemData = items.map((it, i) => {
    const lineTotal = Math.round(it.qty * it.price * 100) / 100;
    subtotal += lineTotal;
    return {
      id: `sample-${i}`, product_name: composeLineName(it.name, [it.color, it.extra, it.size]) ?? it.name,
      description: 'Sample line item for template preview.',
      sku: it.sku, selected_size: it.size, selected_color: it.color, quantity: it.qty, unit: it.unit,
      variant_label: null,
      unit_price: it.price, discounted_price: null, line_total: lineTotal, notes: null, pricing_status: 'priced',
      image_url: null, room: it.room, dimensions: it.size, installation_requirements: null, delivery_date: null,
    };
  });
  subtotal = Math.round(subtotal * 100) / 100;
  const vatAmount = Math.round(subtotal * vatRate) / 100;
  const grandTotal = Math.round((subtotal + vatAmount) * 100) / 100;
  return {
    id: 'preview', user_id: 'preview', workspace_id: workspaceId ?? undefined,
    name: 'Sample Quote — Template Preview', quote_number: 'PREVIEW-0001', status: 'draft', notes: 'This is a preview of your PDF Design Template. Replace the images and details in Quote Settings.',
    subtotal, vat_rate: vatRate, vat_amount: vatAmount, grand_total: grandTotal, cash_discount_pct: 0,
    currency: 'EUR', expires_at: '2030-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
    items: itemData,
    client: {
      contact_name: 'Sample Client', company_name: 'Acme Interiors Ltd', email: 'client@example.com',
      phone: '+30 210 0000000', address: '123 Sample Street', city: 'Athens', postal_code: '10431',
      country: 'Greece', vat_number: 'EL000000000', extra: [],
    },
    custom_fields: [],
  };
}

