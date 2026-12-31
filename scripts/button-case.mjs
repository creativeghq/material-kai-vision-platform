import { readFileSync, writeFileSync } from 'node:fs';
import { buttonCaseFixes, buttonFiles } from './lib/buttonCase.mjs';

const write = process.argv.includes('--write');
let total = 0;
for (const file of buttonFiles('src')) {
  let text = readFileSync(file, 'utf8');
  const fixes = buttonCaseFixes(file, text);
  total += fixes.length;
  for (const f of fixes) console.log(`${file}: "${f.from.trim()}" -> "${f.to.trim()}"`);
  if (write && fixes.length) {
    for (const f of [...fixes].sort((a, b) => b.start - a.start)) text = text.slice(0, f.start) + f.to + text.slice(f.end);
    writeFileSync(file, text);
  }
}
console.log(`${total} button text(s) ${write ? 'fixed' : 'not in Title Case'}`);
