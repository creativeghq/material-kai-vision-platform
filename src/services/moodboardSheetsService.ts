import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';

// #392 — a sheet stores refs to its OWN private copies of the images it shows. Resolution
// happens here, at the four reads and the one write, so the ~30 render sites across the canvas
// components never learn about it.
import { resolveSheetAssets, toSheetAssetRefs } from './moodboards/sheetAssetUrls';
import { isSheetAssetRef } from './moodboards/sheetAssetRefs';

// One source (#391). `SheetType` was declared here and in five other files; re-exported
// so every existing `import { SheetType } from '.../moodboardSheetsService'` keeps working.
export { SHEET_TYPES, SHEET_STATUSES, isSheetType, isSheetStatus } from './moodboards/sheetVocabulary';
export type { SheetType, SheetStatus } from './moodboards/sheetVocabulary';

// Also imported: a re-export does not bind the names locally.
import type { SheetType, SheetStatus } from './moodboards/sheetVocabulary';

export interface PresentationSheet {
  id: string;
  /** Null for a project-owned technical plan — exactly one parent is set. */
  moodboard_id: string | null;
  project_id?: string | null;
  /** Project room this sheet documents, when it was created from one. */
  room_id?: string | null;
  created_by: string | null;
  sheet_type: SheetType;
  title: string;
  status: SheetStatus;
  data: Record<string, any>;
  pdf_storage_path: string | null;
  pdf_url: string | null;
  pdf_generated_at: string | null;
  /** Set by the storage-retention sweep when the PDF file was purged (rebuilds on open). */
  files_purged_at?: string | null;
  page_count: number | null;
  credits_used: number;
  ai_log_ids: string[];
  error_message: string | null;
  share_token: string | null;
  share_expires_at: string | null;
  share_view_count: number;
  created_at: string;
  updated_at: string;
}

export interface CreateSheetData {
  moodboard_id: string;
  sheet_type: SheetType;
  title: string;
  data?: Record<string, any>;
}

export interface UpdateSheetData {
  title?: string;
  data?: Record<string, any>;
  status?: SheetStatus;
}

export const SHEET_TYPE_LABELS: Record<SheetType, string> = {
  material_board: 'Material Board',
  color_palette: 'Color Palette',
  concept_board: 'Concept Board',
  lighting_plan: 'Lighting Plan',
  plumbing_plan: 'Plumbing Plan',
  electrical_plan: 'Electrical Plan',
  annotated_render: 'Annotated Render Sheet',
  elevation_render_pair: 'Elevation + Render Pair',
  ffe_schedule: 'FF&E Schedule',
  area_breakdown: 'Area Breakdown',
  scope_of_works: 'Scope of Works',
  room_view: 'Room View',
  drawing_set: 'Drawings',
  full_deck: 'Full Presentation Deck',
};

/**
 * Types finished on a canvas rather than fully specified up front.
 *
 * ONE frontend copy, mirroring INTERACTIVE_TYPES in
 * generate-moodboard-sheet-pdf/create-sheet.ts — the two are pinned together by
 * tests/unit/sheetTypeCoverage.test.ts. Every surface that creates or edits a
 * sheet imports this; a local copy in a tab drifts silently, and the symptom is
 * a paid draft the user cannot draw.
 */
export const INTERACTIVE_SHEET_TYPES = new Set<SheetType>([
  'annotated_render', 'elevation_render_pair', 'lighting_plan', 'plumbing_plan', 'electrical_plan', 'full_deck',
]);

// Mirror of SHEET_CREDITS in the agent tool. Every tool costs credits.
export const SHEET_TYPE_CREDITS: Record<SheetType, number> = {
  material_board: 1,
  color_palette: 2,
  concept_board: 1,
  ffe_schedule: 1,
  lighting_plan: 3,
  plumbing_plan: 3,
  electrical_plan: 3,
  annotated_render: 4,
  elevation_render_pair: 3,
  area_breakdown: 2,
  // Same as ffe_schedule: both read a table the platform already holds and render it. No
  // image generation, no model call — the cost is the render itself.
  scope_of_works: 1,
  room_view: 1,
  drawing_set: 0,
  full_deck: 5,
};

class MoodboardSheetsService {
  async list(moodboardId: string): Promise<PresentationSheet[]> {
    const { data, error } = await supabase
      .from('moodboard_presentation_sheets')
      .select('*')
      .eq('moodboard_id', moodboardId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    // One sign call per sheet rather than one for the page: a list is usually a handful of
    // sheets, and batching across them would need a second pass to put the URLs back on the
    // right rows for no measurable gain.
    return await Promise.all(((data || []) as PresentationSheet[]).map(async (sheet) => ({
      ...sheet,
      data: await resolveSheetAssets(sheet.data),
    })));
  }

  async get(sheetId: string): Promise<PresentationSheet | null> {
    const { data, error } = await supabase
      .from('moodboard_presentation_sheets')
      .select('*')
      .eq('id', sheetId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;
    const sheet = data as PresentationSheet;
    return { ...sheet, data: await resolveSheetAssets(sheet.data) };
  }

  async create(input: CreateSheetData): Promise<PresentationSheet> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data, error } = await supabase
      .from('moodboard_presentation_sheets')
      .insert({
        moodboard_id: input.moodboard_id,
        sheet_type: input.sheet_type,
        title: input.title,
        data: input.data ?? {},
        created_by: user.id,
        status: 'draft' as SheetStatus,
      })
      .select('*')
      .single();

    if (error) throw error;
    return data as PresentationSheet;
  }

  /**
   * Create a sheet through the UNIFIED edge path (action:'create') — the same
   * pipeline the agent tool uses: ownership + auto-enhance + credit debit +
   * insert, then passive types render immediately and interactive types return
   * for the canvas. This is what the SheetWizardModal calls, so the wizard and
   * the agent stay in lockstep (no client-side path that skips credits).
   */
  async createSheet(input: {
    /** Moodboard parent. Omit for a project-owned technical plan. */
    moodboard_id?: string | null;
    /** Project parent — technical plans live on the project, not a mood board. */
    project_id?: string | null;
    sheet_type: SheetType;
    title: string;
    initial_data?: Record<string, any>;
    auto_enhance?: boolean;
    /** Project room this documents. Verified server-side against the caller. */
    room_id?: string | null;
  }): Promise<{
    sheet_id: string;
    sheet_type: SheetType;
    is_interactive: boolean;
    status?: string;
    pdf_url?: string;
    page_count?: number;
    credits_charged?: number;
    initial_data?: Record<string, any>;
  }> {
    const { data, error } = await supabase.functions.invoke('generate-moodboard-sheet-pdf', {
      body: {
        action: 'create',
        moodboard_id: input.moodboard_id ?? null,
        project_id: input.project_id ?? null,
        sheet_type: input.sheet_type,
        title: input.title,
        initial_data: input.initial_data ?? {},
        auto_enhance: input.auto_enhance,
        room_id: input.room_id ?? null,
      },
    });
    // Non-2xx (validation 422 / insufficient-credits 402 / 403) lands in `error`
    // with the real reason in the body — unwrap it.
    if (error) throw await edgeError(error, 'Sheet creation failed');
    if (!data?.success) throw new Error(data?.error || 'Sheet creation failed');
    return {
      sheet_id: data.sheet_id,
      sheet_type: (data.sheet_type ?? input.sheet_type) as SheetType,
      is_interactive: !!data.is_interactive,
      status: data.status,
      pdf_url: data.pdf_url,
      page_count: data.page_count,
      credits_charged: data.credits_charged,
      // The edge path snapshots the images into the sheet's folder before it returns, so what
      // comes back holds refs — an interactive type hands this straight to a canvas.
      initial_data: await resolveSheetAssets(data.initial_data),
    };
  }

  async update(sheetId: string, patch: UpdateSheetData): Promise<PresentationSheet> {
    // Fold the signed URLs the canvas was rendering back into refs BEFORE the write (#392).
    // Skipping this stores a one-hour URL where a permanent ref belongs: the sheet looks right
    // all afternoon and is a page of dead images tomorrow.
    const write = patch.data ? { ...patch, data: toSheetAssetRefs(patch.data) } : patch;

    const { data, error } = await supabase
      .from('moodboard_presentation_sheets')
      .update(write)
      .eq('id', sheetId)
      .select('*')
      .single();

    if (error) throw error;

    // An edit can introduce an image the sheet does not own yet — a chip dragged in from the
    // moodboard still points at the public bucket. Snapshot it the same way creation does; the
    // copy is idempotent, so this is a no-op for the ordinary "moved a callout" save. Best
    // effort: a sheet whose newest image is still public is worse than one that saved, not
    // worse than one that refused to.
    let saved = data as PresentationSheet;
    if (write.data) {
      try {
        const fresh = await this.snapshotAssets(sheetId);
        if (fresh) saved = { ...saved, data: fresh };
      } catch (err) {
        console.warn('[sheet-assets] snapshot after save failed:', err);
      }
    }
    return { ...saved, data: await resolveSheetAssets(saved.data) };
  }

  /**
   * Ask the server to copy any still-external image into the sheet's private folder, and return
   * the rewritten payload. Server-side because the bucket is private and writes to it are
   * service-role only — which is the point: a client that could upload there could put anything
   * behind another sheet's share boundary.
   */
  private async snapshotAssets(sheetId: string): Promise<Record<string, any> | null> {
    const { data, error } = await supabase.functions.invoke('generate-moodboard-sheet-pdf', {
      body: { action: 'snapshot_assets', sheet_id: sheetId },
    });
    if (error || !data?.success) return null;
    return (data.data ?? null) as Record<string, any> | null;
  }

  async isImagePrivate(sheetId: string, key: string): Promise<boolean> {
    const { data, error } = await supabase
      .from('moodboard_presentation_sheets')
      .select('data')
      .eq('id', sheetId)
      .maybeSingle();
    if (error) throw error;
    return isSheetAssetRef((data?.data as Record<string, unknown> | null)?.[key]);
  }

  async remove(sheetId: string): Promise<void> {
    // Clean up the PDF in storage BEFORE deleting the row — this remove() IS the
    // cleanup (there is no AFTER DELETE storage trigger). If it fails (network,
    // race), the row's pdf_storage_path drops out of build_storage_reference_set
    // once deleted, so storage-orphan-cleanup-cron garbage-collects the file
    // (pdf-documents, 72h grace) as the backstop.
    const { data: row } = await supabase
      .from('moodboard_presentation_sheets')
      .select('pdf_storage_path')
      .eq('id', sheetId)
      .maybeSingle();

    if (row?.pdf_storage_path) {
      await supabase.storage
        .from('pdf-documents')
        .remove([row.pdf_storage_path])
        .then(({ error }) => {
          if (error) console.warn('Sheet PDF storage cleanup failed (orphan-cleanup cron will reap it):', error);
        });
    }

    const { error } = await supabase
      .from('moodboard_presentation_sheets')
      .delete()
      .eq('id', sheetId);

    if (error) throw error;
  }

  async refreshPdfUrl(sheetId: string): Promise<string | null> {
    let sheet = await this.get(sheetId);
    // Purged by the storage-retention sweep → rebuild on demand (credit-free).
    if (!sheet?.pdf_storage_path && sheet?.files_purged_at) {
      try { await this.generatePdf(sheetId); } catch { /* fall through to null */ }
      sheet = await this.get(sheetId);
    }
    if (!sheet?.pdf_storage_path) return null;

    const { data, error } = await supabase
      .storage
      .from('pdf-documents')
      .createSignedUrl(sheet.pdf_storage_path, 60 * 60);

    if (error || !data) return null;
    return data.signedUrl;
  }

  async generatePdf(sheetId: string): Promise<{ pdf_url: string; pdf_storage_path: string; page_count: number }> {
    const { data, error } = await supabase.functions.invoke('generate-moodboard-sheet-pdf', {
      body: { sheet_id: sheetId },
    });

    if (error) throw error;
    if (!data?.success) throw new Error(data?.error || 'PDF generation failed');

    return {
      pdf_url: data.pdf_url,
      pdf_storage_path: data.pdf_storage_path,
      page_count: data.page_count ?? 1,
    };
  }

  /** Retry a sheet that ended in `failed`. Resets status, clears error, and
   *  re-invokes the renderer. Storage cleanup of any partial file is handled
   *  by the BEFORE-DELETE trigger on this row when the sheet is deleted; on
   *  retry we just overwrite the path on success.
   */
  async retry(sheetId: string): Promise<{ pdf_url: string; page_count: number }> {
    await this.update(sheetId, { status: 'draft', data: undefined as any });
    // Service-side: blank error_message via direct UPDATE so the user sees a clean retry
    // supabase-js resolves on an RLS denial rather than throwing, so an unbound write
    // is silent (#389). A retry that could not clear the previous error shows the OLD
    // failure next to a fresh attempt.
    const { error: clearError } = await supabase
      .from('moodboard_presentation_sheets')
      .update({ error_message: null })
      .eq('id', sheetId);
    if (clearError) throw clearError;
    const result = await this.generatePdf(sheetId);
    return { pdf_url: result.pdf_url, page_count: result.page_count };
  }

  /**
   * Clone a sheet's title + data into a new draft row under the SAME parent.
   *  Useful for "use this as a template" or A/B variants. Does NOT copy the
   *  PDF; the duplicate is `draft` until the user re-renders it.
   */
  async duplicate(sheetId: string, newTitle?: string): Promise<PresentationSheet> {
    const original = await this.get(sheetId);
    if (!original) throw new Error('Sheet not found');
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data, error } = await supabase
      .from('moodboard_presentation_sheets')
      .insert({
        moodboard_id: original.moodboard_id ?? null,
        project_id: original.project_id ?? null,
        room_id: original.room_id ?? null,
        sheet_type: original.sheet_type,
        title: newTitle ?? `${original.title} (copy)`,
        data: original.data,
        created_by: user.id,
        status: 'draft' as SheetStatus,
      })
      .select('*')
      .single();
    if (error) throw error;
    // `original.data` holds one-hour signed URLs, so the copy needs its own images in its own folder.
    const copy = data as PresentationSheet;
    const owned = await this.snapshotAssets(copy.id);
    if (!owned) {
      await this.remove(copy.id);
      throw new Error('The images could not be copied. Try again.');
    }
    return { ...copy, data: await resolveSheetAssets(owned) };
  }

  /** Issue (or rotate) a public share token for a sheet. The token allows
   *  unauthenticated viewing of the PDF via a /sheets/share/:token route.
   *  Returns the full shareable URL.
   */
  async share(sheetId: string, expiresInDays: number = 30): Promise<{ url: string; token: string; expires_at: string }> {
    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + expiresInDays * 86400_000).toISOString();
    const { error } = await supabase
      .from('moodboard_presentation_sheets')
      .update({
        share_token: token,
        share_expires_at: expiresAt,
        share_view_count: 0,
      })
      .eq('id', sheetId);
    if (error) throw error;
    const url = `${window.location.origin}/sheets/share/${token}`;
    return { url, token, expires_at: expiresAt };
  }

  /** Revoke an existing share token. */
  async revokeShare(sheetId: string): Promise<void> {
    const { error } = await supabase
      .from('moodboard_presentation_sheets')
      .update({ share_token: null, share_expires_at: null })
      .eq('id', sheetId);
    if (error) throw error;
  }

}

export const moodboardSheetsService = new MoodboardSheetsService();
