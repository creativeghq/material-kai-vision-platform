import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'supabase/functions/flow-engine';
type Read = (path: string) => string;
const fromDisk: Read = (path) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');

export const flowEngineFile = (name: string, read: Read = fromDisk): string => read(`${DIR}/${name}`);

const filesIn = (sub: string) => readdirSync(join(process.cwd(), DIR, sub)).filter((f) => f.endsWith('.ts')).sort().map((f) => (sub ? `${sub}/${f}` : f));

export const flowEngineSource = (read: Read = fromDisk): string =>
  ['', 'lib', 'actions'].flatMap(filesIn).map((f) => flowEngineFile(f, read)).join('\n');

export const flowActionTypes = (): string[] =>
  [...flowEngineFile('actions/index.ts').matchAll(/^ {2}'(\w+)': \w+,/gm)].map((m) => m[1]);

export function flowAction(type: string, read: Read = fromDisk): string {
  const fn = flowEngineFile('actions/index.ts', read).match(new RegExp(`'${type}': (\\w+),`))?.[1];
  if (!fn) throw new Error(`flow-engine runs no '${type}'`);
  const src = flowEngineSource(read);
  const start = src.indexOf(`export const ${fn}: FlowAction`);
  if (start < 0) throw new Error(`flow-engine: ${fn} is listed and not defined`);
  return src.slice(start, src.indexOf('\n};', start) + 3);
}
