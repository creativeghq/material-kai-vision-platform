/** Pages of the website nothing links to, or that sit too far from the homepage. Free: no paid lookup, no model. */

import { jsonResponse } from '../../_shared/http.ts';
import { extractAllLinks } from '../../crawl-user-website/spec-extract.ts';
import { readPage } from './citability.ts';
import { hostOf } from './link-prospect-rules.ts';
import { websiteCaller } from './website-caller.ts';

const MAX_LANGUAGES = 12;

/** The homepage of every language the site declares: each one is a place a visitor starts from. */
export function languageHomes(html: string, homeUrl: string): string[] {
  const homes = new Set<string>();
  for (const [tag] of html.matchAll(/<link\b[^>]*\bhreflang\s*=[^>]*>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || !/\brel\s*=\s*["']?alternate/i.test(tag)) continue;
    try {
      const url = new URL(href, homeUrl).toString();
      if (hostOf(url) === hostOf(homeUrl) && url.replace(/\/$/, '') !== homeUrl.replace(/\/$/, '')) homes.add(url);
    } catch { /* a malformed tag names no page */ }
  }
  return [...homes].slice(0, MAX_LANGUAGES);
}

export async function handleInternalLinks(req: Request, body: any): Promise<Response> {
  const caller = await websiteCaller(req, body);
  if (caller instanceof Response) return caller;
  const { db, website } = caller;

  const home = await readPage(website.url);
  if (!home.html) {
    return jsonResponse({ success: false, error: 'The homepage could not be read, so clicks from it cannot be counted. Try again in a few minutes.' }, 502);
  }
  const others = await Promise.all(languageHomes(home.html, website.url).map(async (url) => ({ url, html: (await readPage(url)).html })));
  const homes = [{ url: website.url, html: home.html }, ...others.filter((o): o is { url: string; html: string } => !!o.html)];
  // nexus: links come from the homepages' menus and each page's own text; a menu shown only on inner pages is not counted, read those menus if a site hides pages there.
  const links = [...new Set(homes.flatMap((h) => extractAllLinks(h.html, h.url)))];
  const { data, error } = await db.rpc('run_website_link_check', {
    p_website_id: website.id, p_homes: homes.map((h) => h.url), p_home_links: links,
  });
  if (error) throw new Error(`The links could not be counted: ${error.message}`);
  const r = data as { pages: unknown[] } & Record<string, unknown>;
  return jsonResponse({ success: true, data: { ...r, pages: r.pages.slice(0, 50) } });
}
