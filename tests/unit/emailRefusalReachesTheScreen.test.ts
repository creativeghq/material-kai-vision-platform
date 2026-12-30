import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { emailRefusal } from '../../supabase/functions/_shared/email-refusal';
import { stripComments } from '../helpers/stripComments';

const refused = (status: number, body: unknown) => ({ message: 'Edge Function returned a non-2xx status code', context: { status, json: async () => body } });

describe('why an email was refused reaches the person who sent it', () => {
  it('reads the reason and the code out of the refusal', async () => {
    expect(await emailRefusal(null, refused(503, { code: 'workspace_sender_required', error: 'Connect your email.' })))
      .toEqual({ status: 503, code: 'workspace_sender_required', error: 'Connect your email.' });
    expect(await emailRefusal(null, refused(500, null))).toEqual({ status: 502, error: 'The email could not be sent.' });
    expect(await emailRefusal({ success: true }, null)).toBeNull();
  });

  it('every sender that needs the workspace address uses it', () => {
    const root = 'supabase/functions';
    const losers = readdirSync(root).filter((fn) => {
      const file = `${root}/${fn}/index.ts`;
      if (fn === 'email-api' || !existsSync(file)) return false;
      const src = stripComments(readFileSync(file, 'utf8'));
      return /functions\.invoke\('email-api'/.test(src) && /requireWorkspaceSender: true/.test(src) && !/await emailRefusal\(/.test(src);
    });
    expect(losers).toEqual([]);
  });

  it('the health monitor pages on a provider that is out of credit', () => {
    expect(readFileSync('supabase/functions/health-check/index.ts', 'utf8')).toMatch(/\['ai.credit', providerCredit\]/);
  });

  it('a failed send is written to the document it was about', () => {
    const api = stripComments(readFileSync('supabase/functions/email-api/index.ts', 'utf8'));
    expect(api).toMatch(/source === 'unconfigured'\) \{\s*await recordFailure\(/);
    expect(api).toMatch(/await recordFailure\(reason, logData\.id\);\s*throw sendErr;/);
  });
});
