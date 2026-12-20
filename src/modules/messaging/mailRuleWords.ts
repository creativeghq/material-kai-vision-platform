import { countryName } from '@/lib/vatCountries';
import type { MailRuleMailbox } from '@/services/mailRulesApi';
import { INBOX_DOCUMENT_KIND_LABELS, type InboxDocumentKind } from './inboxDocumentKinds';
import { ruleConditions, type MailRuleSpec, type RuleWords } from './mailRules';

export const MAIL_RULE_WORDS: RuleWords = {
  kind: (k) => INBOX_DOCUMENT_KIND_LABELS[k as InboxDocumentKind] ?? k,
  country: (c) => countryName(c) ?? c,
};

export function mailboxLabels(sources: readonly string[], mailboxes: readonly MailRuleMailbox[]): string[] {
  return sources.map((s) => mailboxes.find((m) => m.id === s)?.label ?? 'A mailbox you cannot see');
}

export function ruleInWords(rule: MailRuleSpec | undefined): string {
  const conditions = rule ? ruleConditions(rule, MAIL_RULE_WORDS).map((c) => c.text) : [];
  return conditions.length ? `An email arrives that ${conditions.join(' and ')}` : 'Any email arrives';
}
