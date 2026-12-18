/** Reads the card an email's own text holds: a parcel, a trip or a receipt. */
import { getToolPrompt } from './prompt-utils.ts';
import { reserveCredits, refundCredits } from './credit-reserve.ts';
import { callClaudeMessages } from './ai-client.ts';
import { wrapUntrusted } from './untrusted.ts';
import { htmlToText } from './crm/leadCapture.ts';
import { CLASSIFICATION_MODEL, settleAgainstUsage } from './inbox-attachment-intelligence.ts';
import { DELIVERY_STAGES, MAIL_CARD_TYPES, mayHoldMailCard, TRIP_MODES, type MailCard, type MailCardLine } from './mailCards.generated.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

const TASK = 'inbox_mail_card';
const CEILING = 5;
const MAX_TEXT = 12_000;

const STRING_FACTS = {
  carrier: 'The courier, airline, railway or ferry line', merchant: 'The shop or business', arrives_text: 'Delivery window as written, when it is not one date',
  destination: 'Where the parcel goes, as written', tracking_number: 'Tracking or Voucher Number', order_number: 'Order Number',
  trip_number: 'Flight, train or sailing number', from_code: 'Station or Airport Code', from_name: 'City or Station', to_code: 'Station or Airport Code', to_name: 'City or Station',
  terminal: '', gate: '', seat: '', travel_class: '', passenger: '', booking_reference: '', payment_method: 'As written; a card by its last four digits only',
} as const;
const DATE_FACTS = ['arrives_on', 'departs_on', 'purchased_on'] as const;
const TIME_FACTS = ['departs_at', 'arrives_at', 'boarding_at'] as const;
const NUMBER_FACTS = ['subtotal', 'tax', 'total'] as const;

const CARD_TOOL = {
  name: 'record_mail_card',
  description: 'Report what this email itself is about. Leave out every fact the email does not state.',
  input_schema: {
    type: 'object' as const,
    properties: {
      type: { type: 'string', enum: [...MAIL_CARD_TYPES] },
      stage: { type: 'string', enum: [...DELIVERY_STAGES] },
      mode: { type: 'string', enum: [...TRIP_MODES] },
      is_paid: { type: 'boolean' },
      currency: { type: 'string', description: 'ISO 4217' },
      ...Object.fromEntries(Object.entries(STRING_FACTS).map(([k, d]) => [k, { type: 'string', ...(d ? { description: d } : {}) }])),
      ...Object.fromEntries(DATE_FACTS.map((k) => [k, { type: 'string', description: 'YYYY-MM-DD' }])),
      ...Object.fromEntries(TIME_FACTS.map((k) => [k, { type: 'string', description: 'HH:MM, local time' }])),
      ...Object.fromEntries(NUMBER_FACTS.map((k) => [k, { type: 'number' }])),
      lines: {
        type: 'array', maxItems: 20,
        items: {
          type: 'object',
          properties: { description: { type: 'string' }, quantity: { type: 'number' }, amount: { type: 'number' } },
          required: ['description'],
        },
      },
    },
    required: ['type'],
  },
};

const str = (v: unknown, max = 160): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => list.find((x) => x === v);

function factsOf(input: Record<string, unknown>): Omit<MailCard, 'status' | 'read_at'> {
  const out: Record<string, unknown> = {
    type: oneOf(input.type, MAIL_CARD_TYPES), stage: oneOf(input.stage, DELIVERY_STAGES), mode: oneOf(input.mode, TRIP_MODES),
    is_paid: typeof input.is_paid === 'boolean' ? input.is_paid : undefined,
    currency: /^[A-Za-z]{3}$/.test(String(input.currency ?? '')) ? String(input.currency).toUpperCase() : undefined,
  };
  for (const k of Object.keys(STRING_FACTS)) out[k] = str(input[k]);
  for (const k of DATE_FACTS) out[k] = /^\d{4}-\d{2}-\d{2}$/.test(String(input[k] ?? '')) ? input[k] : undefined;
  for (const k of TIME_FACTS) out[k] = /^\d{1,2}:\d{2}$/.test(String(input[k] ?? '')) ? input[k] : undefined;
  for (const k of NUMBER_FACTS) out[k] = num(input[k]);
  const lines = (Array.isArray(input.lines) ? input.lines : []).slice(0, 20).flatMap((l): MailCardLine[] => {
    const r = (l ?? {}) as Record<string, unknown>;
    const description = str(r.description, 200);
    return description ? [{ description, ...(num(r.quantity) !== undefined ? { quantity: num(r.quantity) } : {}), ...(num(r.amount) !== undefined ? { amount: num(r.amount) } : {}) }] : [];
  });
  if (lines.length) out.lines = lines;
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

export interface MailCardInput { subject: string; text: string | null; html: string | null; sentAt: string | null }

/** Null when the text gives no sign of one, which costs nothing. */
export async function readMailCard(
  db: Db, mail: MailCardInput, ctx: { userId: string; workspaceId: string; meta: Record<string, unknown> }, force = false,
): Promise<MailCard | null> {
  const text = (mail.text?.trim() || (mail.html ? htmlToText(mail.html) : '')).trim();
  if (!text || (!force && !mayHoldMailCard(mail.subject, text))) return null;
  const read_at = new Date().toISOString();
  let prompt: string;
  try {
    prompt = await getToolPrompt(db, TASK);
  } catch (err) {
    return { status: 'failed', read_at, error: `prompt: ${err instanceof Error ? err.message : String(err)}` };
  }
  const reserve = await reserveCredits(db, ctx.userId, ctx.workspaceId, CEILING, TASK);
  if (!reserve.ok) return { status: 'skipped', read_at, error: reserve.message ?? 'insufficient_credits' };
  let res: Awaited<ReturnType<typeof callClaudeMessages>>;
  try {
    res = await callClaudeMessages({
      model: CLASSIFICATION_MODEL,
      max_tokens: 2000,
      system: prompt,
      messages: [{
        role: 'user',
        content: `The email was sent on ${(mail.sentAt ?? read_at).slice(0, 10)}.\n\n${wrapUntrusted('email', `Subject: ${mail.subject}\n\n${text}`, MAX_TEXT)}`,
      }],
      tools: [CARD_TOOL],
      tool_choice: { type: 'tool', name: CARD_TOOL.name },
    }, { task: TASK, userId: ctx.userId, workspaceId: ctx.workspaceId, timeoutMs: 45_000 });
  } catch (err) {
    await refundCredits(db, ctx.userId, ctx.workspaceId, CEILING, TASK, { reason: 'model_call_failed', ...ctx.meta });
    return { status: 'failed', read_at, error: err instanceof Error ? err.message : String(err) };
  }
  await settleAgainstUsage(db, {
    userId: ctx.userId, workspaceId: ctx.workspaceId, ceiling: CEILING, model: CLASSIFICATION_MODEL, task: TASK, usage: res.usage ?? {}, meta: ctx.meta,
  });
  const input = (res.content ?? []).find((b) => b.type === 'tool_use' && b.name === CARD_TOOL.name)?.input as Record<string, unknown> | undefined;
  const facts = input ? factsOf(input) : null;
  if (!facts?.type) return { status: 'failed', read_at, error: 'the model returned no usable card' };
  return { status: 'ok', read_at, ...facts };
}
