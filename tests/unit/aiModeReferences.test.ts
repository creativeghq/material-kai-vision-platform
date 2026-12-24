import { describe, expect, it } from 'vitest';
import { aiModeReferences } from '../../supabase/functions/_shared/dataforseo-client';

const ref = (url: string | null, domain: string, title = 't') => ({ type: 'ai_overview_reference', url, domain, title, source: domain });

describe('AI Mode sources', () => {
  it('collects the answer-level and every paragraph-level list, in order, once each', () => {
    const items = [{
      type: 'ai_overview',
      references: [ref('https://a.gr/x', 'a.gr')],
      items: [
        { type: 'ai_overview_element', references: [ref('https://b.gr/y#:~:text=one', 'b.gr'), ref('https://a.gr/x', 'a.gr')] },
        { type: 'ai_overview_element', references: [ref('https://b.gr/y#:~:text=two', 'b.gr'), ref('https://c.gr/z?utm_source=g', 'c.gr')] },
      ],
    }];
    expect(aiModeReferences(items).map((r) => r.url)).toEqual(['https://a.gr/x', 'https://b.gr/y', 'https://c.gr/z']);
  });

  it('keeps a source whose redirect never resolved, by its domain', () => {
    const out = aiModeReferences([{ type: 'ai_overview', references: [ref(null, 'materialshub.gr', 'Guide')] }]);
    expect(out).toEqual([{ url: '', domain: 'materialshub.gr', title: 'Guide', source: 'materialshub.gr' }]);
  });
});
