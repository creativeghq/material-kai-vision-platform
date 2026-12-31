/** What the picker OFFERS equals what the binder BINDS — on the admin axis (#395). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentCatalogSource } from '../helpers/agentCatalogSource';
import { agentChatSource, TOOL_ACCESS } from '../helpers/agentChatSource';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const catalogSrc = agentCatalogSource();
const binderSrc = agentChatSource(read);
const clustersSrc = read('supabase/functions/_shared/toolkitClusters.generated.ts');

/** tool id → is it marked adminOnly in the catalog? */
function catalogTools(): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const m of catalogSrc.matchAll(/\{\s*\n?\s*id: '([a-z0-9_]+)',([\s\S]{0,1200}?)\n {2}\},/g)) {
    if (!out.has(m[1])) out.set(m[1], m[2].includes('adminOnly: true'));
  }
  return out;
}

/** `null` when nothing builds the tool. `isAdmin` handed to a tool as an ARGUMENT is not a gate. */
function boundAdminOnly(tool: string): boolean | null {
  const access = TOOL_ACCESS.get(tool);
  return access ? access !== 'everyone' && access !== 'seo' : null;
}

describe('#395 — the admin axis, offered vs bound', () => {
  it('reads both sides', () => {
    // Without this the comparisons below are vacuous, which is how a parser bug passes as a clean bill.
    expect(catalogTools().size).toBeGreaterThan(100);
    expect(TOOL_ACCESS.size).toBeGreaterThan(150);
    expect([...TOOL_ACCESS.values()].filter((a) => a === 'admin').length).toBeGreaterThan(20);
  });

  it('a tool the binder keeps for admins is marked adminOnly in the catalog', () => {
    const catalog = catalogTools();
    const offenders: string[] = [];
    for (const [id, isMarked] of catalog) {
      if (boundAdminOnly(id) === true && !isMarked) offenders.push(id);
    }
    expect(offenders,
      'These are attached for admins only but the catalog offers them to every member. '
      + 'The palette lists them with an example prompt, the user sends it, and the tool is not in '
      + `the bound set:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('a toolkit whose tools are all admin-gated is marked adminOnly', () => {
    const offenders: string[] = [];
    for (const m of clustersSrc.matchAll(/'([a-z0-9-]+)': \{\n([\s\S]*?)\n {2}\},/g)) {
      const [, id, body] = m;
      if (body.includes('adminOnly: true')) continue;
      const ids = [...body.matchAll(/'([a-z0-9_]+)'/g)].map((t) => t[1]);
      const verdicts = ids.map(boundAdminOnly);
      const known = verdicts.filter((v) => v !== null);
      // "All of its tools are admin-only" — a mixed cluster is legitimately offered, because a
      // member gets the part they can use.
      if (known.length > 0 && known.every((v) => v === true)) offenders.push(id);
    }
    expect(offenders,
      'Every tool in these clusters is admin-gated by the binder, so a member who selects one gets '
      + `an empty toolkit:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it("load_toolkit's menu leaves out clusters the caller cannot load", () => {
    // The comment beside this list already stated the rule for the agent axis; the role axis was
    // missing, so `applyToolkitInRun` refused correctly and the turn was wasted anyway.
    const menu = binderSrc.slice(binderSrc.indexOf('const loadableToolkitIds'));
    const block = menu.slice(0, menu.indexOf(';'));
    expect(block).toMatch(/isAdmin \|\| !TOOLKIT_CLUSTERS\[id\]\.adminOnly/);
  });

  it('the cluster projection carries adminOnly', () => {
    // Without it the filter above silently matches nothing — `undefined` is falsy, so every
    // cluster would read as non-admin and the menu would be unfiltered again with the code intact.
    expect(clustersSrc).toMatch(/adminOnly\?: boolean;/);
    expect((clustersSrc.match(/adminOnly: true/g) || []).length).toBeGreaterThanOrEqual(5);
  });

  it('load_toolkit does not take an isAdmin it never reads', () => {
    // The original signature took one and used it nowhere: a gate that stopped at the helper,
    // the same shape as `generate_video`'s push site.
    const tool = read('supabase/functions/_shared/tools/toolkit-tools.ts');
    const sig = tool.slice(tool.indexOf('export const createLoadToolkitTool'));
    expect(sig.slice(0, sig.indexOf('=> {'))).not.toMatch(/isAdmin/);
  });
});

describe('the routing axis, offered vs bound', () => {
  function routableSlugs(): string[] {
    const block = binderSrc.slice(
      binderSrc.indexOf('const ROUTABLE_SPECIALISTS'),
      binderSrc.indexOf('];', binderSrc.indexOf('const ROUTABLE_SPECIALISTS')),
    );
    return [...block.matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);
  }

  function agentTools(slug: string): string[] {
    const key = binderSrc.indexOf(`\n  '${slug}': {`) >= 0 ? `\n  '${slug}': {` : `\n  ${slug}: {`;
    const at = binderSrc.indexOf(key);
    if (at < 0) return [];
    const from = binderSrc.indexOf('tools: [', at);
    return [...binderSrc.slice(from, binderSrc.indexOf('\n    ],', from)).matchAll(/'([a-z0-9_]+)'/g)]
      .map((m) => m[1]);
  }

  function alwaysOnToolIds(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const m of catalogSrc.matchAll(/\n    id: '([a-z0-9-]+)',\n([\s\S]{0,900}?)tool_ids: \[([^\]]*)\]/g)) {
      const [, id, between, ids] = m;
      if (!between.includes('alwaysOn: true')) continue;
      out.set(id, [...ids.matchAll(/'([a-z0-9_]+)'/g)].map((t) => t[1]));
    }
    return out;
  }

  it('reads both sides', () => {
    expect(routableSlugs().length).toBeGreaterThanOrEqual(5);
    expect(alwaysOnToolIds().size).toBeGreaterThan(0);
    for (const slug of routableSlugs()) expect(agentTools(slug).length, slug).toBeGreaterThan(3);
  });

  it('every routable specialist lists the tools of every alwaysOn toolkit', () => {
    const offenders: string[] = [];
    for (const slug of routableSlugs()) {
      const bound = new Set(agentTools(slug));
      for (const [kit, ids] of alwaysOnToolIds()) {
        const missing = ids.filter((t) => !bound.has(t));
        if (missing.length) offenders.push(`${slug} is missing ${kit}: ${missing.join(', ')}`);
      }
    }
    expect(offenders,
      `AGENT_CONFIGS[agentId].tools is the binding. An alwaysOn toolkit the catalog offers on every `
      + `agent must be listed by every agent the router can pick:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });
});
