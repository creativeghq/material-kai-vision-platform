/** `measureCommentMass` for the command line: a file git says is unchanged is never re-read. */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCAN_EXT, SCAN_SKIP_DIRS, fileMass, sumMass } from './commentBudget.mjs';

const COUNTER = resolve(dirname(fileURLToPath(import.meta.url)), 'commentBudget.mjs');

export function measureCommentMassCached(root) {
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  const scanned = (rel) =>
    SCAN_EXT.has(extname(rel)) && !rel.split('/').some((part) => SCAN_SKIP_DIRS.has(part));

  const cacheFile = resolve(root, 'node_modules/.cache/comment-mass.json');
  const version = createHash('sha1').update(readFileSync(COUNTER)).digest('hex');
  let known = {};
  try {
    const cache = JSON.parse(readFileSync(cacheFile, 'utf8'));
    if (cache.version === version) known = cache.files;
  } catch { /* no cache yet */ }

  const edited = new Set(git('ls-files', '-z', '-m', '-d'));
  const files = {};
  const counts = [];
  for (const entry of git('ls-files', '-z', '-s')) {
    const [, sha, , rel] = entry.match(/^\d+ (\w+) (\d)\t(.*)$/s);
    if (!scanned(rel) || edited.has(rel)) continue;
    const key = `${sha}:${rel}`;
    files[key] = key in known ? known[key] : fileMass(rel, readFileSync(resolve(root, rel), 'utf8'));
    counts.push([rel, files[key]]);
  }
  for (const rel of new Set([...edited, ...git('ls-files', '-z', '-o', '--exclude-standard')])) {
    const path = resolve(root, rel);
    if (scanned(rel) && existsSync(path)) counts.push([rel, fileMass(rel, readFileSync(path, 'utf8'))]);
  }

  mkdirSync(dirname(cacheFile), { recursive: true });
  writeFileSync(`${cacheFile}.${process.pid}`, JSON.stringify({ version, files }));
  renameSync(`${cacheFile}.${process.pid}`, cacheFile);
  return sumMass(counts);
}
