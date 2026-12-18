/** catalog-access */
import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { getTrustedClientIp } from '../_shared/client-ip.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { recordPageEvent } from '../_shared/document-events.ts';
import { fetchBrandingConfig } from '../_shared/pdf/branding.ts';
import { escapeLike } from '../_shared/searchFold.ts';
import { hasSourcePdfMoney, readerVisiblePrice, readerVisibleSpecs } from '../_shared/catalogSourcePrices.generated.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const TOKEN_TTL_DAYS = 30;
const TOKEN_TTL_MS = TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

interface RequestBody {
  action: 'request' | 'verify' | 'public_meta' | 'public_body' | 'track_view' | 'track_download';
  /** Workspace segment of `/c/<handle>/<slug>`. Absent on a link shared before the URL was scoped. */
  handle?: string;
  slug?: string;
  email?: string;
  token?: string;
  metadata?: Record<string, any>;
}

// Workspace identity is canonical in finance_settings, and the workspace is the CATALOG's own —
// `presentation_catalogs.workspace_id`, never a guess at the owner's primary membership. A
// multi-workspace owner sharing a catalog otherwise gets another company's branding on it.
async function resolveOwnerBranding(supabase: any, workspaceId: string | null): Promise<{ logo_url: string | null; company_name: string | null; contact_line: string | null }> {
  const empty = { logo_url: null, company_name: null, contact_line: null };
  if (!workspaceId) return empty;
  const { data: fs } = await supabase.from('finance_settings').select('business_name, business_logo_path, branding_contact_line').eq('workspace_id', workspaceId).maybeSingle();
  const logo_url = fs?.business_logo_path ? supabase.storage.from('generation-images').getPublicUrl(fs.business_logo_path).data.publicUrl : null;
  return { logo_url, company_name: fs?.business_name ?? null, contact_line: fs?.branding_contact_line ?? null };
}

const TEMPLATE_BUCKET = 'quote-templates';
/** quote-templates is private; re-signed on every read, never persisted (pipeline rule 7). */
const TEMPLATE_URL_TTL = 60 * 60 * 24;

export interface TemplateArt {
  cover_image_url: string | null;
  content_background_url: string | null;
  back_cover_image_url: string | null;
  /** Cover width/height, so the page hero reserves the template's own aspect. */
  page_aspect: number | null;
}

/**
 * The page dresses itself in the SAME template the PDF renders with — cover, inside-page
 * background, back cover — resolved through `fetchBrandingConfig`, the one source
 * `generate-catalog-pdf` reads. Looking the template up a second way here is exactly how
 * the page and the download would start to disagree about what the document looks like.
 *
 * Decoration only: any failure returns empty rather than failing the gate.
 */
async function resolveTemplateArt(supabase: any, workspaceId: string | null): Promise<TemplateArt> {
  const empty: TemplateArt = { cover_image_url: null, content_background_url: null, back_cover_image_url: null, page_aspect: null };
  if (!workspaceId) return empty;
  try {
    const b = await fetchBrandingConfig(supabase, workspaceId);
    const sign = async (path: string | null | undefined): Promise<string | null> => {
      if (!path) return null;
      const { data } = await supabase.storage.from(TEMPLATE_BUCKET).createSignedUrl(path, TEMPLATE_URL_TTL);
      return data?.signedUrl ?? null;
    };
    const [cover, background, back] = await Promise.all([
      sign(b.cover_image_path), sign(b.content_page_path), sign(b.backcover_image_path),
    ]);
    return {
      cover_image_url: cover,
      content_background_url: background,
      back_cover_image_url: back,
      page_aspect: b.cover_width && b.cover_height ? b.cover_width / b.cover_height : null,
    };
  } catch {
    return empty;
  }
}

/** What an email-gated VIEWER may see of a catalog (#364 EX-4). */
function projectCatalogForViewer(catalog: Record<string, any>, pdfUrl: string | null, art: TemplateArt) {
  const sections = Array.isArray(catalog.body_data?.sections) ? catalog.body_data.sections : [];
  const showSourcePrices = catalog.show_source_prices === true;
  const specTables = Array.isArray(catalog.body_data?.spec_tables) ? catalog.body_data.spec_tables : [];
  return {
    // The template the PDF renders with, so the page reads as the same document.
    template: art,
    id: catalog.id,
    slug: catalog.slug,
    title: catalog.title,
    subtitle: catalog.subtitle,
    description: catalog.description,
    cover_data: {
      // The catalog's own cover wins; with none set the workspace PDF template's cover is
      // the default, which is what the downloaded PDF opens with.
      cover_image_url: catalog.cover_data?.cover_image_url ?? art.cover_image_url ?? null,
      date: catalog.cover_data?.date ?? null,
    },
    body_data: {
      sections: sections.map((section: any) => ({
        id: section?.id ?? null,
        title: section?.title ?? null,
        intro: section?.intro ?? null,
        materials: (Array.isArray(section?.materials) ? section.materials : []).map((m: any) => ({
          id: m?.id ?? null,
          name: m?.name ?? null,
          description: m?.description ?? null,
          image_url: m?.image_url ?? null,
          price: readerVisiblePrice(m, showSourcePrices),
          currency: m?.currency ?? null,
          // `specs` IS the spec block the card prints. `specs_raw` — the unparsed extraction
          // output it was derived from — is not.
          specs: readerVisibleSpecs(m, showSourcePrices),
        })),
      })),
      // Technical-specification tables. Same allowlist discipline as the materials
      // above: title + label/value only, never the group object as jsonb wrote it.
      spec_tables: specTables.map((t: any) => ({
        title: t?.title ?? null,
        rows: (Array.isArray(t?.rows) ? t.rows : []).map((r: any) => ({
          label: r?.label ?? null,
          value: r?.value ?? null,
        })),
      })),
      spec_title: catalog.body_data?.spec_title ?? null,
      prices_include_vat: catalog.body_data?.prices_include_vat === true,
    },
    back_cover_data: {
      closing_message: catalog.back_cover_data?.closing_message ?? null,
      contact_line: catalog.back_cover_data?.contact_line ?? null,
    },
    pdf_url: pdfUrl,
  };
}



/**
 * A live download link for the catalog's PDF, rebuilding the file first if the storage-retention
 * sweep purged it.
 *
 * Shared by the email-gated path and the open one. Left inline in `verify`, an open catalog whose
 * PDF had been reaped would hand its reader a dead link while the gated catalog beside it healed
 * itself on the first view. Best-effort throughout: the page renders from `body_data` regardless.
 */
async function resolveCatalogPdfUrl(supabase: any, catalog: any): Promise<string | null> {
  let path: string | null = catalog.pdf_storage_path;
  const wantSourcePrices = catalog.show_source_prices === true;
  const priceSensitive = hasSourcePdfMoney(catalog.body_data?.sections);
  const pdfMatches = (rendered: boolean | null | undefined) => !priceSensitive || rendered === wantSourcePrices;
  if (!path || !pdfMatches(catalog.pdf_shows_source_prices)) {
    path = null;
    try {
      // The renderer accepts the service-role key (cross-tenant 'secret' level); credit-free.
      await fetch(`${supabaseUrl}/functions/v1/generate-catalog-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supabaseServiceKey}` },
        body: JSON.stringify({ catalog_id: catalog.id, regenerate: true }),
      });
      const { data: fresh } = await supabase
        .from('presentation_catalogs').select('pdf_storage_path, pdf_shows_source_prices').eq('id', catalog.id).maybeSingle();
      path = fresh && pdfMatches(fresh.pdf_shows_source_prices) ? fresh.pdf_storage_path ?? null : null;
    } catch (_) {
      /* best-effort */
    }
  }
  if (!path) return null;
  const signed = await supabase.storage.from('pdf-documents').createSignedUrl(path, 604800);
  return signed?.data?.signedUrl ?? null;
}

/**
 * A view of an OPEN catalog — the same three writes the gated path makes, minus the identity it
 * does not have. `email`/`matched_user_id` are null and `matched_kind` is 'open': a visitor we
 * genuinely cannot name, recorded as such rather than left out of the funnel. An open catalog
 * whose Visitors tab stayed empty would read as a page nobody opened.
 */
async function recordOpenView(supabase: any, req: Request, catalog: any, trustedIp: string) {
  const ip = trustedIp === 'unknown' ? null : trustedIp;
  const ua = req.headers.get('user-agent') || null;

  // supabase-js RETURNS `{error}`, it does not throw. Unread, a rejected insert here is the
  // silent-zero shape exactly: `catalog_increment_view_count` below still bumps, so the tile
  // reports views next to a Visitors table that stayed empty. It did — the `open` value was
  // missing from the catalog_access_match_kind enum and two views vanished without a sound.
  const { error: viewErr } = await supabase.from('catalog_view_events').insert({
    catalog_id: catalog.id,
    access_log_id: null,
    event_type: 'page_view',
    email: null,
    matched_user_id: null,
    matched_kind: 'open',
    cookie_token: null,
    ip_address: ip,
    user_agent: ua,
    metadata: {},
  });
  if (viewErr) console.error('[catalog-access] open view event insert failed:', viewErr.message);

  recordPageEvent(supabase, req, 'viewed', {
    entityType: 'catalog',
    entityId: catalog.id,
    workspaceId: catalog.workspace_id,
    ownerUserId: catalog.workspace_id ? null : catalog.owner_user_id,
    actorEmail: null,
    actorUserId: null,
    metadata: { surface: 'public_catalog', matched_kind: 'open' },
  }).catch(() => {});

  await supabase.rpc('catalog_increment_view_count', { p_catalog_id: catalog.id })
    .then(({ error }: { error: unknown }) => {
      if (error) console.warn('[catalog-access] open view_count bump failed:', error);
    });
}

/**
 * The catalog behind `/c/<handle>/<slug>`.
 *
 * A slug is unique WITHIN a workspace, so the handle is part of the key. `handle` is absent only
 * on a link shared before the URL carried one: those still resolve, by slug alone, and the caller
 * redirects to the canonical URL. Once two workspaces share a slug that lookup is genuinely
 * ambiguous, and an ambiguous legacy link resolves to NOTHING rather than to a coin flip — serving
 * one tenant's catalog to the other's customer is the failure this scoping exists to prevent.
 */
async function resolveCatalog(
  supabase: any,
  handle: string | undefined,
  slug: string,
  columns: string,
): Promise<{ catalog: any | null; canonicalHandle: string | null }> {
  if (handle) {
    const { data: ws } = await supabase
      .from('workspaces').select('id, public_handle').eq('public_handle', handle.toLowerCase()).maybeSingle();
    if (!ws) return { catalog: null, canonicalHandle: null };
    const { data } = await supabase
      .from('presentation_catalogs').select(columns)
      .eq('workspace_id', ws.id).eq('slug', slug).maybeSingle();
    return { catalog: data ?? null, canonicalHandle: ws.public_handle ?? null };
  }

  const { data: rows } = await supabase
    .from('presentation_catalogs').select(columns)
    .eq('slug', slug).eq('status', 'published').limit(2);
  if (!rows || rows.length !== 1) return { catalog: null, canonicalHandle: null };
  const { data: ws } = await supabase
    .from('workspaces').select('public_handle').eq('id', rows[0].workspace_id).maybeSingle();
  return { catalog: rows[0], canonicalHandle: ws?.public_handle ?? null };
}

Deno.serve(withApiLogging('catalog-access', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    const body: RequestBody = await req.json();
    if (!body.action || !body.slug) return jsonResponse({ error: 'action and slug are required' }, 400);

    const slug = body.slug.toLowerCase().trim();
    // `verify` / `track_*` resolve the catalog from the TOKEN and only check the slug matches, so
    // the handle is a resolution input for `public_meta` and `request` alone.
    const handle = body.handle?.toLowerCase().trim() || undefined;

    if (body.action === 'public_meta') {
      const { catalog, canonicalHandle } = await resolveCatalog(
        supabase, handle, slug,
        'id, owner_user_id, workspace_id, title, subtitle, description, cover_data, status, access_mode');
      if (!catalog || catalog.status !== 'published') return jsonResponse({ error: 'Not found' }, 404);

      const [branding, art] = await Promise.all([
        resolveOwnerBranding(supabase, catalog.workspace_id ?? null),
        resolveTemplateArt(supabase, catalog.workspace_id ?? null),
      ]);

      return jsonResponse({
        // What the URL SHOULD be. A legacy `/c/<slug>` link redirects onto it rather than living
        // on as a second address for the same page.
        canonical_handle: canonicalHandle,
        // The page draws an email form for 'allowlist'/'any_email' and none for 'open'. Reported
        // rather than inferred: the client must never be the thing that decides this.
        access_mode: catalog.access_mode ?? 'allowlist',
        title: catalog.title,
        subtitle: catalog.subtitle,
        cover_image_url: catalog.cover_data?.cover_image_url || art.cover_image_url || null,
        branding: {
          logo_url: branding.logo_url,
          company_name: branding.company_name,
        },
      });
    }

    /**
     * The whole document, for a catalog whose owner has opened it. Re-reads `access_mode` from the
     * row and refuses anything but 'open' — the absence of a token is not what makes this safe,
     * the server-side mode check is, and a client asking for it proves nothing.
     *
     * Returns the SAME `projectCatalogForViewer` projection the gated path returns, so opening a
     * catalog can never expose a field the email-gated one withholds.
     */
    if (body.action === 'public_body') {
      const { catalog } = await resolveCatalog(
        supabase, handle, slug,
        'id, owner_user_id, workspace_id, slug, title, subtitle, description, cover_data, '
        + 'body_data, back_cover_data, status, pdf_url, pdf_storage_path, access_mode, show_source_prices, pdf_shows_source_prices');
      if (!catalog || catalog.status !== 'published') return jsonResponse({ error: 'Not found' }, 404);
      if (catalog.access_mode !== 'open') {
        // Not 403: a catalog that is not open should look, to an unauthenticated caller, exactly
        // like one that does not exist.
        return jsonResponse({ error: 'Not found' }, 404);
      }

      const [pdfUrl, art, branding] = await Promise.all([
        resolveCatalogPdfUrl(supabase, catalog),
        resolveTemplateArt(supabase, catalog.workspace_id ?? null),
        resolveOwnerBranding(supabase, catalog.workspace_id ?? null),
      ]);

      const trustedIp = getTrustedClientIp(req);
      await recordOpenView(supabase, req, catalog, trustedIp);

      return jsonResponse({
        granted_access: true,
        access_mode: 'open',
        catalog: projectCatalogForViewer(catalog, pdfUrl, art),
        branding,
      });
    }

    if (body.action === 'request') {
      if (!body.email || !isLikelyEmail(body.email)) {
        return jsonResponse({ error: 'Valid email is required' }, 400);
      }
      const email = normalizeEmail(body.email);

      const { catalog } = await resolveCatalog(
        supabase, handle, slug, 'id, status, owner_user_id, workspace_id, access_mode');
      if (!catalog || catalog.status !== 'published') {
        return jsonResponse({ granted_access: false });
      }

      // The trusted hop. This is an access-log entry, not a quota — but a recorded address the
      // VISITOR chose is evidence that says who opened a private catalog while actually
      // reporting what they put in a header.
      const trusted = getTrustedClientIp(req);
      const ip = trusted === 'unknown' ? null : trusted;
      const ua = req.headers.get('user-agent') || null;

      // Scope every membership / CRM lookup to the CATALOG's workspace (#364 EX-3). This used
      // to be the owner's EARLIEST active membership: for a multi-workspace owner it decided
      // who may read a catalog using a different tenant's contact list entirely — the same
      // first-workspace mistake as `CM-22` in #359, except here it is the access decision.
      /** THROTTLE THE ORACLE. */
      const RL_WINDOW_MS = 10 * 60_000;
      const RL_MAX_FAILED_PER_IP = 10;
      const RL_MAX_FAILED_PER_CATALOG = 60;
      const rlSince = new Date(Date.now() - RL_WINDOW_MS).toISOString();

      const [{ count: ipFails, error: ipErr }, { count: catFails, error: catErr }] = await Promise.all([
        ip
          ? supabase.from('catalog_access_log').select('id', { count: 'exact', head: true })
              .eq('ip_address', ip).eq('granted_access', false).gte('created_at', rlSince)
          : Promise.resolve({ count: 0, error: null }),
        supabase.from('catalog_access_log').select('id', { count: 'exact', head: true })
          .eq('catalog_id', catalog.id).eq('granted_access', false).gte('created_at', rlSince),
      ]);
      // An unanswerable count is not a zero — and the load that breaks this query is the sweep it
      // exists to stop. Refuse rather than open the gate.
      if (ipErr || catErr) {
        console.error('[catalog-access] throttle count failed — refusing (fail closed):',
          ipErr?.message ?? catErr?.message);
        return jsonResponse({ error: 'Too many attempts. Please wait a few minutes and try again.' }, 429);
      }
      if ((ipFails ?? 0) >= RL_MAX_FAILED_PER_IP || (catFails ?? 0) >= RL_MAX_FAILED_PER_CATALOG) {
        // Deliberately identical wording whatever the reason, and returned BEFORE the lookup runs:
        // a throttle that answers differently depending on which limit was hit is a smaller oracle,
        // not no oracle.
        return jsonResponse({ error: 'Too many attempts. Please wait a few minutes and try again.' }, 429);
      }

      /**
       * `any_email` captures the visitor instead of checking them. The address is still recorded
       * and still rate-limited above — it just stops being a credential.
       *
       * Deliberately NOT expressed as "resolveEmailMatch, then override on denial": that shape
       * loses which of the four rules matched, so a CRM contact opening an `any_email` catalog
       * would be filed as an anonymous lead and the Visitors tab would stop naming customers we
       * know. Match first, and only rescue the denial.
       */
      const matched = await resolveEmailMatch(supabase, catalog.id, email, catalog.workspace_id ?? null);
      const mode = catalog.access_mode ?? 'allowlist';
      const match = (!matched.granted && (mode === 'any_email' || mode === 'open'))
        ? { ...matched, granted: true, kind: 'lead' as const }
        : matched;

      const tokenStr = match.granted ? generateToken() : null;
      const expiresAt = match.granted ? new Date(Date.now() + TOKEN_TTL_MS).toISOString() : null;

      const { data: gateRow, error: gateErr } = await supabase.from('catalog_access_log').insert({
        catalog_id: catalog.id,
        email,
        matched_kind: match.kind,
        matched_user_id: match.userId,
        matched_crm_contact_id: match.crmContactId,
        matched_crm_company_id: match.crmCompanyId,
        matched_grant_id: match.grantId,
        granted_access: match.granted,
        ip_address: ip,
        user_agent: ua,
        cookie_token: tokenStr,
        cookie_expires_at: expiresAt,
      }).select('id').single();

      // The access log row is the server-side record of the issued token. If it failed
      // to persist, the token we'd hand back can't be validated later — fail closed.
      if (gateErr || (match.granted && !gateRow?.id)) {
        console.error('[catalog-access] Failed to persist access log row:', gateErr);
        return jsonResponse({ error: 'Failed to record access; please retry.' }, 500);
      }

      if (match.granted) {
        // Bump unique-email counter only when this is the first grant for
        // this email/catalog pair (RPC handles the conditional logic).
        await supabase.rpc('catalog_bump_unique_email_count', {
          p_catalog_id: catalog.id,
          p_email: email,
        }).then(({ error }) => {
          if (error) console.warn('[catalog-access] unique_email_count bump failed:', error.message);
        });
      }

      return jsonResponse({
        granted_access: match.granted,
        token: tokenStr,
        expires_at: expiresAt,
        match_kind: match.kind,
        access_log_id: gateRow?.id ?? null,
      });
    }

    if (body.action === 'track_view' || body.action === 'track_download') {
      if (!body.token) return jsonResponse({ tracked: false, error: 'token required' }, 400);

      const { data: log } = await supabase
        .from('catalog_access_log')
        .select('id, catalog_id, email, granted_access, cookie_expires_at, matched_user_id, matched_kind')
        .eq('cookie_token', body.token)
        .maybeSingle();
      if (!log || !log.granted_access) return jsonResponse({ tracked: false }, 200);
      if (log.cookie_expires_at && new Date(log.cookie_expires_at) < new Date()) {
        return jsonResponse({ tracked: false, reason: 'token_expired' });
      }

      const { data: catalog } = await supabase
        .from('presentation_catalogs')
        // workspace_id / owner_user_id are needed for the delivery trail's tenancy —
        // record_document_event rejects an event with neither, and a catalog row
        // predating the workspace backfill still has an owner.
        .select('id, slug, status, workspace_id, owner_user_id')
        .eq('id', log.catalog_id)
        .maybeSingle();
      if (!catalog || catalog.status !== 'published' || catalog.slug !== slug) {
        return jsonResponse({ tracked: false }, 200);
      }

      const trustedIp = getTrustedClientIp(req);
      const ip = trustedIp === 'unknown' ? null : trustedIp;
      const ua = req.headers.get('user-agent') || null;
      const eventType = body.action === 'track_view' ? 'page_view' : 'pdf_download';

      await supabase.from('catalog_view_events').insert({
        catalog_id: catalog.id,
        access_log_id: log.id,
        event_type: eventType,
        email: log.email,
        matched_user_id: log.matched_user_id,
        matched_kind: log.matched_kind,
        cookie_token: body.token,
        ip_address: ip,
        user_agent: ua,
        metadata: body.metadata || {},
      });

      // Delivery trail — the source the catalog list reads. `catalog_view_events`
      // stays as the catalog module's own funnel detail (access-log correlation,
      // cookie stitching, matched_kind); this answers the narrower question the
      // list column asks, in the same shape as every other document.
      recordPageEvent(supabase, req, eventType === 'page_view' ? 'viewed' : 'downloaded', {
        entityType: 'catalog',
        entityId: catalog.id,
        workspaceId: catalog.workspace_id,
        ownerUserId: catalog.workspace_id ? null : catalog.owner_user_id,
        actorEmail: log.email,
        actorUserId: log.matched_user_id,
        metadata: { surface: 'public_catalog', matched_kind: log.matched_kind },
      }).catch(() => {});

      // Atomic view counter — only bumped on page_view events; pdf_download
      // is a separate dimension shown alongside on the operations screen.
      if (eventType === 'page_view') {
        await supabase.rpc('catalog_increment_view_count', {
          p_catalog_id: catalog.id,
        }).then(({ error }) => {
          if (error) console.warn('[catalog-access] view_count bump failed:', error.message);
        });
      }

      return jsonResponse({ tracked: true, event_type: eventType });
    }

    if (body.action === 'verify') {
      if (!body.token) return jsonResponse({ granted_access: false }, 200);

      const { data: log } = await supabase
        .from('catalog_access_log')
        .select('catalog_id, email, granted_access, cookie_expires_at, matched_kind')
        .eq('cookie_token', body.token)
        .maybeSingle();

      if (!log || !log.granted_access) return jsonResponse({ granted_access: false });
      if (log.cookie_expires_at && new Date(log.cookie_expires_at) < new Date()) {
        return jsonResponse({ granted_access: false, reason: 'token_expired' });
      }

      const { data: catalog } = await supabase
        .from('presentation_catalogs')
        .select('id, owner_user_id, workspace_id, slug, title, subtitle, description, cover_data, body_data, back_cover_data, status, pdf_url, pdf_storage_path, access_mode, show_source_prices, pdf_shows_source_prices')
        .eq('id', log.catalog_id)
        .maybeSingle();
      if (!catalog || catalog.status !== 'published' || catalog.slug !== slug) {
        return jsonResponse({ granted_access: false });
      }

      // Immediate revocation: a 30-day cookie token must not outlive the access that
      // produced it. Re-validate that the email STILL matches (grant revoked, CRM contact
      // removed, or workspace membership lost since the token was minted) using the SAME
      // resolution — and the same workspace — as the original `request` grant.
      const recheck = await resolveEmailMatch(supabase, catalog.id, normalizeEmail(log.email), catalog.workspace_id ?? null);
      const mode = catalog.access_mode ?? 'allowlist';
      const leadStillAdmitted = log.matched_kind === 'lead' && (mode === 'any_email' || mode === 'open');
      if (!recheck.granted && !leadStillAdmitted) {
        return jsonResponse({ granted_access: false, reason: 'access_revoked' });
      }

      const catalogPdfUrl = await resolveCatalogPdfUrl(supabase, catalog);

      const [branding, art] = await Promise.all([
        resolveOwnerBranding(supabase, catalog.workspace_id ?? null),
        resolveTemplateArt(supabase, catalog.workspace_id ?? null),
      ]);

      return jsonResponse({
        granted_access: true,
        email: log.email,
        catalog: projectCatalogForViewer(catalog, catalogPdfUrl, art),
        branding: {
          logo_url: branding.logo_url,
          company_name: branding.company_name,
          contact_line: branding.contact_line,
        },
      });
    }

    return jsonResponse({ error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('[catalog-access] error:', err);
    return jsonResponse({ error: err instanceof Error ? err.message : 'Access failed' }, 500);
  }
}));

interface MatchResult {
  granted: boolean;
  // 'lead' is a stranger let through by an `any_email` catalog — granted, but named by
  // nothing except the address they typed. Kept distinct from the four allowlist rules so
  // the Visitors tab can still say which customers we already knew.
  kind: 'platform_user' | 'crm_contact' | 'crm_company' | 'email_grant' | 'lead' | 'denied';
  userId: string | null;
  crmContactId: string | null;
  crmCompanyId: string | null;
  grantId: string | null;
}

/**
 * `workspaceId` is the CATALOG's workspace and is REQUIRED for the membership and CRM checks.
 *
 * The old signature made it optional, and the unscoped branches were not a degraded mode — they
 * were a different, much wider rule: any platform user's email anywhere on the instance matched,
 * and the CRM lookups searched every tenant's contacts and companies. Absent a workspace we now
 * fall through to the per-catalog `catalog_email_grants` allowlist, which is scoped by
 * construction. Fail closed: an unresolved tenant withholds access, it does not widen it.
 */
async function resolveEmailMatch(supabase: any, catalogId: string, email: string, workspaceId: string | null): Promise<MatchResult> {
  if (!isLikelyEmail(email)) {
    return { granted: false, kind: 'denied', userId: null, crmContactId: null, crmCompanyId: null, grantId: null };
  }
  const emailPattern = escapeLike(email);
  if (workspaceId) {
    // Check 1: platform user who is a member of the catalog's workspace
    const { data: members } = await supabase
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspaceId)
      .eq('status', 'active');
    const memberIds = (members || []).map((m: any) => m.user_id);
    if (memberIds.length > 0) {
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('user_id')
        .ilike('email', emailPattern)
        .in('user_id', memberIds)
        .limit(1)
        .maybeSingle();
      if (profile?.user_id) {
        return { granted: true, kind: 'platform_user', userId: profile.user_id, crmContactId: null, crmCompanyId: null, grantId: null };
      }
    }

    // Check 2: CRM contact in the catalog's workspace
    const { data: contact } = await supabase.from('crm_contacts').select('id')
      .ilike('email', emailPattern).eq('workspace_id', workspaceId).limit(1).maybeSingle();
    if (contact?.id) {
      return { granted: true, kind: 'crm_contact', userId: null, crmContactId: contact.id, crmCompanyId: null, grantId: null };
    }

    // Check 3: CRM company in the catalog's workspace
    const { data: company } = await supabase.from('crm_companies').select('id')
      .ilike('email', emailPattern).eq('workspace_id', workspaceId).limit(1).maybeSingle();
    if (company?.id) {
      return { granted: true, kind: 'crm_company', userId: null, crmContactId: null, crmCompanyId: company.id, grantId: null };
    }
  }

  const { data: grants } = await supabase
    .from('catalog_email_grants')
    .select('id, expires_at, revoked_at')
    .eq('catalog_id', catalogId)
    .ilike('email', emailPattern);
  const grant = (grants || []).find((g: any) => !g.revoked_at && (!g.expires_at || new Date(g.expires_at) > new Date()));
  if (grant?.id) {
    return { granted: true, kind: 'email_grant', userId: null, crmContactId: null, crmCompanyId: null, grantId: grant.id };
  }

  return { granted: false, kind: 'denied', userId: null, crmContactId: null, crmCompanyId: null, grantId: null };
}

function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Matchers compare case-insensitively via `.ilike`; with `%*\` refused and `_` escaped, that is exact equality. */
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const LIKE_PATTERN_CHARS = /[%*\\]/;

/** PostgREST reads `*` as `%` inside a like filter, which `escapeLike` does not cover. `_` is a real email character and stays escaped. */
function isLikelyEmail(email: string): boolean {
  return !LIKE_PATTERN_CHARS.test(email) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

