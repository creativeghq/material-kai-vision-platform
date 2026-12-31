#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const DIR = 'tests/integration';
const ALL = DIR;
const suites = readdirSync(DIR).filter((f) => f.endsWith('.test.ts')).map((f) => `${DIR}/${f}`).sort();

function helpersReachedFrom(root) {
  const seen = new Set();
  const visit = (file) => {
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const base = posix.join(posix.dirname(file), spec);
      const hit = [base, `${base}.ts`, `${base}.mjs`, `${base}/index.ts`].find((p) => /\.(ts|mjs)$/.test(p) && existsSync(p));
      if (hit?.startsWith('tests/helpers/') && !seen.has(hit)) { seen.add(hit); visit(hit); }
    }
  };
  visit(root);
  return seen;
}

export function selectSuites(changed, deployed, capabilities = false) {
  const paths = changed.map((p) => p.trim()).filter(Boolean);
  const isShared = (p) => p.startsWith(`${DIR}/`) && !p.endsWith('.test.ts');
  const readsChanged = (file) => [...helpersReachedFrom(file)].some((h) => paths.includes(h));
  const sharedFiles = readdirSync(DIR).map((f) => `${DIR}/${f}`).filter((f) => f.endsWith('.ts') && isShared(f));
  const everything = capabilities || paths.includes('vitest.config.ts') || paths.some(isShared) || sharedFiles.some(readsChanged);
  const byTests = everything ? [ALL] : suites.filter((s) => paths.includes(s) || readsChanged(s));

  const fns = deployed.filter(Boolean);
  const byFunctions = fns.length
    ? suites.filter((s) => {
        const src = readFileSync(s, 'utf8');
        return fns.some((fn) => new RegExp(`['"\`/]${fn.replace(/[-]/g, '\\-')}['"\`/?]`).test(src));
      })
    : [];
  return { byTests, byFunctions };
}

if (process.argv[1]?.endsWith('select-integration-suites.mjs')) {
  const changed = readFileSync(0, 'utf8').split('\n');
  const deployed = (process.argv[2] ?? '').split(/\s+/);
  const { byTests, byFunctions } = selectSuites(changed, deployed, process.env.CAPABILITIES === 'true');
  process.stdout.write(`${byTests.join(' ')}\n${byFunctions.join(' ')}\n`);
}
