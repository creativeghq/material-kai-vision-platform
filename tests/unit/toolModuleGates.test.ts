/** A paid module is enforced where the tool runs, not where the nav tile is drawn (#395). */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { agentCatalogSource } from '../helpers/agentCatalogSource';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const catalogSrc = agentCatalogSource();
const manifestSrc = read('src/components/features/ai/toolManifest.generated.ts');

/** Every `moduleSlug: '…'` in a file. */
const slugsIn = (src: string) =>
  new Set([...src.matchAll(/moduleSlug: '([a-z0-9-]+)'/g)].map((m) => m[1]));

/** A `src/modules/<slug>` that registers a nav item or a settings panel has a page of its own (e.g. Revolut's settings). */
function registryModulesWithAPage(): string[] {
  const dir = join(ROOT, 'src/modules');
  return readdirSync(dir).filter((d) => {
    const idx = join(dir, d, 'index.ts');
    const man = join(dir, d, 'manifest.json');
    return existsSync(idx) && existsSync(man) && /(navItems|settingsPanels): \[\s*\{/.test(readFileSync(idx, 'utf8'));
  }).map((d) => String(JSON.parse(readFileSync(join(dir, d, 'manifest.json'), 'utf8')).slug ?? ''))
    .filter(Boolean);
}

/**
 * Slugs the PAGE-gating surfaces use. The agent catalog may not invent a module: a slug no page
 * knows is either a typo or a feature with no home, and both render as "permanently unavailable".
 */
const pageSlugs = new Set<string>([
  ...slugsIn(read('src/config/nav-items.ts')),
  ...slugsIn(read('src/config/capabilities.ts')),
  ...slugsIn(read('src/config/launcher-sections.ts')),
  ...registryModulesWithAPage(),
]);

/**
 * Modules that legitimately have no page — the agent is their only surface. Each entry is a real
 * `public.modules` row; the list is meant to shrink, and adding to it should feel deliberate.
 */
// custom-fields: an add-on with no page of its own; its manager sits inside each host module's settings.
const AGENT_ONLY_SLUGS = new Set(['job-research', 'deals', 'projects', 'real-estate', 'custom-fields']);

/** tool id → declared moduleSlug, from entries AND from the toolkit that contains them. */
function declaredModules(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of catalogSrc.matchAll(/\{\s*\n?\s*id: '([a-z0-9_]+)',([\s\S]{0,1200}?)\n {2}\},/g)) {
    const slug = /moduleSlug: '([a-z0-9-]+)'/.exec(m[2]);
    if (slug && !out.has(m[1])) out.set(m[1], slug[1]);
  }
  const toolkits = catalogSrc.slice(catalogSrc.indexOf('export const TOOLKITS'));
  for (const m of toolkits.matchAll(/\n {2}\{\n {4}id: '([a-z0-9-]+)',([\s\S]*?)\n {2}\},/g)) {
    const slug = /moduleSlug: '([a-z0-9-]+)'/.exec(m[2]);
    if (!slug) continue;
    const ids = m[2].slice(m[2].indexOf('tool_ids'));
    for (const t of ids.matchAll(/'([a-z0-9_]+)'/g)) if (!out.has(t[1])) out.set(t[1], slug[1]);
  }
  return out;
}

/** tool id → the file that defines it, from the AST projection. */
function toolFiles(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of manifestSrc.matchAll(/name: '([a-z0-9_]+)',\n\s*file: '([^']*)',/g)) out.set(m[1], m[2]);
  return out;
}

/**
 * Tool files that do NOT gate, because the API they call does. Each entry names the enforcing
 * file, and that file is read — an exemption whose justification has been deleted fails here
 * rather than quietly becoming a hole.
 */
const ENFORCED_UPSTREAM: Record<string, string> = {
  // Constructed only by agent-chat, and only after is_workspace_entitled('seo-toolkit') says yes.
  'supabase/functions/_shared/tools/seo-own-site-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-site-report-tool.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-keyword-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-domain-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-backlink-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-serp-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-audit-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
  'supabase/functions/_shared/tools/seo-tools.ts': 'supabase/functions/agent-chat/turn/toolBinder.ts',
};

describe('#395 — a paid module is enforced in the tool, not in the nav', () => {
  it('reads both sides', () => {
    expect(declaredModules().size).toBeGreaterThan(20);
    expect(toolFiles().size).toBeGreaterThan(150);
    expect(pageSlugs.size).toBeGreaterThan(10);
  });

  it('every module the agent catalog names is one a page-gating surface knows', () => {
    const offenders = [...slugsIn(catalogSrc)]
      .filter((s) => !pageSlugs.has(s) && !AGENT_ONLY_SLUGS.has(s));
    expect(offenders,
      'These slugs appear only in the agent catalog. `enabledModules` comes from `public.modules`, '
      + 'so a slug with no row is false in every workspace and the toolkit is hidden from everyone '
      + `— which is what \`finance\` did to Expenses:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('a tool whose catalog entry declares a module checks entitlement', () => {
    const declared = declaredModules();
    const files = toolFiles();
    const offenders = new Set<string>();
    for (const [id, slug] of declared) {
      const file = files.get(id);
      if (!file || !existsSync(join(ROOT, file))) continue;
      if (ENFORCED_UPSTREAM[file]) continue;
      const src = read(file);
      if (!/moduleGate\(/.test(src) && !/is_workspace_entitled/.test(src)) {
        offenders.add(`${file} (declares ${slug})`);
      }
    }
    expect([...offenders],
      'These define a tool the catalog says needs a paid module, and never ask whether the '
      + 'workspace has it. The page is guarded; the agent reaches the same tables without passing '
      + `that guard:\n${[...offenders].join('\n')}`,
    ).toEqual([]);
  });

  it('an upstream-enforced exemption names a file that really enforces', () => {
    for (const [tool, api] of Object.entries(ENFORCED_UPSTREAM)) {
      expect(existsSync(join(ROOT, tool)), `${tool} no longer exists`).toBe(true);
      expect(existsSync(join(ROOT, api)), `${api} no longer exists`).toBe(true);
      expect(read(api), `${api} no longer checks entitlement, so ${tool} is now unguarded`)
        .toMatch(/assertEntitled|isWorkspaceEntitled|is_workspace_entitled/);
    }
  });

  it('the shared gate asks BOTH questions', () => {
    // `modules.enabled` is the operator's kill switch for a feature nobody should be using yet;
    // `is_workspace_entitled` is whether THIS tenant bought it. Only the first is the defect this
    // whole test exists for — a check that reads like a gate and refuses nobody. Only the second
    // lets a workspace keep using a module the operator has pulled.
    const gate = read('supabase/functions/_shared/tools/module-gate.ts');
    expect(gate).toMatch(/\.eq\('slug', moduleSlug\)/);
    expect(gate).toMatch(/is_workspace_entitled/);
    // Fails closed: an error means we could not establish entitlement, and serving on a maybe is
    // how a paid module leaks.
    expect(gate).toMatch(/if \(error\) \{[\s\S]{0,220}return refuse\(/);
    expect(gate).toMatch(/if \(!workspaceId\) \{[\s\S]{0,220}return refuse\(/);
  });

  it('no tool file keeps a private copy of the global-flag-only check', () => {
    // Five files had one, and every one of them refused nobody. The nine that check entitlement
    // pre-date the shared gate and are correct; what must not come back is the half-gate.
    const offenders: string[] = [];
    for (const file of new Set(toolFiles().values())) {
      if (!existsSync(join(ROOT, file))) continue;
      const src = read(file);
      if (/async function isModuleEnabled\(\)/.test(src) && !/is_workspace_entitled/.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders,
      'A local `isModuleEnabled()` that reads only `modules.enabled` is the platform publish flag, '
      + `true for every workspace. Use moduleGate():\n${offenders.join('\n')}`,
    ).toEqual([]);
  });
});

/** The two halves of a paid module have to name each other. */
describe('a paid module is named on BOTH sides', () => {
  const EXEMPT: Record<string, string> = {
  };

  it('every slug a tool gates on is declared by the cluster that offers it', () => {
    const gatedBy = new Map<string, Set<string>>(); // slug -> files
    for (const [tool, file] of toolFiles()) {
      void tool;
      if (!existsSync(join(ROOT, file))) continue;
      for (const m of read(file).matchAll(/moduleGate\(\s*[a-zA-Z_.]+\s*,\s*'([a-z0-9-]+)'/g)) {
        if (!gatedBy.has(m[1])) gatedBy.set(m[1], new Set());
        gatedBy.get(m[1])!.add(file);
      }
    }
    expect(gatedBy.size, 'found no moduleGate calls at all — this guard is reading the wrong files').toBeGreaterThan(3);

    const declared = new Set([...slugsIn(catalogSrc)]);
    const undeclared = [...gatedBy.keys()].filter((s) => !declared.has(s) && !(s in EXEMPT)).sort();
    expect(
      undeclared,
      'A tool refuses on these modules and no cluster declares them, so the picker offers a paid '
      + 'cluster the tool will refuse — and the checks above cannot see it, because they walk the '
      + 'declared slugs: ' + undeclared.join(', '),
    ).toEqual([]);
  });

  it('the exemption list only shrinks', () => {
    const declared = new Set([...slugsIn(catalogSrc)]);
    const stale = Object.keys(EXEMPT).filter((s) => declared.has(s));
    expect(
      stale,
      'These are now declared by a cluster, so their exemption is dead — delete it: ' + stale.join(', '),
    ).toEqual([]);
  });
});
