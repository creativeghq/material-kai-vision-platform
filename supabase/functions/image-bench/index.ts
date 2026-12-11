/** Operator benchmark: one model, one case, per call. Cron-secret gated; writes under bench/ only. */
import { createClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { isCronAuthorized } from '../_shared/auth.ts';
import {
  generateImageWithGemini, generateImageWithGrok, editImageWithGrok, generateImageWithOpenAI, editImageWithOpenAI,
  type GeminiImageModel,
} from '../_shared/ai-client.ts';
import { fetchImageGuarded } from '../_shared/fetch-image.ts';
import { resolveReplicateToken, REPLICATE_NOT_CONFIGURED } from '../_shared/replicate-token.ts';

const GEMINI_MODELS = new Set<string>(['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3-pro-image']);
const SAFE = /^[a-z0-9._-]{1,80}$/i;

interface BenchBody { run: string; name: string; model: string; prompt: string; source_url?: string; style_url?: string }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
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
  const isFlux = b.model === 'flux-depth-pro';
  const isGrok = b.model === 'grok-aurora';
  const isGpt = b.model === 'gpt-image-1';
  if (!isFlux && !isGrok && !isGpt && !GEMINI_MODELS.has(b.model)) return json({ error: 'unknown_model' }, 400);
  if (isFlux && !b.source_url) return json({ error: 'flux_needs_source' }, 400);

  const t0 = Date.now();
  try {
    let bytes: Uint8Array;
    let mime = 'image/jpeg';
    const src = b.source_url ? (await fetchImageGuarded(b.source_url)).bytes : null;
    const sty = b.style_url ? (await fetchImageGuarded(b.style_url)).bytes : null;
    if (isFlux) {
      bytes = await flux(b.source_url!, b.prompt);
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
