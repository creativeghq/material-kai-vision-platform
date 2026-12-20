/** One sentence → an email rule for the person to check. Nothing is saved here. */
import { getToolPrompt } from './prompt-utils.ts';
import { reserveCredits, refundCredits } from './credit-reserve.ts';
import { callClaudeMessages } from './ai-client.ts';
import { wrapUntrusted } from './untrusted.ts';
import { settleAgainstUsage } from './inbox-attachment-intelligence.ts';
import { INBOX_DOCUMENT_KINDS } from './inboxDocumentKinds.generated.ts';
import { countryCode, isFullAddress, MAIL_RULE_STEPS, splitAddresses, type MailRuleSpec, type MailRuleStep, type MailRuleWhen } from './mailRules.generated.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

const TASK = 'inbox_mail_rule_builder';
const MODEL = 'claude-haiku-5-5';
const CEILING = 10;

const RULE_TOOL = {
  name: 'record_mail_rule',
  description: 'Record the email rule the sentence describes.',
  input_schema: {
    type: 'object' as const,
    properties: {
      understood: { type: 'boolean' },
      problem: { type: 'string', description: 'What is missing, when understood is false.' },
      name: { type: 'string' },
      delivered_to: { type: 'array', items: { type: 'string' } },
      from: { type: 'array', items: { type: 'string' } },
      kinds: { type: 'array', items: { type: 'string', enum: [...INBOX_DOCUMENT_KINDS] } },
      billed_to: { type: 'array', items: { type: 'string' }, description: 'The companies the document must be made out to: names or VAT numbers, as the sentence writes them.' },
      country_mode: { type: 'string', enum: ['outside', 'inside'] },
      country_codes: { type: 'array', items: { type: 'string' } },
      keywords: { type: 'array', items: { type: 'string' } },
      has_attachment: { type: 'boolean', description: 'Only when the sentence asks for it and no kind already implies it.' },
      steps: {
        type: 'array', minItems: 0, maxItems: 5,
        items: {
          type: 'object',
          properties: {
            do: { type: 'string', enum: [...MAIL_RULE_STEPS] },
            to: { type: 'string', description: 'forward: the address the copy goes to; several separated by commas, in one step. Empty when not known.' },
            missing_address_for: { type: 'string', description: 'forward: who the copy is for, when no address is known.' },
            note: { type: 'string' },
            label: { type: 'string' },
          },
          required: ['do'],
        },
      },
      ask_first: { type: 'boolean' },
    },
    required: ['understood'],
  },
};

export interface MailRuleDraft {
  understood: boolean;
  problem: string | null;
  name: string;
  rule: MailRuleSpec;
  steps: MailRuleStep[];
  /** Who a copy is for when no address is known, e.g. "accountant". */
  missing_address_for: string | null;
}

interface Person { who: string; address: string }

async function knownPeople(db: Db, workspaceId: string, words: string): Promise<Person[]> {
  const stems = [...new Set((words.match(/[\p{L}]{5,}/gu) ?? []).map((w) => w.slice(0, 6)))].slice(0, 8);
  if (!stems.length) return [];
  const { data, error } = await db.from('crm_contacts').select('name, email, position, profession, department').eq('workspace_id', workspaceId)
    .not('email', 'is', null)
    .or(stems.flatMap((s) => [`name.ilike.*${s}*`, `position.ilike.*${s}*`, `profession.ilike.*${s}*`]).join(',')).limit(25);
  if (error) throw new Error(`contacts could not be read: ${error.message}`);
  return ((data ?? []) as Array<Record<string, string | null>>).filter((c) => isFullAddress(c.email ?? '')).map((c) => ({
    who: [c.name, c.position, c.profession, c.department].filter(Boolean).join(', '), address: c.email!.toLowerCase(),
  }));
}

export async function ourAddresses(db: Db, workspaceId: string, userId: string): Promise<string[]> {
  const [{ data: inbox }, { data: gmail }] = await Promise.all([
    db.from('user_email_addresses').select('full_address').eq('workspace_id', workspaceId).eq('is_active', true),
    db.from('mail_accounts').select('email, user_id, is_shared').eq('workspace_id', workspaceId).neq('status', 'disconnected'),
  ]);
  return [...new Set([
    ...((inbox ?? []) as Array<{ full_address: string }>).map((a) => a.full_address.toLowerCase()),
    ...((gmail ?? []) as Array<{ email: string; user_id: string; is_shared: boolean }>).filter((a) => a.is_shared || a.user_id === userId).map((a) => a.email.toLowerCase()),
  ])];
}

const list = (v: unknown, max = 20): string[] => (Array.isArray(v) ? [...new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, max) : []);

export async function draftMailRule(
  db: Db, args: { words: string; workspaceId: string; userId: string; source: string },
): Promise<{ ok: true; draft: MailRuleDraft } | { ok: false; status: number; error: string }> {
  const words = args.words.trim().slice(0, 1000);
  const [prompt, people, ours, { data: fs }] = await Promise.all([
    getToolPrompt(db, TASK), knownPeople(db, args.workspaceId, words), ourAddresses(db, args.workspaceId, args.userId),
    db.from('finance_settings').select('business_country_code').eq('workspace_id', args.workspaceId).maybeSingle(),
  ]);
  const reserve = await reserveCredits(db, args.userId, args.workspaceId, CEILING, TASK);
  if (!reserve.ok) return { ok: false, status: 402, error: reserve.message ?? 'Not enough credits.' };
  let res: Awaited<ReturnType<typeof callClaudeMessages>>;
  try {
    res = await callClaudeMessages({
      model: MODEL,
      max_tokens: 1500,
      system: prompt,
      messages: [{
        role: 'user',
        content: [
          `Our own country: ${fs?.business_country_code ?? 'not set'}`,
          `Our addresses:\n${ours.join('\n') || 'none'}`,
          wrapUntrusted('known people', people.map((p) => `${p.who} <${p.address}>`).join('\n') || 'none'),
          wrapUntrusted('sentence', words),
        ].join('\n\n'),
      }],
      tools: [RULE_TOOL],
      tool_choice: { type: 'tool', name: RULE_TOOL.name },
    }, { task: TASK, userId: args.userId, workspaceId: args.workspaceId, timeoutMs: 45_000 });
  } catch (err) {
    await refundCredits(db, args.userId, args.workspaceId, CEILING, TASK, { reason: 'model_call_failed' });
    return { ok: false, status: 502, error: err instanceof Error ? err.message : String(err) };
  }
  await settleAgainstUsage(db, { userId: args.userId, workspaceId: args.workspaceId, ceiling: CEILING, model: MODEL, task: TASK, usage: res.usage ?? {}, meta: {} });
  const input = (res.content ?? []).find((b) => b.type === 'tool_use' && b.name === RULE_TOOL.name)?.input as Record<string, unknown> | undefined;
  if (!input) return { ok: false, status: 502, error: 'The rule could not be worked out. Try again in other words.' };
  return { ok: true, draft: toDraft(input, { words, source: args.source, known: new Set([...people.map((p) => p.address), ...ours]) }) };
}

/** An address the person did not write and we do not hold is dropped, never sent to. */
export function toDraft(input: Record<string, unknown>, ctx: { words: string; source: string; known: Set<string> }): MailRuleDraft {
  const said = ctx.words.toLowerCase();
  const trusted = (a: string) => ctx.known.has(a.toLowerCase()) || said.includes(a.toLowerCase());
  const when: MailRuleWhen = {};
  const deliveredTo = list(input.delivered_to).filter(trusted);
  const from = list(input.from).filter(trusted);
  const kinds = list(input.kinds).filter((k) => (INBOX_DOCUMENT_KINDS as readonly string[]).includes(k));
  const billed = list(input.billed_to, 10).map((b) => b.replace(/,/g, ' ').slice(0, 120));
  const codes = list(input.country_codes).map(countryCode).filter((c): c is string => !!c);
  const keywords = list(input.keywords, 10);
  if (deliveredTo.length) when.delivered_to = deliveredTo;
  if (from.length) when.from = from;
  if (kinds.length) when.kinds = kinds;
  if (billed.length) when.billed_to = billed;
  if (codes.length) when.country = { mode: input.country_mode === 'inside' ? 'inside' : 'outside', codes };
  if (keywords.length) when.keywords = keywords;
  if (typeof input.has_attachment === 'boolean' && !kinds.length) when.has_attachment = input.has_attachment;

  let missing: string | null = null;
  const steps = (Array.isArray(input.steps) ? input.steps : []).slice(0, 5).flatMap((raw): MailRuleStep[] => {
    const s = (raw ?? {}) as Record<string, unknown>;
    if (s.do === 'forward') {
      const asked = splitAddresses(String(s.to ?? ''));
      const to = asked.filter((a) => isFullAddress(a) && trusted(a));
      if (!to.length || to.length < asked.length) missing = String(s.missing_address_for ?? '').trim().slice(0, 60) || 'the copy';
      const note = String(s.note ?? '').trim().slice(0, 500);
      return [{ do: 'forward', to: to.join(', '), ...(note ? { note } : {}) }];
    }
    if (s.do === 'label') return String(s.label ?? '').trim() ? [{ do: 'label', label: String(s.label).trim().slice(0, 60) }] : [];
    if (s.do === 'file_document') return [{ do: 'file_document' }];
    if (s.do === 'notify') return [{ do: 'notify' }];
    return [];
  });
  return {
    understood: input.understood === true,
    problem: String(input.problem ?? '').trim().slice(0, 300) || null,
    name: String(input.name ?? '').trim().slice(0, 80) || 'Email Rule',
    rule: { sources: [ctx.source], words: ctx.words, when, ask_first: input.ask_first === true },
    steps, missing_address_for: missing,
  };
}
