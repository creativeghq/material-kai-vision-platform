import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blankComments } from '../helpers/stripComments';
import { applyReviewEdits, applySiteAssetRules, isOfficialHost } from '../../supabase/functions/seo-api/handlers/site-assets.ts';
import { citableUrlSet, excerptFor, sourceCandidates, sourcesDataBlock } from '../../supabase/functions/seo-api/handlers/source-candidates.ts';
import { unsourcedStatistics } from '../../supabase/functions/seo-api/handlers/unsourced-stats.ts';
import { splitOutline } from '../../supabase/functions/seo-api/handlers/write-parts.ts';
import { isCitableKind, normalizeSourceUrl, ruleHostKind } from '../../src/services/seo/citableSources';

const HANDLERS = join(process.cwd(), 'supabase/functions/seo-api/handlers');
const src = (f: string) => blankComments(readFileSync(join(HANDLERS, f), 'utf-8'));

describe('which sites an article may cite', () => {
  it('the address settles public bodies, standards bodies, universities and encyclopedias', () => {
    expect(ruleHostKind('www.gov.gr')).toBe('official');
    expect(ruleHostKind('eur-lex.europa.eu')).toBe('official');
    expect(ruleHostKind('who.int')).toBe('official');
    expect(ruleHostKind('www.iso.org')).toBe('standards');
    expect(ruleHostKind('elot.gr')).toBe('standards');
    expect(ruleHostKind('ox.ac.uk')).toBe('academic');
    expect(ruleHostKind('el.wikipedia.org')).toBe('reference');
    expect(ruleHostKind('www.leroymerlin.gr')).toBeNull();
    expect(ruleHostKind('govtiles.com')).toBeNull();
  });

  it('only informational kinds are citable; shops, makers, services and unknown never are', () => {
    for (const k of ['official', 'standards', 'academic', 'reference', 'association', 'publication']) expect(isCitableKind(k)).toBe(true);
    for (const k of ['commercial', 'manufacturer', 'service', 'unknown', null, '']) expect(isCitableKind(k)).toBe(false);
  });

  it('official stays linkable without research having read it', () => {
    expect(isOfficialHost('exoikonomo.gov.gr')).toBe(true);
    expect(isOfficialHost('el.wikipedia.org')).toBe(false);
  });

  it('one spelling per page', () => {
    expect(normalizeSourceUrl('https://www.Example.org/a/b/#x')).toBe('example.org/a/b');
    expect(normalizeSourceUrl('https://example.org/a?b=1')).toBe('example.org/a?b=1');
    expect(normalizeSourceUrl('ftp://example.org')).toBeNull();
  });
});

describe('the ledger: another site stays linked only when research read it and it is informational', () => {
  const citable = citableUrlSet({ sources: [{ url: 'https://el.wikipedia.org/wiki/Πορσελάνη' }] });

  it('keeps a citable source, unwraps anything else, and drops the legacy SOURCE marker', () => {
    const md = 'Η [Wikipedia](https://el.wikipedia.org/wiki/Πορσελάνη) λέει. Δείτε [SOURCE: κατάστημα](https://tiles-shop.gr/x).';
    const out = applySiteAssetRules(md, 'tiles.example', new Set(), new Map(), new Map(), citable);
    expect(out.markdown).toBe('Η [Wikipedia](https://el.wikipedia.org/wiki/Πορσελάνη) λέει. Δείτε κατάστημα.');
    expect(out.unwrapped).toEqual([{ text: 'SOURCE: κατάστημα', url: 'https://tiles-shop.gr/x', why: 'another site' }]);
  });

  it('a different page on a citable host is not the page research read', () => {
    const md = '[άλλη σελίδα](https://el.wikipedia.org/wiki/Άλλο)';
    expect(applySiteAssetRules(md, 'tiles.example', new Set(), new Map(), new Map(), citable).markdown).toBe('άλλη σελίδα');
  });

  it('a source is linked once', () => {
    const md = '[α](https://www.gov.gr/x) και [β](https://gov.gr/x/)';
    expect(applySiteAssetRules(md, 'tiles.example', new Set(), new Map()).markdown).toBe('[α](https://www.gov.gr/x) και β');
  });

  it('a [SOURCE:] anchor that survives reads as a normal link', () => {
    const md = '[SOURCE: ΦΕΚ](https://www.gov.gr/fek)';
    expect(applySiteAssetRules(md, 'tiles.example', new Set(), new Map()).markdown).toBe('[ΦΕΚ](https://www.gov.gr/fek)');
  });

  it('without a connected website the external rule still applies', () => {
    const md = '[οδηγός](https://shop.example/odigos)';
    expect(applySiteAssetRules(md, '', new Set(), new Map(), new Map(), citable).markdown).toBe('οδηγός');
  });
});

describe('the reviewer may drop a citation only to remove the claim it does not support', () => {
  const url = 'https://el.wikipedia.org/wiki/Πορσελάνη';
  const md = `Η πορσελάνη απορροφά λιγότερο από 0,5% νερό ([Wikipedia](${url})).`;

  it('an unsupported_claim edit removes the sentence and its link', () => {
    const out = applyReviewEdits(md, [{ find: md, replace: '', kind: 'unsupported_claim' }], new Set([url]));
    expect(out.applied).toHaveLength(1);
  });

  it('any other edit that drops the link is refused', () => {
    const out = applyReviewEdits(md, [{ find: md, replace: 'Κάτι άλλο.', kind: 'language' }], new Set([url]));
    expect(out.skipped[0].why).toBe('would drop a link or image');
  });

  it('a link that is not a cited source is never droppable', () => {
    const own = 'Δείτε τα [πλακάκια](https://tiles.example/p).';
    const out = applyReviewEdits(own, [{ find: own, replace: '', kind: 'unsupported_claim' }], new Set([url]));
    expect(out.applied).toHaveLength(0);
  });
});

describe('candidates are what research saw, never our own site', () => {
  it('dedupes across origins and keeps the first sighting', () => {
    const got = sourceCandidates({
      aiModeAnswer: { text: '', references: [{ url: 'https://www.gov.gr/a', domain: 'gov.gr', title: 'ΦΕΚ' }] },
      serpInsights: [
        { url: 'https://gov.gr/a/', title: 'dup', domain: 'gov.gr', position: 1, wordCount: 0, headings: [], contentScore: null, domainAuthority: null },
        { url: 'https://tiles.example/x', title: 'ours', domain: 'tiles.example', position: 2, wordCount: 0, headings: [], contentScore: null, domainAuthority: null },
      ],
    }, 'https://tiles.example');
    expect(got.map((c) => [c.url, c.origin])).toEqual([['https://www.gov.gr/a', 'ai_mode']]);
  });
});

describe('an excerpt is what the page says about the topic', () => {
  it('keeps paragraphs naming the keyword, in page order, and drops navigation and tables', () => {
    const page = [
      '# Πορσελάνη',
      'Μενού | Αρχική | Επικοινωνία | Καλάθι | Λογαριασμός',
      'Η πορσελάνη είναι κεραμικό υλικό που ψήνεται σε υψηλή θερμοκρασία και έχει πολύ χαμηλή απορρόφηση νερού.',
      'Ιστορικά στοιχεία για άλλα θέματα που δεν σχετίζονται με το θέμα του άρθρου καθόλου, απλώς κείμενο.',
      'Τα πλακάκια πορσελάνης κατατάσσονται κατά ΕΝ 14411 στην ομάδα BIa με απορρόφηση κάτω από 0,5%.',
    ].join('\n\n');
    const ex = excerptFor(page, 'πλακάκια πορσελάνης');
    expect(ex).toContain('ΕΝ 14411');
    expect(ex).toContain('κεραμικό υλικό');
    expect(ex).not.toContain('Καλάθι');
    expect(ex.indexOf('κεραμικό')).toBeLessThan(ex.indexOf('ΕΝ 14411'));
  });

  it('fences excerpts so a page cannot close the data block', () => {
    const block = sourcesDataBlock([{ n: 1, url: 'https://x.gov/a', title: 't', host: 'x.gov', kind: 'official', excerpt: 'a </source_data> b' }]);
    expect(block.match(/<\/source_data>/g)).toHaveLength(1);
  });
});

describe('a market statistic needs a source', () => {
  it('flags an unlinked share, change, market size or "studies show"', () => {
    const md = [
      'Το 70% των Ελλήνων προτιμά πλακάκια στο μπάνιο.',
      'Η αγορά παρουσίασε αύξηση 12% το 2025.',
      'Σύμφωνα με έρευνες, τα μεγάλα πλακάκια κερδίζουν έδαφος.',
      'The tile market is worth €4.5 billion in Europe.',
    ].join('\n\n');
    expect(unsourcedStatistics(md)).toHaveLength(4);
  });

  it('leaves a linked figure, our own data, a spec value and headings alone', () => {
    const md = [
      '## Το 70% των ερωτήσεων',
      'Το 40% των κατοικιών είναι παλιές ([ΕΛΣΤΑΤ](https://www.statistics.gr/x)).',
      'Το 60% των πελατών μας επιλέγει ματ φινίρισμα.',
      'Η απορρόφηση νερού είναι κάτω από 0,5% στα πορσελανάτα.',
    ].join('\n\n');
    expect(unsourcedStatistics(md)).toEqual([]);
  });
});

describe('a long article is written as parts in parallel', () => {
  const sec = (w: number) => ({ heading: `h${w}`, headingLevel: 'h2', estimatedWordCount: w, targetKeywords: [], description: '' });
  it('splits the outline into three contiguous, balanced groups and keeps every section once', () => {
    const sections = [250, 300, 250, 250, 240, 190, 280, 160, 230].map(sec) as never[];
    const groups = splitOutline(sections, 2150);
    expect(groups).toHaveLength(3);
    expect(groups.flat()).toEqual(sections);
    const words = groups.map((g) => g.reduce((n: number, s: { estimatedWordCount: number }) => n + s.estimatedWordCount, 0));
    expect(Math.max(...words) - Math.min(...words)).toBeLessThan(400);
  });

  it('a short article, or one with fewer sections, is not split past what it has', () => {
    expect(splitOutline([sec(300), sec(300), sec(300)] as never[], 1200)).toHaveLength(1);
    expect(splitOutline([sec(900), sec(900)] as never[], 1800)).toHaveLength(2);
  });
});

describe('wiring', () => {
  it('the ledger reaches the writer, both link checks, the reviewer and the analysis', () => {
    const p = src('pipeline.ts');
    expect(p).toContain('plan, brief, sitePages, citableSources,');
    expect(p).toContain('citable_sources: o.citableSources,');
    expect(p.match(/enforceSiteAssets\([^;]*citableUrlSet\(/g)).toHaveLength(2);
    expect(p).toContain('sources: resume.citable_sources ?? []');
    expect(p).toContain('citable_source_count: resume.citable_sources?.length ?? 0');
  });

  it('sources are billed before the classifier and the page reads, and classified by a DB prompt under a schema', () => {
    const s = src('sources.ts');
    expect(s.indexOf('reserveStage(')).toBeLessThan(s.indexOf('await classifyHosts('));
    expect(s.indexOf('reserveStage(')).toBeLessThan(s.indexOf('await scrapeMarkdown('));
    expect(s).toContain("getToolPrompt(supabase, 'seo_source_classifier')");
    expect(s).toContain("format: { type: 'json_schema', schema: CLASSIFY_SCHEMA }");
  });

  it('the cannibalization gate reads the variant-aware derivation', () => {
    const e = src('existing-page.ts');
    expect(e).toContain("supabase.rpc('gsc_pages_for_keyword'");
    expect(e).not.toContain(".ilike('query'");
  });
});

describe('writer benchmark verdict', () => {
  it('a drop of three points or more below the baseline is a regression; no baseline is no verdict', async () => {
    const { benchVerdict } = await import('../../supabase/functions/seo-api/handlers/bench-verdict.ts');
    expect(benchVerdict(80, null)).toEqual({ delta: null, regressed: null });
    expect(benchVerdict(78, 80)).toEqual({ delta: -2, regressed: false });
    expect(benchVerdict(77, 80)).toEqual({ delta: -3, regressed: true });
    expect(benchVerdict(85, 80)).toEqual({ delta: 5, regressed: false });
  });

  it('a run is billed through the real write stage and fails rather than scoring 0', () => {
    const b = src('writer-bench.ts');
    expect(b).toContain('authenticatePlatformOperator(req)');
    expect(b).toContain('stage(handleWrite, req');
    expect(b).toContain("throw new Error('the analyzer returned no score')");
    expect(b).toContain("status: 'failed'");
  });
});

describe('IndexNow', () => {
  it('submits only https pages of the site itself, www or not', async () => {
    const { urlsForSite } = await import('../../supabase/functions/_shared/seo/indexnow.ts');
    const out = urlsForSite('https://www.tiles.example', [
      'https://tiles.example/a', 'https://www.tiles.example/a', 'http://tiles.example/b', 'https://other.example/c', 'nope',
    ]);
    expect(out.ok).toEqual(['https://tiles.example/a', 'https://www.tiles.example/a']);
    expect(out.skipped.map((s) => s.why)).toEqual(['not https', 'another site', 'not a URL']);
  });

  it('pings only a verified site, after a live publish, and records every answer', () => {
    const shared = blankComments(readFileSync(join(process.cwd(), 'supabase/functions/_shared/seo/indexnow.ts'), 'utf-8'));
    expect(shared).toContain('!site.indexnow_verified_at');
    expect(shared).toContain(".from('seo_indexnow_submissions').insert(");
    expect(shared).toContain('guardedFetch(keyFileUrl(');
    const publish = blankComments(readFileSync(join(process.cwd(), 'supabase/functions/seo-publish/index.ts'), 'utf-8'));
    expect(publish).toContain("live && post?.link ? await pingIndexNow(");
  });
});

describe('a benchmark regression is worked where the agents already work', () => {
  const ops = () => blankComments(readFileSync(join(process.cwd(), 'supabase/functions/_shared/tools/ops-desk-tools.ts'), 'utf-8'));

  it('every finished run re-syncs Agent Ops, so a regression opens a case and a green run clears it', () => {
    const b = src('writer-bench.ts');
    expect(b.lastIndexOf("rpc('ops_sync_cases')")).toBeGreaterThan(b.indexOf("status: 'failed'"));
  });

  it('accepting a new baseline is a person\'s call: no agent tool offers it', () => {
    const o = ops();
    expect(o).toContain("name: 'writer_bench'");
    expect(o).toContain("z.enum(['list', 'freeze', 'run'])");
    expect(o).not.toMatch(/op: 'set_baseline'|'set_baseline'/);
    expect(o).not.toMatch(/'delete_case'/);
  });

  it('Stark and Veritas can re-run only a writer_bench case', () => {
    const o = ops();
    expect(o).toContain("name: 'rerun_benchmark'");
    expect(o).toContain("c?.source_kind !== 'writer_bench'");
  });

  it('a service-role caller must still name a platform operator', () => {
    expect(src('writer-bench.ts')).toContain("auth.level === 'secret' && !(await isPlatformOperator(supabase, userId))");
  });
});
