/** The website's score report, narrowed field by field before it reaches the database (#722). */

const KINDS = new Set(['facts', 'prices', 'content']);
const WEIGHTS = new Set(['high', 'medium', 'low']);
const GRADES = new Set(['A', 'B', 'C', 'D']);
const KEY = /^[a-z0-9][a-z0-9-]{0,119}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Obj = Record<string, unknown>;

export class ReportError extends Error {}

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const list = (v: unknown, max: number): Obj[] => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.slice(0, max) : null);
const link = (v: unknown): string | null => (typeof v === 'string' && v.length <= 1000 && /^https?:\/\/[^\s<>"]+$/i.test(v) ? v : null);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
/** A score that is missing or out of range is NOT MEASURED (null), never 0. */
const score = (v: unknown): number | null => (typeof v === 'number' && v >= 0 && v <= 100 ? v : null);

function key(v: unknown, what: string): string {
  if (typeof v !== 'string' || !KEY.test(v)) throw new ReportError(`${what} is not a valid key`);
  return v;
}

function kind(v: unknown): string {
  if (!KINDS.has(String(v))) throw new ReportError('kind is not facts, prices or content');
  return String(v);
}

function measure(m: Obj) {
  const value = typeof m.value === 'number' && Number.isFinite(m.value) ? m.value : str(m.value, 80);
  return { label: str(m.label, 80) ?? '', value, of: count(m.of) };
}

function factory(f: Obj) {
  return {
    slug: key(f.slug, 'factory slug'),
    name: str(f.name, 200) ?? String(f.slug),
    site: link(f.site),
    series_count: count(f.series_count) ?? 0,
    next_step: str(f.next_step, 300),
    sources: Array.isArray(f.sources) ? f.sources.map(link).filter(Boolean).slice(0, 80) : [],
    series: list(f.series, 2000).map((s) => ({
      slug: key(s.slug, 'series slug'), name: str(s.name, 200) ?? String(s.slug),
      facts: score(s.facts), prices: score(s.prices), own_chars: count(s.own_chars),
    })),
    findings: list(f.findings, 5000).map((n) => ({
      case: key(n.case, 'finding case'), series: n.series ? key(n.series, 'finding series') : '',
      // A question to the maker names every series it is about.
      series_name: str(n.series_name, 4000), detail: str(n.detail, 2000) ?? '', url: link(n.url),
      reviewed_on: day(n.reviewed_on), review_note: day(n.reviewed_on) && str(n.review_note, 500),
    })),
    scores: list(f.scores, 3).map((s) => ({
      kind: kind(s.kind), score: score(s.score), grade: GRADES.has(String(s.grade)) ? String(s.grade) : null,
      next_step: str(s.next_step, 300), checked_on: day(s.checked_on),
      checked_sample: count(s.checked_sample), checked_wrong: count(s.checked_wrong),
      measures: list(s.measures, 20).map(measure),
    })),
  };
}

/** What `website_quality_ingest` stores. Throws ReportError on a report that must not be stored at all. */
export function parseWebsiteReport(body: unknown) {
  const b = obj(body);
  if (typeof b.id !== 'string' || !UUID.test(b.id)) throw new ReportError('id must be a uuid');
  const base = { id: b.id, product_type: key(b.product_type, 'product_type'), commit: str(b.commit, 64) };
  if (b.status === 'failed') return { ...base, status: 'failed' as const, error: str(b.error, 2000) };
  if (b.status !== 'completed') throw new ReportError('status must be completed or failed');
  if (typeof b.scored_at !== 'string' || Number.isNaN(Date.parse(b.scored_at))) throw new ReportError('scored_at must be a timestamp');
  const factories = list(b.factories, 1000).map(factory);
  // An empty list would mark every factory as gone from the website.
  if (!factories.length) throw new ReportError('a completed report names at least one factory');
  return {
    ...base,
    status: 'completed' as const,
    scored_at: b.scored_at,
    cases: list(b.cases, 200).map((c) => {
      if (!WEIGHTS.has(String(c.weight))) throw new ReportError('case weight is not high, medium or low');
      return {
        key: key(c.key, 'case key'), kind: kind(c.kind), weight: String(c.weight), title: str(c.title, 120) ?? String(c.key),
        description: str(c.description, 500) ?? '', is_gap: c.is_gap === true, is_question: c.is_question === true, checked: c.checked === true,
      };
    }),
    factories,
  };
}
