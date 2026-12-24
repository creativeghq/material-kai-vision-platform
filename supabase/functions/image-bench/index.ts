/** Operator benchmark: one model, one case, per call. Cron-secret gated; writes under bench/ only. */
import { createClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { isCronAuthorized } from '../_shared/auth.ts';
import {
  generateWithGemini, generateImageWithGemini, generateImageWithGrok, editImageWithGrok, generateImageWithOpenAI, editImageWithOpenAI,
  type GeminiImageModel,
} from '../_shared/ai-client.ts';
import { fetchImageGuarded } from '../_shared/fetch-image.ts';
import { readImageSize } from '../_shared/image-dimensions.ts';
import { getGenerationPrompt, renderPromptTemplate } from '../_shared/prompt-utils.ts';
import { resolveReplicateToken, REPLICATE_NOT_CONFIGURED } from '../_shared/replicate-token.ts';

const GEMINI_MODELS = new Set<string>(['gemini-nano-banana-3']);
/** Text candidates for a same-prompt comparison; the reply is returned, nothing is stored. */
const TEXT_MODELS = new Set<string>(['gemini-4-hydrogen', 'gemini-helium']);
const SAFE = /^[a-z0-9._-]{1,80}$/i;

interface BenchBody { run: string; name: string; model: string; prompt: string; source_url?: string; style_url?: string;
  /** [x0,y0,x1,y1] as fractions of the source: the area a region-edit model may change. */
  mask_rect?: number[];
  /** Wait this long (max 120s) before starting, so a caller can serialise a Replicate burst. */
  delay_ms?: number;
  text?: { system?: string; thinking?: 'low' | 'medium' | 'high'; temperature?: number; max_tokens?: number } }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}


interface ReplicateModel { slug: string; input: (prompt: string, img: string | null) => Record<string, unknown> }
const REPLICATE_MODELS: Record<string, ReplicateModel> = {
  'r-nano-banana-3': { slug: 'google/nano-banana-3', input: (p, i) => ({ prompt: p, resolution: '2K', output_format: 'jpg', aspect_ratio: i ? 'match_input_image' : '4:3', ...(i ? { image_input: [i] } : {}) }) },
  'r-gpt-image-2.6': { slug: 'openai/gpt-image-2.6-sunburst', input: (p, i) => ({ prompt: p, quality: 'medium', complexity: 'high', output_format: 'jpeg', aspect_ratio: i ? 'auto' : '3:2', ...(i ? { input_images: [i] } : {}) }) },
  'r-seedream-5-pro': { slug: 'bytedance/seedream-5-pro', input: (p, i) => ({ prompt: p, size: '2K', output_format: 'jpeg', aspect_ratio: i ? 'match_input_image' : '4:3', ...(i ? { image_input: [i] } : {}) }) },
  'r-krea-3': { slug: 'krea/krea-3', input: (p, i) => ({ prompt: p, resolution: '2k', thinking_mode: 'high', aspect_ratio: i ? 'auto' : '4:3', ...(i ? { images: [i] } : {}) }) },
  'r-flux-3-image': { slug: 'black-forest-labs/flux-3-image', input: (p, i) => ({ prompt: p, resolution: '2k', grounding: false, output_format: 'jpg', aspect_ratio: i ? 'auto' : '4:3', ...(i ? { images: [i] } : {}) }) },
};
const FILL_MODELS: Record<string, string> = { 'flux-fill-pro': 'black-forest-labs/flux-fill-pro', 'flux-fill-dev': 'black-forest-labs/flux-fill-dev' };

async function replicateRun(slug: string, input: Record<string, unknown>): Promise<Uint8Array> {
  const { token } = await resolveReplicateToken();
  if (!token) throw new Error(REPLICATE_NOT_CONFIGURED);
  const res = await fetch(`https://api.replicate.com/v1/models/${slug}/predictions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'wait' },
    body: JSON.stringify({ input }),
  });
  if (!res.ok) throw new Error(`${slug} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  let p = await res.json();
  for (let i = 0; i < 40 && p.status !== 'succeeded' && p.status !== 'failed' && p.status !== 'canceled'; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    p = await (await fetch(`https://api.replicate.com/v1/predictions/${p.id}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  }
  if (p.status !== 'succeeded') throw new Error(`${slug} ${p.status}: ${p.error ?? 'timeout'}`);
  const out = Array.isArray(p.output) ? p.output[0] : p.output;
  return (await fetchImageGuarded(String(out))).bytes;
}

function crc32(buf: Uint8Array): number {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 8-bit grayscale PNG, white inside the rect, black elsewhere. */
async function maskPngDataUrl(w: number, h: number, r: number[]): Promise<string> {
  const [x0, y0, x1, y1] = [Math.round(r[0] * w), Math.round(r[1] * h), Math.round(r[2] * w), Math.round(r[3] * h)];
  const raw = new Uint8Array((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    if (y >= y0 && y < y1) raw.fill(255, y * (w + 1) + 1 + x0, y * (w + 1) + 1 + x1);
  }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
  hv.setUint32(0, w); hv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { png.set(p, o); o += p.length; }
  let bin = ''; for (let i = 0; i < png.length; i++) bin += String.fromCharCode(png[i]);
  return `data:image/png;base64,${btoa(bin)}`;
}

async function flux(controlUrl: string, prompt: string): Promise<Uint8Array> {
  const { token } = await resolveReplicateToken();
  if (!token) throw new Error(REPLICATE_NOT_CONFIGURED);
  const res = await fetch('https://api.replicate.com/v1/models/black-forest-labs/flux-depth-pro/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'wait' },
    body: JSON.stringify({ input: { control_image: controlUrl, prompt, guidance: 15, steps: 28, output_format: 'jpg' } }),
  });
  if (!res.ok) throw new Error(`flux ${res.status}: ${(await res.text()).slice(0, 200)}`);
  let p = await res.json();
  for (let i = 0; i < 40 && p.status !== 'succeeded' && p.status !== 'failed'; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    p = await (await fetch(`https://api.replicate.com/v1/predictions/${p.id}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  }
  if (p.status !== 'succeeded') throw new Error(`flux ${p.status}: ${p.error ?? 'timeout'}`);
  const out = Array.isArray(p.output) ? p.output[0] : p.output;
  return (await fetchImageGuarded(out)).bytes;
}

Deno.serve(withApiLogging('image-bench', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (!isCronAuthorized(req)) return json({ error: 'Unauthorized' }, 401);

  const b = await req.json().catch(() => null) as BenchBody | null;
  if (!b || !SAFE.test(b.run) || !SAFE.test(b.name) || typeof b.prompt !== 'string') return json({ error: 'bad_request' }, 400);
  if (b.text) {
    if (!TEXT_MODELS.has(b.model)) return json({ error: 'unknown_model' }, 400);
    const t0 = Date.now();
    try {
      const images = b.source_url ? [{ data: (await fetchImageGuarded(b.source_url)).bytes, mediaType: 'image/jpeg' }] : undefined;
      const r = await generateWithGemini(b.prompt, {
        model: b.model, task: 'text_bench', systemPrompt: b.text.system, images,
        thinkingLevel: b.text.thinking, temperature: b.text.temperature, maxTokens: b.text.max_tokens,
      });
      return json({ ok: true, model: b.model, name: b.name, ms: Date.now() - t0, text: r.text, usage: r.usage, finish: r.finishReason });
    } catch (e) {
      return json({ ok: false, model: b.model, name: b.name, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const isFlux = b.model === 'flux-depth-pro';
  const isGrok = b.model === 'grok-aurora';
  const isGpt = b.model === 'gpt-image-1';
  const isRegionGemini = b.model === 'region-gemini';
  const rep = REPLICATE_MODELS[b.model];
  const fill = FILL_MODELS[b.model];
  if (!isFlux && !isGrok && !isGpt && !isRegionGemini && !rep && !fill && !GEMINI_MODELS.has(b.model)) return json({ error: 'unknown_model' }, 400);
  if ((fill || isRegionGemini) && (!b.source_url || !b.mask_rect || b.mask_rect.length !== 4)) return json({ error: 'region_needs_source_and_mask_rect' }, 400);
  if (isFlux && !b.source_url) return json({ error: 'flux_needs_source' }, 400);

  if (b.delay_ms && b.delay_ms > 0) await new Promise((r) => setTimeout(r, Math.min(b.delay_ms!, 120_000)));
  const t0 = Date.now();
  try {
    let bytes: Uint8Array;
    let mime = 'image/jpeg';
    const src = b.source_url ? (await fetchImageGuarded(b.source_url)).bytes : null;
    const sty = b.style_url ? (await fetchImageGuarded(b.style_url)).bytes : null;
    if (isFlux) {
      bytes = await flux(b.source_url!, b.prompt);
    } else if (rep) {
      bytes = await replicateRun(rep.slug, rep.input(b.prompt, b.source_url ?? null));
    } else if (fill || isRegionGemini) {
      const size = readImageSize(src!);
      if (!size) throw new Error('unreadable source image');
      const mask = await maskPngDataUrl(size.width, size.height, b.mask_rect!);
      if (fill) {
        bytes = await replicateRun(fill, { image: b.source_url, mask, prompt: b.prompt });
      } else {
        const db0 = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        const prompt = renderPromptTemplate(await getGenerationPrompt(db0, 'interior_region_edit'), { instruction: b.prompt });
        const r = await generateImageWithGemini({ text: prompt, images: [mask, src!] }, {
          model: 'gemini-nano-banana-3', task: 'image_bench',
          imageLabels: ['MASK (white = the only area to change, black = keep exactly as it is):', 'PHOTO TO EDIT:'],
        });
        mime = r.mimeType;
        bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
      }
    } else if (isGrok || isGpt) {
      const r = isGrok
        ? (src ? await editImageWithGrok(b.prompt, src, { task: 'image_bench' }) : await generateImageWithGrok(b.prompt, { task: 'image_bench' }))
        : (src ? await editImageWithOpenAI(b.prompt, src, { task: 'image_bench' }) : await generateImageWithOpenAI(b.prompt, { task: 'image_bench' }));
      mime = r.mimeType;
      bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    } else {
      const images = [sty, src].filter((x): x is Uint8Array => !!x);
      const r = await generateImageWithGemini(
        images.length ? { text: b.prompt, images } : b.prompt,
        {
          model: b.model as GeminiImageModel, aspectRatio: '4:3', task: 'image_bench',
          imageLabels: sty ? ['Inspiration — take the style only, never the layout', 'The room to restyle'] : src ? ['The room photo to edit'] : undefined,
        },
      );
      mime = r.mimeType;
      bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    }
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    const path = `bench/${b.run}/${b.name}__${b.model}.${ext}`;
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { error } = await db.storage.from('generation-images').upload(path, bytes, { contentType: mime, upsert: true });
    if (error) throw new Error(`upload: ${error.message}`);
    const url = db.storage.from('generation-images').getPublicUrl(path).data.publicUrl;
    return json({ ok: true, model: b.model, name: b.name, ms: Date.now() - t0, url });
  } catch (e) {
    return json({ ok: false, model: b.model, name: b.name, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) });
  }
}));
