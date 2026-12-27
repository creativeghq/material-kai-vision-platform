import { describe, expect, it } from 'vitest';

import { creditDescription } from '@/utils/creditDescription';

describe('a credit ledger line never shows internal codes', () => {
  it.each([
    ['Refund — inbox_document_classification', 'Refund — inbox document classification'],
    ['Refund — seo_answer_check', 'Refund — SEO answer check'],
    ['Agent chat: kai (turn 4, model: claude-opus-5-5)', 'Agent chat'],
    ['Agent chat: orchestrator:next_steps (turn 1, model: claude-haiku-5-5)', 'Agent chat, next steps'],
    ['series_reconcile using claude-sonnet-5-5', 'Series reconcile'],
    ['Interior design generation (gemini-3.1-flash-image, image-edit)', 'Interior design generation (image-edit)'],
    ['Daily myDATA inbound pull (workspace 11111111-2222-3333-4444-555555555555)', 'Daily myDATA inbound pull'],
    ['Welcome credits', 'Welcome credits'],
    ['SEO article review', 'SEO article review'],
  ])('%s', (raw, shown) => expect(creditDescription(raw)).toBe(shown));

  it('an absent description is empty', () => expect(creditDescription(null)).toBe(''));
});
