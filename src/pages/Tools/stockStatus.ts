/** The sources spell it `in_stock`, `In stock`, `unavailable`, `Μη διαθέσιμο`. */
export function stockStatus(availability: string | null): 'in' | 'out' | null {
  const norm = (availability ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (/\b(out of stock|sold out|unavailable|not available|discontinued)\b|\boutofstock\b|εκτος|εξαντλ|μη διαθεσιμ/.test(norm)) return 'out';
  if (/\b(in ?stock|available)\b|διαθεσιμ|ετοιμοπαραδοτ/.test(norm)) return 'in';
  return null;
}
