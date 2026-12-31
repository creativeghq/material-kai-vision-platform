import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'src/modules/finance/services/finance/';

export const FINANCE_SERVICE_FILES = [
  'types/invoice', 'types/payment', 'types/expense', 'types/planning', 'types/report', 'types/payPage', 'labels', 'readAll', 'partyContact',
  'invoices', 'payments', 'pricingRules', 'customerCredit', 'profit', 'bankAccounts', 'supplierBills', 'expenseSettlement',
  'salesDocuments', 'recurringExpenses', 'creditNotes', 'quoteActivities', 'aging', 'pnl', 'plannedPayments', 'parties',
  'settings', 'expenseCategories', 'taxReports', 'reports', 'statements', 'payLinks', 'paymentProofs',
].map((f) => `${DIR}${f}.ts`).concat('src/modules/finance/services/financeService.ts');

const fromDisk = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');

export const financeServiceSource = (read: (path: string) => string = fromDisk): string => FINANCE_SERVICE_FILES.map(read).join('\n');
