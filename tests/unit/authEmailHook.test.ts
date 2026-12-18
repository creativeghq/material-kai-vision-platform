import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildAuthEmails, verifyStandardWebhook } from '../../supabase/functions/_shared/auth-email';

const BASE = 'https://project.supabase.co';
const RAW_KEY = Buffer.alloc(32, 7);
const SECRET = `v1,whsec_${RAW_KEY.toString('base64')}`;
const NOW = 1_800_000_000;
const sign = (body: string, ts = NOW, key = RAW_KEY) => new Headers({
  'webhook-id': 'msg_1', 'webhook-timestamp': String(ts),
  'webhook-signature': `v1,${createHmac('sha256', key).update(`msg_1.${ts}.${body}`).digest('base64')}`,
});

describe('auth email hook signature', () => {
  it('accepts a genuine event and refuses everything else', async () => {
    expect(await verifyStandardWebhook('{}', sign('{}'), SECRET, NOW)).toBe(true);
    expect(await verifyStandardWebhook('{"a":1}', sign('{}'), SECRET, NOW)).toBe(false);
    expect(await verifyStandardWebhook('{}', sign('{}', NOW, Buffer.alloc(32, 8)), SECRET, NOW)).toBe(false);
    expect(await verifyStandardWebhook('{}', sign('{}', NOW - 3600), SECRET, NOW)).toBe(false);
    expect(await verifyStandardWebhook('{}', new Headers(), SECRET, NOW)).toBe(false);
    expect(await verifyStandardWebhook('{}', sign('{}'), '', NOW)).toBe(false);
  });
});

describe('auth emails', () => {
  it('links a signup to the verify endpoint and back to the app', () => {
    const [mail] = buildAuthEmails({
      user: { email: 'a@example.com' },
      email_data: { email_action_type: 'signup', token: '123456', token_hash: 'HASH', redirect_to: 'https://app.example.com/auth?x=1' },
    }, BASE);
    expect(mail.to).toBe('a@example.com');
    expect(mail.html).toContain(`${BASE}/auth/v1/verify?token=HASH&amp;type=signup&amp;redirect_to=https%3A%2F%2Fapp.example.com%2Fauth%3Fx%3D1`);
  });

  it('gives each address of a secure email change its own token', () => {
    const mails = buildAuthEmails({
      user: { email: 'old@example.com', new_email: 'new@example.com' },
      email_data: { email_action_type: 'email_change', token: '1', token_hash: 'FOR_NEW', token_new: '2', token_hash_new: 'FOR_OLD' },
    }, BASE);
    expect(mails.map((m) => [m.to, /token=(\w+)/.exec(m.html)![1]])).toEqual([['old@example.com', 'FOR_OLD'], ['new@example.com', 'FOR_NEW']]);
  });

  it('throws rather than reporting an email nobody can use', () => {
    expect(() => buildAuthEmails({ user: { email: 'a@example.com' }, email_data: { email_action_type: 'recovery' } }, BASE)).toThrow();
  });
});

it('never writes the link or code to the email log', () => {
  const src = readFileSync('supabase/functions/auth-email-hook/index.ts', 'utf8').replace(/\/\/.*$/gm, '');
  expect(src).not.toMatch(/html_body|text_body/);
  expect(src.indexOf('await verifyStandardWebhook(')).toBeLessThan(src.indexOf('JSON.parse(rawBody)'));
});
