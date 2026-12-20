// GENERATED MIRROR of src/modules/messaging/mailRules.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** An email rule: which arriving emails it is for. One matcher for the engine, the reader and the screen. */

export interface MailRuleCountry { mode: 'outside' | 'inside'; codes: string[] }

export interface MailRuleWhen {
  /** A full address, a local part ending in `@`, or a domain. */
  delivered_to?: string[];
  from?: string[];
  kinds?: string[];
  billed_to?: string[];
  country?: MailRuleCountry;
  keywords?: string[];
  has_attachment?: boolean;
}

export interface MailRuleSpec {
  /** `inbox`, or a connected mailbox's id. */
  sources: string[];
  words?: string;
  when: MailRuleWhen;
  ask_first?: boolean;
}

export interface MailRuleDocument {
  kind?: string | null;
  confidence?: number | null;
  issuer?: string | null;
  issuer_vat?: string | null;
  issuer_country?: string | null;
  recipient?: string | null;
  recipient_vat?: string | null;
  file?: string;
  document_number?: string | null;
  total?: number | null;
  currency?: string | null;
}

export interface MailRuleEvent {
  source_key: string;
  to: string[];
  from: string | null;
  subject: string;
  text: string;
  attachment_count: number;
  documents_read: boolean;
  documents: MailRuleDocument[];
  /** The sender's country on their CRM record, when there is one. */
  sender_country?: string | null;
}

/** `unsure` waits for a person; `leave_out` names the files made out to another company. */
export interface MailRuleVerdict { match: 'yes' | 'no' | 'unsure' | 'needs_documents'; reason?: string; leave_out?: string[] }

const CONFIDENT = 0.6;

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ς/g, 'σ');

export function addressMatches(pattern: string, address: string | null | undefined): boolean {
  const p = pattern.trim().toLowerCase();
  const a = (address ?? '').trim().toLowerCase();
  if (!p || !a) return false;
  if (p.endsWith('@')) return a.startsWith(p);
  if (p.includes('@') && !p.startsWith('@')) return a === p;
  const domain = a.split('@')[1] ?? '';
  const wanted = p.replace(/^@/, '');
  return domain === wanted || domain.endsWith(`.${wanted}`);
}

/** ISO alpha-2, with the EU's `EL` for Greece read as GR and `UK` as GB. */
export function countryCode(raw: string | null | undefined): string | null {
  const c = (raw ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return null;
  return c === 'EL' ? 'GR' : c === 'UK' ? 'GB' : c;
}

export function documentCountry(d: MailRuleDocument): string | null {
  const stated = countryCode(d.issuer_country);
  if (stated) return stated;
  const prefix = /^\s*([A-Za-z]{2})\s?[0-9A-Za-z]{5,}/.exec(d.issuer_vat ?? '')?.[1];
  return prefix ? countryCode(prefix) : null;
}

const SOUNDS: Record<string, string> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o',
  π: 'p', ρ: 'r', σ: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};
/** Greek capitals typed inside a Latin name because they look the same. */
const LOOKS: Record<string, string> = { ...SOUNDS, β: 'b', η: 'h', ρ: 'p', χ: 'x' };

const LEGAL_FORMS = new Set([
  'ee', 'oe', 'ae', 'ave', 'aeve', 'epe', 'ike', 'mike', 'mepe', 'sp', 'lp', 'gp', 'llp', 'pc', 'sa', 'ltd', 'limited', 'llc', 'inc', 'co', 'corp', 'plc',
  'gmbh', 'ag', 'kg', 'srl', 'spa', 'sarl', 'sas', 'bv', 'nv', 'ood', 'eood', 'ad', 'sia', 'kai',
]);

const spell = (folded: string, map: Record<string, string>) => [...folded].map((c) => map[c] ?? c).join('');

/** The words of a company name without its legal form: "Materials Bank Ε.Ε." and "MATERIALS BANK SP" give the same. */
function nameWords(name: string, map: Record<string, string>): string[] {
  const text = fold(name).replace(/[.'’]/g, '').replace(/μπ/g, 'b').replace(/ντ/g, 'd').replace(/γκ/g, 'g');
  const words: string[] = [];
  let letters = '';
  for (const w of [...spell(text, map).split(/[^a-z0-9]+/), '']) {
    if (w.length === 1) { letters += w; continue; }
    if (letters) words.push(letters);
    letters = '';
    if (w) words.push(w);
  }
  return words.filter((w) => !LEGAL_FORMS.has(w));
}

function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = a.length >= b.length ? [a, b] : [b, a];
  return x.slice(i + 1) === (x.length === y.length ? y.slice(i + 1) : y.slice(i));
}

export function companyNameMatches(wanted: string, printed: string): 'yes' | 'no' | 'nearly' {
  let nearly = false;
  for (const map of [SOUNDS, LOOKS]) {
    const want = nameWords(wanted, map).join('');
    if (!want) return 'no';
    const words = nameWords(printed, map);
    for (let i = 0; i < words.length; i++) {
      for (let j = i + 1; j <= words.length; j++) {
        const run = words.slice(i, j).join('');
        if (run === want) return 'yes';
        if (want.length >= 8 && oneLetterApart(run, want)) nearly = true;
      }
    }
  }
  return nearly ? 'nearly' : 'no';
}

const vatDigits = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[A-Z]{2}(?=[0-9])/, '');
const isVatNumber = (v: string) => /^([A-Za-z]{2})?[0-9][0-9A-Za-z]{6,13}$/.test(v.replace(/[\s.-]/g, ''));

export function billedTo(wanted: readonly string[], d: MailRuleDocument): 'yes' | 'no' | 'unsure' {
  const vats = wanted.filter(isVatNumber);
  if (d.recipient_vat && vats.some((v) => vatDigits(v) === vatDigits(d.recipient_vat!))) return 'yes';
  if (!d.recipient) return d.recipient_vat && vats.length === wanted.length ? 'no' : 'unsure';
  const names = wanted.filter((v) => !isVatNumber(v));
  if (!names.length) return d.recipient_vat ? 'no' : 'unsure';
  const seen = names.map((n) => companyNameMatches(n, d.recipient!));
  return seen.includes('yes') ? 'yes' : seen.includes('nearly') ? 'unsure' : 'no';
}

export function matchMailRule(rule: MailRuleSpec, ev: MailRuleEvent, forwardsTo: readonly string[] = []): MailRuleVerdict {
  const no: MailRuleVerdict = { match: 'no' };
  const w = rule.when ?? {};
  if (!(rule.sources ?? []).includes(ev.source_key)) return no;
  // A copy that comes back must not be copied again.
  if (ev.from && forwardsTo.some((a) => a.trim().toLowerCase() === ev.from!.trim().toLowerCase())) return no;
  if (w.delivered_to?.length && !w.delivered_to.some((p) => ev.to.some((a) => addressMatches(p, a)))) return no;
  if (w.from?.length && !w.from.some((p) => addressMatches(p, ev.from))) return no;
  if (typeof w.has_attachment === 'boolean' && w.has_attachment !== ev.attachment_count > 0) return no;
  if (w.keywords?.length) {
    const hay = fold(`${ev.subject}\n${ev.text}`);
    if (!w.keywords.some((k) => k.trim() && hay.includes(fold(k.trim())))) return no;
  }

  let docs = ev.documents;
  let unsure: string | null = null;
  if (w.kinds?.length) {
    if (ev.attachment_count === 0) return no;
    if (!ev.documents_read) return { match: 'needs_documents' };
    docs = docs.filter((d) => !!d.kind && w.kinds!.includes(d.kind));
    if (!docs.length) return no;
    if (!docs.some((d) => (d.confidence ?? 1) >= CONFIDENT)) unsure = 'The document could not be read clearly.';
  }
  let leave_out: string[] = [];
  if (w.billed_to?.length) {
    if (ev.attachment_count === 0) return no;
    if (!ev.documents_read) return { match: 'needs_documents' };
    const ours = docs.filter((d) => billedTo(w.billed_to!, d) === 'yes');
    const unclear = docs.filter((d) => billedTo(w.billed_to!, d) === 'unsure');
    if (!ours.length && !unclear.length) return no;
    if (unclear.length) unsure = unclear[0].recipient ? `It is made out to “${unclear[0].recipient}”. Check that this is the right company.` : 'A document does not say which company it is made out to.';
    leave_out = ev.documents.filter((d) => d.file && billedTo(w.billed_to!, d) === 'no').map((d) => d.file!);
    docs = [...ours, ...unclear];
  }
  const extra = leave_out.length ? { leave_out } : {};
  if (w.country?.codes?.length) {
    if (ev.attachment_count > 0 && !ev.documents_read) return { match: 'needs_documents' };
    const country = docs.map(documentCountry).find((c): c is string => !!c) ?? countryCode(ev.sender_country);
    if (!country) return { match: 'unsure', reason: 'The sender’s country is not stated anywhere.', ...extra };
    const listed = w.country.codes.map(countryCode).includes(country);
    if ((w.country.mode === 'outside') === listed) return no;
  }
  return unsure ? { match: 'unsure', reason: unsure, ...extra } : { match: 'yes', ...extra };
}

export const MAIL_COPY_MAX_ADDRESSES = 10;

export function splitAddresses(v: string | null | undefined): string[] {
  return [...new Set((v ?? '').split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

export type MailRuleStep =
  | { do: 'forward'; to: string; note?: string }
  | { do: 'label'; label: string }
  | { do: 'file_document' }
  | { do: 'notify' };

export const MAIL_RULE_STEPS = ['forward', 'label', 'file_document', 'notify'] as const;

/** What one email costs when a rule acts on it: the base price of any automation run. */
export const MAIL_RULE_RUN_CREDITS = 20;

export interface FlowActionSpec { action_type: string; label: string; config: Record<string, unknown> }

export function stepsToFlowActions(steps: readonly MailRuleStep[]): FlowActionSpec[] {
  return steps.map((s): FlowActionSpec => {
    if (s.do === 'forward') {
      const to = splitAddresses(s.to).join(', ');
      return { action_type: 'forward_message', label: 'Send a Copy of the Email', config: { to, ...(s.note ? { note: s.note } : {}) } };
    }
    if (s.do === 'label') return { action_type: 'label_message', label: `Label: ${s.label}`, config: { label: s.label } };
    if (s.do === 'file_document') return { action_type: 'file_supplier_document', label: 'File the Supplier Document', config: {} };
    return {
      action_type: 'create_notification', label: 'Notify Me',
      config: {
        user_id: '{{trigger.data.user_id}}', title: '{{trigger.data.title}}', body: '{{trigger.data.body}}',
        action_url: '{{trigger.data.action_url}}', type: 'mail_rule',
      },
    };
  });
}

/** Null when the automation was changed in the builder into something this screen cannot show. */
export function flowActionsToSteps(graph: unknown): MailRuleStep[] | null {
  const nodes = ((graph as { nodes?: unknown[] } | null)?.nodes ?? []) as Array<{ type?: string; data?: { actionType?: string; config?: Record<string, unknown> } }>;
  const steps: MailRuleStep[] = [];
  for (const n of nodes) {
    if (n.type === 'triggerNode') continue;
    const c = n.data?.config ?? {};
    if (n.data?.actionType === 'forward_message') steps.push({ do: 'forward', to: String(c.to ?? ''), ...(c.note ? { note: String(c.note) } : {}) });
    else if (n.data?.actionType === 'label_message') steps.push({ do: 'label', label: String(c.label ?? '') });
    else if (n.data?.actionType === 'file_supplier_document') steps.push({ do: 'file_document' });
    else if (n.data?.actionType === 'create_notification') steps.push({ do: 'notify' });
    else return null;
  }
  return steps;
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function isFullAddress(v: string): boolean {
  return ADDRESS.test(v.trim());
}

export function mailRuleSpecProblem(rule: MailRuleSpec | null | undefined): string | null {
  const w = rule?.when ?? {};
  if (!rule?.sources?.length) return 'Pick a mailbox.';
  const narrowed = !!(w.delivered_to?.length || w.from?.length || w.kinds?.length || w.billed_to?.length || w.country?.codes?.length || w.keywords?.length || typeof w.has_attachment === 'boolean');
  return narrowed ? null : 'Say which emails the rule is for.';
}

/** The one thing still missing before the rule can be saved, or null. */
export function mailRuleProblem(rule: MailRuleSpec, steps: readonly MailRuleStep[]): string | null {
  const problem = mailRuleSpecProblem(rule);
  if (problem) return problem;
  if (!steps.length) return 'Say what the rule should do.';
  for (const s of steps) {
    if (s.do === 'forward') {
      const to = splitAddresses(s.to);
      const wrong = to.find((a) => !isFullAddress(a));
      if (!to.length) return 'Add the address the copy goes to.';
      if (wrong) return `“${wrong}” is not a full email address.`;
      if (to.length > MAIL_COPY_MAX_ADDRESSES) return `A copy can go to at most ${MAIL_COPY_MAX_ADDRESSES} addresses.`;
    }
    if (s.do === 'label' && !s.label.trim()) return 'Name the label.';
  }
  return null;
}

export interface RuleWords { kind: (k: string) => string; country: (code: string) => string; mailbox?: (source: string) => string }

const listed = (v: string[], word: 'or' | 'and') => (v.length > 1 ? `${v.slice(0, -1).join(', ')} ${word} ${v[v.length - 1]}` : v[0] ?? '');
const anyOf = (v: string[]) => listed(v, 'or');

const withArticle = (noun: string) => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;

export function ruleConditions(rule: MailRuleSpec, w: RuleWords): Array<{ key: keyof MailRuleWhen; text: string }> {
  const c = rule.when ?? {};
  const out: Array<{ key: keyof MailRuleWhen; text: string }> = [];
  if (c.delivered_to?.length) out.push({ key: 'delivered_to', text: `is delivered to ${anyOf(c.delivered_to)}` });
  if (c.from?.length) out.push({ key: 'from', text: `is from ${anyOf(c.from)}` });
  if (c.kinds?.length) out.push({ key: 'kinds', text: `brings ${anyOf(c.kinds.map((k) => withArticle(w.kind(k).toLowerCase())))}` });
  if (c.billed_to?.length) out.push({ key: 'billed_to', text: `is billed to ${anyOf(c.billed_to)}` });
  if (c.country?.codes?.length) out.push({ key: 'country', text: `${c.country.mode === 'outside' ? 'is from outside' : 'is from'} ${anyOf(c.country.codes.map(w.country))}` });
  if (c.keywords?.length) out.push({ key: 'keywords', text: `mentions ${anyOf(c.keywords.map((k) => `“${k}”`))}` });
  if (typeof c.has_attachment === 'boolean') out.push({ key: 'has_attachment', text: c.has_attachment ? 'has an attachment' : 'has no attachment' });
  return out;
}

export function ruleSteps(steps: readonly MailRuleStep[]): string[] {
  return steps.map((s) => (s.do === 'forward' ? `send a copy to ${listed(splitAddresses(s.to), 'and') || '…'}`
    : s.do === 'label' ? `add the label ${s.label || '…'}`
    : s.do === 'file_document' ? 'file it in Supplier Documents' : 'notify me'));
}
