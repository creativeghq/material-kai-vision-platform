import { describe, expect, it } from 'vitest';

import { findAnchor, linkAnchor } from '@/components/features/ai/seo-article/articleLinks';

const URL = 'https://example.com/a';

describe('linking a suggested page inside an article', () => {
  it('links Greek words, keeping the wording of the article', () => {
    expect(linkAnchor('Τα Πλακάκια δαπέδου αντέχουν.', 'πλακάκια δαπέδου', URL)).toBe(`Τα [Πλακάκια δαπέδου](${URL}) αντέχουν.`);
  });

  it('matches whole words only', () => {
    expect(findAnchor('Οι αντλίες θερμότητας.', 'αντλί')).toBeNull();
    expect(findAnchor('The tiler works.', 'tile')).toBeNull();
  });

  it('reads a page title by its short form', () => {
    expect(linkAnchor('Choose heat pumps early.', 'Heat Pumps — Prices | Site', URL)).toBe(`Choose [heat pumps](${URL}) early.`);
  });

  it('leaves headings, links and code alone', () => {
    const md = '## Heat pumps\n\nSee [heat pumps](https://x.y).\n\nThen heat pumps again.';
    expect(linkAnchor(md, 'heat pumps', URL)).toBe(md.replace('Then heat pumps', `Then [heat pumps](${URL})`));
    expect(findAnchor('## Heat pumps\n\n```\nheat pumps\n```', 'heat pumps')).toBeNull();
  });
});
