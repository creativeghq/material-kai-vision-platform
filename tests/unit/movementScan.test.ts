/** The scan screen (#621 phase 3): one scanner, a QR resolves to a movement, a resend never files twice. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { blankComments } from '../helpers/stripComments';
import {
  isNetworkFailure, ownLegProblems, ownScanActions, qrKey, resolveScan, type ScanIndex,
} from '../../src/modules/stock/movementScanRules';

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
