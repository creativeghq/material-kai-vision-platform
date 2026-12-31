// lands (prior CI run no-op'd this function under parallel deploy).
import type { DbClient } from '../_shared/supabase-client.ts';
import { createClient } from '@supabase/supabase-js';
import { PDFDocument } from 'pdf-lib';
import { authenticate as authenticateCaller, isServiceRoleRequest } from '../_shared/auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Type, Cache-Control, Connection',
  'Access-Control-Max-Age': '86400',
};

// Authenticate the caller. We accept either:
//   - The service role key (server-to-server from agent-chat / presentation-sheet-tool),
//     in which case ownership is verified upstream when the row is inserted.
//   - A user JWT, in which case the row's `created_by` MUST equal the JWT user.
async function authenticate(req: Request): Promise<{ success: boolean; userId?: string; isService?: boolean; error?: string }> {
  if (isServiceRoleRequest(req)) return { success: true, isService: true };
  if (!req.headers.get('Authorization')) return { success: false, error: 'Missing Authorization header' };

  try {
    const caller = await authenticateCaller(req, { requireUser: true });
    if (!caller.success || !caller.userId) return { success: false, error: caller.error || 'Invalid JWT' };
    return { success: true, userId: caller.userId };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Auth verification failed' };
  }
}
import {
  fetchClientName,
  fetchMoodboard,
  fetchSheetParent,
  fetchOwnerBranding,
  fetchProductChips,
  fetchProjectScopePhases,
  fetchQuoteFfeItems,
  fetchSheet,
  fetchSheets,
  fetchWorkspaceCoverBytes,
  resolveBrandingWorkspaceId,
} from './data-fetcher.ts';
import {
  buildAnnotatedRender,
  buildRoomView,
  buildAreaBreakdown,
  buildColorPalette,
  buildScopeOfWorks,
  buildConceptBoard,
  buildElevationRenderPair,
  buildFfeSchedule,
  buildFullDeckCover,
  buildLightingPlan,
  buildPlumbingPlan,
  buildElectricalPlan,
  buildMaterialBoard,
  buildSheetForDeck,
  sheetLabel,
} from './builders.ts';
import { loadFonts } from './layout.ts';
// TitleBlockData is declared in layout.ts, not types.ts — it was imported from types.ts,
// which does not export it (builders.ts already takes it from layout.ts).
import type { TitleBlockData } from './layout.ts';
import type {
  AnnotationData,
  FixtureSymbolData,
  SheetPdfRequest,
  SheetPdfResponse,
} from './types.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { createSheet, refundSheetCredits, type SheetType } from './create-sheet.ts';
import { buildPropertyBrochurePdf } from './brochure-realestate.ts';
import { snapshotSheetAssets } from '../_shared/sheets/asset-refs.ts';
import { fetchImageGuardedOrNull } from '../_shared/fetch-image.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

async function fetchStoredPdf(supabase: DbClient, path: string): Promise<Uint8Array | null> {
  const { data, error } = await supabase.storage.from('pdf-documents').download(path);
  return error || !data ? null : new Uint8Array(await data.arrayBuffer());
}

Deno.serve(withApiLogging('generate-moodboard-sheet-pdf', async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  const auth = await authenticate(req);
  if (!auth.success) {
    return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  let sheetId = '';
  // When set, a create-mode charge that must be refunded if the render fails.
  let createRefund: { userId: string; sheet_type: string; creditCost: number } | null = null;

  try {
    const body = await req.json() as SheetPdfRequest & {
      action?: 'create' | 'snapshot_assets';
      moodboard_id?: string;
      sheet_type?: SheetType;
      title?: string;
      initial_data?: Record<string, any>;
      user_id?: string;
      auto_enhance?: boolean;
      auto_render?: boolean;
      room_id?: string | null;
      project_id?: string | null;
    };

    // Project-level Client View deck — assembled from sheets across any of the
    // project's moodboards. Same builders, project scope. (Folded in here rather
    // than a separate function — see the merge-functions rule.)
    // Real Estate property brochure. Same pdf-lib/layout stack, property scope + module
    // gates. Folded in here rather than a separate function (merge-functions rule).
    if ((body as any).property_brochure_id) {
      return await buildPropertyBrochurePdf(supabase, auth, String((body as any).property_brochure_id));
    }

    if (body.client_view_id) {
      return await buildClientViewPdf(supabase, auth, body.client_view_id, !!body.regenerate);
    }

    // Sheet CREATE — the single entry the agent tool AND the SheetWizardModal both
    // call. Does ownership + auto-enhance + credits + insert here (no longer in the
    // agent tool), then passive types fall through to the render block below (one
    // renderer); interactive types return for the canvas.
    if (body.action === 'create') {
      const userId = auth.userId ?? body.user_id;
      if (!userId) {
        return jsonResponse({ success: false, error: 'create requires a user (JWT or user_id)' }, 400);
      }
      if ((!body.moodboard_id && !body.project_id) || !body.sheet_type || !body.title) {
        return jsonResponse(
          { success: false, error: 'create requires sheet_type, title and one of moodboard_id / project_id' },
          400,
        );
      }
      const created = await createSheet(supabase, {
        userId,
        moodboard_id: body.moodboard_id ?? null,
        project_id: body.project_id ?? null,
        sheet_type: body.sheet_type,
        title: body.title,
        initial_data: body.initial_data,
        auto_enhance: body.auto_enhance,
        auto_render: body.auto_render,
        room_id: body.room_id ?? null,
      });
      if (!created.ok) {
        return jsonResponse(
          { success: false, error: created.error, ...(created.validation_error ? { validation_error: true } : {}) } as SheetPdfResponse,
          created.status,
        );
      }
      if (created.interactive && !body.auto_render) {
        // Hand off to the canvas — the frontend mounts the editor, then calls
        // generatePdf() once the user finishes.
        return jsonResponse({
          success: true,
          sheet_id: created.sheet_id,
          sheet_type: created.sheet_type,
          is_interactive: true,
          status: 'awaiting_canvas_input',
          initial_data: created.initial_data,
          credits_charged: created.credits_charged,
        } as SheetPdfResponse);
      }
      // Passive (or auto_render): render now via the block below; refund on failure.
      sheetId = created.sheet_id;
      createRefund = { userId, sheet_type: created.sheet_type, creditCost: created.credits_charged };
    }

    sheetId = sheetId || body.sheet_id || '';
    if (!sheetId) {
      return jsonResponse({ success: false, error: 'Missing sheet_id or client_view_id' }, 400);
    }

    // Copy any still-external image into the sheet's private folder (#392).
    if (body.action === 'snapshot_assets') {
      const { data: row } = await supabase
        .from('moodboard_presentation_sheets')
        .select('id, data, created_by')
        .eq('id', sheetId)
        .maybeSingle();
      // 404, not 403 — the same enumeration rule the render path follows.
      if (!row || (!auth.isService && auth.userId && row.created_by !== auth.userId)) {
        return jsonResponse({ success: false, error: 'Sheet not found' }, 404);
      }
      const snap = await snapshotSheetAssets(supabase as any, sheetId, row.data ?? {}, fetchImageGuardedOrNull);
      const copied = Object.keys(snap.report.copied).length;
      if (copied > 0) {
        const { error: writeError } = await supabase
          .from('moodboard_presentation_sheets')
          .update({ data: snap.data })
          .eq('id', sheetId);
        if (writeError) {
          return jsonResponse({ success: false, error: writeError.message }, 500);
        }
      }
      return jsonResponse({
        success: true,
        data: snap.data,
        copied,
        failed: snap.report.failed,
      } as any);
    }

    const sheet = await fetchSheet(supabase, sheetId);

    // Ownership check on user-JWT path. Service-role calls bypass this
    // because the upstream tool already verified moodboard ownership before
    // inserting the row.
    // 404, not 403 — a 403 confirms the id exists, which is an enumeration oracle over other
    // tenants' sheet ids. Same rule create-sheet.ts already follows (#361 `EG-15`).
    if (!auth.isService && auth.userId && sheet.created_by !== auth.userId) {
      return jsonResponse({ success: false, error: 'Sheet not found' }, 404);
    }

    // sheet.data can embed quote_id / product_ids / included_sheet_ids pointing at OTHER tenants.
    // Every embedded fetch is bound to a user: the caller, or for a service-role render (the public
    // share regenerates as the service role) the sheet's creator. No creator → nothing embeds.
    const scopeUserId = (auth.isService ? sheet.created_by : auth.userId) ?? NIL_UUID;
    const scopeWorkspaceIds = await activeWorkspaceIds(supabase, scopeUserId);
    const quoteScope = { userId: scopeUserId, workspaceIds: scopeWorkspaceIds };

    await supabase
      .from('moodboard_presentation_sheets')
      .update({ status: 'generating' })
      .eq('id', sheetId);

    // Either parent — a technical plan hangs off the project, not a moodboard.
    const parent = await fetchSheetParent(supabase, sheet);
    // Brand under the owning PROJECT's workspace (deterministic); fall back to the
    // creator's oldest membership only when the sheet isn't project-linked.
    const brandingWsId = await resolveBrandingWorkspaceId(supabase, parent.project_id, sheet.created_by);
    const branding = sheet.created_by
      ? await fetchOwnerBranding(supabase, sheet.created_by, brandingWsId)
      : undefined;
    const clientName = await fetchClientName(
      supabase, { moodboard_id: sheet.moodboard_id, project_id: parent.project_id }, scopeWorkspaceIds,
    );

    // Refuse to render an empty/no-content PDF. Same content rules as the
    // agent tool's validator. Marks the row as failed and returns 422 instead
    // of uploading a trash file to storage.
    const contentError = validatePdfContent(sheet.sheet_type, sheet.data);
    if (contentError) {
      await supabase
        .from('moodboard_presentation_sheets')
        .update({ status: 'failed', error_message: contentError })
        .eq('id', sheetId);
      if (createRefund) await refundSheetCredits(supabase, createRefund.userId, createRefund.sheet_type, createRefund.creditCost, contentError);
      return jsonResponse({ success: false, error: contentError }, 422);
    }

    const pdfDoc = await PDFDocument.create();
    const fonts = await loadFonts(pdfDoc);

    const td: TitleBlockData = {
      project_title: parent.title,
      sheet_title: sheet.title,
      sheet_label: sheetLabel(sheet.sheet_type),
      // A stored issue date wins over "now". Once a drawing has been issued its
      // date is part of the record — re-rendering it must not silently restamp
      // it to today, which would make two prints of the same revision disagree.
      date_iso: sheet.data?.title_block?.date_iso || new Date().toISOString(),
      client_name: sheet.data?.cover?.client_name || clientName,
      prepared_by: sheet.data?.title_block?.prepared_by,
      checked_by: sheet.data?.title_block?.checked_by,
      revision: sheet.data?.title_block?.revision,
      branding_logo_url: branding?.logo_url,
      branding_company_name: branding?.company_name,
      branding_contact_line: branding?.contact_line,
    };

    let pageCount = 1;

    switch (sheet.sheet_type) {
      case 'material_board': {
        const ids: string[] = sheet.data.product_ids || [];
        const chips = await fetchProductChips(supabase, ids, scopeWorkspaceIds);
        if (sheet.data.chip_descriptions) {
          for (const chip of chips) {
            const custom = sheet.data.chip_descriptions[chip.product_id];
            if (custom) chip.description = custom;
          }
        }
        await buildMaterialBoard(pdfDoc, fonts, td, chips);
        break;
      }
      case 'color_palette':
        buildColorPalette(pdfDoc, fonts, td, sheet.data.swatches || []);
        break;
      case 'concept_board':
        await buildConceptBoard(pdfDoc, fonts, td, sheet.data.layout || []);
        break;
      case 'lighting_plan':
      case 'plumbing_plan':
      case 'electrical_plan': {
        const symbols = sheet.data.symbols || [];
        // Workspace-scoped resolve — a symbol could carry any product_id the
        // client sent, so the schedule must never render a product from another
        // tenant's catalog.
        const symbolProductIds = [...new Set(
          symbols
            .map((s: FixtureSymbolData) => s.product_id)
            .filter((x: string | undefined): x is string => !!x),
        )] as string[];
        const symbolChips = symbolProductIds.length
          ? await fetchProductChips(supabase, symbolProductIds, scopeWorkspaceIds)
          : [];
        const symbolPayload = {
          backdrop: sheet.data.backdrop,
          symbols,
          legend: sheet.data.legend || [],
          runs: sheet.data.runs || [],
          chips: symbolChips,
        };
        if (sheet.sheet_type === 'lighting_plan') await buildLightingPlan(pdfDoc, fonts, td, symbolPayload);
        else if (sheet.sheet_type === 'plumbing_plan') await buildPlumbingPlan(pdfDoc, fonts, td, symbolPayload);
        else await buildElectricalPlan(pdfDoc, fonts, td, symbolPayload);
        break;
      }
      case 'annotated_render': {
        const ids = (sheet.data.annotations || [])
          .map((a: AnnotationData) => a.product_id)
          .filter((x: string | undefined): x is string => !!x);
        const chips = await fetchProductChips(supabase, ids, scopeWorkspaceIds);
        await buildAnnotatedRender(pdfDoc, fonts, td, {
          backdrop_image_url: sheet.data.backdrop_image_url,
          annotations: sheet.data.annotations || [],
          chips,
        });
        break;
      }
      case 'elevation_render_pair':
        await buildElevationRenderPair(pdfDoc, fonts, td, {
          elevation_image_url: sheet.data.elevation_image_url,
          render_image_url: sheet.data.render_image_url,
          dimensions: sheet.data.dimensions || [],
          tile_callouts: sheet.data.tile_callouts || [],
        });
        break;
      case 'ffe_schedule': {
        let items = sheet.data.items || [];
        if (sheet.data.quote_id && items.length === 0) {
          items = await fetchQuoteFfeItems(supabase, sheet.data.quote_id, quoteScope);
        }
        buildFfeSchedule(pdfDoc, fonts, td, items);
        break;
      }
      case 'area_breakdown':
        await buildAreaBreakdown(pdfDoc, fonts, td, sheet.data || {});
        break;
      case 'room_view':
        await buildRoomView(pdfDoc, fonts, td, {
          render_image_url: sheet.data.render_image_url,
          layers: sheet.data.layers || [],
          pins: sheet.data.pins || [],
          resolveChips: (ids) => fetchProductChips(supabase, ids, scopeWorkspaceIds),
        });
        break;
      case 'scope_of_works': {
        let phases = sheet.data.phases || [];
        // The sheet may be owned by the project directly, or name one in its data.
        const scopeProjectId = sheet.data.project_id || sheet.project_id;
        if (scopeProjectId && phases.length === 0) {
          phases = await fetchProjectScopePhases(
            supabase, scopeProjectId, quoteScope, { showOwners: !!sheet.data.show_owners },
          );
        }
        buildScopeOfWorks(pdfDoc, fonts, td, phases, { intro: sheet.data.intro ?? null });
        break;
      }
      case 'full_deck': {
        const includedIds: string[] = sheet.data.included_sheet_ids || [];
        const subSheets = await fetchSheets(supabase, includedIds, scopeUserId);
        // Maintain user-specified order
        subSheets.sort((a, b) => includedIds.indexOf(a.id) - includedIds.indexOf(b.id));

        const cover = sheet.data.cover || {
          title: parent.title,
          description: parent.description || '',
          date: new Date().toISOString(),
        };
        await buildFullDeckCover(pdfDoc, fonts, td, cover, await fetchWorkspaceCoverBytes(supabase, brandingWsId));

        for (let i = 0; i < subSheets.length; i++) {
          await buildSheetForDeck(
            pdfDoc, fonts,
            { ...td, sheet_label: sheetLabel(subSheets[i].sheet_type) },
            subSheets[i],
            i + 2,
            subSheets.length + 1,
            (ids) => fetchProductChips(supabase, ids, scopeWorkspaceIds),
            (qid) => fetchQuoteFfeItems(supabase, qid, quoteScope),
            (pid, showOwners) => fetchProjectScopePhases(supabase, pid, quoteScope, { showOwners }),
            (path) => fetchStoredPdf(supabase, path),
          );
        }
        pageCount = pdfDoc.getPageCount();
        break;
      }
      default:
        return jsonResponse({ success: false, error: `Unknown sheet_type: ${sheet.sheet_type}` }, 400);
    }

    pdfDoc.setTitle(`${parent.title} — ${sheet.title}`);
    pdfDoc.setSubject(sheetLabel(sheet.sheet_type));
    pdfDoc.setCreator('Material Kai');

    const pdfBytes = await pdfDoc.save();
    // Versioned path. This was a FIXED path written with `upsert: true`, so re-rendering a sheet
    // overwrote the exact object a client was already holding a signed link to — they opened the
    // link they were sent and silently got different content (#361 `EG-13`). A new render is a
    // new object; the row points at the current one and `storage-orphan-cleanup-cron` reaps the
    // superseded ones, since `pdf_storage_path` is what `build_storage_reference_set()` reads.
    const storagePath = `moodboard-output/${sheet.moodboard_id}/sheet-${sheetId}-${Date.now()}.pdf`;

    const { error: uploadError } = await supabase.storage
      .from('pdf-documents')
      .upload(storagePath, pdfBytes, {
        contentType: 'application/pdf',
        upsert: true,
      });
    if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

    const { data: signed } = await supabase.storage
      .from('pdf-documents')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7);

    await supabase
      .from('moodboard_presentation_sheets')
      .update({
        status: 'ready',
        pdf_storage_path: storagePath,
        // NOT the signed URL. `pdf-documents` is private, so a persisted URL is a 7-day
        // credential that expires in place — the row keeps claiming a link that no longer
        // works, and re-deriving it from the path is free (#361 `EG-12`, storage rule).
        // Cleared rather than left, so an old stored URL cannot outlive this render.
        pdf_url: null,
        pdf_generated_at: new Date().toISOString(),
        page_count: pageCount,
      })
      .eq('id', sheetId);

    // Track every render in ai_usage_logs — credit cost is 0 because the
    // creation already debited via the agent tool. This row gives admins
    // visibility on TOTAL render volume (initial + retry + duplicate-then-render
    // + live preview) so per-tool usage breakdown is accurate. The Operations
    // Dashboard groups ai_usage_logs by operation_type, so these will surface
    // automatically as "presentation_sheet_<type>_render".
    if (sheet.created_by) {
      supabase.from('ai_usage_logs').insert({
        user_id: sheet.created_by,
        operation_type: `presentation_sheet_${sheet.sheet_type}_render`,
        model_name: 'presentation-sheet-pdf',
        api_provider: 'platform',
        input_tokens: 0,
        output_tokens: 0,
        input_cost_usd: 0,
        output_cost_usd: 0,
        raw_cost_usd: 0,
        markup_multiplier: 1,
        billed_cost_usd: 0,
        credits_debited: 0,
        metadata: {
          feature: 'presentation_sheet',
          event: 'render',
          sheet_id: sheetId,
          sheet_type: sheet.sheet_type,
          moodboard_id: sheet.moodboard_id,
          page_count: pageCount,
        },
        created_at: new Date().toISOString(),
      }).then(({ error }) => {
        if (error) console.warn('[render-log] insert failed (non-blocking):', error);
      });
    }

    const response: SheetPdfResponse = {
      success: true,
      pdf_url: signed?.signedUrl,
      pdf_storage_path: storagePath,
      page_count: pageCount,
    };
    // Echo sheet_id + credits for the create-mode callers (agent tool / wizard).
    return jsonResponse({
      ...response,
      sheet_id: sheetId,
      ...(createRefund ? { credits_charged: createRefund.creditCost, is_interactive: false } : {}),
    } as SheetPdfResponse);
  } catch (err) {
    console.error('Sheet PDF generation error:', err);
    if (sheetId) {
      await supabase
        .from('moodboard_presentation_sheets')
        .update({
          status: 'failed',
          error_message: err instanceof Error ? err.message : String(err),
        })
        .eq('id', sheetId);
    }
    if (createRefund) await refundSheetCredits(supabase, createRefund.userId, createRefund.sheet_type, createRefund.creditCost, err instanceof Error ? err.message : 'pdf_failed');
    return jsonResponse(
      { success: false, error: err instanceof Error ? err.message : 'PDF generation failed' },
      500,
    );
  }
}));

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** The user's ACTIVE memberships; an unreadable list throws rather than reading as "none". */
async function activeWorkspaceIds(supabase: DbClient, userId: string): Promise<string[]> {
  if (userId === NIL_UUID) return [];
  const { data, error } = await supabase
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', userId)
    .eq('status', 'active');
  if (error) throw new Error(`Could not resolve workspace scope: ${error.message}`);
  return (data || []).map((m: { workspace_id: string }) => m.workspace_id);
}

function jsonResponse(body: SheetPdfResponse, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/**
 * Render a project-level Client View into a single deck PDF. Reuses the exact
 * same builders as a moodboard full_deck (cover + each sheet in order), but the
 * sheet set spans every moodboard in the project. Mirrors the quote PDF flow:
 * pdf-documents storage, pdf_storage_path/pdf_generation_status columns, 7-day
 * signed URL, AFTER DELETE trigger cleanup.
 */
async function buildClientViewPdf(
  supabase: DbClient,
  auth: { isService?: boolean; userId?: string },
  viewId: string,
  regenerate: boolean,
): Promise<Response> {
  try {
    const { data: view, error: viewErr } = await supabase
      .from('project_client_views')
      .select('id, project_id, created_by, title, sheet_ids, cover, pdf_storage_path, pdf_generation_status')
      .eq('id', viewId)
      .single();
    if (viewErr || !view) return jsonResponse({ success: false, error: 'Client view not found' }, 404);

    const { data: project } = await supabase
      .from('projects')
      .select('id, name, user_id, workspace_id')
      .eq('id', view.project_id)
      .single();

    if (!auth.isService && auth.userId) {
      const owns = view.created_by === auth.userId || project?.user_id === auth.userId;
      if (!owns) return jsonResponse({ success: false, error: 'Client view not found' }, 404);
    }

    if (!regenerate && view.pdf_storage_path && view.pdf_generation_status === 'completed') {
      const { data: signed } = await supabase.storage
        .from('pdf-documents')
        .createSignedUrl(view.pdf_storage_path, 60 * 60 * 24 * 7);
      return jsonResponse({ success: true, pdf_url: signed?.signedUrl, pdf_storage_path: view.pdf_storage_path });
    }

    await supabase.from('project_client_views').update({ pdf_generation_status: 'generating' }).eq('id', viewId);

    const sheetIds: string[] = Array.isArray(view.sheet_ids) ? view.sheet_ids : [];

    // ── Tenancy binding for everything the deck embeds (#361 `EG-11`) ──────────────────────
    const ownerId = view.created_by || project?.user_id;
    // Unresolved owner → withhold. A deck we cannot attribute is one we cannot scope.
    const deckScopeUserId = ownerId ?? NIL_UUID;
    const ownerWorkspaceIds = await activeWorkspaceIds(supabase, deckScopeUserId);
    const deckQuoteScope = { userId: deckScopeUserId, workspaceIds: ownerWorkspaceIds };

    const sheets = await fetchSheets(supabase, sheetIds, deckScopeUserId);
    sheets.sort((a, b) => sheetIds.indexOf(a.id) - sheetIds.indexOf(b.id));

    // A client view is always project-scoped → brand under that project's workspace.
    const branding = ownerId
      ? await fetchOwnerBranding(supabase, ownerId, (project as { workspace_id?: string } | null)?.workspace_id)
      : undefined;

    const cover = (view.cover && Object.keys(view.cover).length > 0)
      ? { ...view.cover }
      : { title: view.title || project?.name || 'Client Presentation', date: new Date().toISOString() };
    if (!cover.date) cover.date = new Date().toISOString();
    if (!cover.title) cover.title = view.title || project?.name || 'Client Presentation';

    const pdfDoc = await PDFDocument.create();
    const fonts = await loadFonts(pdfDoc);

    const td: TitleBlockData = {
      project_title: project?.name || cover.title,
      sheet_title: cover.title,
      sheet_label: 'PRESENTATION DECK',
      date_iso: cover.date,
      client_name: cover.client_name || await fetchClientName(supabase, { project_id: view.project_id }, ownerWorkspaceIds),
      branding_logo_url: branding?.logo_url,
      branding_company_name: branding?.company_name,
      branding_contact_line: branding?.contact_line,
    };

    // Deliverable cover falls back to the workspace's branded template cover (Keys →
    // Document templates), matching the quotes/catalogs the client also receives.
    const brandCoverBytes = await fetchWorkspaceCoverBytes(
      supabase, (project as { workspace_id?: string } | null)?.workspace_id,
    );
    await buildFullDeckCover(pdfDoc, fonts, td, cover, brandCoverBytes);
    for (let i = 0; i < sheets.length; i++) {
      await buildSheetForDeck(
        pdfDoc, fonts,
        { ...td, sheet_label: sheetLabel(sheets[i].sheet_type) },
        sheets[i], i + 2, sheets.length + 1,
        (ids) => fetchProductChips(supabase, ids, ownerWorkspaceIds),
        (qid) => fetchQuoteFfeItems(supabase, qid, deckQuoteScope),
        (pid, showOwners) => fetchProjectScopePhases(supabase, pid, deckQuoteScope, { showOwners }),
        (path) => fetchStoredPdf(supabase, path),
      );
    }
    const pageCount = pdfDoc.getPageCount();

    pdfDoc.setTitle(`${project?.name || ''} — ${cover.title}`);
    pdfDoc.setSubject('Client Presentation');
    pdfDoc.setCreator('Material Kai');

    const pdfBytes = await pdfDoc.save();
    // Versioned for the same reason as the sheet path above (#361 `EG-13`) — and more sharply
    // here: a client view is the artifact whose link is actually mailed to a client.
    const storagePath = `client-view-output/${view.project_id}/cv-${viewId}-${Date.now()}.pdf`;
    const { error: uploadError } = await supabase.storage
      .from('pdf-documents')
      .upload(storagePath, pdfBytes, { contentType: 'application/pdf', upsert: true });
    if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

    const { data: signed } = await supabase.storage
      .from('pdf-documents')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7);

    // This is the row that says the PDF exists. Discarding the result meant the caller got a
    // signed URL back while the view stayed on its previous generation status forever — the
    // catch below cannot see it, since supabase-js resolves on a denial (#347 audit).
    const { error: completeErr } = await supabase.from('project_client_views').update({
      pdf_storage_path: storagePath,
      pdf_generated_at: new Date().toISOString(),
      pdf_generation_status: 'completed',
      page_count: pageCount,
      error_message: null,
    }).eq('id', viewId);
    if (completeErr) throw completeErr;

    return jsonResponse({ success: true, pdf_url: signed?.signedUrl, pdf_storage_path: storagePath, page_count: pageCount });
  } catch (err) {
    console.error('Client view PDF error:', err);
    await supabase.from('project_client_views').update({
      pdf_generation_status: 'failed',
      error_message: err instanceof Error ? err.message : String(err),
    }).eq('id', viewId);
    return jsonResponse({ success: false, error: err instanceof Error ? err.message : 'PDF generation failed' }, 500);
  }
}

/**
 * Final pre-render content guard. Stricter than the agent-tool validator
 * because by render time the user has gone through the canvas — interactive
 * sheets must have non-empty annotations / dimensions / symbols, not just
 * the backdrop. Returns null if the sheet has enough content to render a
 * meaningful PDF, otherwise a human-readable reason that gets stored in
 * `error_message`.
 */
function validatePdfContent(sheet_type: string, data: Record<string, any> | undefined): string | null {
  const d = data || {};
  switch (sheet_type) {
    case 'material_board':
      if (!Array.isArray(d.product_ids) || d.product_ids.length === 0) {
        return 'No products selected — material_board needs at least one product_id.';
      }
      return null;
    case 'color_palette':
      if (!Array.isArray(d.swatches) || d.swatches.length === 0) {
        return 'No swatches — color_palette needs at least one {hex,name}.';
      }
      return null;
    case 'concept_board':
      if (!Array.isArray(d.layout) || d.layout.length === 0) {
        return 'No images — concept_board needs at least one entry in layout[].';
      }
      return null;
    case 'lighting_plan':
      if (!d.backdrop || !['upload', 'rect'].includes(d.backdrop.kind)) {
        return 'Missing backdrop — lighting_plan needs an uploaded floor plan or room dimensions.';
      }
      if (!Array.isArray(d.symbols) || d.symbols.length === 0) {
        return 'No fixture symbols placed — drop at least one symbol on the canvas before rendering.';
      }
      return null;
    case 'plumbing_plan':
      if (!d.backdrop || !['upload', 'rect'].includes(d.backdrop.kind)) {
        return 'Missing backdrop — plumbing_plan needs an uploaded floor plan or room dimensions.';
      }
      if (!Array.isArray(d.symbols) || d.symbols.length === 0) {
        return 'No plumbing symbols placed — drop at least one symbol on the canvas before rendering.';
      }
      return null;
    case 'electrical_plan':
      if (!d.backdrop || !['upload', 'rect'].includes(d.backdrop.kind)) {
        return 'Missing backdrop — electrical_plan needs an uploaded floor plan or room dimensions.';
      }
      if (!Array.isArray(d.symbols) || d.symbols.length === 0) {
        return 'No electrical symbols placed — drop at least one symbol on the canvas before rendering.';
      }
      return null;
    case 'annotated_render':
      if (!d.backdrop_image_url) return 'Missing backdrop_image_url for annotated_render.';
      if (!Array.isArray(d.annotations) || d.annotations.length === 0) {
        return 'No callouts placed — annotated_render needs at least one annotation.';
      }
      return null;
    case 'elevation_render_pair':
      if (!d.elevation_image_url) return 'Missing elevation_image_url for elevation_render_pair.';
      {
        const hasDims = Array.isArray(d.dimensions) && d.dimensions.length > 0;
        const hasTiles = Array.isArray(d.tile_callouts) && d.tile_callouts.length > 0;
        if (!hasDims && !hasTiles) {
          return 'No dimensions or tile callouts — elevation_render_pair needs at least one of either.';
        }
      }
      return null;
    case 'ffe_schedule': {
      const hasQuote = typeof d.quote_id === 'string' && d.quote_id.length > 0;
      const hasItems = Array.isArray(d.items) && d.items.length > 0;
      if (!hasQuote && !hasItems) return 'Missing quote_id or items[] for ffe_schedule.';
      return null;
    }
    case 'scope_of_works': {
      // Mirrors ffe_schedule: derive from the record, or accept explicit phases. A sheet with
      // neither has nothing to render and would print an empty page nobody could explain.
      const hasProject = typeof d.project_id === 'string' && d.project_id.length > 0;
      const hasPhases = Array.isArray(d.phases) && d.phases.length > 0;
      if (!hasProject && !hasPhases) return 'Missing project_id or phases[] for scope_of_works.';
      return null;
    }
    case 'area_breakdown':
      if (!d.hero_image_url
        && !d.plan_image_url
        && !d.elevation_image_url
        && !(Array.isArray(d.finishes) && d.finishes.length)) {
        return 'area_breakdown needs at least a hero_image_url (or a plan/elevation image, or finishes).';
      }
      return null;
    case 'drawing_set':
      return 'Drawings are drawn and saved from the 3D room (manage_scenes drawing_set), not generated here.';
    case 'room_view':
      if (!d.render_image_url) return "Missing render_image_url for room_view — save it from the moodboard's Room Views tab.";
      if (!Array.isArray(d.layers) || d.layers.length === 0) return 'No surfaces — room_view needs at least one finished surface.';
      return null;
    case 'full_deck':
      if (!Array.isArray(d.included_sheet_ids) || d.included_sheet_ids.length === 0) {
        return 'No sheets selected — full_deck needs at least one entry in included_sheet_ids[].';
      }
      if (!d.cover || typeof d.cover.title !== 'string' || !d.cover.title) {
        return 'Missing cover.title for full_deck.';
      }
      return null;
  }
  return null;
}
