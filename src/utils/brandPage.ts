export const brandPageUrl = (websiteId: string | null | undefined): string =>
  websiteId ? `/websites/${websiteId}?section=brand` : '/profile?tab=websites&brand=company';

export const DEFAULT_BRAND_URL = '/profile?tab=websites&brand=default';
