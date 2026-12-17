import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';

const src = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/gmail-api/index.ts'), 'utf8'));
const client = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/_shared/gmail-client.ts'), 'utf8'));
const cases = src.split(/\n\s+case '/).slice(1);
const action = (name: string) => cases.find((c) => c.startsWith(`${name}'`)) ?? '';

describe('gmail-api — a mailbox is its owner\'s alone', () => {
  it('every action on an account loads it through the ownership check', () => {
    for (const name of ['disconnect', 'labels', 'threads', 'thread', 'attachment', 'modify', 'send', 'schedule', 'snoozed', 'thread_meta', 'link_contact', 'create_contact', 'snooze', 'assign', 'members', 'share']) {
      expect(action(name), name).toContain('await accountFor(db, userId,');
    }
    const owner = src.slice(src.indexOf('async function accountFor'), src.indexOf('async function accessTokenFor'));
    expect(owner).toContain('if (data.user_id === userId) return data as Account;');
    expect(owner).toContain("throw new HttpError(404, 'Mailbox not found')");
  });

  it('keeps the refresh token in Vault, never in a column', () => {
    expect(src).toContain("rpc('mail_account_store_refresh_token'");
    expect(src).toContain("rpc('mail_account_refresh_token'");
    expect(src).not.toMatch(/refresh_token:\s*tok\.refresh_token/);
  });

  it('trusts the callback only with a signed, fresh state, and needs gmail.modify', () => {
    const cb = src.slice(src.indexOf("req.method === 'GET'"), src.indexOf("req.method !== 'POST'"));
    expect(cb.indexOf('verifyOAuthState(')).toBeLessThan(cb.indexOf('exchangeGoogleCode('));
    expect(cb).toContain("return back('invalid_state')");
    expect(cb).toContain("return back('scope_missing')");
  });

  it('marks a revoked grant for reconnection instead of failing silently', () => {
    expect(client).toContain("status: 'needs_reauth'");
  });

  it('sends through Gmail and never trusts a reply target from another thread', () => {
    expect(action('send')).toContain('const prepared = prepareGmailSend(body);');
    expect(action('send')).toContain('sendPreparedGmail(db, account, prepared, { user_id: userId, workspace_id: account.workspace_id })');
    expect(client).toContain("'/messages/send'");
    expect(client).toContain('orig.threadId !== p.thread_id');
    expect(client).toContain('renderEmailMarkup(t, escapeHtml)');
    expect(client).toContain('signEmail(p.text, p.signature, render)');
  });
});

describe('the Gmail view shows received mail only through the sanitising frame', () => {
  const view = stripComments(readFileSync(join(process.cwd(), 'src/pages/Inbox/gmail/GmailThreadView.tsx'), 'utf8'));
  const inbox = stripComments(readFileSync(join(process.cwd(), 'src/pages/Inbox/gmail/GmailInbox.tsx'), 'utf8'));
  const card = stripComments(readFileSync(join(process.cwd(), 'src/pages/Inbox/components/MailMessageCard.tsx'), 'utf8'));
  it('renders m.html with EmailHtmlView and never injects it', () => {
    expect(view).toMatch(/<MailMessageCard[\s\S]*?html=\{m\.html\}/);
    expect(card).toMatch(/<EmailHtmlView html=\{html\}/);
    expect(view + inbox + card).not.toContain('dangerouslySetInnerHTML');
  });
});

describe('a shared mailbox is opened deliberately, and only its owner changes who has it', () => {
  it('settings and disconnect are owner-only; a member is let in only when the box is shared', () => {
    for (const name of ['disconnect', 'members', 'share']) {
      expect(action(name), name).toMatch(/accountFor\(db, userId, String\(body\.account_id \?\? ''\), true\)/);
    }
    const owner = src.slice(src.indexOf('async function accountFor'), src.indexOf('const GMAIL_ID'));
    expect(owner).toContain('!ownerOnly && data.is_shared');
  });

  it('shares only with active members of the mailbox workspace', () => {
    expect(action('share')).toContain("m.status === 'active'");
  });

  it('a CRM contact is reused by email before one is created', () => {
    const create = action('create_contact');
    expect(create).toMatch(/findOrCreateParty\(db, 'crm_contacts', account\.workspace_id, \{ email \}/);
    expect(create).not.toMatch(/\.from\('crm_contacts'\)[\s\S]{0,80}\.insert\(/);
  });
});

describe('mail-scheduler claims before it acts', () => {
  const sched = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/mail-scheduler/index.ts'), 'utf8'));
  it('moves a send pending → sending before sending it', () => {
    const deliver = sched.slice(sched.indexOf('async function deliverScheduled'), sched.indexOf('async function failStalled'));
    expect(deliver.indexOf(".update({ status: 'sending'")).toBeLessThan(deliver.indexOf('sendPreparedGmail('));
    expect(deliver).toContain(".eq('status', 'pending')");
  });

  it('clears a snooze only where it still holds the value read', () => {
    expect(sched).toContain(".eq('snoozed_until', row.snoozed_until)");
  });

  it('never resends a send that stalled; it says it may have gone', () => {
    const stall = sched.slice(sched.indexOf('async function failStalled'), sched.indexOf('Deno.serve'));
    expect(stall).toContain("status: 'failed'");
    expect(stall).not.toContain('sendPreparedGmail');
  });

  it('is gated to the cron', () => {
    expect(sched).toContain('if (!isCronAuthorized(req))');
  });
});

describe('Gmail rules run through Flows, and personal mail never reaches a workspace flow', () => {
  const sched = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/mail-scheduler/index.ts'), 'utf8'));
  const engine = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/flow-engine/index.ts'), 'utf8'));
  it('emits mail.received only for shared mailboxes, stamped with their workspace', () => {
    const sync = sched.slice(sched.indexOf('async function syncHistory'), sched.indexOf('async function stampSync'));
    const gate = sync.indexOf('if (!account.is_shared) continue;');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(sync.indexOf("emitFlowEvent('mail.received'"));
    expect(sync).toContain('is_shared.eq.true');
    expect(sync).toContain('workspace_id: account.workspace_id');
  });

  it('the gmail_modify action refuses anything but an active shared mailbox of the flow workspace', () => {
    const handler = engine.slice(engine.indexOf("case 'gmail_modify'"), engine.indexOf("case 'create_task'"));
    expect(handler).toContain('a.workspace_id !== scope.workspaceId || !a.is_shared');
    expect(handler).toContain('scope.isGlobal');
  });

  it('the internal modify path is service-role only and also refuses a personal mailbox', () => {
    const internal = src.slice(src.indexOf('if (isServiceRoleRequest(req))'), src.indexOf('const auth = await authenticate'));
    expect(internal).toContain('!acct.is_shared');
  });
});

describe('JARVIS on a Gmail thread treats the mail as data', () => {
  const once = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/_shared/agent-chat-once.ts'), 'utf8'));
  it('runs as the customer audience, so the text is fenced and the tools clamped', () => {
    expect(once).toContain("audience: 'customer'");
    expect(action('assist')).toContain('runAgentTurn(');
  });

  it('takes its instructions from the prompt registry, not from code', () => {
    expect(action('assist')).toContain("loadPrompt(db, 'tool', mode === 'summary' ? 'gmail_thread_summary' : mode === 'draft' ? 'gmail_reply_draft' : `mail_assist_${mode}`)");
  });

  it('is billed to the person asking, and says so when they cannot pay', () => {
    expect(action('assist')).toContain('workspaceId: account.workspace_id, userId');
    expect(action('assist')).toContain('turn.status === 402');
  });
});

describe('the Inbox copilot and rewrite modes read the conversation as data', () => {
  const api = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/inbox-api/index.ts'), 'utf8'));
  const assist = api.slice(api.indexOf("case 'assist': {"), api.indexOf("case 'suggest_reply'"));
  it('is members-only, prompt-driven and runs one fenced turn billed to the caller', () => {
    expect(assist).toContain('if (!access.isMember) throw new HttpError(404');
    expect(assist).toContain("loadPrompt(db, 'tool', `mail_assist_${mode}`)");
    expect(assist).toContain('runAgentTurn({');
    expect(assist).toContain("neq('message_type', 'note')");
  });
});

describe('Gmail reminders', () => {
  const sched = stripComments(readFileSync(join(process.cwd(), 'supabase/functions/mail-scheduler/index.ts'), 'utf8'));
  const fire = sched.slice(sched.indexOf('async function fireReminders'), sched.indexOf('async function failStalled'));
  it('claims a due reminder before acting, and an "if no reply" one clears silently when they replied', () => {
    expect(fire).toContain(".eq('remind_at', row.remind_at)");
    expect(fire).toContain('if (replied) { cleared++; continue; }');
  });
  it('rings through the existing follow-up flow, stamped with the workspace', () => {
    expect(fire).toContain("emitFlowEvent('inbox.follow_up_due'");
    expect(fire).toContain('workspace_id: row.workspace_id');
  });
});

describe('Open tracking', () => {
  const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8'));
  const client = read('supabase/functions/_shared/gmail-client.ts');
  const gmailFn = read('supabase/functions/gmail-api/index.ts');
  const inbox = read('supabase/functions/inbox-api/index.ts');
  const pixelFn = read('supabase/functions/mail-track/index.ts');

  it('records the tracked send BEFORE handing it to Gmail, so an open can never arrive for a row that does not exist', () => {
    const fn = client.slice(client.indexOf('export async function sendPreparedGmail'));
    expect(fn.indexOf("from('mail_open_tracking').upsert")).toBeGreaterThan(-1);
    expect(fn.indexOf("from('mail_open_tracking').upsert")).toBeLessThan(fn.indexOf("'/messages/send'"));
  });

  it('strips our own pixel before the sender views the thread, or reading your copy counts as an open', () => {
    expect(gmailFn).toContain('stripTrackingPixels(parsed.html)');
  });

  it('platform email writes the tracking row before email-api is called', () => {
    const at = inbox.indexOf("from('mail_open_tracking').insert");
    expect(at).toBeGreaterThan(-1);
    const sendAt = inbox.indexOf('/functions/v1/email-api', at);
    expect(sendAt).toBeGreaterThan(at);
    expect(inbox.slice(at, sendAt)).not.toContain('async function');
  });

  it('a customer never learns they were tracked — receipts go to members only', () => {
    expect(inbox).toContain('message_opens: isMember ? await messageOpens(db, ids) : {}');
    expect(inbox).toMatch(/isMember && thread\.channel === 'email' && !peek \? messageOpens\(db, messageIds\)/);
    expect(inbox).toContain('message_opens: opens,');
  });

  it('the pixel answers the same GIF for every token and counts only through the service-role RPC', () => {
    expect(pixelFn).toContain("rpc('mail_track_open'");
    expect(pixelFn.match(/return pixel\(\)/g)?.length).toBe(1);
  });
});
