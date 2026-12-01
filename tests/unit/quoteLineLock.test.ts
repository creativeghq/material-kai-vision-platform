import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { stripComments } from '../helpers/stripComments';

const ROOT = join(__dirname, '..', '..');
const src = (rel: string) => stripComments(readFileSync(join(ROOT, rel), 'utf8'));

/**
 * A submitted quote's lines are locked (DB triggers `zz_lock_submitted_quote_lines` /
 * `_extras`); additions go in an amendment. These pins keep the UI from offering a way around it.
 */
describe('quote line lock', () => {
  const statusActions = src('src/modules/quotes/components/QuoteStatusActions.tsx');

  it('never offers Draft from a submitted or sent quote', () => {
    for (const status of ['submitted', 'quoted']) {
      const m = statusActions.match(new RegExp(`case '${status}':[\\s\\S]*?return \\[([\\s\\S]*?)\\];`));
      expect(m, `no ${status} case in quoteStatusMoves`).toBeTruthy();
      expect(m![1]).not.toMatch(/to:\s*'draft'/);
    }
  });

  it('locks every status but draft, like quote_lines_locked()', () => {
    const service = src('src/modules/quotes/services/QuotesService.ts');
    expect(service).toMatch(/export function quoteLinesLocked\([^)]*\): boolean \{\s*return \(status \?\? 'draft'\) !== 'draft';/);
  });

  it('gates the admin Items tab on the lock, not on a status list', () => {
    const page = src('src/modules/quotes/pages/QuoteDetailAdminPage.tsx');
    expect(page).toContain('const linesLocked = quoteLinesLocked(quote.status);');
    expect(page).toMatch(/showAddButton=\{!linesLocked\}/);
    expect(page).toMatch(/onRemoveItem=\{!linesLocked \?/);
  });
});

describe('one activity surface', () => {
  it('quotes and CRM records render the shared activity components', () => {
    for (const file of [
      'src/modules/finance/components/QuoteActivityPanel.tsx',
      'src/components/business/crm/CrmActivityTimeline.tsx',
    ]) {
      const s = src(file);
      expect(s, file).toContain("from '@/components/core/activity/ActivityFeed'");
      expect(s, file).toContain('<ActivityCard>');
      expect(s, file).toMatch(/<ActivityFeedList\b/);
    }
  });
});
