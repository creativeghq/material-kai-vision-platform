/** A count as text for `HubLead`, or a dash while it is loading or could not be read. */
export const figure = (value: number | null | undefined, known = true): string =>
  known && value != null && Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—';
