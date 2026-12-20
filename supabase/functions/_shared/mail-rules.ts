/** An email has arrived: find the rules it could match, read its documents only if one needs them, and raise `mail.arrived`. */
import { emitFlowEvent } from './flow-events.ts';
import { matchMailRule, splitAddresses, type MailRuleDocument, type MailRuleEvent, type MailRuleSpec } from './mailRules.generated.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

/** Stamped on every copy a rule sends, so two rules cannot post one email back and forth. */
export const RULE_COPY_HEADER = 'X-MaterialsHub-Rule';

/** A flow with no rule of its own takes every email that reaches the workspace's addresses. */
export const ANY_INBOX_EMAIL: MailRuleSpec = { sources: ['inbox'], when: {} };

export const mailFileKey = (a: { name?: unknown; size?: unknown }) => `${a.name ?? 'attachment'}|${a.size ?? ''}`;

export interface MailRuleFlow {
  id: string; workspace_id: string; private_to: string | null; created_by: string | null; rule: MailRuleSpec; forwards_to: string[];
}

interface FlowRow {
  id: string; workspace_id: string; private_to: string | null; created_by: string | null;
  trigger_config: { rule?: MailRuleSpec } | null;
  graph_definition: { nodes?: Array<{ data?: { actionType?: string; config?: Record<string, unknown> } }> } | null;
}

export function ruleOf(cfg: { rule?: MailRuleSpec } | null | undefined): MailRuleSpec {
  return cfg?.rule?.sources ? cfg.rule : ANY_INBOX_EMAIL;
}

export function forwardsOf(graph: FlowRow['graph_definition']): string[] {
  return (graph?.nodes ?? []).filter((n) => n.data?.actionType === 'forward_message').flatMap((n) => splitAddresses(String(n.data?.config?.to ?? '')));
}

export async function activeMailRules(db: Db, workspaceId?: string): Promise<MailRuleFlow[]> {
  let q = db.from('flows').select('id, workspace_id, private_to, created_by, trigger_config, graph_definition')
    .eq('trigger_type', 'mail.arrived').eq('status', 'active').eq('is_global', false).not('workspace_id', 'is', null);
  if (workspaceId) q = q.eq('workspace_id', workspaceId);
  const { data, error } = await q;
  if (error) throw new Error(`email rules could not be read: ${error.message}`);
  return ((data ?? []) as FlowRow[]).map((f) => ({
    id: f.id, workspace_id: f.workspace_id, private_to: f.private_to, created_by: f.created_by,
    rule: ruleOf(f.trigger_config), forwards_to: forwardsOf(f.graph_definition),
  }));
}

/** A person's own mailbox is read only for the rules that same person keeps private. */
export function rulesForSource(rules: MailRuleFlow[], source: { key: string; workspaceId: string; privateTo: string | null }): MailRuleFlow[] {
  return rules.filter((r) => r.workspace_id === source.workspaceId && r.rule.sources.includes(source.key)
    && (!source.privateTo || r.private_to === source.privateTo));
}

async function senderCountry(db: Db, workspaceId: string, from: string | null): Promise<string | null> {
  if (!from) return null;
  const pattern = from.replace(/[%_\\]/g, '\\$&');
  const { data: co } = await db.from('crm_companies').select('country_code').eq('workspace_id', workspaceId)
    .ilike('email', pattern).not('country_code', 'is', null).limit(1).maybeSingle();
  if (co?.country_code) return String(co.country_code);
  const { data: ct } = await db.from('crm_contacts').select('country_code').eq('workspace_id', workspaceId)
    .ilike('email', pattern).not('country_code', 'is', null).limit(1).maybeSingle();
  return ct?.country_code ? String(ct.country_code) : null;
}

export interface ArrivedMail {
  source: 'inbox' | 'gmail';
  source_key: string;
  workspaceId: string;
  /** The mailbox's owner when the mailbox is theirs alone. */
  privateTo: string | null;
  notifyUserId: string | null;
  messageKey: string;
  from: string | null;
  fromName: string | null;
  to: string[];
  subject: string;
  text: string;
  attachmentCount: number;
  /** Where the actions find the message again. */
  ref: { message_id?: string; thread_id?: string; account_id?: string; gmail_message_id?: string; gmail_thread_id?: string };
  actionUrl: string;
  documents: MailRuleDocument[] | null;
  readDocuments?: () => Promise<MailRuleDocument[]>;
}

export async function runMailRules(db: Db, rules: MailRuleFlow[], mail: ArrivedMail): Promise<boolean> {
  const mine = rulesForSource(rules, { key: mail.source_key, workspaceId: mail.workspaceId, privateTo: mail.privateTo });
  if (!mine.length) return false;
  const ev: MailRuleEvent = {
    source_key: mail.source_key, to: mail.to, from: mail.from, subject: mail.subject, text: mail.text.slice(0, 20_000),
    attachment_count: mail.attachmentCount, documents_read: mail.documents !== null || mail.attachmentCount === 0, documents: mail.documents ?? [],
    sender_country: mine.some((r) => r.rule.when?.country?.codes?.length) ? await senderCountry(db, mail.workspaceId, mail.from) : null,
  };
  const verdicts = () => mine.map((r) => ({ flow_id: r.id, ...matchMailRule(r.rule, ev, r.forwards_to) }));
  let seen = verdicts();
  if (seen.some((v) => v.match === 'needs_documents') && mail.readDocuments) {
    ev.documents = await mail.readDocuments();
    ev.documents_read = true;
    seen = verdicts();
  }
  const matches = seen.filter((v) => v.match === 'yes' || v.match === 'unsure');
  if (!matches.length) return false;

  const who = mail.fromName || mail.from || 'someone';
  const doc = ev.documents.find((d) => d.kind) ?? null;
  await emitFlowEvent('mail.arrived', {
    type: 'mail.arrived',
    workspace_id: mail.workspaceId,
    user_id: mail.notifyUserId,
    private_to: mail.privateTo,
    source: mail.source,
    message_key: mail.messageKey,
    ...mail.ref,
    from_address: mail.from,
    from_name: mail.fromName,
    subject: mail.subject,
    snippet: ev.text.replace(/\s+/g, ' ').slice(0, 300),
    document_kind: doc?.kind ?? null,
    document_number: doc?.document_number ?? null,
    document_issuer: doc?.issuer ?? null,
    document_total: doc?.total ?? null,
    document_currency: doc?.currency ?? null,
    rule_matches: matches,
    title: `${who}: ${mail.subject || '(no subject)'}`,
    body: ev.text.replace(/\s+/g, ' ').slice(0, 200),
    action_url: mail.actionUrl,
  });
  return true;
}
