#!/usr/bin/env node
/** ESLint on what differs from origin/main, committed or not. CI lints the whole repo. */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
const base = execFileSync('git', ['merge-base', 'origin/main', 'HEAD'], { encoding: 'utf8' }).trim();
const files = [...new Set([
  ...git('diff', '--name-only', '-z', base),
  ...git('ls-files', '-z', '-o', '--exclude-standard'),
])].filter((f) => /\.([cm]?js|jsx|tsx?)$/.test(f) && existsSync(f));

if (!files.length) {
  console.log('lint: nothing changed.');
  process.exit(0);
}
console.log(`lint: ${files.length} changed file(s)`);
const run = spawnSync(
  process.execPath,
  ['node_modules/eslint/bin/eslint.js', '--max-warnings', '0', '--no-warn-ignored', ...files],
  { stdio: 'inherit' },
);
process.exit(run.status ?? 1);
