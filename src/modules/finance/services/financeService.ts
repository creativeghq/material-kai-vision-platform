/** The finance service: one symbol over the method groups in `./finance`, plus the shared types and labels. */
import { invoicesMethods } from './finance/invoices';
import { paymentsMethods } from './finance/payments';
import { pricingRulesMethods } from './finance/pricingRules';
import { customerCreditMethods } from './finance/customerCredit';
import { profitMethods } from './finance/profit';
import { bankAccountsMethods } from './finance/bankAccounts';
import { supplierBillsMethods } from './finance/supplierBills';
import { expenseSettlementMethods } from './finance/expenseSettlement';
import { salesDocumentsMethods } from './finance/salesDocuments';
import { recurringExpensesMethods } from './finance/recurringExpenses';
import { creditNotesMethods } from './finance/creditNotes';
import { quoteActivitiesMethods } from './finance/quoteActivities';
import { agingMethods } from './finance/aging';
import { pnlMethods } from './finance/pnl';
import { plannedPaymentsMethods } from './finance/plannedPayments';
import { partiesMethods } from './finance/parties';
import { settingsMethods } from './finance/settings';
import { expenseCategoriesMethods } from './finance/expenseCategories';
import { taxReportsMethods } from './finance/taxReports';
import { reportsMethods } from './finance/reports';
import { statementsMethods } from './finance/statements';
import { payLinksMethods } from './finance/payLinks';
import { paymentProofsMethods } from './finance/paymentProofs';

export * from './finance/types/invoice';
export * from './finance/types/payment';
export * from './finance/types/expense';
export * from './finance/types/planning';
export * from './finance/types/report';
export * from './finance/types/payPage';
export * from './finance/labels';
export { PAYMENT_METHODS, isPaymentMethod, type PaymentMethod } from '@/modules/finance/paymentVocabulary';
export type { BuyerIdentity, SalesDocumentKind } from '@/modules/finance/utils/salesDocumentKind';
export type { PnlAadeStatus, PnlBooksStatus } from '@/modules/finance/pnlStatus';
export { VAT_CATEGORIES, vatPctForCat, vatCatRequiresExemption, type VatCategory } from '@/modules/finance/vatVocabulary';
export { round2, extractNet, vatCategory } from '@/modules/finance/lib/vatMath';
export { formatMoney } from '@/utils/decimal';

export const financeService = {
  ...invoicesMethods,
  ...paymentsMethods,
  ...pricingRulesMethods,
  ...customerCreditMethods,
  ...profitMethods,
  ...bankAccountsMethods,
  ...supplierBillsMethods,
  ...expenseSettlementMethods,
  ...salesDocumentsMethods,
  ...recurringExpensesMethods,
  ...creditNotesMethods,
  ...quoteActivitiesMethods,
  ...agingMethods,
  ...pnlMethods,
  ...plannedPaymentsMethods,
  ...partiesMethods,
  ...settingsMethods,
  ...expenseCategoriesMethods,
  ...taxReportsMethods,
  ...reportsMethods,
  ...statementsMethods,
  ...payLinksMethods,
  ...paymentProofsMethods,
};
