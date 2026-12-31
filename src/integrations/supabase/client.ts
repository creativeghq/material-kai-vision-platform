import { createClient } from '@supabase/supabase-js';
import { getRequestWorkspaceId } from '@/utils/activeWorkspace';
import { loginRefused, noteRead, OFFLINE_MESSAGE, plainDbMessage, retryRefusedLogin } from './readFailures';
import { shareReads } from './sharedReads';
import { isSingleRowWrite, refuseEmptyWrite, withRowCount } from './singleWrite';
import { withEdgeReason } from '@/utils/edgeError';

const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing Supabase environment variables:', {
    hasUrl: !!supabaseUrl,
    hasKey: !!supabaseAnonKey,
  });
  throw new Error(
    'Missing Supabase environment variables. Please check your .env file.',
  );
}

// REST only: edge functions declare their own CORS header lists and would refuse the preflight.
const fetchWithWorkspace: typeof fetch = (input, init) => {
  const workspaceId = getRequestWorkspaceId();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('/rest/v1/')) return fetch(input, init);
  const headers = new Headers(init?.headers);
  if (workspaceId) headers.set('x-workspace-id', workspaceId);
  const one = isSingleRowWrite(url, (init?.method ?? 'GET').toUpperCase(), headers);
  const sent = fetch(input, { ...init, headers: one ? withRowCount(headers) : headers });
  return one ? sent.then(refuseEmptyWrite) : sent;
};

const readable = (run: typeof fetch): typeof fetch => async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('/rest/v1/')) return run(input, init);
  const method = (init?.method ?? 'GET').toUpperCase();
  const rpc = url.includes('/rest/v1/rpc/');
  const key = method === 'GET' || method === 'HEAD' || rpc ? `${url} ${typeof init?.body === 'string' ? init.body : ''}` : null;
  let res: Response;
  try {
    res = await retryRefusedLogin(() => run(input, init));
  } catch (error) {
    if (init?.signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
    if (key) noteRead(key, false);
    const body = { code: 'NETWORK', message: OFFLINE_MESSAGE, details: String(error), hint: null };
    return new Response(JSON.stringify(body), { status: 599, headers: { 'content-type': 'application/json' } });
  }
  if (key) noteRead(key, !(res.status >= 500 || (!rpc && res.status === 400) || await loginRefused(res)));
  if (res.ok || method === 'HEAD') return res;
  const body = await res.clone().json().catch(() => null);
  if (!body || typeof body.message !== 'string') return res;
  const plain = plainDbMessage(res.status, body.code, body.message);
  if (!plain) return res;
  const details = [body.message, body.details].filter(Boolean).join(' | ');
  return new Response(JSON.stringify({ ...body, message: plain, details }), {
    status: res.status, statusText: res.statusText, headers: { 'content-type': 'application/json' },
  });
};

export const supabase = (createClient as any)(supabaseUrl, supabaseAnonKey, {
  global: { fetch: shareReads(readable(fetchWithWorkspace)) },
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
    flowType: 'pkce',
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
      heartbeatIntervalMs: 30000,
    },
  },
});

const functionsOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(supabase), 'functions')?.get;
if (functionsOf) {
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    get() { return withEdgeReason(functionsOf.call(supabase)); },
  });
}

export default supabase;
