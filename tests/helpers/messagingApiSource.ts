import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'supabase/functions/messaging-api';
const fromDisk = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

const filesIn = (sub: string) => readdirSync(join(process.cwd(), DIR, sub)).filter((f) => f.endsWith('.ts')).sort().map((f) => `${DIR}/${sub}/${f}`);

export const messagingApiSource = (read: (path: string) => string = fromDisk): string =>
  [`${DIR}/index.ts`, ...filesIn('lib'), ...filesIn('actions')].map(read).join('\n').replaceAll("'../../_shared/", "'../_shared/");

export function messagingAction(action: string, read: (path: string) => string = fromDisk): string {
  const src = messagingApiSource(read);
  const fn = src.match(new RegExp(`'${action}': (\\w+),`))?.[1];
  if (!fn) throw new Error(`messaging-api routes no '${action}'`);
  const start = src.indexOf(`export const ${fn}: Action`);
  if (start < 0) throw new Error(`messaging-api: ${fn} is routed and not defined`);
  return src.slice(start, src.indexOf('\n};', start) + 3);
}
