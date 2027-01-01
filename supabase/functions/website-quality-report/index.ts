/** What the website repository reports: runs, scores, pull requests, checks and deploys (#722). Signed; fails closed. */

import { serviceClient } from '../_shared/supabase-client.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { verifyIngestSignature } from '../_shared/ai-crawler.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { parseWebsiteReport, ReportError } from '../_shared/website-quality.ts';
import { agentKind, notifyWebsiteUpdate, parseUpdate, runId, UpdateError } from '../_shared/website-updates.ts';
import { type ReadRequest, readFacts } from '../_shared/website-facts.ts';

const MAX_BYTES = 6 * 1024 * 1024;
const ACTIONS = new Set(['start', 'report', 'update', 'checks', 'live', 'read']);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

function runIdOrRefuse(v: unknown): string {
  try { return runId(v); } catch (e) { throw new HttpError(400, (e as Error).message); }
}

Deno.serve(withApiLogging('website-quality-report', async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  await bootstrapForFunction();
  const action = new URL(req.url).searchParams.get('action') ?? '';
  if (!ACTIONS.has(action)) throw new HttpError(400, `action must be one of ${[...ACTIONS].join(', ')}`);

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

  try {
    if (action === 'start') {
      const b = body as { id?: unknown; agent?: unknown; product_type?: unknown; commit?: unknown };
      const id = runId(b?.id);
      const kind = b.agent === undefined ? null : agentKind(b.agent);
      const type = text(b.product_type, 60);
      const { data, error } = await db.rpc('website_quality_start', {
        p_run: id, p_input: { product_type: type, commit: text(b.commit, 64) }, p_agent: kind ? `website-${kind}` : 'website-quality',
      });
      if (error) throw new Error(`run start failed: ${error.message.slice(0, 200)}`);
      if (!kind) return json({ started: data === true });
      const [answers, factories, read, reported, catalogue] = await Promise.all([
        db.rpc('website_quality_answers', { p_product_type: type, p_agent: kind }),
        db.from('website_quality_factories').select('slug, priority, paused, official_site, catalogue_links, sources_use, sources_avoid').eq('product_type', type),
        db.rpc('website_quality_series_read'),
        db.rpc('website_quality_reported', { p_product_type: type, p_agent: kind }),
        kind === 'arrivals' ? db.rpc('website_quality_catalogue', { p_product_type: type }) : Promise.resolve({ data: [], error: null }),
      ]);
      const lost = answers.error ?? factories.error ?? read.error ?? reported.error ?? catalogue.error;
      if (lost) throw new Error(`settings lookup failed: ${lost.message.slice(0, 200)}`);
      return json({ started: data === true, answers: answers.data, factories: factories.data, read: read.data, reported: reported.data, catalogue: catalogue.data });
    }

    if (action === 'update') {
      const u = parseUpdate(body);
      const { data, error } = await db.rpc('website_quality_store_update', { p: u });
      if (error) throw new Error(`update failed: ${error.message.slice(0, 200)}`);
      const stored = data as { duplicate?: boolean; open_needs?: number };
      if (!stored.duplicate && !u.pr && (stored.open_needs ?? 0) > 0) {
        await notifyWebsiteUpdate(db, {
          stage: 'needs_you', level: 'info', tab: 'needs-you', title: 'The website needs your answer',
          body: `${stored.open_needs} question${stored.open_needs === 1 ? '' : 's'} from the ${u.kind} agent.`,
        });
      }
      return json(data);
    }

    if (action === 'checks') {
      const b = body as { head_sha?: unknown; passed?: unknown; url?: unknown };
      const { data, error } = await db.rpc('website_quality_store_checks', { p_head_sha: text(b.head_sha, 40), p_passed: b.passed === true, p_url: text(b.url, 500) });
      if (error) throw new Error(`checks failed: ${error.message.slice(0, 200)}`);
      const u = data as { title: string } | null;
      if (u) {
        await notifyWebsiteUpdate(db, b.passed === true
          ? { stage: 'ready', level: 'info', tab: 'updates', title: 'A website update is ready', body: `${u.title}. Every check passed. Approve it to put it live.` }
          : { stage: 'checks_failed', level: 'warning', tab: 'updates', title: 'A website update failed its checks', body: `${u.title}. It cannot go live as it is.` });
      }
      return json({ stored: !!u });
    }

    if (action === 'live') {
      const b = body as { id?: unknown; ok?: unknown; reverted?: unknown; note?: unknown };
      const { data, error } = await db.rpc('website_quality_store_live', { p_run: runId(b.id), p_ok: b.ok === true, p_reverted: b.reverted === true, p_note: text(b.note, 1000) });
      if (error) throw new Error(`live failed: ${error.message.slice(0, 200)}`);
      const u = data as { title: string } | null;
      if (u && b.ok !== true) {
        await notifyWebsiteUpdate(db, {
          stage: 'not_live', level: 'warning', tab: 'updates', body: `${u.title}. ${text(b.note, 300)}`,
          title: b.reverted === true ? 'A website update was taken back' : 'A website update did not go live',
        });
      }
      return json({ stored: !!u });
    }

    if (action === 'read') {
      const b = body as Partial<ReadRequest> & { id?: unknown };
      if ((b.step !== 'read' && b.step !== 'confirm') || !text(b.page, 10) || !text(b.series, 200)) throw new HttpError(400, 'step, series and page are required');
      return json(await readFacts(db, runId(b.id), {
        step: b.step, series: text(b.series, 200), maker: text(b.maker, 200), url: text(b.url, 1000), page: text(b.page, 200_000),
        claims: Array.isArray(b.claims) ? b.claims.slice(0, 20) : undefined,
      }));
    }
  } catch (e) {
    if (e instanceof UpdateError) throw new HttpError(400, e.message);
    throw e;
  }

  const failed = body as { status?: unknown; agent?: unknown; id?: unknown; error?: unknown; waiting?: unknown };
  if (failed?.status === 'failed' && (failed.agent === 'prices' || failed.agent === 'facts')) {
    const { data, error } = await db.rpc('website_quality_finish_run', {
      p_run: runIdOrRefuse(failed.id), p_agent: `website-${failed.agent}`, p_status: failed.waiting === true ? 'cancelled' : 'failed', p_output: null, p_error: text(failed.error, 2000) || 'The run failed without a reason',
    });
    if (error) throw new Error(`run finish failed: ${error.message.slice(0, 200)}`);
    const { error: syncErr } = await db.rpc('ops_sync_cases');
    if (syncErr) console.warn(`[website-quality-report] ops_sync_cases failed: ${syncErr.message}`);
    return json({ stored: data === true });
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
