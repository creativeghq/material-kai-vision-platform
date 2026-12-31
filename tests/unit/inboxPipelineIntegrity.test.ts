/** Inbox intake and send machinery: nothing accepted is dropped, nothing retried is done twice, no spoof redirects a reply. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';
import { emailReplyRecipients } from '@/pages/Inbox/emailRecipients';
import { inboxApiSource } from '../helpers/inboxApiSource';

const ROOT = join(__dirname, '..', '..');
const src = (p: string) => stripComments(readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'));

const webhooks = src('supabase/functions/email-webhooks/index.ts');
const inbound = src('supabase/functions/_shared/inbound-email.ts');
const inboxApi = inboxApiSource(src);
const processor = src('supabase/functions/messaging-processor/index.ts');

describe('a DMARC-failed email is filed, not silently discarded', () => {
  const inboundBranch = webhooks.slice(webhooks.indexOf('async function handleInbound'), webhooks.indexOf('Deno.serve('));

  it('no early return sits between the quarantine verdict and delivery', () => {
    const gate = inboundBranch.slice(inboundBranch.indexOf('const quarantined'), inboundBranch.indexOf('const claim = '));
    expect(gate).toContain('quarantined_auth_fail');
    expect(gate, 'a quarantined message is returned before it reaches the Inbox again').not.toMatch(/return inboundJson/);
    expect(inboundBranch).toMatch(/deliverToInbox\(db, \{[^}]*quarantined/);
  });

  it('a quarantined message gets no CRM party, no assistant and no document intake', () => {
    expect(inboundBranch).toMatch(/const customer = quarantined\s*\?\s*\{ contactId: null/);
    expect(inboundBranch).toMatch(/!automated && !platformSender && !quarantined\) \{\s*await fetch/);
    expect(inboundBranch).toMatch(/autoReplyAllowed = [^;]*!quarantined;/);
    expect(inbound).toMatch(/args\.quarantined \? \{ threadId: null, matchedBy: null \} : await resolveThread/);
    const reader = inbound.slice(inbound.indexOf('if (insertedMsg?.id && !args.quarantined) {'), inbound.indexOf('`inbound-email-reader:'));
    for (const call of ['enrichInboundAttachments(db,', 'readCardAndRunRules(db,']) {
      expect(reader, `${call} sits inside the quarantine gate`).toContain(call);
      expect(inbound.split(call), `${call} is called once`).toHaveLength(2);
    }
  });

  it('a retry of a quarantined message is a duplicate, like a routed one', () => {
    const fn = inbound.slice(inbound.indexOf('export async function alreadyProcessed'), inbound.indexOf('export async function claimInbound'));
    expect(fn).toMatch(/\.in\('outcome', \['routed_inbox', 'quarantined_auth_fail'\]\)/);
  });
});

describe('Reply-To only redirects a reply when the From is authenticated', () => {
  it('the inbound message records whether its sender was authenticated', () => {
    expect(inbound).toMatch(/sender_authenticated: args\.senderAuthenticated === true/);
    expect(webhooks).toMatch(/const senderAuthenticated = dkimVouchesForSender \|\| auth\.dmarc === 'pass'/);
  });

  it('the relay ignores Reply-To on an unauthenticated message', () => {
    expect(inboxApi).toMatch(/email_reply_to\) && inboundMeta\.sender_authenticated !== false/);
  });

  it('the composer shows the address the relay will use', () => {
    const thread = { email_to: 'shop@mail.example.com' };
    const msg = (meta: Record<string, unknown>) => ({ metadata: { direction: 'incoming', ...meta } });
    const spoofed = msg({ email_from: 'customer@acme.gr', email_reply_to: ['thief@evil.test'], sender_authenticated: false });
    expect(emailReplyRecipients([spoofed], thread).to).toBe('customer@acme.gr');
    const genuine = msg({ email_from: 'customer@acme.gr', email_reply_to: ['orders@acme.gr'], sender_authenticated: true });
    expect(emailReplyRecipients([genuine], thread).to).toBe('orders@acme.gr');
  });
});

describe('a provider webhook retry records nothing twice', () => {
  it('each delivery is keyed by its svix id and a replay stops before any fan-out', () => {
    expect(webhooks).toMatch(/provider_event_id: deliveryId \|\| null/);
    const dup = webhooks.indexOf("insertError?.code === '23505'");
    expect(dup).toBeGreaterThan(-1);
    expect(dup < webhooks.indexOf('recordEmailEvent('), 'the trail is written before the replay check').toBe(true);
    expect(dup < webhooks.indexOf("from('email_unsubscribes')"), 'suppression runs before the replay check').toBe(true);
    expect(dup < webhooks.indexOf('emitFlowEventToWorkspaceRoles('), 'notifications fire before the replay check').toBe(true);
  });

  it('email_logs status is derived by the trigger only, so a late delivery cannot undo a bounce', () => {
    expect(webhooks, 'the edge writes email_logs status again, racing the order-safe trigger')
      .not.toMatch(/from\('email_logs'\)\s*\.update\(/);
  });
});

describe('a WhatsApp campaign recipient is sent and billed at most once', () => {
  const loop = processor.slice(processor.indexOf('for (const recipient of pending)'));

  it('the recipient is claimed pending → sending before the debit and the send', () => {
    const claim = loop.search(/\.update\(\{ status: 'sending', claimed_at: [^}]*\}\)\s*\.eq\('id', recipient\.id\)\.eq\('status', 'pending'\)/);
    expect(claim, 'the conditional claim is gone').toBeGreaterThan(-1);
    expect(claim < loop.indexOf('debitExternalServiceCredits(')).toBe(true);
    expect(claim < loop.indexOf('sendWhatsAppMessage(')).toBe(true);
    expect(claim < loop.indexOf('messaging_number_is_opted_out'), 'an unclaimed row can be rewritten by the opt-out branch').toBe(true);
  });

  it('a fixture workspace is skipped before it is charged', () => {
    expect(loop.indexOf('isFixtureWorkspace(') < loop.indexOf('debitExternalServiceCredits(')).toBe(true);
  });

  it('a message the provider accepted is never re-queued', () => {
    const fail = loop.slice(loop.indexOf('} catch (error) {'));
    expect(fail.indexOf('if (providerAccepted)')).toBeGreaterThan(-1);
    expect(fail.indexOf('if (providerAccepted)') < fail.indexOf("status: 'pending'")).toBe(true);
  });

  it('a refund returns credits to the pool they were debited from', () => {
    expect(processor).not.toMatch(/p_workspace_id: null/);
    expect(processor).toMatch(/refundCredits\(\s*supabase, ownerId, \(campaign/);
  });

  it('a claim that never settled is failed, never sent again', () => {
    expect(processor).toMatch(/\.eq\('status', 'sending'\)\.lt\('claimed_at'/);
  });
});

describe('a keyword label rule reads the words of an email', () => {
  it('folds the stripped TEXT, never the result object, which reads "[object Object]"', () => {
    expect(inboxApi).toMatch(/const ownWords: string = [^;]*stripQuotedEmail\(latest\.body\)\.text/);
  });
});
