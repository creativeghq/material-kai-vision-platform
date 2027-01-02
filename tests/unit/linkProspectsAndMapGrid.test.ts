import { describe, expect, it } from 'vitest';

import { extractAllLinks, extractContentLinks, extractOutsideLinks, languageHomes } from '../../supabase/functions/crawl-user-website/spec-extract.ts';
import { contactPages, emailsOn, mergeCandidates } from '../../supabase/functions/seo-api/handlers/link-prospect-rules.ts';
import { onPlatform } from '../../supabase/functions/seo-api/handlers/presence-rules.ts';
import { gridPoints, readPoint } from '../../supabase/functions/seo-api/handlers/map-grid-rules.ts';

describe('link prospects', () => {
  it('one row per site, strongest first, never us, a competitor or someone who links already', () => {
    const out = mergeCandidates([
      { source: 'competitor_links', competitor: 'a.gr', page_url: 'https://www.list.gr/x', domain_rank: 100 },
      { source: 'competitor_links', competitor: 'b.gr', page_url: 'https://list.gr/y' },
      { source: 'search', page_url: 'https://blog.gr/z' },
      { source: 'search', page_url: 'https://shop.a.gr/' },
      { source: 'ai_cited', page_url: 'https://us.gr/', ai_answers: 9 },
      { source: 'ai_cited', page_url: 'https://already.gr/', ai_answers: 9 },
      { source: 'competitor_links', competitor: 'a.gr', page_url: 'https://spam.gr/', spam_score: 90 },
      { source: 'search', page_url: 'not a url' },
    ], ['us.gr', 'a.gr', 'b.gr', 'already.gr'], 10);
    expect(out.map((c) => c.domain)).toEqual(['list.gr', 'blog.gr']);
    expect(out[0].competitors).toEqual(['a.gr', 'b.gr']);
  });

  it('sites that link to everyone never push out what AI answers cite', () => {
    const farms = Array.from({ length: 20 }, (_, i) => ['a', 'b', 'c', 'd', 'e'].map((c) => ({ source: 'competitor_links' as const, competitor: `${c}.gr`, page_url: `https://farm${i}.com/` }))).flat();
    const out = mergeCandidates([...farms, { source: 'ai_cited', page_url: 'https://cited.gr/', ai_answers: 1 }, { source: 'search', page_url: 'https://found.gr/' }], [], 6);
    expect(out).toHaveLength(6);
    expect(out.map((c) => c.domain)).toEqual(expect.arrayContaining(['cited.gr', 'found.gr']));
  });

  it('a ranking page whose address Google hides still counts as present', () => {
    expect(onPlatform([{ type: 'organic', url: null, domain: 'www.reddit.com', title: 'Thread' }, { type: 'organic', url: 'https://other.gr/' }], 'reddit')).toHaveLength(1);
  });

  it('an address is only one printed on the page, the site\'s own first', () => {
    const html = '<script>x@track.io</script><img src="a@2x.png"> agency@dev.com <a href="mailto:Info@list.gr">Info@list.gr</a> noreply@list.gr';
    expect(emailsOn(html, 'list.gr')).toEqual(['info@list.gr', 'agency@dev.com']);
    expect(emailsOn('<p>Call us</p>', 'list.gr')).toEqual([]);
  });

  it('a listing page prints the addresses of the businesses it lists, never who to ask', () => {
    expect(emailsOn('rival@gmail.com', 'list.gr', true)).toEqual([]);
    expect(emailsOn('rival@gmail.com info@list.gr', 'list.gr', true)).toEqual(['info@list.gr']);
  });

  it('a privacy or accessibility mailbox is not who to ask', () => {
    expect(emailsOn('accessibility@big.gr dpo@list.gr info@list.gr', 'list.gr')).toEqual(['info@list.gr']);
  });

  it('contact pages stay on the site, contact before about', () => {
    const html = '<a href="/about">About</a><a href="/epikoinonia">Επικοινωνία</a><a href="https://other.gr/contact">Contact</a>';
    expect(contactPages(html, 'https://list.gr/')).toEqual(['https://list.gr/epikoinonia', 'https://list.gr/about']);
  });
});

describe('map grid', () => {
  it('has the business in the middle, north first, west first', () => {
    const p = gridPoints(38, 23.7, 3, 1000);
    expect(p).toHaveLength(9);
    expect(p[4]).toMatchObject({ lat: 38, lng: 23.7 });
    expect(p[0].lat).toBeGreaterThan(p[8].lat);
    expect(p[0].lng).toBeLessThan(p[2].lng);
  });

  it('an ad holds no position, and absent is null', () => {
    const items = [{ type: 'maps_paid_item', cid: '9', title: 'Ad' }, { type: 'maps_search', cid: '1', title: 'First' }, { type: 'maps_search', cid: '2', title: 'Us' }];
    expect(readPoint(items, { cid: '2', place_id: null })).toEqual({ rank: 2, first: 'First' });
    expect(readPoint(items, { cid: '9', place_id: null })).toEqual({ rank: null, first: 'First' });
  });
});

it('a homepage is read with its menu, any other page without it', () => {
  const html = '<nav><a href="/menu">M</a></nav><main><a href="/body">B</a></main><!-- <a href="/old">O</a> -->';
  expect(extractAllLinks(html, 'https://us.gr/')).toEqual(['https://us.gr/menu', 'https://us.gr/body']);
  expect(extractContentLinks(html, 'https://us.gr/')).toEqual(['https://us.gr/body']);
});

it('a page number outside the main content is kept, the menu every page carries is not', () => {
  const html = '<nav><a href="/menu">M</a></nav><main><a href="/body">B</a></main><nav><a href="/list?page=2">2</a></nav>';
  expect(extractOutsideLinks(html, 'https://us.gr/list', ['https://us.gr/body'], new Set(['https://us.gr/menu']))).toEqual(['https://us.gr/list?page=2']);
});

it('every language the site declares is a homepage, another site is not', () => {
  const html = '<link rel="alternate" hreflang="el" href="https://us.gr/el"/><link rel="alternate" hreflang="de" href="https://other.de/"/>';
  expect(languageHomes(html, 'https://us.gr')).toEqual(['https://us.gr/el']);
});
