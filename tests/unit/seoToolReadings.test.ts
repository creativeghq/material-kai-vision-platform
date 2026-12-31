import { describe, expect, it } from 'vitest';
import {
  domainFigures, isOwnListing, onpageIssueRow, readAiAnswer, trendsByTerm,
} from '../../supabase/functions/_shared/tools/seo-readings';

/** The SEO tools read each provider answer by the field names it really uses. */
describe('SEO tool readings', () => {
  it('counts the top ten across bands that do not overlap, and never invents a zero', () => {
    const row = { metrics: { organic: { count: 40, pos_1: 1, pos_2_3: 2, pos_4_10: 5, etv: 9 } } };
    expect(domainFigures(row)).toMatchObject({ ranking_keywords: 40, top_10_keywords: 8, estimated_visits: 9 });
    expect(domainFigures({}).top_10_keywords).toBeNull();
  });

  it('reads the AI answer from its markdown and references', () => {
    const answer = readAiAnswer([{ type: 'ai_overview', markdown: 'Text', references: [{ title: 'T', domain: 'a.com', url: 'https://a.com' }] }]);
    expect(answer).toEqual({ text: 'Text', sources: [{ title: 'T', domain: 'a.com', url: 'https://a.com' }] });
    expect(readAiAnswer([{ type: 'organic', url: 'https://b.com' }])).toEqual({ text: '', sources: [] });
  });

  it('names the page behind a redirect chain and a broken link', () => {
    expect(onpageIssueRow({ chain: [{ link_from: '/a', link_to: '/b' }, { link_from: '/b', link_to: '/c' }] }))
      .toMatchObject({ url: '/a', to_url: '/c' });
    expect(onpageIssueRow({ link_from: '/a', link_to: '/gone', page_to_status_code: 404 }))
      .toMatchObject({ url: '/a', to_url: '/gone', status_code: 404 });
  });

  it('tells a brand\'s own listing from somebody else\'s', () => {
    expect(isOwnListing('www.acme-tools.com', 'Acme Tools')).toBe(true);
    expect(isOwnListing('shop.example.gr', 'Acme', 'example.gr')).toBe(true);
    expect(isOwnListing('facebook.com', 'Acme', 'example.gr')).toBe(false);
  });

  it('gives each trend term its own dated series', () => {
    const [a, b] = trendsByTerm([{ type: 'google_trends_graph', keywords: ['x', 'y'], averages: [5, 6], data: [{ date_from: '2026-01-01', values: [1, null] }] }], ['x', 'y']);
    expect(a).toEqual({ keyword: 'x', average: 5, series: [{ date: '2026-01-01', v: 1 }] });
    expect(b.series).toEqual([]);
  });
});
