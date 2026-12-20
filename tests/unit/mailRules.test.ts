import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  billedTo, documentCountry, flowActionsToSteps, mailRuleProblem, matchMailRule, ruleConditions, ruleSteps, splitAddresses, stepsToFlowActions,
  type MailRuleEvent, type MailRuleSpec, type MailRuleStep,
} from '@/modules/messaging/mailRules';
import { hasMailCard, mayHoldMailCard } from '@/modules/messaging/mailCards';
import { documentOrderLines, documentSplit, isCardDocument, orderTypeFor } from '@/pages/Inbox/documentPrefill';
import { flowInWords } from '@/components/Admin/FlowsManagement/utils/flowInWords';
import { flowTag, nodeDescription, triggerPaletteItems, actionPaletteItems } from '@/components/Admin/FlowsManagement/utils/paletteItems';
import { validateGraph } from '@/components/Admin/FlowsManagement/utils/validation';
import type { FlowGraphDefinition } from '@/services/flows/types';
import { stripComments } from '../helpers/stripComments';

const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8'));

const email = (over: Partial<MailRuleEvent> = {}): MailRuleEvent => ({
  source_key: 'inbox', to: ['billing@us.example'], from: 'sales@maker.example', subject: 'Invoice 2041', text: 'Please find attached',
  attachment_count: 1, documents_read: true, documents: [{ kind: 'invoice', confidence: 0.95, issuer_vat: 'IT01234567890' }], ...over,
});
const foreignInvoices: MailRuleSpec = { sources: ['inbox'], when: { kinds: ['invoice'], country: { mode: 'outside', codes: ['GR'] } } };
const copy: MailRuleStep = { do: 'forward', to: 'accountant@books.example' };

describe('which emails a rule is for', () => {
  it('an invoice from outside Greece matches; a Greek one does not', () => {
    expect(matchMailRule(foreignInvoices, email()).match).toBe('yes');
    expect(matchMailRule(foreignInvoices, email({ documents: [{ kind: 'invoice', issuer_vat: 'EL123456789' }] })).match).toBe('no');
    expect(matchMailRule(foreignInvoices, email({ documents: [{ kind: 'invoice', issuer_country: 'GR' }] })).match).toBe('no');
  });

  it('an unknown country asks a person instead of guessing', () => {
    expect(matchMailRule(foreignInvoices, email({ documents: [{ kind: 'invoice' }] })).match).toBe('unsure');
    expect(matchMailRule(foreignInvoices, email({ documents: [{ kind: 'invoice' }], sender_country: 'DE' })).match).toBe('yes');
  });

  it('asks for the attachments to be read before deciding, and never matches another document', () => {
    expect(matchMailRule(foreignInvoices, email({ documents_read: false, documents: [] })).match).toBe('needs_documents');
    expect(matchMailRule(foreignInvoices, email({ documents: [{ kind: 'quote', issuer_country: 'IT' }] })).match).toBe('no');
    expect(matchMailRule(foreignInvoices, email({ documents: [{ kind: 'invoice', confidence: 0.3, issuer_country: 'IT' }] })).match).toBe('unsure');
  });

  it('knows one company by every way its name is printed, and never takes another for it', () => {
    const ours = ['Nordic Tiles EE', 'Nordic Tiles SP', 'EL123456789'];
    for (const recipient of ['NORDIC TILES ΕΕ', 'Nordic Tiles Ε.Ε.', 'NORDIC TILES E. E.', 'NordicTiles S.P.', 'ΝΟRDIC ΤILΕS', 'Nordic-Tiles Ltd, Athens', 'Maria P., Nordic Tiles']) {
      expect(billedTo(ours, { recipient }), recipient).toBe('yes');
    }
    expect(billedTo(ours, { recipient: 'SOUTHERN LTD' })).toBe('no');
    expect(billedTo(ours, { recipient: 'Supernordic Tilestone' })).toBe('no');
    expect(billedTo(ours, { recipient: 'Nordic Tile EE' })).toBe('unsure');
    expect(billedTo(['Atlas Bank EE'], { recipient: 'ΑΤΛΑΣ ΜΠΑΝΚ Ε.Ε.' })).toBe('yes');
    expect(billedTo(ours, {})).toBe('unsure');
    expect(billedTo(ours, { recipient: 'Maria P.', recipient_vat: '123456789' })).toBe('yes');
    expect(billedTo(['Ltd'], { recipient: 'SOUTHERN LTD' })).toBe('no');
  });

  it('sends only the files of the named company, and asks when a document names nobody', () => {
    const rule: MailRuleSpec = { sources: ['inbox'], when: { kinds: ['invoice'], billed_to: ['Nordic Tiles EE'] } };
    const a = { kind: 'invoice', recipient: 'NORDIC TILES ΕΕ', file: 'a.pdf|1' };
    const b = { kind: 'invoice', recipient: 'SOUTHERN LTD', file: 'b.pdf|2' };
    expect(matchMailRule(rule, email({ documents: [b] })).match).toBe('no');
    expect(matchMailRule(rule, email({ documents: [a, b] }))).toEqual({ match: 'yes', leave_out: ['b.pdf|2'] });
    expect(matchMailRule(rule, email({ documents: [a, { ...b, kind: 'receipt' }] })).leave_out).toEqual(['b.pdf|2']);
    expect(matchMailRule(rule, email({ documents: [{ kind: 'invoice' }] })).match).toBe('unsure');
    expect(matchMailRule(rule, email({ documents: [], documents_read: false })).match).toBe('needs_documents');
    expect(read('supabase/functions/_shared/mail-actions.ts').match(/others\.has\(f\.key\)/g)).toHaveLength(2);
    expect(read('supabase/functions/flow-engine/index.ts')).toContain('event_data: eventData');
  });

  it('a rule works only on its own mailbox, and never on what its own recipient sends back', () => {
    expect(matchMailRule(foreignInvoices, email({ source_key: 'other' })).match).toBe('no');
    expect(matchMailRule(foreignInvoices, email({ from: copy.to }), [copy.to]).match).toBe('no');
  });

  it('one rule can work on several mailboxes', () => {
    const both = { ...foreignInvoices, sources: ['inbox', 'gmail-1'] };
    expect(matchMailRule(both, email()).match).toBe('yes');
    expect(matchMailRule(both, email({ source_key: 'gmail-1' })).match).toBe('yes');
    expect(matchMailRule(both, email({ source_key: 'gmail-2' })).match).toBe('no');
  });

  it('reads the Greek VAT prefix as Greece', () => {
    expect(documentCountry({ issuer_vat: 'EL123456789' })).toBe('GR');
    expect(documentCountry({ issuer_vat: '123456789' })).toBeNull();
  });
});

describe('what a rule does', () => {
  it('survives the trip through the automation it is stored as', () => {
    const steps: MailRuleStep[] = [copy, { do: 'label', label: 'Accounting' }, { do: 'file_document' }, { do: 'notify' }];
    const graph = { nodes: [{ type: 'triggerNode' }, ...stepsToFlowActions(steps).map((a) => ({ type: 'actionNode', data: { actionType: a.action_type, config: a.config } }))] };
    expect(flowActionsToSteps(graph)).toEqual(steps);
    expect(flowActionsToSteps({ nodes: [{ type: 'actionNode', data: { actionType: 'http_request' } }] })).toBeNull();
  });

  it('cannot be saved without a full address, a condition and a step', () => {
    expect(mailRuleProblem(foreignInvoices, [copy])).toBeNull();
    expect(mailRuleProblem(foreignInvoices, [{ do: 'forward', to: '' }])).toMatch(/address/);
    expect(mailRuleProblem({ sources: ['inbox'], when: {} }, [copy])).toMatch(/which emails/);
    expect(mailRuleProblem(foreignInvoices, [])).toMatch(/should do/);
  });

  it('a copy can go to several addresses separated by commas', () => {
    const many: MailRuleStep = { do: 'forward', to: 'a@books.example, B@books.example;a@books.example, ' };
    expect(splitAddresses(many.to)).toEqual(['a@books.example', 'b@books.example']);
    expect(mailRuleProblem(foreignInvoices, [many])).toBeNull();
    expect(stepsToFlowActions([many])[0].config.to).toBe('a@books.example, b@books.example');
    expect(ruleSteps([many])).toEqual(['send a copy to a@books.example and b@books.example']);
    expect(mailRuleProblem(foreignInvoices, [{ do: 'forward', to: 'a@books.example, bob' }])).toMatch(/bob/);
    expect(mailRuleProblem(foreignInvoices, [{ do: 'forward', to: Array.from({ length: 11 }, (_, i) => `a${i}@books.example`).join(',') }])).toMatch(/at most/);
    expect(read('supabase/functions/_shared/mail-rules.ts')).toMatch(/flatMap\(\(n\) => splitAddresses/);
  });

  it('reads back as a sentence', () => {
    const w = { kind: (k: string) => k, country: (c: string) => (c === 'GR' ? 'Greece' : c) };
    expect(ruleConditions(foreignInvoices, w).map((c) => c.text)).toEqual(['brings an invoice', 'is from outside Greece']);
    expect(ruleSteps([copy])).toEqual([`send a copy to ${copy.to}`]);
  });
});

describe('an automation says what it does', () => {
  const graph = (config: Record<string, unknown>) => ({
    nodes: [
      { id: 't', type: 'triggerNode', position: { x: 0, y: 0 }, data: { label: 'Email Arrived', category: 'trigger', triggerType: 'mail.arrived', config } },
      ...stepsToFlowActions([copy]).map((a, i) => ({ id: `a${i}`, type: 'actionNode', position: { x: 0, y: 0 }, data: { label: a.label, category: 'action', actionType: a.action_type, config: a.config } })),
    ],
    edges: [{ id: 'e', source: 't', target: 'a0' }], viewport: { x: 0, y: 0, zoom: 1 },
  }) as unknown as FlowGraphDefinition;

  it('names the emails, every mailbox and the recipient', () => {
    const rule = { ...foreignInvoices, sources: ['inbox', 'g1', 'gone'] };
    const said = flowInWords(graph({ rule }).nodes, [{ id: 'inbox', label: 'Platform Inbox', personal: false }, { id: 'g1', label: 'me@mail.example', personal: true }]);
    expect(said.when).toBe('An email arrives that brings an invoice and is from outside Greece');
    expect(said.where).toBe('Platform Inbox, me@mail.example, A mailbox you cannot see');
    expect(said.then).toEqual([`Send a copy to ${copy.to}`]);
  });

  it('cannot be saved from the builder while it would take every email', () => {
    expect(validateGraph(graph({})).valid).toBe(false);
    expect(validateGraph(graph({ rule: foreignInvoices })).errors).toEqual([]);
  });

  it('is tagged by its trigger, and no node falls back to an internal code', () => {
    expect(flowTag('mail.arrived')).toBe('Inbox Rule');
    expect(flowTag('inbox.message_received')).toBe('Inbox');
    for (const i of [...triggerPaletteItems, ...actionPaletteItems]) expect(nodeDescription(i.subType), i.subType).not.toBe(i.subType);
    for (const f of ['TriggerNode', 'ActionNode']) expect(read(`src/components/Admin/FlowsManagement/nodes/${f}.tsx`)).not.toMatch(/`(Trigger|Action): \$\{/);
  });
});

describe('a document becomes an order or an expense without inventing a figure', () => {
  it('splits net and VAT only when the document states enough', () => {
    expect(documentSplit({ status: 'ok', net: 100, vat: 24, total: 124 })).toEqual({ net: 100, vat: 24 });
    expect(documentSplit({ status: 'ok', net: 100, total: 124 })).toEqual({ net: 100, vat: 24 });
    expect(documentSplit({ status: 'ok', total: 124 })).toBeNull();
  });

  it('prices a line from its net amount, so a printed discount is kept', () => {
    const [l] = documentOrderLines({ status: 'ok', net: 90, vat: 21.6, lines: [{ description: 'Tile', quantity: 10, unit: 'm2', unit_price: 10, net_amount: 90 }] });
    expect(l).toMatchObject({ quantity: 10, unit_price: 9, unit_code: 'm2', vat_percent: 24 });
  });

  it('buys from a quote, sells from a purchase order, and shows a card only for a read document', () => {
    expect(orderTypeFor('quote')).toBe('purchase');
    expect(orderTypeFor('purchase_order')).toBe('sales');
    expect(isCardDocument({ status: 'ok', kind: 'quote' })).toBe(true);
    expect(isCardDocument({ status: 'ok', kind: 'photo' })).toBe(false);
    expect(isCardDocument({ status: 'failed', kind: 'invoice' })).toBe(false);
  });
});

describe('the card an email text becomes', () => {
  it('is only paid for when the text hints at one, and a failed read shows the email', () => {
    expect(mayHoldMailCard('Your parcel is out for delivery', '')).toBe(true);
    expect(mayHoldMailCard('Lunch on Friday?', 'See you there')).toBe(false);
    expect(hasMailCard({ status: 'failed', type: 'delivery', read_at: '' })).toBe(false);
    expect(hasMailCard({ status: 'ok', type: 'none', read_at: '' })).toBe(false);
  });
});

describe('a rule acts once, and only as far as its owner may', () => {
  const engine = read('supabase/functions/flow-engine/index.ts');
  const actions = read('supabase/functions/_shared/mail-actions.ts');
  it('the decision is a claim on the waiting row, taken before anything runs', () => {
    const decide = engine.slice(engine.indexOf('async function handleDecideMatch'), engine.indexOf('async function handleTriggerEvent'));
    expect(decide).toContain("userHasWorkspaceCapability(supabase, userId, m.workspace_id, 'workspace.manage')");
    expect(decide).toContain(".eq('status', 'awaiting')");
    expect(decide.indexOf(".eq('status', 'awaiting')")).toBeLessThan(decide.indexOf('runMailMatch('));
  });
  it('a browser cannot raise the arrival of an email, and a copy is marked so it cannot loop', () => {
    expect(engine).toMatch(/SERVER_ONLY_EVENTS[\s\S]{0,1500}'mail\.arrived'/);
    expect(actions).toContain('RULE_COPY_HEADER');
  });
});
