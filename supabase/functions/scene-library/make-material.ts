import { encodeBase64 } from 'jsr:@std/encoding@^1/base64';
import { callClaudeMessages, generateImageWithGemini } from '../_shared/ai-client.ts';
import { HttpError } from '../_shared/api-logger.ts';
import { debitExternalServiceCredits } from '../_shared/credit-utils.ts';
import { decodeRaster, encodeJpeg } from '../_shared/image-pixels.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { captureException } from '../_shared/sentry.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { closeSeams, laidTwice, meanHex, seamRatio } from './tile.ts';

const BUCKET = 'generation-images';
const PRICE = 'surface-texture';
const TRIES = 2;
const SEAM_LIMIT = 1.6;
const CHECK_MODEL = 'claude-sonnet-5-5';
const CHECK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['matches', 'seamless', 'flat', 'problem'],
  properties: { matches: { type: 'boolean' }, seamless: { type: 'boolean' }, flat: { type: 'boolean' }, problem: { type: 'string' } },
};

export interface MakeMaterial { uid: string; workspaceId: string; description: string; coversMm: number; hex: string | null; tags: string[] }
export type Made = { asset: any; charged: boolean; credits: number } | { unpaid: { error: string; credits_required: number } };

const sha = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);

export async function makeMaterial(admin: DbClient, m: MakeMaterial): Promise<Made> {
  const words = m.description.toLowerCase().replace(/\s+/g, ' ').trim();
  const sourceId = await sha(`${m.workspaceId}|${words}|${m.coversMm}|${m.hex ?? ''}`);
  const kept = async () => (await admin.from('scene_library_assets').select('*').eq('source', 'generated').eq('source_id', sourceId).eq('workspace_id', m.workspaceId).maybeSingle()).data;
  const have = await kept();
  if (have) return { asset: have, charged: false, credits: 0 };

  const debit = await debitExternalServiceCredits(admin, m.uid, PRICE, 'scene_studio_texture', 1, { made_from: 'description', description: m.description }, m.workspaceId);
  if (!debit.success) return { unpaid: { error: debit.error ?? 'Insufficient credits', credits_required: debit.credits_debited } };

  const refund = async (reason: string) => {
    if (debit.credits_debited <= 0) return;
    const { error } = await admin.rpc('refund_credits', {
      p_user_id: m.uid, p_amount: debit.credits_debited, p_operation_type: 'scene_studio_texture_refund', p_description: `Material not made: ${reason.slice(0, 120)}`,
      p_metadata: { refunds_transaction_id: debit.transaction_id ?? null }, p_workspace_id: m.workspaceId,
    });
    if (error) void captureException(new Error(`scene-library refund failed: ${error.message}`), { tags: { function: 'scene-library' } });
  };

  try {
    const jpg = await draw(admin, m);
    const prefix = `scene-library/generated/${sourceId}/`;
    const path = `${prefix}${Date.now()}.jpg`;
    const { error: upErr } = await admin.storage.from(BUCKET).upload(path, jpg.bytes, { contentType: 'image/jpeg', upsert: false });
    if (upErr) throw new Error(`it could not be stored (${upErr.message})`);
    const url = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl as string;
    const { data, error } = await admin.from('scene_library_assets').insert({
      source: 'generated', source_id: sourceId, files_hash: 'v1', asset_type: 'material', workspace_id: m.workspaceId, label: m.description.slice(0, 200), source_url: url,
      license: 'Made-Here', authors: [], tags: m.tags, colours: [jpg.hex], main_hex: jpg.hex, tile_mm: m.coversMm, resolution: '1k',
      storage_bucket: BUCKET, storage_prefix: prefix, albedo_path: path, preview_url: url, kept_files: [{ name: 'albedo.jpg', path, bytes: jpg.bytes.byteLength, from: 'description' }], bytes: jpg.bytes.byteLength,
    }).select('*').single();
    if (!error) return { asset: data, charged: true, credits: debit.credits_debited };
    const raced = await kept();
    if (!raced) throw new Error(`it could not be saved (${error.message})`);
    await admin.storage.from(BUCKET).remove([path]);
    await refund('made by another request at the same time');
    return { asset: raced, charged: false, credits: 0 };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await refund(message);
    throw new HttpError(502, `The material was not made: ${message.slice(0, 200)}. Your credits were refunded.`);
  }
}

async function draw(admin: DbClient, m: MakeMaterial): Promise<{ bytes: Uint8Array; hex: string }> {
  const quoted = JSON.stringify(m.description);
  const [drawing, checking] = await Promise.all([loadPrompt(admin, 'generation', 'scene_texture', 'described'), loadPrompt(admin, 'generation', 'scene_texture', 'described_check')]);
  let problem = '';
  for (let n = 0; n < TRIES; n++) {
    const hint = [m.hex ? `The room uses ${m.hex} here; follow it unless the description names another colour.` : '', problem ? `The last picture was refused: ${problem} Avoid that.` : ''].filter(Boolean).join(' ');
    const text = drawing.split('{description}').join(quoted).split('{covers}').join(`an area of ${m.coversMm / 10} × ${m.coversMm / 10} cm`).split('{hint}').join(hint);
    const out = await generateImageWithGemini(text, { aspectRatio: '1:1', task: 'scene-material-described', userId: m.uid, workspaceId: m.workspaceId, chargedSeparately: true });
    const raw = decodeRaster(Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0)));
    if (!raw) throw new Error('the picture could not be read');
    const tile = seamRatio(raw) > SEAM_LIMIT ? closeSeams(raw) : raw;
    const res = await callClaudeMessages({
      model: CHECK_MODEL, max_tokens: 500, system: checking, output_config: { format: { type: 'json_schema', schema: CHECK_SCHEMA } },
      messages: [{ role: 'user', content: [
        { type: 'text', text: `Requested material: ${quoted}` },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: encodeBase64(encodeJpeg(laidTwice(tile), 85)) } },
      ] }],
    }, { task: 'scene-material-check', workspaceId: m.workspaceId, unbilledReason: 'system_initiated', moduleSlug: 'scene-studio' });
    if (res.stop_reason !== 'end_turn') throw new Error('the picture could not be checked');
    const v = JSON.parse(res.content?.find((c) => c.type === 'text')?.text ?? '') as { matches: boolean; seamless: boolean; flat: boolean; problem: string };
    if (v.matches && v.seamless && v.flat) return { bytes: encodeJpeg(tile, 90), hex: meanHex(tile) };
    problem = (v.problem || 'It did not pass the check.').slice(0, 300);
  }
  throw new Error(problem.replace(/[.\s]+$/, ''));
}
