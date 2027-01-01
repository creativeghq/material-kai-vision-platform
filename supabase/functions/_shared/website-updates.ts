/** What a website agent sends after its work, narrowed before it is stored, and the notice it raises (#722). */

import { emitFlowEventToWorkspaceRoles } from './flow-events.ts';

type Obj = Record<string, unknown>;
export class UpdateError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const AGENTS = ['prices', 'facts', 'arrivals'] as const;
export type WebsiteAgentKind = typeof AGENTS[number];
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const list = (v: unknown, max: number): Obj[] => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const link = (v: unknown): string | null => (typeof v === 'string' && v.length <= 1000 && /^https:\/\/[^\s<>"]+$/i.test(v) ? v : null);

export function runId(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new UpdateError('id must be a uuid');
  return v;
}
export function agentKind(v: unknown): WebsiteAgentKind {
  const kind = AGENTS.find((a) => a === v);
  if (!kind) throw new UpdateError(`agent must be one of ${AGENTS.join(', ')}`);
  return kind;
}

const move = (m: Obj) => ({ slug: str(m.slug, 160) ?? '', name: str(m.name, 200) ?? '', from: num(m.from), to: num(m.to), pct: num(m.pct) });

export function parseUpdate(body: unknown) {
  const b = obj(body);
  const s = obj(b.summary);
  const pr = b.pr === null || b.pr === undefined ? null : obj(b.pr);
  const prUrl = pr && link(pr.url);
  if (pr && (!prUrl || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(prUrl) || !Number.isInteger(pr.number) || !/^[0-9a-f]{40}$/.test(String(pr.head_sha)))) {
    throw new UpdateError('pr is not a pull request');
  }
  return {
    id: runId(b.id),
    kind: agentKind(b.agent),
    product_type: str(b.product_type, 60) ?? 'tiles',
    title: str(b.title, 200) ?? 'Website update',
    pr: pr && { number: pr.number as number, url: prUrl, branch: str(pr.branch, 100) ?? '', head_sha: String(pr.head_sha) },
    summary: {
      message: str(s.message, 1000),
      pages_changed: num(s.pages_changed), up: num(s.up), down: num(s.down), estimates_moved: num(s.estimates_moved),
      checked: num(s.checked), corrected: num(s.corrected), refused: num(s.refused),
      moves: list(s.moves, 40).map(move), estimate_moves: list(s.estimate_moves, 15).map(move),
      lost: list(s.lost, 80).map((m) => ({ slug: str(m.slug, 160) ?? '', name: str(m.name, 200) ?? '', from: num(m.from), to: num(m.to) })),
      corrections: list(s.corrections, 80).map((c) => ({
        slug: str(c.slug, 160) ?? '', name: str(c.name, 200) ?? '', field: str(c.field, 60) ?? '',
        was: str(c.was, 200), now: str(c.now, 200), quote: str(c.quote, 400), url: link(c.url),
      })),
      arrivals: list(s.arrivals, 300).map((a) => ({
        what: str(a.what, 20) ?? '', maker: str(a.maker, 120) ?? '', name: str(a.name, 200) ?? '', detail: str(a.detail, 400), url: link(a.url),
      })),
      sources: list(s.sources, 200).map((x) => ({ name: str(x.name, 120) ?? '', state: str(x.state, 20) ?? '', note: str(x.note, 200) })),
      guides: list(s.guides, 60).map((g) => ({ file: str(g.file, 200) ?? '', tiles: Array.isArray(g.tiles) ? g.tiles.map((t) => str(t, 200)).filter(Boolean).slice(0, 20) : [] })),
      read: Array.isArray(s.read) ? s.read.map((x) => str(x, 160)).filter(Boolean).slice(0, 200) : [],
      examples: Array.isArray(s.examples) ? s.examples.map(link).filter(Boolean).slice(0, 5) : [],
    },
    needs: list(b.needs, 500).flatMap((n) => {
      const key = str(n.key, 300);
      const title = str(n.title, 300);
      return key && title ? [{ key, title, kind: str(n.kind, 40) ?? 'other', detail: str(n.detail, 2000) ?? '', url: link(n.url), payload: n.payload && JSON.stringify(n.payload).length < 4000 ? obj(n.payload) : null }] : [];
    }),
  };
}

// deno-lint-ignore no-explicit-any
export async function notifyWebsiteUpdate(db: any, n: { title: string; body: string; level: 'info' | 'warning'; stage: string; tab: 'updates' | 'needs-you' }) {
  const { data: root } = await db.from('workspaces').select('id').eq('is_root', true).order('created_at').limit(1).maybeSingle();
  if (!root?.id) return;
  await emitFlowEventToWorkspaceRoles(root.id, ['owner', 'admin'], 'website_update_ready', (uid: string) => ({
    type: n.level, user_id: uid, title: n.title, body: n.body, workspace_id: root.id, stage: n.stage,
    action_url: `/admin/website-quality?tab=${n.tab}`,
  }));
}
