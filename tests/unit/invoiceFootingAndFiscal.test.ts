/**
 * The document adds up, the transmission failure is reported, and an internal transfer cannot
 * settle a customer invoice (#351 B2 / B1 / D1).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';
import { round2 } from '../../src/utils/decimal';
import { vatOfRaw, vatOf, lineVat, extractNet } from '../../src/modules/finance/lib/vatMath';
import { invoiceFormSource } from '../helpers/invoiceFormSource';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => stripComments(readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'));

const dialog = invoiceFormSource(read);
const renderData = read('src/modules/finance/invoice-templates/renderData.ts');
const revolutApi = read('supabase/functions/revolut-api/index.ts');
const bankFeed = read('src/modules/finance/tabs/BankFeedTab.tsx');

/**
 * The SHIPPED primitives, imported — not re-implemented (`tests/unit/moneyPrimitives.test.ts`
 * forbids a local copy of cent rounding, and it is right to: a test that rounds differently from
 * the code proves nothing about the code). Both modules are dependency-free by design.
 */

describe('#351 B2 — the printed analysis foots to the header', () => {
  it('the header is the sum of the per-line ROUNDED VAT', () => {
    const lines = [10.10, 10.10, 10.10];
    const pct = 24;
    const analysis = round2(lines.reduce((a, n) => a + round2(vatOfRaw(round2(n), pct)), 0));
    const header = round2(lines.reduce((a, n) => a + round2(vatOfRaw(round2(n), pct)), 0));
    expect(analysis).toBe(7.26);
    expect(header).toBe(analysis);
  });

  it('the OLD rule really did differ — this is not a hypothetical cent', () => {
    const lines = [10.10, 10.10, 10.10];
    const pct = 24;
    const oldHeader = round2(lines.reduce((a, n) => a + vatOfRaw(round2(n), pct), 0));
    const analysis = round2(lines.reduce((a, n) => a + round2(vatOfRaw(round2(n), pct)), 0));
    expect(oldHeader).toBe(7.27);
    expect(oldHeader).not.toBe(analysis);
  });

  it('a cash discount scales the LINES, so the net still foots', () => {
    const lines = [10.10, 10.10, 10.10];
    const factor = 0.97;
    const scaled = lines.map((n) => round2(round2(n) * factor));
    expect(scaled).toEqual([9.8, 9.8, 9.8]);
    expect(round2(scaled.reduce((a, b) => a + b, 0))).toBe(29.4);
  });

  it('the dialog rounds VAT per line and stores it', () => {
    expect(dialog).toMatch(/net \+= lineNet; vat \+= lineVatOf\(l, pct\);/);
    expect(dialog).toMatch(/vat_amount: round2\(lineVatOf\(l, pct\) \* cashFactorForLines\)/);
    expect(dialog).toMatch(/lineVat\(round2\(lineNetOf\(l\)\), pricesIncludeVat \? lineAmountOf\(l\) : null, pct, pricesIncludeVat\)/);
  });

  it('a VAT-inclusive line carries gross − net, so 100 gross stays 100 (twin of SQL quote_line_vat)', () => {
    const net = round2(extractNet(100, 24));
    expect(net).toBe(80.65);
    expect(round2(net + vatOf(net, 24))).toBe(100.01);
    expect(lineVat(net, 100, 24, true)).toBe(19.35);
    expect(round2(net + lineVat(net, 100, 24, true))).toBe(100);
    expect(lineVat(80.65, null, 24, false)).toBe(vatOf(80.65, 24));
    expect(dialog, 'the header rounds the raw sum once again')
      .not.toMatch(/vat \+= vatOfRaw\(lineNet, pct\);/);
  });

  it('the stored lines carry the cash factor the header applies', () => {
    expect(dialog).toMatch(/const cashFactorForLines = paidUpfront \? \(1 - cashPct \/ 100\) : 1;/);
    expect(dialog).toMatch(/net_value: round2\(round2\(net\) \* cashFactorForLines\)/);
    expect(dialog, 'the header scales the accumulated total again').not.toMatch(/net = net \* cashFactor;/);
  });

  it('the renderer prefers the stored figure, which is why storing it settles this', () => {
    expect(renderData).toMatch(/it\.vat_amount != null \? Number\(it\.vat_amount\) : vatOf\(net, pct\)/);
  });
});

describe('#351 B1 — a myDATA failure is reported whatever code it carries', () => {
  it('every ok:false is surfaced, not only insufficient_credits', () => {
    // `finance-issue-invoice`'s catch builds `{ ok: false, error }` with NO code, inside a 200 —
    // so a connector outage, a signature failure or a Novus timeout fell through to "Invoice
    // created" and an untransmitted legal document.
    expect(dialog).toMatch(/fr\.ok === false && fr\.code !== 'insufficient_credits'/);
    expect(dialog).toMatch(/Invoice issued — NOT sent to myDATA/);
  });

  it('the credits case keeps its own top-up action', () => {
    // Two different remedies: top up, or resolve the outage and retransmit.
    expect(dialog).toMatch(/fr\.code === 'insufficient_credits'/);
    expect(dialog).toMatch(/Top up/);
  });
});

describe('#351 D1 — an internal leg cannot settle anything', () => {
  it('the server refuses it on BOTH manual match paths', () => {
    expect(revolutApi).toMatch(/async function assertNotInternalLeg/);
    const invoiceMatch = revolutApi.slice(revolutApi.indexOf("case 'confirm-match'"), revolutApi.indexOf("case 'confirm-bill-match'"));
    expect(invoiceMatch).toMatch(/await assertNotInternalLeg\(service, workspaceId, tx\)/);
    const loader = revolutApi.slice(revolutApi.indexOf('async function loadOutgoingFeedRow'));
    expect(loader.slice(0, 900)).toMatch(/await assertNotInternalLeg\(service, workspaceId, tx\)/);
    for (const name of ["case 'confirm-bill-match'", "case 'confirm-plan-match'"]) {
      const body = revolutApi.slice(revolutApi.indexOf(name));
      expect(body.slice(0, 800), name).toMatch(/loadOutgoingFeedRow\(service, workspaceId, rowId\)/);
    }
  });

  it('an unknown shape is refused too, not assumed external', () => {
    const fn = revolutApi.slice(revolutApi.indexOf('async function assertNotInternalLeg'));
    expect(fn.slice(0, 1200)).toMatch(/legShapeIsComplete\(shape\)/);
    expect(fn.slice(0, 1200)).toMatch(/HttpError\(\s*409,/);
  });

  it('the check runs BEFORE anything is settled', () => {
    const invoiceMatch = revolutApi.slice(revolutApi.indexOf("case 'confirm-match'"), revolutApi.indexOf("case 'confirm-bill-match'"));
    const guard = invoiceMatch.indexOf('assertNotInternalLeg');
    const settle = invoiceMatch.indexOf('settleTransaction');
    expect(guard).toBeGreaterThan(-1);
    expect(settle).toBeGreaterThan(-1);
    expect(guard < settle).toBe(true);
  });

  it('the feed stops offering the action on an ignored row', () => {
    // `ignored` is how the auto-matcher stamps BOTH legs of an internal move — not `matched` —
    // which is why these actions stayed offered on money that never came from outside.
    expect(bankFeed).toMatch(/r\.match_status !== 'matched' && r\.match_status !== 'ignored'/);
  });
});
