/** The scan screen (#621 phase 3): one scanner, a QR resolves to a movement, a resend never files twice. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { blankComments } from '../helpers/stripComments';
import {
  isNetworkFailure, movementNeedsAttention, nextStepLabel, ownLegProblems, ownScanActions, qrKey, resolveScan,
  type ScanIndex,
} from '../../src/modules/stock/movementScanRules';
import { invoiceBeforeDeliveryWarning } from '../../src/modules/finance/deliveryLifecycleRules';
import { countDiffers, daysLeft, differingLines } from '../../src/modules/stock/inboundReceiptRules';

const ROOT = process.cwd();
const code = (rel: string) => blankComments(readFileSync(join(ROOT, rel), 'utf8'));

const QR = 'https://mydatapi.aade.gr/myDATA/TimologioQR/QRInfo?q=Eb0xaYkx%2fU8a%2bpR%3d';
const life = (status_code: number, over = {}) => ({
  status_code, carrier_partial: false, carrier_failed: false, non_obligated_recipient: false, events_pending_transmission: 0, ...over,
});
const index: ScanIndex = {
  as_of: '2026-11-30T10:00:00Z',
  own: [{ kind: 'own', id: 'n1', qr_url: QR, label: 'ΔΑ1', counterparty: null, ship_to: null, vehicle_number: 'ΙΚΥ1234', transport_date: null, lifecycle: life(1) }],
  inbound: [{
    kind: 'inbound', id: 'd1', qr_url: 'https://mydatapi.aade.gr/myDATA/TimologioQR/QRInfo?q=abc', label: 'Α-12',
    counterparty: 'Supplier', mark: '4000', issue_date: '2026-11-01', cancelled: false, line_count: 3, receipt: { state: 'awaiting' },
  }],
};

describe('a scanned QR resolves to the movement it prints', () => {
  it('matches across percent-encoding, which differs between printers', () => {
    const upper = QR.replace(/%2f/g, '%2F').replace(/%2b/g, '%2B').replace(/%3d/g, '%3D');
    expect(qrKey(upper)).toBe(qrKey(QR));
    expect(resolveScan(`  ${upper}\n`, index)).toMatchObject({ kind: 'own', entry: { id: 'n1' } });
  });

  it('finds a supplier movement, and says when it knows neither', () => {
    expect(resolveScan('https://mydatapi.aade.gr/myDATA/TimologioQR/QRInfo?q=abc', index)).toMatchObject({ kind: 'inbound' });
    expect(resolveScan('https://mydatapi.aade.gr/myDATA/TimologioQR/QRInfo?q=zzz', index)).toMatchObject({ kind: 'unknown', isAade: true });
    expect(resolveScan('https://provider.example/doc/1', index)).toMatchObject({ kind: 'unknown', isAade: false });
    expect(resolveScan(QR, null)).toMatchObject({ kind: 'unknown' });
  });
});

describe('what our driver may file on our own movement', () => {
  it('follows AADE’s transition table and never offers a leg against an end state', () => {
    expect(ownScanActions(life(1))).toEqual(['load']);
    expect(ownScanActions(life(3))).toEqual(['load', 'deliver']);
    expect(ownScanActions(life(5))).toEqual([]);
    expect(ownScanActions(life(5, { carrier_partial: true }))).toEqual(['load']);
    for (const s of [2, 8, 6, 42]) expect(ownScanActions(life(s))).toEqual([]);
  });

  it('a partial delivery lists its packages (AADE 814) and loading needs a vehicle', () => {
    expect(ownLegProblems('load', { vehicle: ' ', transportType: 2 })).toHaveLength(1);
    expect(ownLegProblems('load', { vehicle: 'ΙΚΥ1234', transportType: 2 })).toEqual([]);
    expect(ownLegProblems('deliver', { outcome: 'PARTIAL', packaging: [] })).toHaveLength(1);
    expect(ownLegProblems('deliver', { outcome: 'PARTIAL', packaging: [{ packagingType: 6, quantity: 2 }] })).toHaveLength(1);
    expect(ownLegProblems('deliver', { outcome: 'FULL' })).toEqual([]);
  });
});

describe('offline and resends', () => {
  it('only a request with no answer is a network failure; a refusal is an answer', () => {
    expect(isNetworkFailure(new Error('anything'), false)).toBe(true);
    expect(isNetworkFailure(new TypeError('Failed to fetch'), true)).toBe(true);
    expect(isNetworkFailure(new Error('Only the recipient can reject a movement'), true)).toBe(false);
  });

  it('every leg carries an idempotency key, so a resend replays the stored leg', () => {
    const svc = code('src/modules/stock/services/movementScanService.ts');
    expect((svc.match(/p_client_token: item\.clientToken/g) ?? []).length).toBe(2);
    expect(svc).toMatch(/p_issued_offline: item\.issuedOffline/);
    expect(svc).toMatch(/p_event_timestamp: item\.eventTimestamp/);
    const page = code('src/modules/stock/pages/MovementScanPage.tsx');
    expect(page).toMatch(/clientToken: newToken\(\)/);
  });

  it('a leg already stored is never deleted from the phone; it still has to reach AADE', () => {
    const page = code('src/modules/stock/pages/MovementScanPage.tsx');
    expect(page).toMatch(/filter\(\(i\) => i\.clientToken !== token \|\| i\.eventId\)/);
  });
});

describe('one scanner', () => {
  it('BarcodeDetector and jsQR live only in the shared scanner, and jsQR loads lazily', () => {
    const files = execSync('git ls-files --cached --others --exclude-standard src', { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => /\.(tsx?|jsx?)$/.test(f));
    const users = files.filter((f) => /BarcodeDetector|from 'jsqr'|import\('jsqr'\)/.test(code(f)));
    expect(users).toEqual(['src/components/shared/QrScanButton.tsx']);
    const scanner = code('src/components/shared/QrScanButton.tsx');
    expect(scanner).toMatch(/await import\('jsqr'\)/);
    expect(scanner).not.toMatch(/^import .*jsqr/m);
  });

  it('the scan page files only from an explicit button, after choosing what happened', () => {
    const page = code('src/modules/stock/pages/MovementScanPage.tsx');
    const onScan = page.slice(page.indexOf('const onScan'), page.indexOf('const report'));
    expect(onScan).not.toMatch(/submit|file\(/);
    expect(page).toMatch(/if \(!hit \|\| hit\.kind === 'unknown' \|\| !action\) return;/);
  });


});

describe('movements in transit (#621 phase 4)', () => {
  it('a closed movement drops off the list only once every leg is filed', () => {
    expect(movementNeedsAttention(life(8))).toBe(false);
    expect(movementNeedsAttention(life(2))).toBe(false);
    expect(movementNeedsAttention(life(8, { events_pending_transmission: 1 }))).toBe(true);
    for (const s of [1, 3, 4, 5, 7, 9]) expect(movementNeedsAttention(life(s))).toBe(true);
  });

  it('names the next step, and an unfiled leg comes first', () => {
    expect(nextStepLabel(life(3, { events_pending_transmission: 2 }))).toMatch(/File the recorded legs/);
    expect(nextStepLabel(life(1))).toMatch(/Load/);
    expect(nextStepLabel(life(5))).toMatch(/customer to confirm/);
  });

  it('invoicing a note that has not arrived warns, and never blocks', () => {
    for (const s of [3, 9, 5, 7, 4]) expect(invoiceBeforeDeliveryWarning({ status_code: s })).toBeTruthy();
    for (const s of [1, 8, 2]) expect(invoiceBeforeDeliveryWarning({ status_code: s })).toBeNull();
    expect(invoiceBeforeDeliveryWarning(null)).toBeNull();
    const page = code('src/modules/finance/pages/DeliveryNoteDetailPage.tsx');
    const fn = page.slice(page.indexOf('const toInvoice'), page.indexOf('return (', page.indexOf('const toInvoice')));
    expect(fn.indexOf('invoiceBeforeDeliveryWarning(')).toBeGreaterThan(-1);
    expect(fn.indexOf('invoiceBeforeDeliveryWarning(')).toBeLessThan(fn.indexOf('deliveryNotesService.toInvoice('));
  });
});

describe('counting a supplier delivery (#621 phase 4, steps 3-4)', () => {
  it('a damaged item or a count off the document is a difference; a missing expected quantity is not', () => {
    expect(countDiffers([{ expected: 5, counted: 5, damaged: 0 }])).toBe(false);
    expect(countDiffers([{ expected: 5, counted: 4, damaged: 0 }])).toBe(true);
    expect(countDiffers([{ expected: 5, counted: 5, damaged: 1 }])).toBe(true);
    expect(countDiffers([{ expected: null, counted: 3, damaged: 0 }])).toBe(false);
  });

  it('the 15-day clock counts whole days and goes negative once it has run out', () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    expect(daysLeft('2026-12-16T10:00:00Z', now)).toBe(15);
    expect(daysLeft('2026-12-01T09:00:00Z', now)).toBe(0);
    expect(daysLeft('2026-11-29T10:00:00Z', now)).toBe(-2);
  });

  it('only the lines that differ are listed', () => {
    const line = (difference: number, damaged = 0) => ({
      line_number: 1, item_code: null, description: null, expected: 1, counted: 1, damaged, good: 1, difference, note: null,
    });
    expect(differingLines({ lines: [line(0), line(-1), line(0, 1)] })).toHaveLength(2);
  });

  it('the counts are recorded BEFORE the receipt is filed, and the expected quantity is never sent', () => {
    const panel = code('src/modules/stock/components/InboundMovementsPanel.tsx');
    const submit = panel.slice(panel.indexOf('const submit'), panel.indexOf('const act'));
    expect(submit.indexOf('recordCounts(')).toBeGreaterThan(-1);
    expect(submit.indexOf('recordCounts(')).toBeLessThan(submit.indexOf('inboundMovementService.record('));
    expect(submit).not.toMatch(/expected_qty/);
  });

  it('only finance drafts the receiving note and the claim; nothing is drafted on its own', () => {
    const page = code('src/modules/stock/pages/StockPage.tsx');
    expect(page).toMatch(/<ReceivingDifferencesPanel workspaceId=\{ws\} canFile=\{can\('finance\.operate'\)\} \/>/);
    const panel = code('src/modules/stock/components/ReceivingDifferencesPanel.tsx');
    expect(panel).not.toMatch(/useEffect\([^)]*open(ReceivingNote|SupplierClaim)/s);
  });
});

describe('goods coming back on an outbound movement (#621 phase 4, step 5)', () => {
  const panel = code('src/modules/finance/components/ReturnToStockPanel.tsx');
  it('returns through the one RPC with an idempotency key, renewed only after success', () => {
    expect(panel).toMatch(/rpc\('return_undelivered_to_stock'/);
    expect(panel).toMatch(/p_client_token: token\.current/);
    const submit = panel.slice(panel.indexOf('const submit'), panel.indexOf('return (', panel.indexOf('const submit')));
    expect(submit.indexOf('if (error) throw error;')).toBeLessThan(submit.indexOf('token.current = crypto.randomUUID()'));
  });

  it('flags the invoice for a credit note and never issues one', () => {
    expect(panel).toMatch(/Prepare a credit note/);
    expect(panel).not.toMatch(/issue_credit_note|creditNotesService/);
  });
});

