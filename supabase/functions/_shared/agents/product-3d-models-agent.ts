import type { AgentRunner, AgentRunContext, AgentRunResult } from './types.ts';
import { callClaudeMessages, ClaudeHttpError } from '../ai-client.ts';
import { fetchAsImageBlock } from '../image-edit-gate.ts';
import { BUCKET, generate, statedSize, type Target } from '../object-3d.ts';
import { loadPrompt } from '../prompt-utils.ts';

const STALE_MS = 30 * 60 * 1000;

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { usable: { type: 'boolean' }, photo: { type: 'integer' }, reason: { type: 'string' } },
  required: ['usable', 'photo', 'reason'],
  additionalProperties: false,
};

interface Due {
  product_id: string; name: string; kind: string; width_mm: number; depth_mm: number; height_mm: number;
  photos: string[]; photos_key: string; approved_photo: string | null;
}
export interface PhotoVerdict { url: string | null; reason: string | null }

export function readVerdict(text: string | undefined, shown: string[]): PhotoVerdict {
  const v = JSON.parse(text ?? '') as { usable: boolean; photo: number; reason: string };
  const url = v.usable === true ? shown[v.photo - 1] ?? null : null;
  return url ? { url, reason: null } : { url: null, reason: v.reason?.trim().slice(0, 300) || 'No photo shows the whole piece clearly.' };
}

export function allowance(config: Record<string, unknown>, startedToday: number): number {
  const daily = Number(config.daily_limit);
  const batch = Number(config.batch_size);
  if (!(daily > 0) || !(batch > 0)) return 0;
  return Math.max(0, Math.min(Math.floor(batch), 10, Math.floor(daily) - startedToday));
}

async function checkPhotos(ctx: AgentRunContext, workspaceId: string, p: Due, rules: string, usage: { in: number; out: number }): Promise<PhotoVerdict> {
  const blocks = await Promise.all(p.photos.map((url) => fetchAsImageBlock(url).catch(() => null)));
  const shown = p.photos.filter((_, i) => blocks[i]);
  if (!shown.length) return { url: null, reason: 'The photos could not be opened.' };
  const content = blocks.filter((b) => !!b).flatMap((b, i) => [
    { type: 'text', text: `Photo ${i + 1}` },
    { type: 'image', source: { type: 'base64', ...b } },
  ]);
  let res;
  try {
    res = await callClaudeMessages({
      model: ctx.agentConfig.model,
      max_tokens: 1000,
      system: rules.split('{object}').join(p.kind.replace(/_/g, ' ')),
      output_config: { format: { type: 'json_schema', schema: VERDICT_SCHEMA } },
      messages: [{ role: 'user', content: [...content, { type: 'text', text: `<product_name>${p.name.replace(/[<>]/g, '').slice(0, 200)}</product_name>` }] }],
    }, { task: 'object-3d-photo-check', workspaceId, unbilledReason: 'system_initiated', moduleSlug: 'scene-studio', metadata: { product_id: p.product_id } });
  } catch (e) {
    if (e instanceof ClaudeHttpError && e.status === 400 && /image/i.test(e.body)) return { url: null, reason: 'The photos could not be read.' };
    throw e;
  }
  usage.in += Number(res.usage?.input_tokens ?? 0);
  usage.out += Number(res.usage?.output_tokens ?? 0);
  if (res.stop_reason === 'refusal') return { url: null, reason: 'The photos could not be judged.' };
  return readVerdict(res.content?.find((c) => c.type === 'text')?.text, shown);
}

export class Product3dModelsAgent implements AgentRunner {
  readonly agentType    = 'product-3d-models';
  readonly name         = 'Products to 3D';
  readonly description  = 'Makes 3D models of new products from their photos every night, up to a daily limit. Unusable photos wait for a person. No credits are charged.';
  readonly defaultTools = [];
  readonly defaultModel = 'claude-haiku-5-5';

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const { supabase, workspaceId } = ctx;
    const usage = { in: 0, out: 0 };
    const done = (success: boolean, output: Record<string, unknown>): AgentRunResult => ({ success, output, inputTokens: usage.in, outputTokens: usage.out, creditsDebited: 0 });
    if (!workspaceId) return done(false, { error: 'This agent needs a workspace.' });

    const { data: lost, error: lostErr } = await supabase.from('product_3d_models')
      .update({ status: 'failed', error: 'The 3D generation never finished.' })
      .eq('workspace_id', workspaceId).eq('status', 'processing').eq('source', 'generated').is('created_by', null)
      .lt('updated_at', new Date(Date.now() - STALE_MS).toISOString()).select('id');
    if (lostErr) throw new Error(lostErr.message);

    const midnight = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
    const { count, error: countErr } = await supabase.from('product_3d_queue').select('product_id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId).gte('started_at', midnight);
    if (countErr) throw new Error(countErr.message);
    const take = allowance(ctx.agentConfig.config, count ?? 0);
    if (!take) return done(true, { started: 0, started_today: count ?? 0, note: 'The daily limit is reached.' });

    const { data, error } = await supabase.rpc('product_3d_due', { p_workspace_id: workspaceId, p_limit: take });
    if (error) throw new Error(error.message);
    const due = (data ?? []) as Due[];
    if (!due.length) return done(true, { started: 0, never_finished: lost?.length ?? 0, note: 'No product is waiting for a 3D model.' });

    const rules = await loadPrompt(supabase, 'generation', 'object_3d', 'photo_check');
    let started = 0; let refused = 0;
    for (const p of due) {
      await ctx.heartbeat();
      const verdict = p.approved_photo ? { url: p.approved_photo, reason: null } : await checkPhotos(ctx, workspaceId, p, rules, usage);
      const now = new Date().toISOString();
      const { error: noteErr } = await supabase.from('product_3d_queue').upsert({
        product_id: p.product_id, workspace_id: workspaceId, kind: p.kind, photos_key: p.photos_key, checked_at: now,
        verdict: verdict.url ? 'started' : 'refused', reason: verdict.reason, photo_url: verdict.url ?? p.photos[0], started_at: verdict.url ? now : null,
      });
      if (noteErr) throw new Error(noteErr.message);
      if (!verdict.url) { refused++; continue; }
      const rowId = await this.claim(ctx, workspaceId, p.product_id);
      if (!rowId) continue;
      const target: Target = {
        kind: 'product', id: p.product_id, rowId, what: `the product "${p.name}"`, noun: p.kind.replace(/_/g, ' '), workspaceId,
        folder: `object-3d/products/${p.product_id}`, source: { url: verdict.url }, sizeM: statedSize(p.width_mm, p.depth_mm, p.height_mm),
      };
      await generate(supabase, target, { uid: null, credits: 0, transactionId: null, workspaceId });
      started++;
    }
    await ctx.log('info', `${started} products sent to 3D, ${refused} photos need a look`, { started, refused });
    return done(true, { started, refused, never_finished: lost?.length ?? 0, started_today: (count ?? 0) + started });
  }

  private async claim(ctx: AgentRunContext, workspaceId: string, productId: string): Promise<string | null> {
    const { data: again } = await ctx.supabase.from('product_3d_models').update({ status: 'processing', error: null, created_by: null })
      .eq('product_id', productId).eq('format', 'glb').eq('status', 'failed').select('id').maybeSingle();
    if (again) return again.id as string;
    const { data: made } = await ctx.supabase.from('product_3d_models').insert({
      product_id: productId, workspace_id: workspaceId, format: 'glb', storage_bucket: BUCKET,
      storage_path: `object-3d/products/${productId}/pending`, status: 'processing', source: 'generated',
    }).select('id').maybeSingle();
    return (made?.id as string | undefined) ?? null;
  }
}
