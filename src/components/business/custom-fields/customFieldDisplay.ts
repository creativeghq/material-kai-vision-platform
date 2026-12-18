import { formatMoney, formatNumber } from '@/utils/decimal';
import type { CustomFieldConditions } from '@/config/customFieldConditions';
import type { CustomFieldDefinition, CustomFieldOption } from '@/services/customFieldsService';

/** Tinted tag variants an option may carry; never a saturated fill. */
export const OPTION_TONES = ['neutral', 'info', 'success', 'warning', 'error'] as const;
export type OptionTone = (typeof OPTION_TONES)[number];

export const OPTION_TONE_LABELS: Record<OptionTone, string> = {
  neutral: 'Grey', info: 'Blue', success: 'Green', warning: 'Amber', error: 'Red',
};

/** Capabilities a restricted field may require, with the names the manager shows. */
export const ACCESS_CAPABILITY_LABELS: Record<string, string> = {
  'workspace.manage': 'Owners And Admins',
  'finance.operate': 'Finance Managers',
  'finance.manage': 'Finance Team',
  'sales.team.view': 'Sales Managers',
  'crm.view': 'CRM Users',
  'quotes.use': 'Quote Users',
  'projects.use': 'Project Users',
  'hr.manage': 'HR Managers',
  'hr.view': 'HR Team',
  'warehouse.manage': 'Warehouse Team',
  'realestate.listings.manage': 'Listing Managers',
  'marketing.email': 'Marketing Team',
};

export const isEmptyCustomValue = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export const hasIncompleteCondition = (c: CustomFieldConditions | null | undefined): boolean =>
  (c?.all ?? []).some((r) => r.op !== 'is_set' && r.op !== 'is_empty' && isEmptyCustomValue(r.value));

export function optionFor(def: CustomFieldDefinition, value: string): CustomFieldOption | undefined {
  return def.options.find((o) => o.value === value);
}

/** The label of an option in a language, falling back to the base label. */
export function optionLabel(o: CustomFieldOption | undefined, value: string, lang?: string): string {
  if (!o) return value;
  const base = (lang && o.label_i18n?.[lang]) || o.label;
  return o.archived ? `${base} (archived)` : base;
}

export function definitionLabel(def: { label: string; label_i18n?: Record<string, string> }, lang?: string): string {
  return (lang && def.label_i18n?.[lang]) || def.label;
}

/** Text form of a stored value, for list cells, documents and the read view. References need a lookup map. */
export function formatCustomValue(
  def: CustomFieldDefinition,
  value: unknown,
  opts: { lang?: string; referenceLabels?: Record<string, string>; locale?: string } = {},
): string {
  if (isEmptyCustomValue(value)) return '—';
  const locale = opts.locale ?? 'en-GB';
  switch (def.storage_kind) {
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) return String(value);
      const decimals = typeof def.config.decimals === 'number' ? def.config.decimals : undefined;
      if (def.control === 'currency') return formatMoney(n, def.config.currency_code || 'EUR');
      const text = decimals !== undefined ? formatNumber(n, { decimals }) : formatNumber(n, { maxDecimals: 6 });
      return def.control === 'percent' ? `${text}%` : text;
    }
    case 'date': {
      const s = String(value);
      const [y, m, d] = s.split('-').map(Number);
      if (!y || !m || !d) return s;
      return new Date(y, m - 1, d).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
    }
    case 'boolean':
      return value === true ? 'Yes' : value === false ? 'No' : String(value);
    case 'select':
      return optionLabel(optionFor(def, String(value)), String(value), opts.lang);
    case 'multiselect':
      return (Array.isArray(value) ? value : [value]).map((v) => optionLabel(optionFor(def, String(v)), String(v), opts.lang)).join(', ');
    case 'reference': {
      const ids = Array.isArray(value) ? value : [value];
      return ids.map((id) => opts.referenceLabels?.[String(id)] ?? 'Removed record').join(', ');
    }
    default:
      return String(value);
  }
}
