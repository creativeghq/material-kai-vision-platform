export type ProspectSource = 'competitor_links' | 'ai_cited' | 'search';

export interface Candidate {
  domain: string;
  page_url: string;
  page_title: string | null;
  sources: ProspectSource[];
  competitors: string[];
  ai_answers: number;
  domain_rank: number | null;
  spam_score: number | null;
}

export type Sighting = Pick<Candidate, 'page_url'> & Partial<Omit<Candidate, 'domain' | 'sources' | 'competitors'>> & {
  source: ProspectSource;
  competitor?: string;
};

const MAX_SPAM_SCORE = 30;

export function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase().replace(/^www\./, '') : null;
  } catch {
    return null;
  }
}

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

const weight = (c: Candidate) =>
  c.competitors.length * 3 + Math.min(c.ai_answers, 40) / 4 + (c.sources.includes('search') ? 2 : 0) + (c.domain_rank ?? 0) / 200;

const SOURCES: ProspectSource[] = ['ai_cited', 'search', 'competitor_links'];

/** One row per site. Each source keeps a share of the places: link farms link to everyone and would take them all. `exclude` = our site, the competitors, and whoever links to us already. */
export function mergeCandidates(sightings: Sighting[], exclude: string[], limit: number): Candidate[] {
  const byDomain = new Map<string, Candidate>();
  for (const s of sightings) {
    const domain = hostOf(s.page_url);
    if (!domain || exclude.some((e) => within(domain, e))) continue;
    const c = byDomain.get(domain) ?? {
      domain, page_url: s.page_url, page_title: null, sources: [], competitors: [], ai_answers: 0, domain_rank: null, spam_score: null,
    };
    if (!c.sources.includes(s.source)) c.sources.push(s.source);
    if (s.competitor && !c.competitors.includes(s.competitor)) c.competitors.push(s.competitor);
    c.page_title ??= s.page_title ?? null;
    c.ai_answers = Math.max(c.ai_answers, s.ai_answers ?? 0);
    c.domain_rank ??= s.domain_rank ?? null;
    c.spam_score ??= s.spam_score ?? null;
    byDomain.set(domain, c);
  }
  const ranked = [...byDomain.values()]
    .filter((c) => (c.spam_score ?? 0) <= MAX_SPAM_SCORE)
    .sort((a, b) => weight(b) - weight(a) || a.domain.localeCompare(b.domain));
  const share = Math.floor(limit / SOURCES.length);
  const kept = new Set(SOURCES.flatMap((s) => ranked.filter((c) => c.sources.includes(s)).slice(0, share)));
  for (const c of ranked) if (kept.size < limit) kept.add(c);
  return ranked.filter((c) => kept.has(c));
}

const EMAIL = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,15}/gi;
const NOT_AN_ADDRESS = /\.(png|jpe?g|gif|webp|svg|css|js|woff2?)$|@(example|sentry|domain|email)\.|^(no-?reply|donotreply|accessibility|prosvasimotita|privacy|gdpr|dpo|abuse|legal)@/i;

/** Addresses printed on the page, the site's own domain first. `ownOnly` for a listing page, where the rest belong to the businesses it lists. */
export function emailsOn(html: string, domain: string, ownOnly = false): string[] {
  const text = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/&#64;|&commat;|%40/gi, '@');
  const found = [...new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()))].filter((e) => !NOT_AN_ADDRESS.test(e));
  const own = (e: string) => (within(e.split('@')[1], domain) ? 0 : 1);
  return found.filter((e) => !ownOnly || own(e) === 0).sort((a, b) => own(a) - own(b)).slice(0, 5);
}

const CONTACT = /contact|kontakt|contatt|epikoin|επικοιν|about|sxetika|σχετικ|impressum|advertis|diafim|διαφημ/iu;

export function contactPages(html: string, pageUrl: string): string[] {
  const host = hostOf(pageUrl);
  const out: { url: string; first: boolean }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, ' ');
    let url: string;
    try { url = decodeURI(new URL(m[1], pageUrl).toString()); } catch { continue; }
    if (hostOf(url) !== host || !CONTACT.test(`${new URL(url).pathname} ${label}`) || out.some((o) => o.url === url)) continue;
    out.push({ url, first: /contact|kontakt|contatt|epikoin|επικοιν/iu.test(`${decodeURI(url)} ${label}`) });
  }
  return out.sort((a, b) => Number(b.first) - Number(a.first)).map((o) => o.url).slice(0, 2);
}
