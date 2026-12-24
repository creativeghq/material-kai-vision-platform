export type VatPeriodState =
  | 'open' | 'unknown' | 'credit' | 'nil' | 'paid'
  | 'not_recorded' | 'to_file' | 'overdue' | 'part_paid' | 'to_pay' | 'small_debit';

export type VatOutcomeSource = 'filed' | 'estimate' | 'open';
export type VatCreditInSource = 'recorded' | 'assumed_none' | 'carried' | 'unknown';
export type VatAadeStatus = 'ok' | 'no_data' | 'not_collected' | 'collector_failed' | 'not_connected';

export interface VatTimelinePeriod {
  period_start: string;
  period_end: string;
  period_id: string | null;
  aade: {
    status: VatAadeStatus | string;
    docs: number;
    output_vat: number | null;
    input_vat: number | null;
    unclassified_input_vat: number | null;
    adjustments: number | null;
    net_input_vat: number | null;
    balance: number | null;
  };
  credit_in: number | null;
  debit_in: number | null;
  credit_in_source: VatCreditInSource;
  estimate: number | null;
  outcome: number | null;
  source: VatOutcomeSource;
  difference_vs_aade: number | null;
  payable: number | null;
  credit_out: number | null;
  debit_out: number | null;
  paid: number;
  last_paid_on: string | null;
  due_on: string;
  second_due_on: string | null;
  first_instalment: number | null;
  instalments_allowed: boolean;
  remaining: number | null;
  next_instalment: number | null;
  next_due_on: string;
  instalments: 1 | 2;
  payment_code: string | null;
  filed_on: string | null;
  plans: VatObligationPlan[];
  state: VatPeriodState | string;
}

/** A filed return's instalment, held as a planned payment (Finance → Planning). */
export interface VatObligationPlan {
  id: string;
  instalment_no: 1 | 2 | null;
  amount: number;
  scheduled_for: string;
  status: 'planned' | 'overdue' | 'paid';
  payment_code: string | null;
  paid_on: string | null;
  method: string | null;
  settled_outside: boolean | null;
}

export interface VatTimeline {
  year: number;
  period_months: 1 | 3;
  today: string;
  opening_credit_recorded: boolean;
  chain_starts: string;
  source: {
    connected: boolean;
    fetched_at: string | null;
    covered_from: string | null;
    covered_to: string | null;
    last_status: string | null;
  };
  periods: VatTimelinePeriod[];
}

export interface VatPeriodDetail {
  from: string;
  to: string;
  fields: Record<string, number>;
  purchases_not_fully_deducted: {
    id: string; issuer: string | null; doc_type: string | null; issue_date: string;
    document_vat: number; deductible_vat: number; not_deducted: number; in_aade: boolean;
  }[];
  not_deducted_total: number;
  unclassified: { mark: string | null; issue_date: string; issuer: string | null; vat: number }[];
  not_in_platform: { mark: string; issue_date: string; fields: Record<string, number> }[];
}

type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const STATE: Record<VatPeriodState, { label: string; tone: Tone; hint: string }> = {
  open: { label: 'In Progress', tone: 'neutral', hint: 'The period has not ended yet. The figures grow as documents reach myDATA.' },
  unknown: { label: 'Unknown', tone: 'warning', hint: 'AADE has not given us this period’s VAT data, so there is no figure to show.' },
  credit: { label: 'Credit Carried', tone: 'neutral', hint: 'Nothing to pay. The credit moves to the next period’s return.' },
  nil: { label: 'Nothing To Pay', tone: 'neutral', hint: 'Sales VAT and deductible purchase VAT cancel out.' },
  paid: { label: 'Paid', tone: 'success', hint: 'The payments recorded cover the amount due.' },
  not_recorded: { label: 'Return Not Recorded', tone: 'warning', hint: 'The deadline has passed and no filed return is recorded here. The amount shown is AADE’s pre-fill.' },
  to_file: { label: 'To File', tone: 'info', hint: 'The return is due. The amount shown is AADE’s pre-fill until the filed return is recorded.' },
  overdue: { label: 'Overdue', tone: 'error', hint: 'The due date has passed and the payments recorded do not cover it.' },
  part_paid: { label: 'Part Paid', tone: 'warning', hint: 'Some of the amount due is paid.' },
  to_pay: { label: 'To Pay', tone: 'info', hint: 'The return is filed and the amount is not paid yet.' },
  small_debit: { label: 'Carried (≤ €30)', tone: 'neutral', hint: 'A balance of €30 or less is not paid. It moves to the next return (field 483).' },
};

export function vatStateOf(state: string): { label: string; tone: Tone; hint: string } {
  return STATE[state as VatPeriodState] ?? STATE.unknown;
}

// Labels of the 2025 Φ2 form ("050 Φ.Π.Α. έκδοση 2025").
const FIELD_LABEL: Record<string, string> = {
  '301': 'Taxable Outputs 13%', '302': 'Taxable Outputs 6%', '303': 'Taxable Outputs 24%',
  '304': 'Taxable Outputs 9% (Aegean)', '305': 'Taxable Outputs 4% (Aegean)', '306': 'Taxable Outputs 17% (Aegean)',
  '331': 'Output VAT 13%', '332': 'Output VAT 6%', '333': 'Output VAT 24%',
  '334': 'Output VAT 9% (Aegean)', '335': 'Output VAT 4% (Aegean)', '336': 'Output VAT 17% (Aegean)',
  '342': 'Intra-EU Supplies of Goods', '345': 'Intra-EU Supplies of Services', '348': 'Exports',
  '349': 'Other Outputs Without VAT, With Deduction Right', '310': 'Exempt Outputs Without Deduction Right',
  '361': 'Domestic Purchases & Expenses', '362': 'Fixed Assets', '363': 'Other Imports',
  '364': 'Intra-EU Acquisitions of Goods', '365': 'Intra-EU Services Received', '366': 'Other Reverse-Charge Purchases',
  '381': 'VAT on Domestic Purchases & Expenses', '382': 'VAT on Fixed Assets', '383': 'VAT on Other Imports',
  '384': 'VAT on Intra-EU Acquisitions', '385': 'VAT on Intra-EU Services Received', '386': 'VAT on Other Reverse-Charge Purchases',
  '402': 'Other Amounts Added', '407': 'Prior-Year Adjustments to Deduct',
  '411': 'Pro-Rata Reduction', '422': 'Other Amounts Deducted', '423': 'Prior-Year Adjustments Payable',
  Unclassified361: 'Purchases Not Yet Classified',
  Unclassified381: 'VAT on Purchases Not Yet Classified',
};

export function vatFieldLabel(code: string): string {
  return FIELD_LABEL[code] ?? `Φ2 Field ${code}`;
}

export type VatFieldGroup = 'output' | 'exempt' | 'input' | 'add' | 'subtract';

const ADD = new Set(['402', '407']);
const SUBTRACT = new Set(['411', '422', '423']);
const EXEMPT = new Set(['342', '345', '348', '349', '310']);

export function vatFieldGroup(code: string): VatFieldGroup {
  if (ADD.has(code)) return 'add';
  if (SUBTRACT.has(code)) return 'subtract';
  if (EXEMPT.has(code)) return 'exempt';
  const n = Number(code.replace(/^Unclassified/, ''));
  return code.startsWith('Unclassified') || (n >= 361 && n <= 399) ? 'input' : 'output';
}

/** VAT boxes carry tax; the others carry the value it was charged on. */
export function isVatAmountField(code: string): boolean {
  const n = Number(code.replace(/^Unclassified/, ''));
  return (n >= 331 && n <= 339) || (n >= 381 && n <= 389) || ADD.has(code) || SUBTRACT.has(code);
}

type FieldRow = { code: string; label: string; amount: number; isVat: boolean };

export function groupVatFields(fields: Record<string, number>): Record<VatFieldGroup, FieldRow[]> {
  const out: Record<VatFieldGroup, FieldRow[]> = { output: [], exempt: [], input: [], add: [], subtract: [] };
  for (const [code, amount] of Object.entries(fields)) {
    if (!Number(amount)) continue;
    out[vatFieldGroup(code)].push({ code, label: vatFieldLabel(code), amount: Number(amount), isVat: isVatAmountField(code) });
  }
  const order = (c: string) => Number(c.replace(/^Unclassified/, '')) + (c.startsWith('Unclassified') ? 0.5 : 0);
  for (const g of Object.values(out)) g.sort((a, b) => order(a.code) - order(b.code));
  return out;
}

export function vatPeriodLabel(start: string, months: number): string {
  const d = new Date(`${start}T00:00:00`);
  if (months === 3) return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

const ATTENTION: VatPeriodState[] = ['overdue', 'part_paid', 'to_pay', 'to_file', 'not_recorded'];

export function nextVatAction(periods: VatTimelinePeriod[]): VatTimelinePeriod | null {
  const due = periods.filter((p) => ATTENTION.includes(p.state as VatPeriodState));
  if (due.length === 0) return null;
  return [...due].sort((a, b) => ATTENTION.indexOf(a.state as VatPeriodState) - ATTENTION.indexOf(b.state as VatPeriodState)
    || a.due_on.localeCompare(b.due_on))[0];
}

export function latestClosedPeriod(periods: VatTimelinePeriod[]): VatTimelinePeriod | null {
  const closed = periods.filter((p) => p.source !== 'open' && p.outcome != null);
  return closed.length ? closed[closed.length - 1] : null;
}
