/** Owner / related-party capital on the bank feed (#671): never a customer payment, never an alert. */
import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';

const RECONCILE = strippedSource('supabase/functions/_shared/revolut/reconcile.ts');
const SETTINGS = strippedSource('src/modules/finance/tabs/SettingsTab.tsx');
const CARD = strippedSource('src/modules/finance/components/CapitalPartiesCard.tsx');
const FEED = strippedSource('src/modules/finance/tabs/BankFeedTab.tsx');

function fnBody(name: string): string {
  const start = RECONCILE.indexOf(`export async function ${name}`);
  expect(start, `${name} not found — was it renamed?`).toBeGreaterThan(-1);
  const rest = RECONCILE.slice(start + 1);
  const next = rest.indexOf('\nexport ');
  return next === -1 ? rest : rest.slice(0, next);
}

/** The loop body's capital branch, and everything the loop does after it. */
function loopFrom(body: string): { branch: string; before: string } {
  const loop = body.indexOf('for (const tx of');
  expect(loop, 'per-line loop not found').toBeGreaterThan(-1);
  const at = body.indexOf('capital.has(String(tx.id))', loop);
  expect(at, 'the loop must ask the capital set').toBeGreaterThan(-1);
  return { branch: body.slice(at, body.indexOf('continue;', at) + 'continue;'.length), before: body.slice(loop, at) };
}

describe.each([
  ['incoming', 'reconcileWorkspaceRevolut'],
  ['outgoing', 'reconcileOutgoingRevolut'],
])('%s reconciler', (_dir, name) => {
  const body = fnBody(name);

  it('loads the configured capital parties from SQL before the loop, and stops the pass if it cannot', () => {
    const load = body.indexOf('loadCapitalLines(');
    expect(load).toBeGreaterThan(-1);
    expect(load).toBeLessThan(body.indexOf('for (const tx of'));
    expect(body.slice(load, load + 300)).toMatch(/catch \(err\)[\s\S]*?return (out|result);/);
  });

  it('a capital line is the FIRST thing the loop decides, and it ends there', () => {
    const { branch, before } = loopFrom(body);
    expect(before, 'nothing may run on the line before the capital check').not.toMatch(/notifyUnmatched|settleTransaction|findAlreadyRecordedPayment|payments'\)\.insert/);
    expect(branch).toMatch(/stampCapital\(service, tx\)/);
    expect(branch, 'a capital line must never be matched or alerted').not.toMatch(/notifyUnmatched|settleTransaction|payment_allocations/);
    expect(branch.trim().endsWith('continue;')).toBe(true);
  });
});

describe('the capital stamp', () => {
  it('takes the line off the review queue as owner_capital, writing no money', () => {
    const start = RECONCILE.indexOf('async function stampCapital');
    const fn = RECONCILE.slice(start, RECONCILE.indexOf('\n}\n', start));
    expect(fn).toMatch(/match_status: 'ignored', match_method: 'owner_capital'/);
    expect(fn).not.toMatch(/matched_invoice_id|reconciled_payment_id|payments|payment_allocations/);
  });

  it('the matcher reads the SQL derivation, not its own copy of the rules', () => {
    expect(RECONCILE).toMatch(/rpc\('bank_lines_capital_party'/);
    expect(RECONCILE).not.toMatch(/from\('finance_bank_capital_parties'\)/);
  });
});

describe('the owner sets it, and the feed says so', () => {
  it('Finance → Settings → Bank Accounts carries the capital-party card', () => {
    expect(SETTINGS).toMatch(/<CapitalPartiesCard workspaceId=\{workspaceId\} \/>/);
    expect(CARD).toMatch(/from\('finance_bank_capital_parties'\)/);
  });

  it('the bank feed tags an owner_capital line as Capital', () => {
    expect(FEED).toMatch(/owner_capital/);
    expect(FEED).toMatch(/>Capital</);
  });
});
