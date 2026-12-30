import type { NewInvoiceDialogProps } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { useInvoiceState } from '@/modules/finance/components/invoice-form/useInvoiceState';
import { useInvoiceLoad } from '@/modules/finance/components/invoice-form/useInvoiceLoad';
import { useInvoiceLines } from '@/modules/finance/components/invoice-form/useInvoiceLines';
import { useInvoiceTotals } from '@/modules/finance/components/invoice-form/useInvoiceTotals';
import { useInvoiceSave } from '@/modules/finance/components/invoice-form/useInvoiceSave';
import { useInvoicePreview } from '@/modules/finance/components/invoice-form/useInvoicePreview';

/** The whole invoice form in one object. Each step reads what the steps before it returned. */
export function useInvoiceForm(props: NewInvoiceDialogProps) {
  const s1 = useInvoiceState(props);
  const s2 = { ...s1, ...useInvoiceLoad(s1) };
  const s3 = { ...s2, ...useInvoiceLines(s2) };
  const s4 = { ...s3, ...useInvoiceTotals(s3) };
  const s5 = { ...s4, ...useInvoiceSave(s4) };
  return { ...s5, ...useInvoicePreview(s5) };
}

export type InvoiceForm = ReturnType<typeof useInvoiceForm>;
