/** The VAT return's vocabulary. Import-free: Reports and the return panel share it. */

export interface VatRateRow {
  section: string;
  vat_rate: number | null;
  net: number | null;
  vat: number | null;
  doc_count: number;
}

export interface VatExplainTerm { count: number; net: number; vat: number }

export interface VatReturnSnapshot {
  period: { from: string; to: string; months: number; aligned_to_months: boolean };
  ours: {
    rates: VatRateRow[];
    output_vat: number; input_vat: number; payable: number;
    income_net: number; expense_net: number; doc_count: number;
    unconverted_docs?: number;
    status: string;
  };
  aade: {
    income_net: number | null; income_vat: number | null; income_docs: number | null;
    expense_net: number | null; expense_vat: number | null; expense_docs: number | null;
    payable: number | null;
    income_status: string; expense_status: string;
  };
  difference: {
    income_net: number | null; expense_net: number | null; payable: number | null;
    income_residual: number | null; expense_residual: number | null;
  };
  explained: {
    unbooked_expenses: VatExplainTerm;
    untransmitted_invoices: VatExplainTerm;
    bills_without_inbound: VatExplainTerm;
    /** Absent from a snapshot read before these terms existed. */
    issued_elsewhere?: VatExplainTerm;
    unbooked_supplier_credits?: VatExplainTerm;
    unclassified_acquisitions?: VatExplainTerm;
    deviations: {
      declared_count: number; declared_amount: number;
      undeclared_count: number; undeclared_amount: number;
    };
  };
  prefill_period_id: string | null;
}

import { aadeVerdict } from '@/modules/finance/pnlStatus';

const RATE = (rate: number | null) => (rate == null ? '—' : `${Number(rate)}%`);

/** One verdict for a figure built from BOTH sides: the side that could not be read decides. */
export function worseAadeStatus(a: string, b: string): string {
  const va = aadeVerdict(a); const vb = aadeVerdict(b);
  if (va.hasFigures !== vb.hasFigures) return va.hasFigures ? b : a;
  if (a === 'partial' || b === 'partial') return 'partial';
  return a;
}

/** The reverse charge is TWO lines because it is two entries: declared, then reclaimed. */
export function vatReturnLineLabel(section: string, rate: number | null): string {
  switch (section) {
    case 'output': return `Sales @ ${RATE(rate)}`;
    case 'output_credit': return 'Less: customer credit notes';
    case 'input': return 'Purchases (supplier bills)';
    case 'input_credit': return 'Less: supplier credit notes';
    case 'reverse_charge_output': return 'Intra-EU acquisitions — VAT self-assessed';
    case 'reverse_charge_input': return 'Intra-EU acquisitions — VAT reclaimed';
    case 'unconverted': return 'Not included: foreign-currency documents with no exchange rate';
    default: return section;
  }
}

const SECTION_ORDER = [
  'output', 'output_credit', 'input', 'input_credit',
  'reverse_charge_output', 'reverse_charge_input', 'unconverted',
];

export function sortVatReturnLines(rows: VatRateRow[]): VatRateRow[] {
  return [...rows].sort((a, b) => {
    const s = SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section);
    return s !== 0 ? s : Number(b.vat_rate ?? 0) - Number(a.vat_rate ?? 0);
  });
}

/** A negative VAT liability is money back, not a smaller bill. */
export function vatPayableLabel(payable: number | null | undefined): string {
  if (payable == null) return 'VAT return';
  if (payable > 0) return 'VAT payable';
  if (payable < 0) return 'VAT refundable';
  return 'VAT — nothing due';
}

export interface VatDifferenceLine {
  key: 'unbooked_expenses' | 'untransmitted_invoices' | 'issued_elsewhere' | 'unbooked_supplier_credits'
    | 'unclassified_acquisitions' | 'bills_without_inbound' | 'deviations';
  label: string;
  detail: string;
  count: number;
  net: number | null;
  explains: 'income' | 'expense' | null;
}

/** The named causes of a difference. An empty term is dropped; the residual says what is left. */
export function vatDifferenceLines(snap: VatReturnSnapshot): VatDifferenceLine[] {
  const e = snap.explained;
  const out: VatDifferenceLine[] = [];
  if (e.unbooked_expenses.count > 0) {
    out.push({
      key: 'unbooked_expenses',
      label: 'Received documents nobody has booked',
      detail: 'ΑΑΔΕ counts these as your purchases. Until they become supplier bills they are in their figure and not in yours.',
      count: e.unbooked_expenses.count, net: e.unbooked_expenses.net, explains: 'expense',
    });
  }
  if (e.untransmitted_invoices.count > 0) {
    out.push({
      key: 'untransmitted_invoices',
      label: 'Issued Invoices with No MARK',
      detail: 'In your books and not at ΑΑΔΕ — either not transmitted yet, or the transmission failed.',
      count: e.untransmitted_invoices.count, net: e.untransmitted_invoices.net, explains: 'income',
    });
  }
  if (e.issued_elsewhere && e.issued_elsewhere.count > 0) {
    out.push({
      key: 'issued_elsewhere',
      label: 'Documents Issued Outside the Platform',
      detail: 'Filed with ΑΑΔΕ under your ΑΦΜ but recorded nowhere here, so they are in their income and not in yours. Import them under myDATA Book → Documents Issued Elsewhere.',
      count: e.issued_elsewhere.count, net: e.issued_elsewhere.net, explains: 'income',
    });
  }
  if (e.unbooked_supplier_credits && e.unbooked_supplier_credits.count > 0) {
    out.push({
      key: 'unbooked_supplier_credits',
      label: 'Supplier Credit Notes Nobody Has Booked',
      detail: 'ΑΑΔΕ already subtracts these from your purchases. Until they are booked here, your figure does not.',
      count: e.unbooked_supplier_credits.count, net: e.unbooked_supplier_credits.net, explains: 'expense',
    });
  }
  if (e.unclassified_acquisitions && e.unclassified_acquisitions.count > 0) {
    out.push({
      key: 'unclassified_acquisitions',
      label: 'Intra-EU and Foreign Purchases ΑΑΔΕ Has Not Classified',
      detail: 'Filed under your own ΑΦΜ (13.x / 14.x), and ΑΑΔΕ holds them, but they have no expense classification (E3) yet, so its book leaves them out. Your figure counts them. Whoever files the VAT return classifies them in myDATA.',
      count: e.unclassified_acquisitions.count, net: e.unclassified_acquisitions.net, explains: 'expense',
    });
  }
  if (e.bills_without_inbound.count > 0) {
    out.push({
      key: 'bills_without_inbound',
      label: 'Supplier Bills Entered by Hand',
      detail: 'Booked here without a document arriving from ΑΑΔΕ. Whether they are in their book too is not something this can answer — it is listed, not subtracted.',
      count: e.bills_without_inbound.count, net: e.bills_without_inbound.net, explains: null,
    });
  }
  const devCount = e.deviations.declared_count + e.deviations.undeclared_count;
  if (devCount > 0) {
    out.push({
      key: 'deviations',
      label: 'Deviations recorded for this period',
      detail: e.deviations.undeclared_count > 0
        ? `${e.deviations.undeclared_count} of them have not been transmitted. The escape hatch is an emitted document, not a note.`
        : 'All of them carry a MARK.',
      count: devCount,
      net: e.deviations.declared_amount + e.deviations.undeclared_amount,
      explains: null,
    });
  }
  return out;
}

/** A residual small enough to be rounding, rather than a document nobody has found. */
export const RESIDUAL_EPSILON = 0.5;

export function residualVerdict(
  residual: number | null | undefined,
  side: 'income' | 'expense' = 'income',
): {
  tone: 'ok' | 'warn' | 'unknown'; text: string;
} {
  if (residual == null) {
    return { tone: 'unknown', text: 'There is no ΑΑΔΕ figure to compare against, so nothing here is explained or unexplained.' };
  }
  if (Math.abs(residual) <= RESIDUAL_EPSILON) {
    return { tone: 'ok', text: 'The difference is fully accounted for by the documents listed above.' };
  }
  return {
    tone: 'warn',
    // Income is books minus ΑΑΔΕ; expenses are ΑΑΔΕ minus books.
    text: (side === 'income' ? residual > 0 : residual < 0)
      ? 'That much of the difference is not explained by anything listed above — your books hold value ΑΑΔΕ does not.'
      : 'That much of the difference is not explained by anything listed above — ΑΑΔΕ holds value your books do not.',
  };
}

export const VAT_FILING_FREQUENCIES = ['monthly', 'quarterly'] as const;
export type VatFilingFrequency = typeof VAT_FILING_FREQUENCIES[number];

export const VAT_FILING_FREQUENCY_LABEL: Record<VatFilingFrequency, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
};

/** The business's own filing period comes first; the other kind stays offered below it. */
export function vatPeriodPresets(
  today: Date, frequency: VatFilingFrequency = 'monthly',
): Array<{ key: string; label: string; from: string; to: string }> {
  const iso = (y: number, m: number, d: number) =>
    `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const monthEnd = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
  const y = today.getFullYear();
  const m = today.getMonth();

  const month = (offset: number) => {
    const d = new Date(y, m + offset, 1);
    return {
      from: iso(d.getFullYear(), d.getMonth(), 1),
      to: iso(d.getFullYear(), d.getMonth(), monthEnd(d.getFullYear(), d.getMonth())),
    };
  };
  const quarter = (offset: number) => {
    const startMonth = Math.floor(m / 3) * 3 + offset * 3;
    const s = new Date(y, startMonth, 1);
    const e = new Date(s.getFullYear(), s.getMonth() + 2, 1);
    return {
      from: iso(s.getFullYear(), s.getMonth(), 1),
      to: iso(e.getFullYear(), e.getMonth(), monthEnd(e.getFullYear(), e.getMonth())),
    };
  };

  const monthName = (offset: number) =>
    new Date(y, m + offset, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  const quarterName = (offset: number) => {
    const s = new Date(y, Math.floor(m / 3) * 3 + offset * 3, 1);
    return `Q${Math.floor(s.getMonth() / 3) + 1} ${s.getFullYear()}`;
  };

  const months = [
    { key: 'last_month', label: `${monthName(-1)} (last month)`, ...month(-1) },
    { key: 'month_minus_2', label: monthName(-2), ...month(-2) },
    { key: 'month_minus_3', label: monthName(-3), ...month(-3) },
    { key: 'this_month', label: `${monthName(0)} (so far)`, ...month(0) },
  ];
  const quarters = [
    { key: 'last_quarter', label: `${quarterName(-1)} (last quarter)`, ...quarter(-1) },
    { key: 'quarter_minus_2', label: quarterName(-2), ...quarter(-2) },
    { key: 'this_quarter', label: `${quarterName(0)} (so far)`, ...quarter(0) },
  ];
  return frequency === 'quarterly' ? [...quarters, ...months] : [...months, ...quarters];
}

export const VAT_PERIOD_STATUS_LABEL: Record<string, string> = {
  draft: 'Open',
  reconciled: 'Reconciled',
  submitted: 'Filed',
};

export const PREFILL_STATUS_LABEL: Record<string, string> = {
  ok: 'Within the pre-fill rules',
  tolerance: 'Within tolerance',
  breach: 'Breaches the pre-fill rules',
  no_mydata_figures: 'No ΑΑΔΕ figures to check against',
  nothing_declared: 'Nothing declared yet',
  not_found: 'Period Not Found',
};
