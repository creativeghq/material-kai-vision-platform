import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { readSource, strippedSource } from '../helpers/sourceIndex';

type Link = { from: string; to: string; fk: string; columns: string[] };

const links: Link[] = [];
let table = '';
for (const line of readSource('src/integrations/supabase/types.ts').split(/\r?\n/)) {
  const t = /^ {6}(\w+): \{$/.exec(line);
  if (t) table = t[1];
  const fk = /foreignKeyName: "(\w+)"/.exec(line);
  if (fk) links.push({ from: table, to: '', fk: fk[1], columns: [] });
  const last = links[links.length - 1];
  const cols = /^\s+columns: \[(.*)\]/.exec(line);
  if (cols && last) last.columns = cols[1].split(',').map((c) => c.trim().replace(/"/g, ''));
  const ref = /referencedRelation: "(\w+)"/.exec(line);
  if (ref && last) last.to = ref[1];
}
const known = new Set(links.flatMap((l) => [l.from, l.to]));

function embedsIn(source: string): Array<{ parent: string; target: string; hint: string }> {
  const found: Array<{ parent: string; target: string; hint: string }> = [];
  for (const m of source.matchAll(/\.from\(\s*['"](\w+)['"](?:\s*as\s+\w+)?\s*\)/g)) {
    const chain = source.slice(m.index! + m[0].length, m.index! + m[0].length + 2500).split(/\.from\(/)[0];
    const select = /\.select\(\s*(`[^`]*`|'[^']*'(?:\s*\+\s*'[^']*')*|"[^"]*")/.exec(chain)?.[1];
    if (!select || select.includes('${')) continue;
    const stack = [m[1]];
    for (const tok of select.replace(/'\s*\+\s*'/g, '').matchAll(/(?:\w+\s*:\s*)?(\w+)((?:!\w+)*)\s*\(|\)/g)) {
      if (tok[0] === ')') { if (stack.length > 1) stack.pop(); continue; }
      const hint = tok[2].split('!').find((h) => h && h !== 'inner' && h !== 'left') ?? '';
      found.push({ parent: stack[stack.length - 1], target: tok[1], hint });
      stack.push(tok[1]);
    }
  }
  return found;
}

function problem({ parent, target, hint }: { parent: string; target: string; hint: string }): string | null {
  if (!known.has(parent) || !known.has(target)) return null;
  const between = new Map(links
    .filter((l) => (l.from === parent && l.to === target) || (l.from === target && l.to === parent))
    .map((l) => [l.fk, l]));
  if (between.size === 0) return 'no foreign key';
  if (!hint) return between.size > 1 ? `ambiguous: ${[...between.keys()].join(', ')}` : null;
  return [...between.values()].some((l) => l.fk === hint || l.columns.includes(hint)) || hint === target ? null : `no key named ${hint}`;
}

describe('an embedded select needs exactly one foreign key between the tables, or a hint naming one', () => {
  it('reads the keys from the generated types', () => {
    expect(links.length).toBeGreaterThan(500);
    expect(problem({ parent: 'inbox_messages', target: 'inbox_threads', hint: '' })).toMatch(/ambiguous/);
    expect(problem({ parent: 'delivery_notes', target: 'crm_companies', hint: 'customer_company_id' })).toBe('no foreign key');
  });

  it('every one in the code has it', () => {
    const files = execSync('git ls-files src supabase/functions api', { encoding: 'utf8' }).split('\n')
      .filter((f) => /\.tsx?$/.test(f) && !/types\.ts$|generated/.test(f));
    const broken = files.flatMap((f) => embedsIn(strippedSource(f))
      .map((e) => ({ e, why: problem(e) })).filter((x) => x.why)
      .map(({ e, why }) => `${f}: ${e.parent} → ${e.target}${e.hint ? `!${e.hint}` : ''} — ${why}`));
    expect(broken).toEqual([]);
  });
});
