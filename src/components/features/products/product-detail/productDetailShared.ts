import { titleCaseDisplay } from '@/components/features/products/productSpecDisplay';

// Helper to extract value from {value, confidence} objects or plain values
export const extractValue = (val: unknown): string | undefined => {
  if (val === null || val === undefined) return undefined;

  // Handle {value, confidence} wrapper objects
  if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
    const innerValue = (val as Record<string, unknown>).value;

    // If inner value is null/undefined, return undefined
    if (innerValue === null || innerValue === undefined) return undefined;

    // If inner value is an object (dictionary), format it nicely
    if (typeof innerValue === 'object' && !Array.isArray(innerValue)) {
      // Format as "key: value" pairs
      const entries = Object.entries(innerValue as Record<string, unknown>);
      if (entries.length === 0) return undefined;
      return entries.map(([k, v]) => `${k}: ${v}`).join(', ');
    }

    // If inner value is an array, join it
    if (Array.isArray(innerValue)) {
      return innerValue.join(', ');
    }

    return String(innerValue);
  }

  // Handle plain arrays
  if (Array.isArray(val)) return val.join(', ');

  // Handle plain objects (dictionaries)
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return undefined;
    return entries.map(([k, v]) => `${k}: ${v}`).join(', ');
  }

  return String(val);
};

// Display normalizers — upstream extractors emit inconsistent casing
// ("matte" vs "Matte") and size formatting ("11,8X11,8" vs "11,8x11,8 cm").
// Source data is left intact; we normalize at the render boundary.
export const DISPLAY_SENTINEL = '—';

export const GROUT_BRANDS = ['mapei', 'kerakoll', 'isomat', 'technica'] as const;

export const isSentinel = (s: string | undefined): boolean =>
  !s || s === DISPLAY_SENTINEL || s === 'N/A';

export const normColor = (s: string): string =>
  isSentinel(s) ? DISPLAY_SENTINEL : titleCaseDisplay(s.trim());

export const normSize = (s: string): string => {
  if (isSentinel(s)) return DISPLAY_SENTINEL;
  return s
    .trim()
    .replace(/(\d)\s*[xX×]\s*(\d)/g, '$1x$2')
    .replace(/\s+/g, ' ');
};

export const normVariantName = (s: string): string =>
  isSentinel(s) ? DISPLAY_SENTINEL : s.trim().toUpperCase();

// Safe string extraction for direct JSX rendering (prevents React error #310)
export const safeString = (val: unknown, fallback = ''): string => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
    const innerValue = (val as Record<string, unknown>).value;
    return innerValue != null ? String(innerValue) : fallback;
  }
  if (typeof val === 'object') return fallback;
  return String(val);
};
