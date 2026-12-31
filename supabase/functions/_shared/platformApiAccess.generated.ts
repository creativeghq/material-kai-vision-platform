// GENERATED MIRROR of src/config/platformApiAccess.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

// The agent carries the USER'S JWT, so authorization is not decided here — each edge function
// declares its own auth and validates its own body (invariant 5). This decides the much smaller
// question of which calls a model should not make unattended.

/** An endpoint an agent must never call, whatever the caller's rights. */
export interface BlockedEndpoint {
  name: string;
  /** Why. Shown to the model so it can say something useful instead of retrying. */
  reason: string;
  readsOpen?: boolean;
}

/** NEVER callable — recursion, a bulk job over live data, or a queue a human is meant to work. */
export const PLATFORM_API_BLOCKED: readonly BlockedEndpoint[] = [
  { name: 'agent-chat', reason: 'This is the agent runtime itself — calling it would recurse without bound.' },
  { name: 'agent-eval', reason: 'Spends a real agent turn per case. The eval harness is run by the operator.' },
  { name: 'reset-platform', reason: 'Wipes workspace data — there is no undo.' },
  { name: 'platform-secrets-admin', reason: 'Reads and writes platform credentials.' },
  { name: 'website-quality-admin', reason: 'Approving puts changes live on the public website. A person looks at them first in Admin → Website Quality.' },
  {
    name: 'data-integrity-runner',
    reason: 'Runs the integrity sweep, including heals. A heal that moves goods, money or documents '
      + 'is not something an agent triggers on its own.',
  },
  {
    name: 'finance-inbound-sync',
    reason: 'Can auto-approve pending warehouse items straight into stock. That queue holds real '
      + 'un-actioned deliveries and is worked by a person.',
  },
  { name: 'background-agent-runner', reason: 'Spawns background agent runs; scheduled by the operator.' },
  {
    name: 'finance-categorize-expenses',
    reason: 'Re-files hundreds of received documents in one call. The whole design is that a person '
      + 'reviews each proposal in Finance → Spend; an agent call is that review skipped.',
  },
  { name: 'xml-import-orchestrator', reason: 'Bulk supplier import — creates and updates products at scale.' },
  { name: 'embedding-drain', reason: 'Bulk embedding backfill over the whole knowledge base or every company in the CRM.' },
  {
    name: 'supplier-einvoice-details',
    reason: 'Bulk read of suppliers\' e-invoice provider sites that fills CRM fields; the providers rate-limit '
      + 'by IP. Run from a supplier\'s Bank Accounts card.',
  },
  { name: 'trigger-factory-enrichment', reason: 'Bulk enrichment across the whole product catalogue.' },
  { name: 'taric-reference-sync', reason: 'Bulk sync of the whole TARIC customs reference set.' },
  { name: 'revolut-sync', reason: 'Bulk bank-feed sync; the reconciliation it feeds is per-leg and manual.' },
  { name: 'check-material-alerts', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'page-watches', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'finance-digest-aggregate', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'seo-rank-tracker', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'seo-domain-tracker', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'seo-content-freshness', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'seo-reports', reason: 'A scheduled job body — it runs on its own timetable.' },
  { name: 'notification-dispatcher', reason: 'Fans out notifications to people. Emit a flow event instead.' },
  {
    name: 'parse-supplier-cost-list',
    reason: 'Writes purchase cost onto every product a supplier price list matches, in one call. '
      + 'Cost is a money fact a person checks line by line in the import screen.',
  },
  {
    name: 'bank-statement-import',
    reason: 'Loads a whole bank statement into the ledger the reconciliation is worked from. '
      + 'Importing it twice, or the wrong file, is undone by hand; run it from Finance → Banking.',
  },
  {
    name: 'mivaa-gateway',
    // A PROXY over ~100 actions, so one verdict here describes none of them.
    reason: 'A proxy over another backend whose individual actions this gate cannot see. The '
      + 'document and material capabilities it fronts have dedicated tools already.',
  },
];

/**
 * Approved by the user first (invariant 9). The test is MOVES MONEY / FILES with an authority /
 * REACHES a third party — never "is it expensive", which would re-impose the limit this removed.
 */
export const PLATFORM_API_CONFIRM: readonly BlockedEndpoint[] = [
  // Filed with ΑΑΔΕ — a transmitted document carries a legal number and cannot be withdrawn.
  { name: 'finance-issue-invoice', reason: 'Issues and transmits a fiscal document to ΑΑΔΕ.' },
  { name: 'finance-mydata-book', reason: 'Signs in to ΑΑΔΕ with your credentials and re-reads your myDATA book. Read-only; nothing is filed.' },
  { name: 'finance-peppol', reason: 'Sends an invoice or a credit note to the customer through Peppol. It cannot be called back.' },
  { name: 'finance-mydata-send', reason: 'Transmits an expense document to ΑΑΔΕ. A MARK cannot be withdrawn.' },
  { name: 'finance-mydata-delivery', reason: 'Files a movement lifecycle leg with ΑΑΔΕ. A MARK cannot be withdrawn.' },
  { name: 'novus-onboarding', reason: 'Signs a provider contract and files a Δήλωση Παρόχου with ΑΑΔΕ.' },
  // Money.
  { name: 'finance-send-payment', reason: 'Instructs a real transfer out of the bank account.' },
  { name: 'finance-pay-invoice', reason: 'Opens a payment session against an invoice.' },
  { name: 'stripe-api', reason: 'Moves real money through the Stripe account, and changes the workspace payment account.' },
  { name: 'revolut-api', reason: 'Acts directly on the business bank account.' },
  { name: 'google-ads-api', reason: 'Changes the live Google Ads account, where an enabled campaign spends the advertiser\'s money. Use the Google Ads tools.' },
  { name: 'social-ads-api', reason: 'Changes the live Facebook, Instagram and TikTok ad accounts, where a started campaign spends the advertiser\'s money. Use the ads tools.' },
  { name: 'stock-api', reason: 'Approves pending intake into stock and moves quantities — the intake queue is worked by a person (rule 6).' },
  {
    name: 'real-estate-api',
    reason: 'A dispatcher over 100+ real-estate actions, among them emailing owners and buyers, publishing '
      + 'listings to the public and to portals, issuing and settling invoices, and rotating feed tokens. '
      + 'Use the real-estate tools for anything routine.',
  },
  {
    name: 'revolut-merchant-webhooks',
    reason: 'Registers the payment webhook with the workspace\'s own Revolut key and replaces its stored signing secret.',
  },
  {
    name: 'store-api',
    reason: 'Pulls and creates orders in bulk from the merchant\'s own store, accepts or rejects a real Skroutz order '
      + 'on a clock, and writes a customer-visible document link into the store.',
  },
  // Reaches a customer or the public.
  { name: 'finance-send-invoice-email', reason: 'Sends an email to the customer named on the invoice.' },
  { name: 'finance-send-document-email', reason: 'Sends a credit note or delivery note by email to its party.' },
  { name: 'finance-send-statement', reason: 'Emails a customer their account statement.' },
  { name: 'send-quote-email', reason: 'Emails the quote out to its recipient.' },
  { name: 'catalog-send-to-customers', reason: 'Sends a catalog to a list of CRM recipients.' },
  { name: 'email-api', reason: 'Sends email out under the workspace name.' },
  { name: 'messaging-api', reason: 'Sends a message that reaches a customer directly.' },
  { name: 'inbox-api', reason: 'Can reply to a customer conversation.' },
  { name: 'zernio-api', reason: 'Publishes to a connected channel the public can see.' },
  { name: 'pinterest-api', reason: 'Publishes to a public profile where anyone can see it.' },
  { name: 'seo-publish', reason: 'Publishes an article on the workspace website, where the public reads it.' },
  { name: 'workspace-webhooks-api', reason: 'Delivers workspace data to an external endpoint.' },
  { name: 'trade-portal', reason: 'Acts on the portal a supplier sees on their side.' },
  { name: 'tender-bid-portal', reason: 'Acts on a tender counterparty portal.' },
  { name: 'contracts-api', reason: 'Can send a contract out for signature.' },
  // Filed with ΕΡΓΑΝΗ, and changes an employment record.
  { name: 'hr-api', reason: 'Can file with ΕΡΓΑΝΗ and change employment records.', readsOpen: true },
  // Privilege.
  { name: 'role-upgrade-requests', reason: 'Changes what an account is permitted to do.' },
  // Runs the automations notification-dispatcher is blocked for: gate the message, not only
  // the messenger.
  { name: 'flow-engine', reason: 'Runs a workspace automation, which can email or message people.' },
];

export interface ConfirmedActions {
  name: string;
  actions: readonly string[];
  reason: string;
}

export const PLATFORM_API_CONFIRM_ACTIONS: readonly ConfirmedActions[] = [
  { name: 'customer-assets-api', actions: ['program.save', 'program.delete', 'certificate.issue'], reason: 'Changes what a warranty promises, or issues a signed promise to a customer.' },
  { name: 'finance-customer-documents', actions: ['report_problem', 'report_photo'], reason: 'Opens a warranty claim with the business you bought from, and notifies its team.' },
  { name: 'flight-search', actions: ['credentials'], reason: 'Replaces or disconnects the workspace\'s own Bright Data key.' },
  {
    name: 'gsc-api',
    actions: ['disconnect', 'set_property', 'ga_set_property'],
    reason: 'Disconnects Google Search Console / Analytics from the website, or changes which property it reads.',
  },
];

export const PLATFORM_API_CONFIRM_WRITES: readonly BlockedEndpoint[] = [
  { name: 'crm-api', reason: 'Adds, changes or deletes a CRM record, or starts a subscription or credit purchase.' },
];

const BLOCKED = new Set(PLATFORM_API_BLOCKED.map((e) => e.name));
const CONFIRM = new Set(PLATFORM_API_CONFIRM.map((e) => e.name));

export type PlatformApiAccess =
  | { access: 'blocked'; reason: string }
  | { access: 'confirm'; reason: string }
  | { access: 'open' };

/** How may the agent call this endpoint with this body? Unlisted means open — the deny list is the exception. */
export function platformApiAccess(name: string, body?: unknown, method?: string): PlatformApiAccess {
  const blocked = PLATFORM_API_BLOCKED.find((e) => e.name === name);
  if (blocked) return { access: 'blocked', reason: blocked.reason };
  const writes = PLATFORM_API_CONFIRM_WRITES.find((e) => e.name === name);
  if (writes && String(method || 'POST').toUpperCase() !== 'GET') return { access: 'confirm', reason: writes.reason };
  const action = body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>).action : undefined;
  const confirm = PLATFORM_API_CONFIRM.find((e) => e.name === name);
  if (confirm && !(confirm.readsOpen && typeof action === 'string' && /^(list|get)-/.test(action))) {
    return { access: 'confirm', reason: confirm.reason };
  }
  const scoped = PLATFORM_API_CONFIRM_ACTIONS.find((e) => e.name === name && typeof action === 'string' && e.actions.includes(action));
  if (scoped) return { access: 'confirm', reason: scoped.reason };
  return { access: 'open' };
}

/** Every endpoint named here, for the guard test that checks each one still exists. */
export function classifiedEndpointNames(): string[] {
  return [...new Set([...BLOCKED, ...CONFIRM, ...PLATFORM_API_CONFIRM_WRITES.map((e) => e.name), ...PLATFORM_API_CONFIRM_ACTIONS.map((e) => e.name)])].sort();
}

export function autoApprovable(action: { tool: string; input?: Record<string, unknown> | null; danger?: boolean }): boolean {
  if (action.danger) return false;
  if (action.tool !== 'call_platform_api') return true;
  const input = action.input ?? {};
  return platformApiAccess(String(input.endpoint ?? ''), input.body, input.method as string | undefined).access === 'open';
}
