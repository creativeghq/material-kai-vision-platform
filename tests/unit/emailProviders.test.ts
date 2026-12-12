import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMAIL_PROVIDERS, EMAIL_PROVIDER_IDS, OFFERED_EMAIL_PROVIDER_IDS, OFFERED_EMAIL_PROVIDER_NAMES, DEFAULT_EMAIL_PROVIDER, emailProviderOf } from '@/modules/email/emailProviders';
import { stripComments } from '../helpers/stripComments';

const root = join(__dirname, '..', '..');
const read = (rel: string) => stripComments(readFileSync(join(root, rel), 'utf8'));

describe('email provider choice (Resend | send.io)', () => {
  it('falls back to the default for an unknown stored value, never to no provider', () => {
    expect(emailProviderOf('sendio').id).toBe('sendio');
    expect(emailProviderOf('resend').id).toBe('resend');
    expect(emailProviderOf(null).id).toBe('sendio');
    expect(emailProviderOf('mailgun').id).toBe('sendio');
  });

  it('offers only send.io while Resend is hidden, and the default is always offered', () => {
    expect(OFFERED_EMAIL_PROVIDER_IDS).toEqual(['sendio']);
    expect(OFFERED_EMAIL_PROVIDER_NAMES).toBe('send.io');
    expect(OFFERED_EMAIL_PROVIDER_IDS).toContain(DEFAULT_EMAIL_PROVIDER);
  });

  it('never hardcodes the provider list into user-facing copy', () => {
    for (const rel of [
      'supabase/functions/email-api/index.ts', 'supabase/functions/flow-engine/index.ts',
      'supabase/functions/campaign-processor/index.ts', 'src/modules/email/components/WorkspaceEmailConfigCard.tsx',
    ]) expect(read(rel)).not.toMatch(/Resend or send\.io/);
  });

  it('gives every provider its own key column', () => {
    const cols = EMAIL_PROVIDER_IDS.map((id) => EMAIL_PROVIDERS[id].keyColumn);
    expect(new Set(cols).size).toBe(cols.length);
    const audiences = EMAIL_PROVIDER_IDS.map((id) => EMAIL_PROVIDERS[id].audienceColumn);
    expect(new Set(audiences).size).toBe(audiences.length);
  });

  it('the contacts audience is stored per provider, so a switch never overwrites the other one', () => {
    const src = read('supabase/functions/email-api/index.ts');
    expect(src).toMatch(/cfg\?\.\[creds\.audienceColumn\]/);
    expect(src).toMatch(/\[creds\.audienceColumn\]: audienceId/);
    expect(src).not.toMatch(/resend_audience_id: audienceId/);
  });

  it('resolver reads the key of the SELECTED provider, not a fixed column', () => {
    const src = read('supabase/functions/_shared/email-sender.ts');
    expect(src).toMatch(/cfg\?\.\[provider\.keyColumn\]/);
    expect(src).not.toMatch(/cfg\?\.resend_api_key/);
  });

  it('email-api sends, polls and syncs contacts at the resolved provider, never a hardcoded host', () => {
    const src = read('supabase/functions/email-api/index.ts');
    expect(src).not.toMatch(/api\.resend\.com\/(emails|audiences)/);
    expect(src).toMatch(/`\$\{creds\.apiBase\}\/emails`/);
    expect(src).toMatch(/`\$\{statsSender\.apiBase\}\/emails\/\$\{messageId\}`/);
    expect(src).toMatch(/provider: sender\.provider/);
  });

  it('the webhook accepts either provider secret and still fails closed with neither', () => {
    const src = read('supabase/functions/email-webhooks/index.ts');
    expect(src).toContain("['RESEND_WEBHOOK_SECRET', 'SENDIO_WEBHOOK_SECRET'].map((k) => resolveSecret(supabaseClient, k))");
    const check = src.indexOf('if (webhookSecrets.length)');
    const refuse = src.indexOf('status: 503', check);
    const parse = src.indexOf('JSON.parse(rawBody)');
    expect(check).toBeGreaterThan(-1);
    expect(refuse).toBeGreaterThan(check);
    expect(parse).toBeGreaterThan(refuse);
  });

  it('an Inbox reply sends FROM a personal handle only for the operator workspace', () => {
    const src = read('supabase/functions/inbox-api/index.ts');
    const fn = src.slice(src.indexOf('async function operatorInboxFrom'), src.indexOf('async function relayEmailMessage'));
    expect(fn).toMatch(/is_root !== true/);
    expect(fn).toMatch(/'inbox_from_domain'/);
    expect(src).toMatch(/personalFrom \? \{ from: personalFrom\.from/);
  });
});
