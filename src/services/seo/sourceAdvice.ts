import type { SourceHostKind } from './citableSources';

/** What to do about a site assistants cite instead of yours, by what kind of site it is. */
export const SOURCE_KIND_ADVICE: Record<SourceHostKind, string> = {
  directory: 'Claim or complete your listing there.',
  community: 'Answer the question there, as yourself.',
  publication: 'Offer a story, figures or an expert quote.',
  association: 'Join, or ask to be listed as a member.',
  commercial: 'A rival: answer the same question better on your own page.',
  service: 'A rival or a partner: answer it on your page, or ask for a mention.',
  manufacturer: 'If you work with them, ask to be listed as a partner.',
  official: 'Cannot be replaced: cite it on your page.',
  standards: 'Cannot be replaced: cite it on your page.',
  academic: 'Cannot be replaced: cite it on your page.',
  reference: 'Cannot be replaced: cite it on your page.',
  unknown: 'Open it and see what it is.',
};
