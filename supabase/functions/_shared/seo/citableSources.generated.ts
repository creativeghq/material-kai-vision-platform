// GENERATED MIRROR of src/services/seo/citableSources.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.


export const SOURCE_HOST_KINDS = [
  'official',
  'standards',
  'academic',
  'reference',
  'association',
  'publication',
  'commercial',
  'manufacturer',
  'service',
  'directory',
  'community',
  'unknown',
] as const;
export type SourceHostKind = (typeof SOURCE_HOST_KINDS)[number];

export const CITABLE_HOST_KINDS: readonly SourceHostKind[] = [
  'official',
  'standards',
  'academic',
  'reference',
  'association',
  'publication',
];

export const SOURCE_HOST_KIND_LABELS: Record<SourceHostKind, string> = {
  official: 'Government Or Public Body',
  standards: 'Standards Body',
  academic: 'University Or Research',
  reference: 'Encyclopedia Or Reference',
  association: 'Trade Or Professional Association',
  publication: 'Independent Publication',
  commercial: 'Shop Or Marketplace',
  manufacturer: 'Manufacturer Or Brand',
  service: 'Service Business',
  directory: 'Business Directory',
  community: 'Forum, Social Or Video',
  unknown: 'Unclassified',
};

export function isCitableKind(kind: string | null | undefined): boolean {
  return !!kind && (CITABLE_HOST_KINDS as readonly string[]).includes(kind);
}

export function sourceHost(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** One spelling per page: host without www, path without trailing slash, query kept, fragment dropped. */
export function normalizeSourceUrl(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path}${u.search}`;
  } catch {
    return null;
  }
}

const OFFICIAL = /(^|\.)(gov|gouv|gob|govt|mil)(\.[a-z]{2,3})?$|\.gov\.[a-z]{2}$|\.int$|(^|\.)europa\.eu$/;
const STANDARDS = /(^|\.)(iso\.org|cen\.eu|cenelec\.eu|iec\.ch|din\.de|elot\.gr|bsigroup\.com|ansi\.org|astm\.org|afnor\.org|uni\.com)$/;
const ACADEMIC = /(^|\.)edu(\.[a-z]{2})?$|\.ac\.[a-z]{2}$/;
const REFERENCE = /(^|\.)(wikipedia\.org|britannica\.com)$/;

/** The kind a host's name alone settles; null when only reading the site can tell. */
export function ruleHostKind(host: string | null | undefined): SourceHostKind | null {
  if (!host) return null;
  const h = host.toLowerCase().replace(/^www\./, '');
  if (STANDARDS.test(h)) return 'standards';
  if (OFFICIAL.test(h)) return 'official';
  if (ACADEMIC.test(h)) return 'academic';
  if (REFERENCE.test(h)) return 'reference';
  return null;
}
