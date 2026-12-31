/**
 * Filter definitions for the Finance documents list, one set per document type.
 *
 * Before this, every document type shared a single search box + category `Select` — so a
 * payment could not be narrowed by direction, method, date or amount, and credit notes /
 * delivery notes / cheques had no filters at all. Each type now declares the dimensions it
 * actually has; option lists with no fixed enum are derived from the loaded rows so they
 * carry live counts.
 */
import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import { Building2, CalendarDays, Coins, FileText, Receipt, Tags } from 'lucide-react';
import { optionsFromRows, type FilterGroupDef, type FilterOption } from '@/components/core/filters';
import { mydataTypeName, mydataTypeRank } from '@/modules/finance/components/mydataTypes';
import { expenseKindCopy, vatTreatmentCopy, originLabel } from '@/modules/finance/expenseSegments';
import { inboundStatusLabel } from '@/modules/finance/components/inboundStatus';
import { inboundDetailLabel, inboundSourceLabel, invoicedTotal } from '@/modules/finance/utils/inboundProvenance';
import { FILING_STATE_LABEL, type FilingState } from '@/modules/finance/expenseFiling';
import { humanizeLabel } from '@/utils/humanize';
import type { FinanceCategory } from '@/modules/finance/services/financeCategoriesService';

export type DocFilterType =
  | 'invoices' | 'receipts' | 'credit_notes' | 'payments'
  | 'delivery_notes' | 'cheques' | 'expenses';

/** Widen the observed amounts a little so the slider ends aren't pinned to real rows. */
function amountBounds(rows: any[], pick: (r: any) => any): { min: number; max: number } {
  const nums = rows.map(pick).map(Number).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return { min: 0, max: 1000 };
  const max = Math.max(...nums, 0);
  return { min: 0, max: Math.max(Math.ceil(max / 10) * 10, 10) };
}

// A filter list headed "Category" contains CATEGORIES. "Uncategorized" is not one — it was a
// sentinel for "no category", and printing it alongside the real names made the workspace look
// like it had a category nobody created and which appears nowhere in the backend list.
const categoryOptions = (categories: FinanceCategory[]): FilterOption[] =>
  categories.map((c) => ({ value: c.id, label: c.name }));

const statusOptions = (rows: any[], key = 'status') => optionsFromRows(rows, (r) => r[key], humanizeLabel);

/**
 * myDATA type options read as their NAME with the code as the secondary line — a bare "1.1"
 * is unfilterable for anyone who hasn't memorised the AADE table. Ordered numerically, so
 * "2.1" precedes "11.1" (a label sort puts those the wrong way round).
 */
const mydataTypeOptions = (rows: any[], accessor: (r: any) => any, labels: Record<string, string>): FilterOption[] =>
  optionsFromRows(rows, accessor, (code) => mydataTypeName(code, labels))
    .map((o) => ({ ...o, hint: `AADE code ${o.value}` }))
    .sort((a, b) => mydataTypeRank(a.value) - mydataTypeRank(b.value));

export function buildDocumentFilters(
  type: DocFilterType,
  ctx: {
    rows: any[];
    categories: FinanceCategory[];
    categoryName: (id: any) => string;
    /** myDATA code → name, from `useMydataTypeLabels()`. Empty until the lookup lands. */
    mydataTypes?: Record<string, string>;
  },
): FilterGroupDef[] {
  const { rows, categories, categoryName, mydataTypes = {} } = ctx;

  switch (type) {
    case 'payments': {
      const amount = amountBounds(rows, (r) => r.amount);
      const allocatedOf = (r: any) => (r.allocations ?? []).reduce((s: number, a: any) => s + Number(a.amount ?? 0), 0);
      return [
        {
          key: 'general', label: 'General', icon: FileText,
          fields: [
            {
              key: 'q', type: 'text', label: 'Search',
              placeholder: 'Search reference / Counterparty…',
              accessor: (r) => [r.reference, r.party_name, r.bank_account_name],
            },
            {
              key: 'direction', type: 'multi', label: 'Direction',
              options: [{ value: 'in', label: 'Received' }, { value: 'out', label: 'Paid / Refund' }],
              accessor: (r) => r.direction,
            },
            {
              // The ACCOUNT, not the method. The method is derived from the account's kind, so a
              // method filter was an indirection over the same fact with a coarser vocabulary
              // ("Bank Payment" cannot separate two bank accounts; the account name can).
              key: 'account', type: 'multi', label: 'Account',
              options: optionsFromRows(rows, (r) => r.bank_account_name),
              accessor: (r) => r.bank_account_name ?? undefined,
            },
          ],
        },
        {
          key: 'classification', label: 'Classification', icon: Tags,
          fields: [
            {
              key: 'category', type: 'multi', label: 'Category',
              description: 'Finance category assigned to the payment.',
              options: categoryOptions(categories),
              accessor: (r) => r.category_id ?? undefined,
            },
            {
              key: 'currency', type: 'multi', label: 'Currency',
              options: optionsFromRows(rows, (r) => r.currency),
              accessor: (r) => r.currency,
            },
          ],
        },
        {
          key: 'amounts', label: 'Amounts', icon: Coins,
          fields: [
            { key: 'amount', type: 'range', label: 'Amount', unit: '', min: amount.min, max: amount.max, accessor: (r) => r.amount },
            {
              key: 'unallocated', type: 'bool', label: 'Allocation',
              description: 'Fully allocated to documents, or still carrying an open balance.',
              trueLabel: 'Has unallocated', falseLabel: 'Fully allocated',
              accessor: (r) => allocatedOf(r) < Number(r.amount ?? 0) - 0.005,
            },
          ],
        },
        {
          key: 'dates', label: 'Dates', icon: CalendarDays,
          fields: [{ key: 'paid_at', type: 'dateRange', label: 'Payment Date', accessor: (r) => r.paid_at }],
        },
      ];
    }

    case 'invoices':
    case 'receipts': {
      const total = amountBounds(rows, (r) => r.total);
      return [
        {
          key: 'general', label: 'General', icon: FileText,
          fields: [
            {
              key: 'q', type: 'text', label: 'Search',
              placeholder: 'Search number / Customer…',
              accessor: (r) => [invoiceDisplayNumber(r), r.customer_name, categoryName(r.category_id)],
            },
            { key: 'status', type: 'multi', label: 'Status', options: statusOptions(rows), accessor: (r) => r.status },
            {
              key: 'fiscal', type: 'bool', label: 'myDATA',
              description: 'Whether the document has been transmitted to AADE.',
              trueLabel: 'Transmitted', falseLabel: 'Not transmitted',
              accessor: (r) => r.fiscal_status === 'accepted' || r.fiscal_status === 'offline',
            },
          ],
        },
        {
          key: 'classification', label: 'Classification', icon: Tags,
          fields: [
            { key: 'category', type: 'multi', label: 'Category', options: categoryOptions(categories), accessor: (r) => r.category_id ?? undefined },
            { key: 'currency', type: 'multi', label: 'Currency', options: optionsFromRows(rows, (r) => r.currency), accessor: (r) => r.currency },
          ],
        },
        {
          key: 'amounts', label: 'Amounts', icon: Coins,
          fields: [
            { key: 'total', type: 'range', label: 'Total', min: total.min, max: total.max, accessor: (r) => r.total },
            {
              key: 'outstanding', type: 'bool', label: 'Balance',
              trueLabel: 'Has amount due', falseLabel: 'Settled',
              accessor: (r) => Number(r.amount_due ?? 0) > 0.005,
            },
          ],
        },
        {
          key: 'dates', label: 'Dates', icon: CalendarDays,
          fields: [
            { key: 'issued_at', type: 'dateRange', label: 'Issue date', accessor: (r) => r.issued_at },
            { key: 'due_at', type: 'dateRange', label: 'Due Date', accessor: (r) => r.due_at ?? r.due_date },
          ],
        },
      ];
    }

    case 'credit_notes': {
      const total = amountBounds(rows, (r) => r.total ?? r.amount);
      return [
        {
          key: 'general', label: 'General', icon: FileText,
          fields: [
            {
              key: 'q', type: 'text', label: 'Search',
              placeholder: 'Search number / supplier / reason…',
              accessor: (r) => [r.credit_note_number, r.supplier_credit_note_number, r.supplier_name, r.supplier_bill_number, r.reason],
            },
            {
              key: 'document_type', type: 'multi', label: 'Type',
              options: mydataTypeOptions(rows, (r) => r.document_type, mydataTypes),
              accessor: (r) => r.document_type,
            },
            {
              key: 'fiscal', type: 'bool', label: 'myDATA',
              trueLabel: 'Transmitted', falseLabel: 'Not transmitted',
              accessor: (r) => r.fiscal_status === 'accepted' || r.fiscal_status === 'offline',
            },
            {
              key: 'linked', type: 'bool', label: 'Linked Invoice',
              trueLabel: 'Linked', falseLabel: 'Standalone',
              accessor: (r) => !!r.invoice_id,
            },
          ],
        },
        {
          key: 'amounts', label: 'Amounts', icon: Coins,
          fields: [{ key: 'total', type: 'range', label: 'Amount', min: total.min, max: total.max, accessor: (r) => r.total ?? r.amount }],
        },
        {
          key: 'dates', label: 'Dates', icon: CalendarDays,
          fields: [{ key: 'issued_at', type: 'dateRange', label: 'Issue date', accessor: (r) => r.issued_at }],
        },
      ];
    }

    case 'expenses': {
      // The same total the table prints: on a reverse-charged purchase that is the net, so a
      // filter of "up to 1,200" finds the KEROS document instead of missing it at 1,396.51.
      const total = amountBounds(rows, (r) => invoicedTotal(r));
      return [
        {
          key: 'general', label: 'General', icon: FileText,
          fields: [
            {
              key: 'q', type: 'text', label: 'Search',
              placeholder: 'Search supplier / VAT / number / MARK…',
              // The type name as well as its code — nobody searches for "2.1".
              accessor: (r) => [r.issuer_name, r.issuer_vat, r.supplier_invoice_number, [r.series, r.aa].filter(Boolean).join(' '), r.mark, r.doc_type, r.doc_type && mydataTypeName(r.doc_type, mydataTypes)],
            },
            {
              // Worded as the outcome, matching the table's "Handled" column — "classified"
              // is a state name, not something an operator would look for.
              key: 'status', type: 'multi', label: 'Handled',
              options: optionsFromRows(rows, (r) => r.status, inboundStatusLabel),
              accessor: (r) => r.status,
            },
            {
              key: 'filing_state', type: 'multi', label: 'ΑΑΔΕ Filing',
              options: optionsFromRows(rows, (r) => r.filing_state, (s) => FILING_STATE_LABEL[s as FilingState] ?? s),
              accessor: (r) => r.filing_state,
            },
            {
              // The actionable one. A document with no nameable lines cannot be received to
              // warehouse or extracted into products, and 1,161 of the 1,769 rows here are in
              // that state — thin 2.x service billing as much as foreign purchases.
              key: 'lines_source', type: 'multi', label: 'Detail',
              options: optionsFromRows(rows, (r) => r.lines_source ?? 'none', inboundDetailLabel),
              accessor: (r) => r.lines_source ?? 'none',
            },
          ],
        },
        {
          key: 'kind', label: 'Kind & VAT', icon: Receipt,
          fields: [
            {
              key: 'expense_kind', type: 'multi', label: 'Expense Kind',
              options: optionsFromRows(rows, (r) => r.expense_kind, (k) => expenseKindCopy(k).label),
              accessor: (r) => r.expense_kind,
            },
            {
              key: 'vat_treatment', type: 'multi', label: 'VAT',
              options: optionsFromRows(rows, (r) => r.vat_treatment, (t) => vatTreatmentCopy(t).label),
              accessor: (r) => r.vat_treatment,
            },
            {
              key: 'origin', type: 'multi', label: 'From',
              options: optionsFromRows(rows, (r) => r.origin, originLabel),
              accessor: (r) => r.origin,
            },
            {
              key: 'doc_type', type: 'multi', label: 'AADE document type',
              options: mydataTypeOptions(rows, (r) => r.doc_type, mydataTypes),
              accessor: (r) => r.doc_type,
            },
          ],
        },
        {
          key: 'classification', label: 'Supplier', icon: Building2,
          fields: [
            {
              key: 'issuer', type: 'multi', label: 'Issuer',
              options: optionsFromRows(rows, (r) => r.issuer_name),
              accessor: (r) => r.issuer_name,
            },
            { key: 'category', type: 'multi', label: 'Category', options: categoryOptions(categories), accessor: (r) => r.category_id ?? undefined },
            {
              // What suppliers filed against us, versus what WE typed into myAADE — every
              // foreign purchase, plus rent and payroll.
              key: 'source', type: 'multi', label: 'Source',
              options: optionsFromRows(rows, (r) => r.source ?? 'mydata', inboundSourceLabel),
              accessor: (r) => r.source ?? 'mydata',
            },
          ],
        },
        {
          key: 'amounts', label: 'Amounts', icon: Coins,
          fields: [{ key: 'total_gross', type: 'range', label: 'Total', min: total.min, max: total.max, accessor: (r) => invoicedTotal(r) }],
        },
        {
          key: 'dates', label: 'Dates', icon: CalendarDays,
          fields: [{ key: 'issue_date', type: 'dateRange', label: 'Issue date', accessor: (r) => r.issue_date }],
        },
      ];
    }

    case 'delivery_notes':
      return [
        {
          key: 'general', label: 'General', icon: FileText,
          fields: [
            { key: 'q', type: 'text', label: 'Search', placeholder: 'Search number / customer / order…', accessor: (r) => [r.delivery_note_number, r.party_name, r.orders?.order_number, r.inbound_documents?.issuer_name] },
            {
              key: 'kind', type: 'multi', label: 'Kind',
              options: [{ value: 'dispatch', label: 'Dispatch' }, { value: 'receipt', label: 'Receipt' }],
              accessor: (r) => r.kind,
            },
            { key: 'status', type: 'multi', label: 'Status', options: statusOptions(rows), accessor: (r) => r.status },
            {
              key: 'fiscal', type: 'bool', label: 'myDATA',
              trueLabel: 'Transmitted', falseLabel: 'Not transmitted',
              accessor: (r) => !!r.fiscal_mark,
            },
          ],
        },
        {
          key: 'dates', label: 'Dates', icon: CalendarDays,
          fields: [{ key: 'issued_at', type: 'dateRange', label: 'Date', accessor: (r) => r.issued_at ?? r.created_at }],
        },
      ];

    case 'cheques': {
      const amount = amountBounds(rows, (r) => r.amount);
      return [
        {
          key: 'general', label: 'General', icon: FileText,
          fields: [
            { key: 'q', type: 'text', label: 'Search', placeholder: 'Search cheque no. / bank…', accessor: (r) => [r.cheque_number, r.bank] },
            {
              key: 'direction', type: 'multi', label: 'Direction',
              options: [{ value: 'in', label: 'Received' }, { value: 'out', label: 'Issued' }],
              accessor: (r) => r.direction,
            },
            { key: 'status', type: 'multi', label: 'Status', options: statusOptions(rows), accessor: (r) => r.status },
            { key: 'bank', type: 'multi', label: 'Bank', options: optionsFromRows(rows, (r) => r.bank), accessor: (r) => r.bank },
            {
              key: 'overdue', type: 'bool', label: 'Overdue',
              description: 'Still pending past its due date.',
              trueLabel: 'Overdue only', falseLabel: 'Not overdue',
              accessor: (r) => r.status === 'pending' && !!r.due_date && new Date(r.due_date) < new Date(),
            },
          ],
        },
        {
          key: 'amounts', label: 'Amounts', icon: Coins,
          fields: [{ key: 'amount', type: 'range', label: 'Amount', min: amount.min, max: amount.max, accessor: (r) => r.amount }],
        },
        {
          key: 'dates', label: 'Dates', icon: CalendarDays,
          fields: [{ key: 'due_date', type: 'dateRange', label: 'Due Date', accessor: (r) => r.due_date }],
        },
      ];
    }

    default:
      return [];
  }
}
