import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'src/components/features/ai/agentTools/';

export const AGENT_CATALOG_FILES = [
  'types',
  ...['assistant', 'business', 'jobsAndSignals', 'projects', 'seo', 'research', 'operations'].map((f) => `tools/${f}`),
  'agents', 'toolkits/index',
  ...['everyday', 'office', 'customers', 'operations', 'growth', 'projects', 'generation', 'seo', 'catalogue'].map((f) => `toolkits/${f}`),
  'toolkitAccess', 'quickStartInput',
].map((f) => `${DIR}${f}.ts`);

const fromDisk = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');

export const agentCatalogSource = (read: (path: string) => string = fromDisk): string => AGENT_CATALOG_FILES.map(read).join('\n');
