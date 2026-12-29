/**
 * The agent's way into the numbers the platform already DERIVES (anti-regression rule 1).
 *
 * @remarks Three independent things keep this to READS: the catalogue holds only STABLE and
 * IMMUTABLE functions, the call is a GET (PostgREST runs those read-only and refuses one against
 * a VOLATILE function), and the caller's own EXECUTE grant bounds the rest.
 */
import { platformRpcAccess } from '../platformRpcAccess.generated.ts';
import { callerRestHeaders } from '../caller-client.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { PLATFORM_RPC_CATALOG, type PlatformRpcEntry } from '../platformRpcCatalog.generated.ts';

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

// Lazy: the bootstrap populates env at HANDLER entry, so a module-load read is `undefined`.
const supabaseUrl = () => Deno.env.get('SUPABASE_URL') ?? '';

// deno-lint-ignore no-explicit-any
type AnyRow = Record<string, any>;

const MAX_RESULT_CHARS = 8_000;
const CALL_TIMEOUT_MS = 30_000;

/** Cap a result and SAY it was cut — a silent truncation reads as a complete answer. */
function capResult(value: unknown): { result: unknown; truncated?: string } {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  if (!text || text.length <= MAX_RESULT_CHARS) return { result: value };
  return {
    result: `${text.slice(0, MAX_RESULT_CHARS)}…`,
    truncated: `The response was ${text.length} characters and has been cut to ${MAX_RESULT_CHARS}. `
      + 'Do not report this as the complete answer — narrow it (fewer ids, a shorter period) and ask again.',
  };
}

function termWeights(terms: string[]): Map<string, number> {
  return new Map(terms.map((t) => {
    const holders = PLATFORM_RPC_CATALOG.filter((e) => e.name.includes(t) || e.subject.toLowerCase().includes(t)).length;
    return [t, Math.log(1 + PLATFORM_RPC_CATALOG.length / Math.max(holders, 1))];
  }));
}

function score(entry: PlatformRpcEntry, weights: Map<string, number>): number {
  const name = entry.name.toLowerCase();
  const subject = entry.subject.toLowerCase();
  let total = 0;
  for (const [t, w] of weights) {
    if (name === t || subject === t) total += 6 * w;
    else if (subject.split(' ').includes(t)) total += 4 * w;
    else if (name.includes(t)) total += 2 * w;
    else if (subject.includes(t)) total += w;
  }
  return total;
}

function describe(entry: PlatformRpcEntry) {
  const access = platformRpcAccess(entry.name);
  return {
    reader: entry.name,
    answers: entry.subject,
    arguments: entry.args.filter((a) => a.name !== 'p_workspace_id' && a.name !== 'p_website_id'),
    website: entry.args.some((a) => a.name === 'p_website_id') ? 'p_website_id is the workspace\'s own website unless you pass another' : undefined,
    workspace: entry.args.some((a) => a.name === 'p_workspace_id') ? 'filled in for you — do not pass it' : undefined,
    withheld: access.access === 'withheld' ? access.reason : undefined,
  };
}

export const createDiscoverPlatformDataTool = (onChunk?: (chunk: AnyRow) => void) => tool(
  async ({ query, limit }: AnyRow) => {
    const terms = String(query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    const cap = Math.min(Math.max(Number(limit) || 8, 1), 20);
    const weights = termWeights(terms);
    const ranked = PLATFORM_RPC_CATALOG
      .map((e) => ({ e, s: score(e, weights) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, cap)
      .map((r) => describe(r.e));

    onChunk?.({ type: 'platform_data_matches', data: { query: String(query ?? ''), count: ranked.length, readers: ranked } });

    if (!ranked.length) {
      return JSON.stringify({
        found: false,
        note: 'No derived reader matches that. Say the platform does not compute this figure rather '
          + 'than describing one that would — and do not invent a reader name.',
      });
    }
    return JSON.stringify({ found: true, readers: ranked });
  },
  {
    name: 'discover_platform_data',
    description:
      'Find a figure the platform already WORKS OUT — settlements, margins, forecasts, site health, '
      + 'a customer 360. Search in the words the user used ("how did the pipeline do", "what does this '
      + 'customer owe"). Returns the reader name and the arguments it takes; call it with '
      + 'call_platform_rpc. Use this before saying a number is unavailable.',
    schema: z.object({
      query: z.string().describe('What figure you need, in plain words.'),
      limit: z.number().optional().describe('Max matches (default 8, max 20).'),
    }),
  },
);

async function ownWebsiteId(jwt: string, userId: string, workspaceId: string): Promise<string | null> {
  const q = new URLSearchParams({
    select: 'id', workspace_id: `eq.${workspaceId}`, is_active: 'eq.true', order: 'is_default.desc.nullslast,created_at.asc', limit: '1',
  });
  try {
    const resp = await fetch(`${supabaseUrl()}/rest/v1/user_websites?${q}`, {
      method: 'GET', headers: { ...callerRestHeaders(jwt, userId), Accept: 'application/json' }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const rows = resp.ok ? await resp.json() : [];
    return rows?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

export const createCallPlatformRpcTool = (
  jwt: string | undefined,
  onChunk?: (chunk: AnyRow) => void,
  userId = '',
  workspaceId = '',
) => tool(
  async ({ reader, args }: AnyRow) => {
    const name = String(reader ?? '').trim();
    if (!name) return JSON.stringify({ success: false, error: 'Name the reader to call.' });

    const known = PLATFORM_RPC_CATALOG.find((e) => e.name === name);
    if (!known) {
      return JSON.stringify({
        success: false,
        error: `"${name}" is not a derived reader this session can call. Use discover_platform_data.`,
      });
    }

    // Fail closed on the SESSION: the whole argument for this tool is that it reads AS the user.
    if (!jwt) {
      return JSON.stringify({
        success: false,
        error: 'Reading platform data needs a signed-in user session and this request has none.',
      });
    }

    const access = platformRpcAccess(name);
    if (access.access === 'withheld') {
      return JSON.stringify({
        success: false, withheld: true, reader: name,
        error: `${name} is withheld from this tool (${access.reason.replace(/\.$/, '')}).`,
        note: 'Cost and margin are not served through the generic reader. Tell the user this figure '
          + 'needs the screen that gates it by role; do not look for another reader that leaks it.',
      });
    }

    const supplied: AnyRow = args && typeof args === 'object' && !Array.isArray(args) ? { ...(args as AnyRow) } : {};
    const declared = new Set(known.args.map((a) => a.name));
    // The session's workspace, never the model's (invariant 1); the RPC still checks membership.
    if (declared.has('p_workspace_id') && workspaceId) supplied.p_workspace_id = workspaceId;
    if (declared.has('p_website_id') && !supplied.p_website_id && workspaceId) {
      const siteId = await ownWebsiteId(jwt, userId, workspaceId);
      if (siteId) supplied.p_website_id = siteId;
    }
    const unknownArgs = Object.keys(supplied).filter((k) => !declared.has(k));
    if (unknownArgs.length) {
      return JSON.stringify({
        success: false, reader: name,
        error: `${name} takes ${[...declared].join(', ') || 'no arguments'}. It does not take ${unknownArgs.join(', ')}.`,
      });
    }
    const missing = known.args.filter((a) => a.required && supplied[a.name] === undefined).map((a) => a.name);
    if (missing.length) {
      return JSON.stringify({
        success: false, reader: name,
        error: `${name} needs ${missing.join(', ')}. Find the id first rather than guessing one.`,
      });
    }

    // GET, deliberately: PostgREST runs one read-only, so the request cannot become a write.
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(supplied)) {
      if (v === undefined || v === null) continue;
      search.set(k, Array.isArray(v) || typeof v === 'object' ? JSON.stringify(v) : String(v));
    }

    onChunk?.({ type: 'tool_progress', status: `Reading ${name.replace(/^_?(get|seo|list)_/, '').replace(/_/g, ' ')}…`, timestamp: Date.now() });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
    try {
      const qs = search.toString();
      const url = `${supabaseUrl()}/rest/v1/rpc/${name}${qs ? `?${qs}` : ''}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { ...callerRestHeaders(jwt, userId), Accept: 'application/json' },
        signal: controller.signal,
      });
      const text = await resp.text();
      let data: unknown;
      try { data = JSON.parse(text); } catch { data = text.slice(0, 4000); }

      if (!resp.ok) {
        return JSON.stringify({
          success: false, reader: name, status: resp.status, error: data,
          note: resp.status === 401 || resp.status === 403 || (data as AnyRow)?.code === '42501'
            ? 'The signed-in user may not read this. Say so; do not try another reader.'
            : 'Read the error and correct the arguments, or tell the user what it needs.',
        });
      }

      const { result, truncated } = capResult(data);
      onChunk?.({ type: 'platform_data_result', data: { reader: name, result } });
      const resultText = typeof result === 'string' ? result : JSON.stringify(result ?? null);
      return JSON.stringify({ success: true, reader: name, result: wrapUntrusted('platform data', resultText), truncated });
    } catch (e) {
      const aborted = (e as Error)?.name === 'AbortError';
      return JSON.stringify({
        success: false, reader: name,
        error: aborted ? `${name} did not answer within ${CALL_TIMEOUT_MS / 1000}s.` : String(e),
        note: aborted
          ? 'It may still be computing. Nothing was written — this is a read — so asking again is safe.'
          : 'The read did not reach the database.',
      });
    } finally {
      clearTimeout(timer);
    }
  },
  {
    name: 'call_platform_rpc',
    description:
      'Read a figure the platform derives, as the signed-in user. Find the reader with '
      + 'discover_platform_data first, then pass its name and the arguments it listed. This is '
      + 'READ-ONLY and cannot change anything. A 403 means the user genuinely may not see it.',
    schema: z.object({
      reader: z.string().describe('The reader name from discover_platform_data, e.g. "get_deal_velocity".'),
      args: z.record(z.any()).optional().describe('Arguments by name, e.g. {"p_workspace_id": "…", "p_days": 28}.'),
    }),
  },
);
