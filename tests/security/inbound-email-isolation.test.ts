/** Acceptance guard — issue #342 §6. */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/** Every .ts file under a directory, skipping vendored deps. */
function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkTs(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

const ROOT = process.cwd();
const WORKER_SRC = join(ROOT, 'cloudflare/email-worker/src/index.ts');
const WEBHOOKS_SRC = join(ROOT, 'supabase/functions/email-webhooks/index.ts');
const INBOUND_SHARED = join(ROOT, 'supabase/functions/_shared/inbound-email.ts');

/** Business-document senders. Every one of these must stay pinned to the tenant's own sender. */
const FINANCE_SENDERS = [
  'supabase/functions/finance-send-invoice-email/index.ts',
  'supabase/functions/finance-send-statement/index.ts',
  'supabase/functions/send-quote-email/index.ts',
  'supabase/functions/generate-purchase-sheet-pdf/index.ts',
  'supabase/functions/catalog-send-to-customers/index.ts',
  'supabase/functions/campaign-processor/index.ts',
];

/** Drop comments so a file that DOCUMENTS a forbidden term does not satisfy a grep for it. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('#342 the Cloudflare Email Worker resolves no tenancy', () => {
  const code = stripComments(readFileSync(WORKER_SRC, 'utf8'));

  it('never mentions workspace_id', () => {
    expect(code).not.toMatch(/workspace_id/);
  });

  it('never looks up an address row, a thread, or a contact', () => {
    expect(code).not.toMatch(/user_email_addresses/);
    expect(code).not.toMatch(/inbox_threads|inbox_messages|inbox_participants/);
    expect(code).not.toMatch(/crm_contacts/);
  });

  it('holds no database credential and constructs no Supabase client', () => {
    expect(code).not.toMatch(/SERVICE_ROLE/i);
    expect(code).not.toMatch(/createClient/);
    // It uploads through a signed URL the edge function mints, never a keyed storage call.
    expect(code).toMatch(/upload_url/);
  });

  it('asks the edge function whether to accept, rather than deciding', () => {
    expect(code).toMatch(/inbound_begin/);
    expect(code).toMatch(/setReject/);
  });

  // Cloudflare turns EVERY setReject() into a permanent 5xx, so the sender never retries: a
  // "Temporary failure" reject bounced 8 supplier price lists on 2026-10-25.
  it('spools the message before the first hand-off, so a platform failure cannot bounce it', () => {
    const emailHandler = code.slice(code.indexOf('async email('), code.indexOf('async scheduled('));
    const spool = emailHandler.indexOf('SPOOL.put(');
    const firstDelivery = emailHandler.indexOf('deliverWithRetries(');
    expect(spool).toBeGreaterThan(-1);
    expect(firstDelivery).toBeGreaterThan(spool);
  });

  it('refuses only a definitive no — never because a delivery attempt failed', () => {
    const emailHandler = code.slice(code.indexOf('async email('), code.indexOf('async scheduled('));
    const reasons = [...emailHandler.matchAll(/setReject\('([^']+)'\)/g)].map((m) => m[1]);
    expect(reasons.sort()).toEqual([
      'Mailbox unavailable', 'Mailbox unavailable', 'Message too large', 'Temporary failure, please retry',
    ].sort());
    expect(emailHandler).toMatch(/if \(spooled\) \{[\s\S]*?return;\s*\}[\s\S]*?setReject\('Temporary failure, please retry'\)/);
  });

  it('removes a spooled message only after the platform has it or refused the recipient', () => {
    const scheduled = code.slice(code.indexOf('async scheduled('));
    expect(scheduled).toMatch(/kind === 'retry'[\s\S]*?continue;[\s\S]*?SPOOL\.delete/);
  });

  it('holds apex mail it can no longer forward, and deletes the spool only after a forward succeeded', () => {
    const scheduled = code.slice(code.indexOf('async scheduled('));
    expect(scheduled).toMatch(/forwardsUnknown\(env, envelope\.to\)\)\s*\{\s*await holdForOperator\([\s\S]*?continue;[\s\S]*?SPOOL\.delete\(item\.key\)/);
    const emailHandler = code.slice(code.indexOf('async email('), code.indexOf('async scheduled('));
    const forwardAt = emailHandler.indexOf('message.forward(');
    expect(forwardAt).toBeGreaterThan(-1);
    expect(emailHandler.slice(emailHandler.indexOf("'no_such_recipient'"), forwardAt)).not.toMatch(/SPOOL\.delete/);
  });

  it('throws on a failed recipient lookup, because null is bounced permanently', () => {
    const shared = readFileSync(join(ROOT, 'supabase/functions/_shared/inbound-email.ts'), 'utf8');
    const body = shared.slice(shared.indexOf('export async function resolveRecipient'), shared.indexOf('export interface ResolvedCustomer'));
    expect(body).toMatch(/if \(error\) throw new Error\(/);
  });

  it('has a scheduled trigger and the spool binding wired in wrangler.toml', () => {
    const toml = readFileSync(join(ROOT, 'cloudflare/email-worker/wrangler.toml'), 'utf8');
    expect(toml).toMatch(/\[triggers\][\s\S]*crons\s*=/);
    expect(toml).toMatch(/binding\s*=\s*"SPOOL"[\s\S]*bucket_name\s*=\s*"inbound-email-spool"|bucket_name\s*=\s*"inbound-email-spool"[\s\S]*binding\s*=\s*"SPOOL"/);
  });
});

describe('#342 inbound mail fails closed', () => {
  const src = readFileSync(WEBHOOKS_SRC, 'utf8');

  it('refuses to process when the shared secret is unset', () => {
    expect(src).toMatch(/INBOUND_WEBHOOK_SECRET/);
    // 503 on an unset secret — never a fall-through to unauthenticated processing.
    expect(src).toMatch(/INBOUND_WEBHOOK_SECRET[\s\S]{0,400}?503/);
  });

  it('verifies the secret in constant time before parsing the body', () => {
    const secretCheck = src.indexOf('timingSafeEqualStr(suppliedSecret');
    const bodyParse = src.indexOf('await req.json()');
    expect(secretCheck).toBeGreaterThan(-1);
    expect(bodyParse).toBeGreaterThan(-1);
    expect(secretCheck).toBeLessThan(bodyParse);
  });

  it('derives the workspace from the recipient address, never from the payload', () => {
    expect(src).toMatch(/resolveRecipient\(db, envelope\.to\)/);
    // The tenant must not be readable out of the request body under any key.
    expect(src).not.toMatch(/payload\.workspace_id/);
  });

  it('dedupes on Message-ID so a retry cannot double-post', () => {
    expect(src).toMatch(/alreadyProcessed/);
  });
});

describe('#342 the auth gate is DKIM-based, because forwarding breaks SPF', () => {
  // Comments STRIPPED. The fix for #357 AE-5 explains itself by quoting the expression it
  // replaced, so a raw scan flags its own footnote — the same trap documentEvents.test.ts
  // records. The sibling block below already strips for exactly this reason.
  const src = stripComments(readFileSync(WEBHOOKS_SRC, 'utf8'));
  const shared = stripComments(readFileSync(INBOUND_SHARED, 'utf8'));

  it('does not quarantine on SPF failure alone', () => {
    // "Use my own address" is a forwarding flow: the forwarding host becomes the envelope
    // sender, so legitimate forwarded mail fails SPF every time. Quarantining on it would
    // silently swallow exactly the customers who followed our own setup instructions.
    expect(src).not.toMatch(/auth\.spf\s*===\s*'fail'/);
    // DMARC fail is the quarantine condition, and DKIM is what rescues it.
    expect(src).toMatch(/auth\.dmarc === 'fail'/);
  });

  it('a DKIM pass only rescues when it is ALIGNED with the From domain', () => {
    // This used to pin the literal `auth.dmarc === 'fail' && auth.dkim !== 'pass'`, which is a
    // pass for ANY domain — #357 AE-5. An attacker signs with a domain they own, sets
    // `From: someone@yourcustomer.test`, and that expression opened the gate. Pinning the
    // expression rather than the PROPERTY is what let the weaker check read as tested.
    expect(src).toMatch(/dkimAlignedWith\(fromAddress, auth\)/);
    expect(
      src,
      'the gate is back to a bare dkim-pass check — any domain rescues a DMARC fail',
    ).not.toMatch(/auth\.dkim !== 'pass'/);
  });

  it('reads the verdicts out of the Authentication-Results header', () => {
    // The header is read where the message is parsed (the webhook), and interpreted in the
    // shared module. Both halves must exist or the gate is inert.
    expect(src).toMatch(/parseAuthResults\(parsed\.headers\.get\('authentication-results'\)\)/);
    // The parser moved to `_shared/email-auth.ts` so it could be unit-tested at all
    // (inbound-email imports flow-events, which reads Deno.env at module load). inbound-email
    // re-exports it, so this accepts either the definition or the re-export.
    expect(shared).toMatch(/export (function parseAuthResults|\{[^}]*parseAuthResults)/);
  });
});

describe('#342 inbound HTML is never trusted markup', () => {
  // Strip comments: this module DOCUMENTS the rule, and the prose would satisfy a naive grep.
  const shared = stripComments(readFileSync(INBOUND_SHARED, 'utf8'));

  it('stores the HTML body without rendering it server-side', () => {
    expect(shared).toMatch(/email_html/);
    expect(shared).not.toMatch(/dangerouslySetInnerHTML/);
  });

  it('persists attachments as a bucket + path pair, never a signed URL', () => {
    expect(shared).toMatch(/storage_object_path/);
    // A persisted signed URL expires; re-deriving on read is free (pipeline convention 7).
    expect(shared).not.toMatch(/createSignedUrl/);
  });
});

describe('#342 sending identity stays separated from the reply path', () => {
  it('every business-document sender still pins requireWorkspaceSender: true', () => {
    for (const rel of FINANCE_SENDERS) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) throw new Error(`${rel} moved — update this guard, do not delete it`);
      expect(readFileSync(p, 'utf8'), rel).toMatch(/requireWorkspaceSender:\s*true/);
    }
  });

  it('no finance sender marks its mail as auto-replied', () => {
    // A mail client that sees Auto-Submitted / Precedence on an invoice can treat it as an
    // autoresponder bounce and never show it to the customer.
    for (const rel of FINANCE_SENDERS) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) continue;
      const src = readFileSync(p, 'utf8');
      expect(src, rel).not.toMatch(/Auto-Submitted/i);
      expect(src, rel).not.toMatch(/Precedence['"]?\s*:/i);
    }
  });

  it("only the inbound path may declare the email_type 'agent_reply'", () => {
    // Matches the DECLARATION, not the substring: `internal_agent_reply` (the inbox-api action
    // name) and `inbox_agent_reply` (the credit operation type) are unrelated and legitimate.
    const DECLARES_AGENT_REPLY = /\b(email_?[Tt]ype)\s*:\s*['"]agent_reply['"]/;
    const allowed = new Set([
      'supabase/functions/email-webhooks/index.ts',
      'supabase/functions/inbox-api/index.ts',
      'supabase/functions/email-api/index.ts',
      'supabase/functions/_shared/inbound-email.ts',
      'supabase/functions/_shared/mail-actions.ts', // a forwarded copy of a received email: no brand shell
    ]);
    const offenders: string[] = [];
    for (const file of walkTs(join(ROOT, 'supabase/functions'))) {
      const rel = file.slice(ROOT.length + 1).replace(/\\/g, '/');
      if (allowed.has(rel)) continue;
      if (DECLARES_AGENT_REPLY.test(readFileSync(file, 'utf8'))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});

describe('#342 the assistant answers only when the owner asked it to', () => {
  const src = stripComments(readFileSync(WEBHOOKS_SRC, 'utf8'));

  // This one shipped inert. `auto_reply_enabled` was selected in resolveRecipient and declared on
  // the ResolvedAddress interface, so every reader assumed it was load-bearing — and the gate was
  // `!automated && !platformSender`, which never mentions it. The toggle in the Inbox changed
  // nothing, and since the column DEFAULTS to false, the shipped behaviour was the opposite of the
  // schema's intent: a brand-new address auto-replied to strangers, unattended, on credit.
  it('reads auto_reply_enabled in the decision, not merely into a variable', () => {
    const gate = src.match(/const\s+autoReplyAllowed\s*=\s*([^;]+);/);
    expect(gate, 'the autoReplyAllowed gate has been renamed or removed').toBeTruthy();
    expect(
      gate![1],
      'auto_reply_enabled is not part of the auto-reply decision — the Inbox toggle is dead again',
    ).toMatch(/auto_reply_enabled/);
  });

  it('still suppresses loops and automated senders', () => {
    const gate = src.match(/const\s+autoReplyAllowed\s*=\s*([^;]+);/)![1];
    // Both must survive alongside the toggle: two of our own addresses with auto-reply on is an
    // infinite exchange, and answering a bounce or a mailing list is the classic mail storm.
    expect(gate, 'the automated-sender suppression was dropped').toMatch(/automated/);
    expect(gate, 'the loop guard against our own addresses was dropped').toMatch(/platformSender/);
  });

  it('resolves only active addresses, so a disabled mailbox accepts nothing', () => {
    const shared = stripComments(readFileSync(INBOUND_SHARED, 'utf8'));
    expect(shared).toMatch(/\.eq\(\s*['"]is_active['"]\s*,\s*true\s*\)/);
  });
});
