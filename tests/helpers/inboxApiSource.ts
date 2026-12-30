import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'supabase/functions/inbox-api/';

export const INBOX_API_FILES = [
  ...['config', 'access', 'agentReplies', 'threads', 'autoLabel', 'attachments', 'whatsappLegs', 'delivery', 'intake'].map((f) => `lib/${f}`),
  'signedInActions',
  ...['participant', 'message', 'management', 'reading', 'marketplace', 'context', 'organising', 'whatsapp', 'email', 'intake', 'lifecycle'].map((f) => `actions/${f}`),
  'guestActions', 'profileContact', 'lib/sentiment', 'index',
].map((f) => `${DIR}${f}.ts`);

const fromDisk = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

export const inboxApiSource = (read: (path: string) => string = fromDisk): string => INBOX_API_FILES.map(read).join('\n')
  .replaceAll("'../../_shared/", "'../_shared/");
