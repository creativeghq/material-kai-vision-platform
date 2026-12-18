/**
 * Guard: a provider payment settles only a document of the workspace that minted the charge, in
 * the currency it was charged in.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';

const FUNCS = join(__dirname, '..', '..', 'supabase', 'functions');
const read = (rel: string) => stripComments(readFileSync(join(FUNCS, rel), 'utf8'));

describe('stripe-webhooks', () => {
  const hook = read('stripe-webhooks/index.ts');

  it('refuses settlement metadata on a connected-account charge', () => {
    const at = hook.indexOf("case 'payment_intent.succeeded':");
    const call = hook.indexOf('await handlePaymentSucceeded', at);
    expect(hook.slice(at, call), 'a tenant-created charge can name another tenant\'s invoice again')
      .toMatch(/event\.account && \['invoice_payment', 'statement_payment'\]/);
  });

  it('passes the workspace the charge was minted for', () => {
    expect(hook).toMatch(/expectedWorkspaceId: paymentIntent\.metadata\?\.workspace_id/);
  });
});

describe('record-payment', () => {
  const rp = read('_shared/payments/record-payment.ts');

  it('refuses an invoice outside the charging workspace before any write', () => {
    const guard = rp.indexOf('src.expectedWorkspaceId !== inv.workspace_id');
    const insert = rp.indexOf(".from('payments')\n    .insert(");
    expect(guard, 'the workspace binding is gone').toBeGreaterThan(-1);
    expect(guard, 'the workspace binding runs after the payment insert').toBeLessThan(insert);
  });

  it('never allocates across currencies', () => {
    expect(rp, 'a payment in one currency can settle a document in another').toMatch(/const due = sameCurrency \?/);
    expect(rp, 'the statement allocation no longer filters open invoices by currency')
      .toMatch(/\.eq\('workspace_id', party\.workspaceId\)\s*\.eq\('currency', currency\)/);
  });
});
