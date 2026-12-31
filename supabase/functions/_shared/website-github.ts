/** The website repository through its own GitHub App: start a workflow, read and merge a pull request (#722). */

import { HttpError } from './api-logger.ts';
import { resolveSecret } from './secrets.ts';

const API = 'https://api.github.com';
export const APP_ID = 'WEBSITE_GITHUB_APP_ID';
export const APP_KEY = 'WEBSITE_GITHUB_APP_KEY';
export const APP_SLUG = 'WEBSITE_GITHUB_APP_SLUG';
export const NOT_CONNECTED = 'GitHub is not connected. Connect it under Admin → Website Quality → Runs.';

// deno-lint-ignore no-explicit-any
type Db = any;

const b64url = (b: Uint8Array | string) =>
  btoa(String.fromCharCode(...(typeof b === 'string' ? new TextEncoder().encode(b) : b)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const der = (tag: number, body: Uint8Array): Uint8Array => {
  const n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return new Uint8Array([tag, ...size, ...body]);
};

/** GitHub hands out PKCS#1 («RSA PRIVATE KEY»); WebCrypto reads only PKCS#8, which wraps it. */
export function pemToPkcs8(pem: string): Uint8Array {
  const raw = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  if (!pem.includes('RSA PRIVATE KEY')) return raw;
  const rsa = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  return der(0x30, new Uint8Array([0x02, 0x01, 0x00, ...rsa, ...der(0x04, raw)]));
}

/** GitHub refuses a token issued in its own future, so it is dated a minute back. */
export async function appJwt(appId: string, pem: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const head = `${b64url('{"alg":"RS256","typ":"JWT"}')}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }))}`;
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(pem) as BufferSource, alg, false, ['sign']);
  const sig = await crypto.subtle.sign(alg.name, key, new TextEncoder().encode(head));
  return `${head}.${b64url(new Uint8Array(sig))}`;
}

export async function gh<T = Record<string, unknown>>(
  token: string | null, path: string, init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; data: T & { message?: string } }> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'website-quality',
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
  return { status: res.status, data: data as T & { message?: string } };
}

export async function repoOf(db: Db): Promise<string> {
  const { data, error } = await db.from('background_agents').select('config').eq('agent_type', 'website-prices').maybeSingle();
  const repo = (data?.config as { repo?: string } | undefined)?.repo;
  if (error || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`the website repository is not set: ${error?.message ?? 'no repo in the agent settings'}`);
  return repo;
}

export type Connection = { state: 'not_created' | 'not_installed' | 'connected'; app_slug: string | null; installation_id?: number; jwt?: string };

export async function connection(db: Db, repo: string): Promise<Connection> {
  const [id, key, slug] = await Promise.all([APP_ID, APP_KEY, APP_SLUG].map(async (k) => (await resolveSecret(db, k)).value));
  if (!id || !key) return { state: 'not_created', app_slug: null };
  const jwt = await appJwt(id, key);
  const { status, data } = await gh<{ id?: number }>(jwt, `/repos/${repo}/installation`);
  if (status === 200 && data.id) return { state: 'connected', app_slug: slug, installation_id: data.id, jwt };
  if (status === 404) return { state: 'not_installed', app_slug: slug };
  // 401: the app was deleted on GitHub, so it has to be made again.
  if (status === 401) return { state: 'not_created', app_slug: null };
  throw new Error(`GitHub answered ${status}: ${data.message ?? ''}`);
}

/** A one-hour token for the website repository alone, whatever else the app was installed on. */
export async function repoToken(db: Db, repo: string): Promise<string> {
  const c = await connection(db, repo);
  if (c.state !== 'connected') throw new HttpError(409, NOT_CONNECTED);
  const { status, data } = await gh<{ token?: string }>(c.jwt!, `/app/installations/${c.installation_id}/access_tokens`, {
    method: 'POST', body: { repositories: [repo.split('/')[1]] },
  });
  if (status !== 201 || !data.token) throw new Error(`GitHub gave no token: ${status} ${data.message ?? ''}`);
  return data.token;
}

/** Starts the agent's workflow for a run that exists. The workflow reports back under the same id. */
export async function startWorkflow(db: Db, config: Record<string, unknown>, runId: string): Promise<void> {
  const repo = String(config.repo ?? '');
  const workflow = String(config.workflow ?? '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[\w.-]+\.yml$/.test(workflow)) throw new Error('The agent settings name no repository or workflow');
  const token = await repoToken(db, repo);
  const { status, data } = await gh(token, `/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST', body: { ref: 'main', inputs: { run_id: runId, max_series: String(config.max_series ?? 30) } },
  });
  if (status !== 204 && status !== 200) throw new Error(`GitHub did not start ${workflow}: ${status} ${data.message ?? ''}`);
}
