/** A document AADE voided must not be bookable, receivable, itemisable — or silent. */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blankComments } from '../helpers/stripComments';
import { isCancelledDocument, isDuplicateTransmission } from '../../src/modules/finance/utils/inboundProvenance';
import { inboundOutcomes } from '../../src/modules/finance/components/inboundStatus';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** Comments blanked first: a rule mentioned in prose must never satisfy a source gate. */
const code = (rel: string) => blankComments(read(rel));

const SYNC = 'supabase/functions/finance-inbound-sync/index.ts';
const MENU = 'src/modules/finance/components/InboundDocActionsMenu.tsx';
const SERVICE = 'src/modules/finance/services/inboundService.ts';

describe('a cancelled inbound document', () => {
  describe('the predicate', () => {
    it('reads the cancellation MARK, and only a real one', () => {
      expect(isCancelledDocument({ cancelled_by_mark: '400007122392568' })).toBe(true);
      expect(isCancelledDocument({ cancelled_by_mark: null })).toBe(false);
      expect(isCancelledDocument({ cancelled_by_mark: '' })).toBe(false);
      // Whitespace is not a cancellation. Treating it as one would void live documents.
      expect(isCancelledDocument({ cancelled_by_mark: '   ' })).toBe(false);
      expect(isCancelledDocument({})).toBe(false);
    });
  });

  describe('what the operator is told', () => {
    it('states the cancellation instead of a normal outcome', () => {
      const out = inboundOutcomes({ status: 'new', cancelled_by_mark: '400007122392568' });
      expect(out.map((o) => o.label)).toEqual(['Cancelled at AADE']);
    });

    it('outranks "In Expenses" — the void fact is the one that matters', () => {
      const out = inboundOutcomes({
        status: 'classified',
        created_supplier_bill_id: 'bill-1',
        cancelled_by_mark: '400007122392568',
      });
      expect(out.map((o) => o.label)).toEqual(['Cancelled at AADE']);
    });

    it('is still stated once dismissed, alongside the dismissal', () => {
      const out = inboundOutcomes({ status: 'dismissed', cancelled_by_mark: '4000071' });
      expect(out.map((o) => o.label)).toEqual(['Cancelled at AADE', 'Dismissed']);
    });

    it('leaves an uncancelled document exactly as it was', () => {
      expect(inboundOutcomes({ status: 'new' })).toEqual([]);
      expect(inboundOutcomes({ status: 'classified', created_supplier_bill_id: 'b' }).map((o) => o.label))
        .toEqual(['In Expenses']);
      expect(inboundOutcomes({ status: 'dismissed' }).map((o) => o.label)).toEqual(['Dismissed']);
    });

    it('writes its tone as a theme token, never a single-theme shade', () => {
      const tone = inboundOutcomes({ status: 'new', cancelled_by_mark: 'x' })[0].tone;
      expect(tone).toMatch(/text-\[hsl\(var\(--/);
      expect(tone).not.toMatch(/text-[a-z]+-\d00/);
    });
  });

  describe('the poller', () => {
    it('captures the cancellation AADE reports on the document itself', () => {
      expect(code(SYNC)).toContain('cancelled_by_mark');
      expect(code(SYNC)).toMatch(/pickTag\(b, 'cancelledByMark'\)/);
    });

    it('captures EVERY classification on a line, not just the first', () => {
      const src = code(SYNC);
      expect(src).toContain('expenses_classification');
      // 12 lines here carry two. `pickAllTagBlocks` is the only reader that returns both;
      // a `pickTag` would silently keep one and drop the other.
      expect(src).toMatch(/pickAllTagBlocks\(lb, 'expensesClassification'\)/);
    });
  });

  describe('a duplicate AADE transmission (same UID, second MARK)', () => {
    it('is read from the duplicate MARK and named as a duplicate, not a cancellation', () => {
      expect(isDuplicateTransmission({ duplicate_of_mark: '400014627209961' })).toBe(true);
      expect(isDuplicateTransmission({ duplicate_of_mark: '  ' })).toBe(false);
      expect(inboundOutcomes({ status: 'new', duplicate_of_mark: '400014627209961' }).map((o) => o.label))
        .toEqual(['Duplicate at AADE']);
    });

    it('is gated by the same flag as a cancellation in the actions menu', () => {
      expect(code(MENU)).toMatch(/const isCancelled = isCancelledDocument\(doc\) \|\| isDuplicate/);
    });

    it('is selected, or every client reads undefined and offers the action', () => {
      expect(code(SERVICE)).toContain("'duplicate_of_mark'");
    });
  });

  describe('a cancellation that arrives after the document was synced', () => {
    it('is written onto the row already held, and a trailing window is re-read', () => {
      const src = code(SYNC);
      expect(src).toMatch(/!newId && row\.cancelled_by_mark\) cancellationsRecorded \+= await recordCancellation\(mark, row\.cancelled_by_mark\)/);
      expect(src).toMatch(/\.is\('cancelled_by_mark', null\)/);
      // Keyed to when a document was FILED (its MARK), never its issue date: a 14.1 is filed weeks late.
      expect(src).toMatch(/const RECHECK_FILED_WITHIN_DAYS = \d+;/);
      expect(src).toMatch(/\.gte\('created_at', since\)\s*\.order\('mark', \{ ascending: true \}\)/);
    });

    it('re-reads BOTH endpoints, so a cancelled self-filed entry (14.x) is caught too', () => {
      const src = code(SYNC);
      expect(src).toMatch(/fetchAllDocPages\(baseUrl, 'RequestDocs', c, new URLSearchParams\(\{ mark: receivedFloor \}\)\)/);
      expect(src).toMatch(/fetchAllDocPages\(baseUrl, 'RequestTransmittedDocs', c, new URLSearchParams\(\{ mark: transmittedFloor \}\)\)/);
      expect(src).toMatch(/recordCancellations\(r\.blocks\)/);
      expect(src).toMatch(/recordCancellations\(t\.blocks\)/);
    });

    it('runs on the manual fetch too, not only the nightly cron', () => {
      const src = code(SYNC);
      expect(src).toMatch(/const receivedFloor = targetQr \? null : await markFloor\('mydata'\);/);
      expect(src).toMatch(/const transmittedFloor = targetQr \? null : await markFloor\('mydata_self'\);/);
    });

    it('the recheck only marks held rows; it never inserts history into the intake queue', () => {
      const src = code(SYNC);
      const one = src.slice(src.indexOf('const recordCancellation ='), src.indexOf('const ingest ='));
      const many = src.slice(src.indexOf('const recordCancellations ='), src.indexOf('const receivedFloor'));
      expect(many).toMatch(/await recordCancellation\(mark, cancelledBy\)/);
      const body = one + many;
      expect(body.length).toBeGreaterThan(100);
      expect(body).toMatch(/\.update\(\{ cancelled_by_mark: cancelledBy \}\)/);
      expect(body).not.toMatch(/\.upsert\(|\.insert\(|ingest\(/);
    });
  });

  describe('every surface that could act on one', () => {
    it('gates the menu actions on the cancellation, not just the label', () => {
      const src = code(MENU);
      expect(src).toMatch(/const isCancelled = isCancelledDocument\(doc\)/);
      // Book / receive / itemise / pay — each must consult it. The label alone is decoration.
      expect(src).toMatch(/const canReceive =[^;]*!isCancelled/s);
      expect(src).toMatch(/const canAddDetail =[^;]*!isCancelled/s);
      expect(src).toMatch(/const canPay =[^;]*!isCancelled/s);
      expect(src).toMatch(/disabled=\{[^}]*isCancelled[^}]*\}/);
    });

    it('selects the column, or every client reads undefined and offers the action', () => {
      expect(code(SERVICE)).toContain("'cancelled_by_mark'");
    });
  });
});
