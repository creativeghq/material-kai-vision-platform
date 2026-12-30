import { useId, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import type { CreditTopUpRequest } from '@/components/core/CreditTopUpDialog';
import type { FinanceBranch } from '@/services/invoicingSetupService';
import { EMPTY_SHIP_ADDRESS, type ShipAddress } from '@/modules/finance/components/ShipAddressFields';
import type { FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import type { ServiceItem } from '@/modules/finance/services/servicesService';
import { parseDecimalOr } from '@/utils/decimal';
import { MYDATA_PAYMENT_CODE } from '@/modules/finance/paymentVocabulary';
import { todayLocalISO } from '@/utils/datetime';
import type { VariantAvailability } from '@/services/lineIdentityRules';
import type {
  Customer, LineItem, NewInvoiceDialogProps, TaxRef, DocTaxRow,
} from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { emptyLine } from '@/modules/finance/components/invoice-form/invoiceFormShared';

/** What the form holds. */
export function useInvoiceState({ workspaceId, open, onOpenChange, onCreated, initialCustomer, initialItems, initialDocType, initialNotes, initialCustomFields, initialCategoryId, editInvoiceId }: NewInvoiceDialogProps) {
  const uid = useId();
  const { toast } = useToast();
  /** Out of credits is an offer, not a wall — see CreditTopUpDialog. */
  const [topUpRequest, setTopUpRequest] = useState<CreditTopUpRequest | null>(null);
  const [busy, setBusy] = useState(false);
  /** Edit mode: the stored invoice's status and number once hydrated. Issued keeps its type, series and date. */
  const [editing, setEditing] = useState<{ status: string; number: string; total: number; settled: number } | null>(null);
  const [catalogsReady, setCatalogsReady] = useState(false);
  /** Values the open-time effects would otherwise reset while an edit is hydrating. */
  const pendingEdit = useRef<{ addrUnitId: string | null; seriesId: string | null } | null>(null);
  const identityLocked = !!editing && editing.status !== 'draft';
  const [showPreview, setShowPreview] = useState(false);
  // Inner tabs split the dense myDATA form into Details / Items / Taxes / Options.
  const [tab, setTab] = useState<'details' | 'items' | 'taxes' | 'options'>('details');

  // Parties
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerOptions, setCustomerOptions] = useState<Customer[]>([]);
  const [customerAddr, setCustomerAddr] = useState<any>(null);
  // Chosen sub-unit address (null = the party's main address).
  const [addrUnitId, setAddrUnitId] = useState<string | null>(null);
  // #443: the delivery destination decides the VAT rate (n.5246/2025). An unclassifiable
  // destination blocks issuing rather than quietly taking the mainland rate.
  const [addrUnitPostcode, setAddrUnitPostcode] = useState<string | null>(null);
  const [addrUnitCountry, setAddrUnitCountry] = useState<string | null>(null);
  const [vatDestinationBlocked, setVatDestinationBlocked] = useState(false);
  // #426 -- the credit verdict is derived in SQL beside the exposure it reads, and the write
  // is gated there too. This state only mirrors it so the button can say so before the
  // operator presses it.
  const [creditBlocked, setCreditBlocked] = useState(false);
  const [validatingVat, setValidatingVat] = useState(false);
  // Buyer risk-gate (finance_settings) + the buyer's current open balance for the credit-limit check.
  const [riskRules, setRiskRules] = useState({ block_inactive: true, block_unvalidated: false, warn_over: true, block_over: false });
  const [buyerOutstanding, setBuyerOutstanding] = useState(0);
  const [partyOpenDocs, setPartyOpenDocs] = useState<{
    drafts: Array<{ id: string; label: string; total: number; currency: string }>;
    orders: Array<{ id: string; label: string; outstanding: number; currency: string }>;
  }>({ drafts: [], orders: [] });
  // order-level paid-upfront (cash) discount
  const [paidUpfront, setPaidUpfront] = useState(false);
  const [cashPctText, setCashPctText] = useState('');
  const cashPct = Math.min(99.99, Math.max(0, parseDecimalOr(cashPctText, 0)));
  const termsBeforeUpfront = useRef<string | null>(null);
  const [issuer, setIssuer] = useState<any>(null);
  const [previewBanks, setPreviewBanks] = useState<Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>>([]);
  // Inline "add client"
  // Creating the buyer is delegated to the shared QuickAddCompanyDialog (VAT/ΑΦΜ → ΑΑΔΕ/ΓΕΜΗ/
  // VIES → web research). This used to be three inline inputs — name, VAT, email — which put an
  // UNVERIFIED VAT on the buyer of a fiscal document, and then on the myDATA submission. The
  // dialog resolves the registered identity and dedupes by VAT before it will create anything.
  const [clientDialogOpen, setClientDialogOpen] = useState(false);

  // Header
  const [documentType, setDocumentType] = useState('1.1');
  const [docTypePinned, setDocTypePinned] = useState(false);
  const [activityCode, setActivityCode] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [vatRate, setVatRate] = useState('24');
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  const [issueDate, setIssueDate] = useState(() => todayLocalISO());
  const [notes, setNotes] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [branchCode, setBranchCode] = useState('0');
  const [docLanguage, setDocLanguage] = useState<'el' | 'en'>('en');
  const [withholdingCode, setWithholdingCode] = useState('');
  // Manual amount for an 'amount'-kind withholding category (wage/solidarity/termination/etc.),
  // which has no percentage to auto-compute from.
  const [withholdingAmount, setWithholdingAmount] = useState('');
  // AADE 8.12 code 5. Was the literal '3' commented "On credit" — which AADE reads as CASH,
  // because the reference seed feeding the picker had the table rotated by two.
  const [paymentMethodCode, setPaymentMethodCode] = useState(String(MYDATA_PAYMENT_CODE.on_credit));
  const [paymentMethodInfo, setPaymentMethodInfo] = useState('');
  const [vatSuspension, setVatSuspension] = useState(false);
  const [selfPricing, setSelfPricing] = useState(false);
  /**
   * SELF-BILLING (αυτοτιμολόγηση) — the supplier in whose name we draw the document up. Only
   * suppliers with an ACTIVE agreement are offered: ΑΑΔΕ needs the written agreement and the
   * provider needs their ΑΦΜ authorized, and neither can be inferred from our own data. The flag
   * alone used to be the whole control, which filed the supplier's sale under our ΑΦΜ.
   */
  const [selfBillSupplierId, setSelfBillSupplierId] = useState<string>('');
  const [selfBillSuppliers, setSelfBillSuppliers] = useState<{ id: string; name: string }[]>([]);
  /** The full CRM row for the chosen supplier — the preview heads the document with it. */
  const [selfBillSupplierRow, setSelfBillSupplierRow] = useState<Record<string, any> | null>(null);
  const [exchangeRate, setExchangeRate] = useState('');
  const [paymentMethods, setPaymentMethods] = useState<{ code: string; description: string }[]>([]);
  // Reference-screen fields
  const [pricesIncludeVat, setPricesIncludeVat] = useState(false);
  const [digitalFee, setDigitalFee] = useState('');
  const [relatedDocument, setRelatedDocument] = useState('');
  const [printTerms, setPrintTerms] = useState(true);
  const [includeInMyf, setIncludeInMyf] = useState(true);
  const [excludeFromPnl, setExcludeFromPnl] = useState(false);
  const [printOnlineCode, setPrintOnlineCode] = useState(true);
  const [infoBox, setInfoBox] = useState('');
  const [logoMode, setLogoMode] = useState<'auto' | 'none'>('auto');
  const [submitNow, setSubmitNow] = useState(true);
  const [sendEmail, setSendEmail] = useState(false);
  const [moveStock, setMoveStock] = useState(true);
  const [autoNext, setAutoNext] = useState<{ series: string | null; number: number | null } | null>(null);
  const [seriesOptions, setSeriesOptions] = useState<Array<{ id: string; series: string; next_number: number }>>([]);
  const [chosenSeriesId, setChosenSeriesId] = useState('auto');

  // Catalogs
  const [docTypes, setDocTypes] = useState<{ code: string; description: string }[]>([]);
  const [offDocTypes, setOffDocTypes] = useState<{ code: string; description: string }[]>([]);
  const [incTypes, setIncTypes] = useState<{ code: string; description: string }[]>([]);
  const [incCats, setIncCats] = useState<{ code: string; description: string }[]>([]);
  // The EXPENSE ledger, for a proof-of-expenditure document (3.1/3.2 Τίτλος Κτήσης) — money we
  // paid to someone not obliged to invoice us. AADE refuses an income classification on one.
  const [expTypes, setExpTypes] = useState<{ code: string; description: string }[]>([]);
  const [expCats, setExpCats] = useState<{ code: string; description: string }[]>([]);
  const [expenseType, setExpenseType] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('');
  const [units, setUnits] = useState<{ code: string; description: string }[]>([]);
  const [withholdings, setWithholdings] = useState<TaxRef[]>([]);
  /**
   * Document-level taxes (myDATA `taxesTotals`). The ALTERNATIVE to the per-line tax boxes,
   * and the only declaration that can carry several rows of the same bucket — a recycling levy
   * is ONE AADE code (fees 17) charged at a different rate per ΑΗΗΕ appliance class, which a
   * line, holding one category per bucket, cannot state. `label` is what names the class.
   */
  const [docTaxes, setDocTaxes] = useState<DocTaxRow[]>([]);
  const [feesRefs, setFeesRefs] = useState<TaxRef[]>([]);
  const [stampRefs, setStampRefs] = useState<TaxRef[]>([]);
  const [otherTaxRefs, setOtherTaxRefs] = useState<TaxRef[]>([]);
  const [docDefaults, setDocDefaults] = useState<Record<string, { type: string | null; category: string | null; wh: string | null }>>({});
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [branches, setBranches] = useState<FinanceBranch[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);

  // Global line defaults
  const [gUnit, setGUnit] = useState('');
  const [gVat, setGVat] = useState('');
  const [gIncType, setGIncType] = useState('');
  const [gIncCat, setGIncCat] = useState('');

  // Lines
  const [lines, setLines] = useState<LineItem[]>([emptyLine()]);

  // Product search (per active row)
  const [prodSearch, setProdSearch] = useState('');
  const [prodResults, setProdResults] = useState<any[]>([]);
  const [prodImages, setProdImages] = useState<Map<string, string>>(new Map());
  const [prodOpenRow, setProdOpenRow] = useState<number | null>(null);

  // Shipping
  const [hasShipping, setHasShipping] = useState(false);
  const [fromAddr, setFromAddr] = useState<ShipAddress>(EMPTY_SHIP_ADDRESS);
  const [toAddr, setToAddr] = useState<ShipAddress>(EMPTY_SHIP_ADDRESS);
  const [transportDate, setTransportDate] = useState('');
  const [transportTime, setTransportTime] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [responsible, setResponsible] = useState('');
  const [movePurpose, setMovePurpose] = useState('1');

  // B2G (public-sector) invoicing. Same myDATA envelope + a B2G reference block.
  const [isB2g, setIsB2g] = useState(false);
  const [b2gContractRef, setB2gContractRef] = useState('');
  const [b2gBuyerRef, setB2gBuyerRef] = useState('');
  const [b2gBuyerReg, setB2gBuyerReg] = useState('');
  const [b2gBuyerIdentifier, setB2gBuyerIdentifier] = useState('');
  const [b2gBudgetIdentifier, setB2gBudgetIdentifier] = useState('');
  const [b2gDueDate, setB2gDueDate] = useState('');
  const [b2gCpv, setB2gCpv] = useState('');
  const [b2gPoRef, setB2gPoRef] = useState('');
  const [stockByKey, setStockByKey] = useState<Map<string, VariantAvailability>>(new Map());
  // Asked once per invoice, when focus leaves the first discount entered.
  const discountAsked = useRef(false);
  const [discountForAll, setDiscountForAll] = useState<LineItem | null>(null);

  const pdfInput = useRef<HTMLInputElement>(null);
  const [readingPdf, setReadingPdf] = useState(false);

  return {
    workspaceId, open, onOpenChange, onCreated, initialCustomer, initialItems, initialDocType,
    initialNotes, initialCustomFields, initialCategoryId, editInvoiceId, uid, toast, topUpRequest,
    setTopUpRequest, busy, setBusy, editing, setEditing, catalogsReady, setCatalogsReady, pendingEdit,
    identityLocked, showPreview, setShowPreview, tab, setTab, customer, setCustomer, customerSearch,
    setCustomerSearch, customerOptions, setCustomerOptions, customerAddr, setCustomerAddr, addrUnitId,
    setAddrUnitId, addrUnitPostcode, setAddrUnitPostcode, addrUnitCountry, setAddrUnitCountry,
    vatDestinationBlocked, setVatDestinationBlocked, creditBlocked, setCreditBlocked, validatingVat,
    setValidatingVat, riskRules, setRiskRules, buyerOutstanding, setBuyerOutstanding, partyOpenDocs,
    setPartyOpenDocs, paidUpfront, setPaidUpfront, cashPctText, setCashPctText, cashPct,
    termsBeforeUpfront, issuer, setIssuer, previewBanks, setPreviewBanks, clientDialogOpen,
    setClientDialogOpen, documentType, setDocumentType, docTypePinned, setDocTypePinned, activityCode,
    setActivityCode, currency, setCurrency, vatRate, setVatRate, paymentTermsDays, setPaymentTermsDays,
    issueDate, setIssueDate, notes, setNotes, categoryId, setCategoryId, branchCode, setBranchCode,
    docLanguage, setDocLanguage, withholdingCode, setWithholdingCode, withholdingAmount,
    setWithholdingAmount, paymentMethodCode, setPaymentMethodCode, paymentMethodInfo,
    setPaymentMethodInfo, vatSuspension, setVatSuspension, selfPricing, setSelfPricing,
    selfBillSupplierId, setSelfBillSupplierId, selfBillSuppliers, setSelfBillSuppliers,
    selfBillSupplierRow, setSelfBillSupplierRow, exchangeRate, setExchangeRate, paymentMethods,
    setPaymentMethods, pricesIncludeVat, setPricesIncludeVat, digitalFee, setDigitalFee, relatedDocument,
    setRelatedDocument, printTerms, setPrintTerms, includeInMyf, setIncludeInMyf, excludeFromPnl,
    setExcludeFromPnl, printOnlineCode, setPrintOnlineCode, infoBox, setInfoBox, logoMode, setLogoMode,
    submitNow, setSubmitNow, sendEmail, setSendEmail, moveStock, setMoveStock, autoNext, setAutoNext,
    seriesOptions, setSeriesOptions, chosenSeriesId, setChosenSeriesId, docTypes, setDocTypes,
    offDocTypes, setOffDocTypes, incTypes, setIncTypes, incCats, setIncCats, expTypes, setExpTypes,
    expCats, setExpCats, expenseType, setExpenseType, expenseCategory, setExpenseCategory, units,
    setUnits, withholdings, setWithholdings, docTaxes, setDocTaxes, feesRefs, setFeesRefs, stampRefs,
    setStampRefs, otherTaxRefs, setOtherTaxRefs, docDefaults, setDocDefaults, categories, setCategories,
    branches, setBranches, services, setServices, gUnit, setGUnit, gVat, setGVat, gIncType, setGIncType,
    gIncCat, setGIncCat, lines, setLines, prodSearch, setProdSearch, prodResults, setProdResults,
    prodImages, setProdImages, prodOpenRow, setProdOpenRow, hasShipping, setHasShipping, fromAddr,
    setFromAddr, toAddr, setToAddr, transportDate, setTransportDate, transportTime, setTransportTime,
    vehicleNumber, setVehicleNumber, responsible, setResponsible, movePurpose, setMovePurpose, isB2g,
    setIsB2g, b2gContractRef, setB2gContractRef, b2gBuyerRef, setB2gBuyerRef, b2gBuyerReg,
    setB2gBuyerReg, b2gBuyerIdentifier, setB2gBuyerIdentifier, b2gBudgetIdentifier,
    setB2gBudgetIdentifier, b2gDueDate, setB2gDueDate, b2gCpv, setB2gCpv, b2gPoRef, setB2gPoRef,
    stockByKey, setStockByKey, discountAsked, discountForAll, setDiscountForAll, pdfInput, readingPdf,
    setReadingPdf,
  };
}

export type InvoiceState = ReturnType<typeof useInvoiceState>;
