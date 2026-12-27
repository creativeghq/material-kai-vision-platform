/** AI-crawler request lines from a connected website's edge (#487 B1). Signed per website; fails closed. */

import { serviceClient } from '../_shared/supabase-client.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import {
  INGEST_MAX_BYTES, SIGNATURE_MAX_SKEW_SECS, ingestSeen, parseIngestBody, verifyCrawlerIp, verifyIngestSignature,
} from '../_shared/ai-crawler.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A Supabase outage answers with a Cloudflare HTML page; embedding it made every delivery its own Sentry issue.
function dbFailure(step: string, message: string): Error {
  if (message.trimStart().startsWith('<')) return new HttpError(503, `${step}: database unavailable (HTML response)`);
  return new Error(`${step}: ${message.slice(0, 300)}`);
}

const SECRET_TTL_MS = 60_000;
const secrets = new Map<string, { secret: string; at: number }>();

Deno.serve(withApiLogging('ai-crawler-ingest', async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  await bootstrapForFunction();

  const websiteId = new URL(req.url).searchParams.get('website') ?? '';
  if (!UUID.test(websiteId)) throw new HttpError(400, 'website must be a website id');

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > INGEST_MAX_BYTES) throw new HttpError(413, 'Delivery too large');
  const raw = await req.text();
  if (raw.length > INGEST_MAX_BYTES) throw new HttpError(413, 'Delivery too large');

  const db = serviceClient();
  const verify = (secret: string) => verifyIngestSignature(
    secret, req.headers.get('x-kai-timestamp'), req.headers.get('x-kai-signature'), raw,
  );
  const known = secrets.get(websiteId);
  let ok = !!known && Date.now() - known.at < SECRET_TTL_MS && await verify(known.secret);
  if (!ok) {
    const { data: source, error } = await db.from('website_crawler_sources')
      .select('secret').eq('website_id', websiteId).maybeSingle();
    if (error) throw dbFailure('crawler source lookup failed', error.message);
    secrets.delete(websiteId);
    if (!source) throw new HttpError(404, 'Not found');
    ok = await verify(source.secret);
    if (ok) secrets.set(websiteId, { secret: source.secret, at: Date.now() });
  }
  if (!ok) throw new HttpError(401, 'Invalid signature');

  const { data: fresh, error: replayErr } = await db.rpc('claim_webhook_signature', {
    p_scope: `ai-crawler:${websiteId}`, p_signature: req.headers.get('x-kai-signature'), p_ttl_seconds: SIGNATURE_MAX_SKEW_SECS * 2,
  });
  if (replayErr) throw dbFailure('replay check failed', replayErr.message);
  if (fresh !== true) {
    return new Response(JSON.stringify({ received: 0, stored: 0, duplicate: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
  const events = parseIngestBody(body);
  const rows = await Promise.all(events.map(async (e) => ({ ...e, verified: await verifyCrawlerIp(e.ua, e.ip) })));

  const { data: stored, error: rpcErr } = await db.rpc('ingest_ai_crawler_hits', {
    p_website_id: websiteId, p_rows: rows, p_seen: ingestSeen(body, events),
  });
  if (rpcErr) throw dbFailure('ingest_ai_crawler_hits failed', rpcErr.message);

  return new Response(JSON.stringify({ received: events.length, stored: stored ?? 0 }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}));
