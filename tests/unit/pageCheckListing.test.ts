import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../helpers/stripComments';

const crawl = stripComments(readFileSync('supabase/functions/crawl-user-website/index.ts', 'utf8'));
const tools = stripComments(readFileSync('supabase/functions/_shared/tools/seo-site-report-tool.ts', 'utf8'));

describe('page check (#626)', () => {
  it('re-reads a stale sitemap listing before it probes, on demand and on the owner schedule', () => {
    const calls = [...crawl.matchAll(/await refreshStaleListing\(/g)].map((m) => m.index!);
    expect(calls.length).toBe(2);
    for (const at of calls) {
      const probe = crawl.indexOf('await probeLiveness(', at);
      expect(probe).toBeGreaterThan(at);
      expect(probe - at).toBeLessThan(400);
    }
  });

  it('a listing refresh for a page check never stamps the crawl record', () => {
    expect(crawl).toMatch(/syncSitemapListing\(supabase, website, \[\], false\)/);
    expect(crawl).toMatch(/syncSitemapListing\(supabase, website, focus, true\)/);
  });

  it('only the sitemap read says what the sitemap lists: a page read that stamps it hides every other page', () => {
    expect(crawl).not.toMatch(/last_seen_in_sitemap\s*:/);
  });

  it('the agent reads the page check with the family report', () => {
    const arm = tools.slice(tools.indexOf("case 'families'"), tools.indexOf("case 'cannibalisation'"));
    expect(arm).toContain("rpc('get_website_page_check'");
  });
});
