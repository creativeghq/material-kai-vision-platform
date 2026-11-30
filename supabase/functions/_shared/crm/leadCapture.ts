export interface InquirySource {
  flow_id: string;
  name: string;
  created_by: string | null;
  workspace_id: string;
  channel: 'email' | 'whatsapp';
  match_field: 'subject' | 'body';
  match_mode: 'starts_with' | 'contains';
  pattern: string;
  mail_account_id: string | null;
  trigger_config: Record<string, unknown>;
}

export interface CapturedLeadFields {
  name: string | null;
  email: string | null;
  phone: string | null;
  title: string | null;
  request: string | null;
  /** Answers aimed at lead custom fields, keyed by field key or question label; the server keeps customer-fillable ones only. */
  custom_fields?: Record<string, unknown>;
}

const fold = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('el');

export function sourceMatches(rule: Pick<InquirySource, 'match_field' | 'match_mode' | 'pattern'>, msg: { subject?: string | null; body?: string | null }): boolean {
  const hay = fold(String((rule.match_field === 'subject' ? msg.subject : msg.body) ?? ''));
  const needle = fold(rule.pattern);
  if (!needle || !hay) return false;
  return rule.match_mode === 'starts_with' ? hay.startsWith(needle) : hay.includes(needle);
}

export function firstMatchingSource<R extends InquirySource>(rules: R[], msg: { subject?: string | null; body?: string | null }): R | null {
  return rules.find((r) => sourceMatches(r, msg)) ?? null;
}

export function normalizePhone(raw: string | null | undefined): string | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  const digits = v.replace(/\D/g, '');
  if (!digits) return null;
  if (v.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.length === 10 && /^(69|2)/.test(digits)) return `+30${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return v;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

export function htmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/div|\/h\d|\/li|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e: string) => ENTITIES[e] ?? '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const FORM_LABELS = ['Name', 'Email', 'Phone', 'Subject', 'Message'] as const;
type FormLabel = typeof FORM_LABELS[number];

export function parseContactFormText(text: string): Partial<Record<FormLabel, string>> | null {
  const clean = text.replace(/\*/g, '').replace(/\r/g, '');
  const out: Partial<Record<FormLabel, string>> = {};
  const re = new RegExp(`^\\s*(${FORM_LABELS.join('|')}):[ \\t]*`, 'gm');
  const hits = [...clean.matchAll(re)];
  for (let i = 0; i < hits.length; i++) {
    const label = hits[i][1] as FormLabel;
    if (out[label] !== undefined) continue;
    const start = (hits[i].index ?? 0) + hits[i][0].length;
    const end = label === 'Message' ? clean.length : (hits[i + 1]?.index ?? clean.length);
    const value = clean.slice(start, end).replace(/\s*\n\s*/g, label === 'Message' ? '\n' : ' ').trim();
    if (value) out[label] = value;
  }
  return out.Name || out.Email || out.Phone ? out : null;
}

/** `Label: value` lines beyond the five standard ones; the server matches them to lead fields by label. */
export function extraFormAnswers(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const standard = new Set<string>(FORM_LABELS);
  for (const m of text.replace(/\*/g, '').matchAll(/^[ \t]*([^:\n]{1,60}?):[ \t]*(\S[^\n]*)$/gm)) {
    const label = m[1].trim();
    if (!standard.has(label) && !(label in out)) out[label] = m[2].trim();
  }
  return out;
}

export function leadFromEmail(input: {
  subject: string; html: string | null; text: string | null; fromName: string | null; fromAddress: string | null; rulePattern: string;
}): CapturedLeadFields {
  const body = input.html ? htmlToText(input.html) : (input.text ?? '');
  const form = parseContactFormText(body);
  const subjectTail = input.subject.replace(new RegExp(`^\\s*${escapeRegExp(input.rulePattern)}\\s*[—–:-]*\\s*`, 'i'), '').trim();
  if (form) {
    return {
      name: form.Name ?? null,
      email: form.Email?.toLowerCase() ?? null,
      phone: normalizePhone(form.Phone),
      title: form.Subject ?? (subjectTail || input.subject),
      request: form.Message ?? null,
      custom_fields: extraFormAnswers(body),
    };
  }
  return {
    name: input.fromName ?? input.fromAddress,
    email: input.fromAddress,
    phone: null,
    title: subjectTail || input.subject,
    request: body.slice(0, 4000) || null,
  };
}

export function parseWhatsAppPageCard(text: string): { pageTitle: string | null; url: string | null } {
  const title = /«([^»]+)»/.exec(text)?.[1]?.trim() ?? null;
  const url = /(https?:\/\/[^\s]+)/.exec(text)?.[1] ?? null;
  return { pageTitle: title, url };
}

/** What a WhatsApp form question saves to on the lead: a lead column or `cf:<field_key>`. */
export interface MappedFormField { key: string; maps_to?: string | null }

/** A submitted WhatsApp form, mapped question by question onto the lead. Unmapped answers stay in the request text. */
export function leadFromWhatsAppForm(input: {
  text: string; profileName: string | null; phone: string | null; fields: MappedFormField[]; answers: Record<string, unknown>;
}): CapturedLeadFields {
  const base = leadFromWhatsApp(input);
  const custom: Record<string, unknown> = {};
  const answer = (k: string) => { const v = input.answers[k]; return v == null || v === '' ? null : v; };
  for (const f of input.fields) {
    const v = answer(f.key);
    if (v == null || !f.maps_to) continue;
    if (f.maps_to.startsWith('cf:')) { custom[f.maps_to.slice(3)] = v; continue; }
    const s = Array.isArray(v) ? v.join(', ') : String(v);
    if (f.maps_to === 'name') base.name = s;
    else if (f.maps_to === 'email') base.email = s.toLowerCase();
    else if (f.maps_to === 'phone') base.phone = normalizePhone(s) ?? base.phone;
    else if (f.maps_to === 'title') base.title = s;
  }
  return { ...base, custom_fields: custom };
}

export function leadFromWhatsApp(input: { text: string; profileName: string | null; phone: string | null }): CapturedLeadFields {
  const card = parseWhatsAppPageCard(input.text);
  return {
    name: input.profileName?.trim() || null,
    email: null,
    phone: normalizePhone(input.phone),
    title: card.pageTitle,
    request: input.text.trim().slice(0, 4000) || null,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
