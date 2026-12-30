const DIR = 'src/modules/finance/components/';

export const INVOICE_FORM_FILES = [
  'invoice-form/invoiceFormTypes.ts', 'invoice-form/invoiceFormShared.tsx', 'invoice-form/useInvoiceForm.ts',
  'invoice-form/useInvoiceState.ts', 'invoice-form/useInvoiceLoad.ts', 'invoice-form/useInvoiceLines.ts',
  'invoice-form/useInvoiceTotals.ts', 'invoice-form/useInvoiceSave.ts', 'invoice-form/useInvoicePreview.ts',
  'NewInvoiceDialog.tsx', 'invoice-form/InvoiceDetailsTab.tsx', 'invoice-form/InvoiceItemsTab.tsx',
  'invoice-form/InvoiceTaxesTab.tsx', 'invoice-form/InvoiceOptionsTab.tsx',
].map((f) => DIR + f);

export const invoiceFormSource = (read: (path: string) => string): string => INVOICE_FORM_FILES.map(read).join('\n');
