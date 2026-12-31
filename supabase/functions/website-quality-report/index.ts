/** The website repository's score report, and the announcement that opens its run (#722). Signed; fails closed. */

import { serviceClient } from '../_shared/supabase-client.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { verifyIngestSignature } from '../_shared/ai-crawler.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { parseWebsiteReport, ReportError } from '../_shared/website-quality.ts';

const MAX_BYTES = 6 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(withApiLogging('website-quality-report', async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  await bootstrapForFunction();
  const action = new URL(req.url).searchParams.get('action');
  if (action !== 'start' && action !== 'report') throw new HttpError(400, 'action must be start or report');

  if (Number(req.headers.get('content-length') ?? '0') > MAX_BYTES) throw new HttpError(413, 'Report too large');
  const raw = await req.text();
  if (raw.length > MAX_BYTES) throw new HttpError(413, 'Report too large');

  const db = serviceClient();
  const { value: secret } = await resolveSecret(db, 'WEBSITE_QUALITY_SECRET');
  if (!secret) throw new HttpError(503, 'Reports are not configured');
  if (!await verifyIngestSignature(secret, req.headers.get('x-kai-timestamp'), req.headers.get('x-kai-signature'), raw)) {
    throw new HttpError(401, 'Invalid signature');
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });

  if (action === 'start') {
    const b = body as { id?: unknown; product_type?: unknown; commit?: unknown };
    if (typeof b?.id !== 'string' || !UUID.test(b.id)) throw new HttpError(400, 'id must be a uuid');
    const { data, error } = await db.rpc('website_quality_start', {
      p_run: b.id,
      p_input: { product_type: String(b.product_type ?? '').slice(0, 60), commit: String(b.commit ?? '').slice(0, 64) },
    });
    if (error) throw new Error(`run start failed: ${error.message.slice(0, 200)}`);
    return json({ started: data === true });
  }

  let report: ReturnType<typeof parseWebsiteReport>;
  try {
    report = parseWebsiteReport(body);
  } catch (e) {
    if (e instanceof ReportError) throw new HttpError(400, e.message);
    throw e;
  }
  const { data, error } = await db.rpc('website_quality_ingest', { p_report: report });
  if (error) throw new Error(`report ingest failed: ${error.message.slice(0, 200)}`);
  if (report.status === 'failed') {
    const { error: syncErr } = await db.rpc('ops_sync_cases');
    if (syncErr) console.warn(`[website-quality-report] ops_sync_cases failed: ${syncErr.message}`);
  }
  return json(data);
}));
