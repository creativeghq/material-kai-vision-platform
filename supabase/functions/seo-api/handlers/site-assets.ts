/** Pure rules for links and photos pointing at an article's own site (unit-tested). */

import { newDefects } from './text-defects.ts';
import { normalizeSourceUrl, ruleHostKind } from '../../_shared/seo/citableSources.generated.ts';

const LINK_RE = /(?<!!)\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
const IMAGE_RE = /!\[[^\]]*\]\(([^)\s]+)\)/g;
const CAPTION_RE = /^([ \t]*!\[[^\]]*\]\([^)\s]+\)[ \t]*)\n[ \t]*(?:\*[^*\n][^\n]*\*|_[^_\n][^\n]*_)[ \t]*$/gm;

export const trimSlash = (u: string): string => u.replace(/\/+$/, '');

const GREEKLISH_PAIRS: [string, string][] = [['ου', 'ou'], ['θ', 'th'], ['χ', 'ch'], ['ψ', 'ps']];
const GREEKLISH: Record<string, string> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n',
  ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', ω: 'o',
};
const SLUG_STOPWORDS = new Set(['stin', 'ston', 'stis', 'stous', 'tous', 'tis', 'gia', 'kai', 'apo', 'me', 'the', 'and', 'for', 'with']);

/** A keyword as the words of a Greeklish URL slug: «πλακάκια terrazzo» → plakakia, terrazzo. */
export function slugTerms(text: string): string[] {
  let s = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  for (const [gr, lat] of GREEKLISH_PAIRS) s = s.split(gr).join(lat);
  s = [...s].map((c) => GREEKLISH[c] ?? c).join('');
  return [...new Set(s.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !SLUG_STOPWORDS.has(w)))];
}

export function hostOf(u: string): string | null {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** The facts a page states: content lines from its stored text, not navigation, menus or buttons. */
const isSpecLabel = (l: string) => l.length >= 3 && /\p{L}/u.test(l) && !/[\d()→|]/.test(l);
const isSpecValue = (l: string) => l.length <= 40 && /^[<>≤≥≈~±]?\s*\d/.test(l) && /[^\d\s]/.test(l) && !/→/.test(l);

export function pageFacts(contentText: string | null | undefined, maxChars = 1500): string | null {
  if (!contentText) return null;
  const kept: string[] = [];
  let size = 0;
  const lines = contentText.split('\n').slice(1).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (let i = 0; i < lines.length && size < maxChars; i++) {
    const line = lines[i];
    // A label and its value on separate short lines ("Water absorption" / "<0,5%") are one fact.
    const value = lines[i + 1];
    if (line.length < 20 && value && isSpecLabel(line) && isSpecValue(value)) {
      kept.push(`${line}: ${value}`);
      size += line.length + value.length + 3;
      i += 1;
      continue;
    }
    if (line.length < 20 || !/[.,:;·×–\d]/.test(line) || /→/.test(line)) continue;
    kept.push(line);
    size += line.length + 1;
  }
  return kept.length ? kept.join('\n').slice(0, maxChars) : null;
}

export interface ReviewEdit { find: string; replace: string; kind: string; note?: string }

/** A correction of fact is applied even when it leaves a style slip: the analyzer reports the slip, a wrong fact would stay. */
const FACT_EDIT_KINDS = new Set([
  'unsupported_claim', 'wrong_fact', 'arithmetic', 'relationship_claim', 'contradiction', 'link', 'meta', 'photo_description',
]);

/** The words of a page's last URL segment that can name it in prose (cersanit-terrazzo-stone-2-0 → cersanit, terrazzo, stone). */
export function slugNameWords(url: string): string[] {
  const last = trimSlash(url).split('/').pop() ?? '';
  return decodeURIComponent(last).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
}

/** The pages a piece of text uses: it links one, shows one of its photos, or names every word of its slug. */
export function pagesNamedIn<P extends { url: string; images: { src: string }[] }>(text: string, pages: P[]): P[] {
  const lower = text.toLowerCase();
  return pages.filter((p) => {
    const words = slugNameWords(p.url);
    return text.includes(trimSlash(p.url)) || p.images.some((i) => text.includes(i.src))
      || (words.length >= 2 && words.every((w) => lower.includes(w)));
  });
}

/** Every image in the markdown as src → its alt text. */
export function imageAlts(markdown: string): Map<string, string> {
  return new Map([...markdown.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)].map((m) => [m[2], m[1]] as const));
}

/**
 * Reviewer edits by exact match: only text found once, and only if every URL in it survives — except
 * that an unsupported-claim edit may drop a link to a cited source (`droppable`), taking the claim with it.
 */
export function applyReviewEdits(
  markdown: string,
  edits: ReviewEdit[],
  droppable: Set<string> = new Set(),
): { markdown: string; applied: ReviewEdit[]; skipped: (ReviewEdit & { why: string })[] } {
  let out = markdown;
  const applied: ReviewEdit[] = [];
  const skipped: (ReviewEdit & { why: string })[] = [];
  for (const e of edits) {
    if (!e.find || e.find === e.replace) {
      skipped.push({ ...e, why: 'empty or unchanged' });
      continue;
    }
    const count = out.split(e.find).length - 1;
    if (count !== 1) {
      skipped.push({ ...e, why: count === 0 ? 'text not found' : 'text not unique' });
      continue;
    }
    const urls = [...e.find.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
    const mayDrop = (u: string) => e.kind === 'unsupported_claim' && droppable.has(u);
    if (urls.some((u) => !e.replace.includes(`](${u})`) && !mayDrop(u))) {
      skipped.push({ ...e, why: 'would drop a link or image' });
      continue;
    }
    const next = out.replace(e.find, () => e.replace);
    const introduced = FACT_EDIT_KINDS.has(e.kind) ? [] : newDefects(out, next);
    if (introduced.length) {
      skipped.push({ ...e, why: `would introduce ${introduced[0].kind}: «${introduced[0].text}»` });
      continue;
    }
    out = next;
    applied.push(e);
  }
  return { markdown: out, applied, skipped };
}

/** Every link (not image) in the markdown whose host is `siteHost`. */
export function siteLinkUrls(markdown: string, siteHost: string): string[] {
  return [...markdown.matchAll(LINK_RE)].map((m) => m[2]).filter((u) => hostOf(u) === siteHost);
}

/** Markdown links (not images) whose host is the article's own site. */
export function countSiteLinks(markdown: string, siteUrl?: string | null): number {
  const host = siteUrl ? hostOf(siteUrl) : null;
  return host ? siteLinkUrls(markdown, host).length : 0;
}

/** Government, EU and standards-body sites: linkable whether or not research read them. */
export function isOfficialHost(host: string | null): boolean {
  const kind = ruleHostKind(host);
  return kind === 'official' || kind === 'standards';
}

/**
 * The anchor names something (a capitalised name, not its first word) that the target page's title
 * and URL never mention: «πλακάκια στο Ρέθυμνο» pointing at the Athens copy of a page.
 */
export function anchorNamesOtherPlace(anchor: string, target: string): boolean {
  const fold = (x: string) => x.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const haystack = fold(target);
  const words = anchor.trim().split(/\s+/).slice(1);
  return words.some((w) => {
    const clean = w.replace(/[^\p{L}]/gu, '');
    if (clean.length < 4 || clean[0] !== clean[0].toUpperCase() || clean[0] === clean[0].toLowerCase()) return false;
    return !haystack.includes(fold(clean).slice(0, 5));
  });
}

export interface UnwrappedLink {
  text: string;
  url: string;
  why: 'another site' | 'source already linked' | 'anchor names another place' | 'page already linked' | 'not a live page of the site';
}

export interface SiteAssetResult { markdown: string; removedImages: number; unlinked: number; unwrapped: UnwrappedLink[] }

/**
 * Keep a photo only if it is one we offered, and only its first placement; keep a link to our own
 * site only if it names a live page, and only its first link. Another site stays linked only when
 * it is official or its exact URL is in the run's citable sources (`citable`, normalised URLs).
 * An offending link is unwrapped to its anchor text, so the sentence survives.
 */
export function applySiteAssetRules(
  markdown: string,
  siteHost: string,
  livePages: Set<string>,
  /** Offered photo URL → the description it is published with (its checked alt). */
  photos: Map<string, string>,
  /** Our page URL (no trailing slash) → its title, for checking what an anchor names. */
  titles: Map<string, string> = new Map(),
  citable: Set<string> = new Set(),
): SiteAssetResult {
  let removedImages = 0;
  const unwrapped: UnwrappedLink[] = [];
  const unwrap = (text: string, url: string, why: UnwrappedLink['why']) => {
    unwrapped.push({ text, url, why });
    return text.replace(/^\s*SOURCE:\s*/i, '');
  };
  const placed = new Set<string>();
  // A caption is the model describing a photo it never saw: the line right under an image goes.
  let out = markdown.replace(CAPTION_RE, '$1');
  out = out.replace(IMAGE_RE, (_img, src: string) => {
    if (photos.has(src) && !placed.has(src)) {
      placed.add(src);
      return `![${photos.get(src)!.replace(/[[\]]/g, '')}](${src})`;
    }
    removedImages += 1;
    return '';
  });
  if (removedImages) out = out.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
  const linked = new Set<string>();
  const cited = new Set<string>();
  out = out.replace(LINK_RE, (link, text: string, url: string) => {
    if (hostOf(url) !== siteHost) {
      const key = normalizeSourceUrl(url);
      if (!isOfficialHost(hostOf(url)) && !(key && citable.has(key))) return unwrap(text, url, 'another site');
      if (key && cited.has(key)) return unwrap(text, url, 'source already linked');
      if (key) cited.add(key);
      return link.replace(/^\[\s*SOURCE:\s*/i, '[');
    }
    const key = trimSlash(url);
    const title = titles.get(key);
    if (title && anchorNamesOtherPlace(text, `${title} ${key}`)) return unwrap(text, url, 'anchor names another place');
    if (livePages.has(key) && !linked.has(key)) {
      linked.add(key);
      return link;
    }
    return unwrap(text, url, linked.has(key) ? 'page already linked' : 'not a live page of the site');
  });
  return { markdown: out, removedImages, unlinked: unwrapped.length, unwrapped };
}

/** A path under another language's prefix (/en/… for an el article) is that language's copy. */
export function inArticleLanguage(url: string, languageCode: string | null): boolean {
  if (!languageCode) return true;
  const first = new URL(url).pathname.split('/')[1] ?? '';
  return !/^[a-z]{2}$/.test(first) || first === languageCode.toLowerCase().slice(0, 2);
}
