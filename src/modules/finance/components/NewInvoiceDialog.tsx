// Manual "ad-hoc" invoice creation (not tied to a quote). Two-panel layout: a structured
// form on the left, a live invoice preview on the right. Each line can be pulled from a
// catalog product (price via get_product_price_for_workspace; color/size/unit prefilled
// from product metadata) and carries full myDATA detail — measurement unit, VAT category,
// income classification — set per line OR via the GLOBAL defaults bar above the rows.
import React, { useId, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Trash2, Loader2, ChevronDown, ChevronRight, ChevronLeft, Search, Package, MapPin, Eye, Wrench, FileUp, Percent, Banknote, ExternalLink } from 'lucide-react';
import { InfoHint } from '@/components/core/ui/info-hint';
import { Checkbox } from '@/components/core/ui/checkbox';
import { docTypeEnabled, docTypeFitsBuyer, domesticTypeWithForeignCause, isServiceDocType, issuableDocTypeCodes } from '../issuableDocTypes';
import { Link } from 'react-router-dom';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/core/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { useToast } from '@/hooks/use-toast';
import { CreditTopUpDialog, type CreditTopUpRequest } from '@/components/core/CreditTopUpDialog';
import { supabase } from '@/integrations/supabase/client';
import { productDetailService } from '@/services/productDetailService';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import { invoicingSetupService, type FinanceBranch, type RefRow } from '@/services/invoicingSetupService';
import { buyerEditUrl, editBuyerToastAction } from './editBuyerToastAction';
import { AddressUnitSelect } from '@/modules/crm/components/AddressUnitSelect';
import { DeliveryVatNotice } from '@/modules/finance/components/DeliveryVatNotice';
import { ShipAddressFields, EMPTY_SHIP_ADDRESS, isCompleteShipAddress, formatShipAddress, type ShipAddress } from '@/modules/finance/components/ShipAddressFields';
import { CreditControlNotice } from '@/modules/finance/components/CreditControlNotice';
import { formatAddressLine } from '@/services/crm.service';
import { QuickAddCompanyDialog } from '@/components/business/crm/QuickAddCompanyDialog';
import { financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { servicesService, type ServiceItem } from '@/modules/finance/services/servicesService';
import { financeService, formatMoney, VAT_CATEGORIES, vatPctForCat, extractNet } from '@/modules/finance/services/financeService';
import { round2, lineVat, lineDiscountAmount, isFirstLineDiscount, applyDiscountToAll, type LineDiscountMode } from '@/modules/finance/lib/vatMath';
import { invoiceDisplayNumber, mydataDocNumber } from '@/modules/finance/documentNumber';
import {
  buyerIsConsumer as isConsumerBuyer, supplyKindOf, mydataSalesDocumentType,
  mydataSalesDocumentReason, documentTakesWithholding, documentRequiresBusinessBuyer,
  saleRegimeIsZeroRated, mydataSaleRegimeExemption,
} from '@/modules/finance/utils/salesDocumentKind';
import { buyerPlace, saleRegimeForCountry } from '@/lib/vatCountries';
import { exemptionFit, type ExemptionBuyer } from '@/lib/mydataExemptionCategories';
import { vatCatRequiresExemption } from '@/modules/finance/vatVocabulary';
import { suggestVatExemption } from '@/modules/finance/utils/vatExemptionRules';
import { LineVatExemption } from '@/modules/finance/components/LineVatExemption';
import { CRM_VAT_COLUMN, normalizeVat } from '@/services/crm/vatNormalize';
import { invoiceLinesFromDocument, rowsTotal } from '@/modules/finance/utils/documentRowsToInvoice';
import { DEFAULT_TEMPLATE_ID, resolveColors, getTemplateSpec, buildInvoiceRenderData } from '@/modules/finance/invoice-templates';
import { InvoiceDocument } from '@/modules/finance/components/InvoiceDocument';
import { MYDATA_TYPE_FAMILY } from '@/modules/finance/components/mydataTypes';
import { fiscalConnectorService } from '@/services/fiscalConnectorService';
import { validateVatViaVies } from '@/services/viesService';
import { parseDecimalOr } from '@/utils/decimal';
import { MYDATA_PAYMENT_CODE } from '@/modules/finance/paymentVocabulary';
import {
  MYDATA_TAX_TYPE_LABEL, MYDATA_TAX_TYPE_REF_CATEGORY,
  defaultReducesPayable, mydataTaxPayableDelta,
} from '@/modules/finance/mydataTaxPayable';
import {
  SELECTABLE_MOVE_PURPOSES, MYDATA_INFORMATIONAL_INCOME_TYPES,
  mydataIncomeClassificationType, mydataIncomeClassificationCategory, mydataIncomeTypeAllowed,
} from '@/services/fiscal/fiscalVocabulary';
import { toLocalISODate, todayLocalISO } from '@/utils/datetime';
import { LineIdentityPicker } from '@/components/business/lines/LineIdentityPicker';
import { unitDef } from '@/lib/units';
import { UNIT_LABEL_BY_CODE } from '@/modules/finance/invoice-templates/labels';
import { projectIdentity, variantKey, availabilityKey, SIZE_KEYS, COLOR_KEYS, type VariantAvailability } from '@/services/lineIdentityRules';
import { lineIdentityService } from '@/services/lineIdentityService';
import { ordersService } from '@/modules/finance/services/ordersService';
import { productUomService } from '@/services/productUomService';
import { useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';

interface Customer {
  type: 'contact' | 'company';
  id: string;
  label: string;
  /** Where this option came from — surfaced as a tag in the picker. */
  source?: 'business' | 'person';
  /** Secondary line (email / website / VAT) to disambiguate same-named parties. */
  sub?: string;
}

interface LineItem {
  /** The stored `invoice_items.id` when editing an existing invoice. */
  id?: string;
  description: string;
  sku: string;
  quantity: string;
  unit_price: string;
  unit_cost: string;
  discount: string;                // a percentage or an amount off the whole line, per discount_mode
  discount_mode: LineDiscountMode;
  unit: string;                    // free-text unit label (e.g. "pcs", "m²")
  measurement_unit_code: string;   // myDATA measurement unit code
  /**
   * #374 Phase 5 — the whole variant, in the registry's vocabulary. `color` and `size` below
   * are PROJECTED from this via projectIdentity, never written independently: writing the two
   * columns directly and leaving the map empty is how a line printed 60x60 while its attributes
   * said nothing, so pricing and the warehouse both saw an unvarianted line.
   */
  selected_attributes: Record<string, string>;
  color: string;
  size: string;
  vat_category: string;            // myDATA VAT category code
  vat_exemption: string;           // myDATA VAT exemption category (1-31) when 0% VAT
  vat_auto?: { category: string; exemption: string; cause: string };
  vat_pinned?: boolean;
  income_classification_type: string;
  income_classification_category: string;
  // Per-line Novus taxes. Each of fees/stamp/other carries a myDATA category code
  // plus an amount: for a 'percent' category the amount is auto-computed (net × rate%);
  // for an 'amount' category the operator types it. Deductions are amount-only (no
  // myDATA category table).
  fees_category: string;
  stamp_duty_category: string;
  other_taxes_category: string;
  fees: string;
  stamp_duty: string;
  other_taxes: string;
  deductions: string;
  line_comments: string;
  /** myDATA invoiceDetailType — '1' clearance / '2' fee. Only offered on doc type 1.5. */
  invoice_detail_type: string;
  /**
   * myDATA recType 3 — "Other Taxes Line with VAT" (AADE Appendix §12). True when this line IS
   * a levy that carries VAT (an eco-fee charged on to the customer), rather than a goods line
   * with a tax hanging off it. Only 3 is offered: 2, 6 and 7 are separate features with their
   * own machinery, and 7 is valid only on 17.3–17.6.
   */
  is_other_taxes_line: boolean;
  product_id?: string | null;
  /** `products.item_type` for the picked product. Absent on a hand-typed line, which votes
   *  for NOTHING when the document type is proposed — "we do not know" is not "goods". */
  item_type?: string | null;
  /** The price the catalogue last resolved for this line. A variant change re-prices only while
   *  `unit_price` still equals it, so a price the operator typed is never overwritten. */
  auto_price?: string;
  /** The picked product's own myDATA income codes, wholesale and retail. */
  product_income?: { type: string | null; category: string | null; typeRetail: string | null; categoryRetail: string | null };
  expanded?: boolean;
  advancedOpen?: boolean;
}

interface Props {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (invoiceId: string) => void;
  /** Pre-select the buyer (e.g. opened from a CRM party page). */
  initialCustomer?: Customer | null;
  /** Pre-seed the line items (e.g. a real-estate sales-commission line). Falls back to one empty line. */
  initialItems?: Partial<LineItem>[] | null;
  /** Pre-select the myDATA document type (e.g. '2.1' service invoice for a commission). Default '1.1'. */
  initialDocType?: string;
  /** Pre-fill the invoice notes. */
  initialNotes?: string;
  initialCustomFields?: Record<string, unknown>;
  initialCategoryId?: string;
  /** Edit this invoice instead of creating one. Allowed until it has a myDATA MARK. */
  editInvoiceId?: string | null;
}

function groupDocTypes(types: { code: string; description: string }[]) {
  const groups = new Map<string, { code: string; description: string }[]>();
  for (const t of types) {
    const fam = String(t.code).split('.')[0];
    if (!groups.has(fam)) groups.set(fam, []);
    groups.get(fam)!.push(t);
  }
  // Family labels come from the shared MYDATA_TYPE_FAMILY map, never a local copy — the
  // second copy that used to live here is how this picker offered family 6 as "Self-billing"
  // while listing "Self-Delivery Record" / "Self-Supply Record" underneath it.
  return Array.from(groups.entries()).sort(([a], [b]) => Number(a) - Number(b))
    .map(([family, items]) => ({ family, label: MYDATA_TYPE_FAMILY[family] ?? `Type ${family}.x`, items }));
}

/**
 * myDATA `invoiceDetailType` (Appendix Par.11 "Remarks") — which kind of line this is inside
 * a 1.5 document, the only type that carries both kinds at once ("Clearance of Sales on Behalf
 * of Third Parties – Fees from Sales on Behalf of Third Parties"). The Novus dev doc glosses
 * the field as "self-billing remark"; its two allowed values are the 1.5 ones below, so it is
 * NOT the αυτοτιμολόγηση flag (that is the header checkbox → `invoices.self_pricing`, #278).
 */
const INVOICE_DETAIL_TYPES: [string, string][] = [
  ['1', 'Third-party sales clearance'],
  ['2', 'Fee from third-party sales'],
];
/** The only document type on which myDATA accepts a line-level `invoiceDetailType`. */
const DETAIL_TYPE_DOC_CODES = new Set(['1.5']);


// The four document types offered as quick-pick chips; everything else lives in the "More types" dropdown.
const COMMON_DOC_CODES = ['1.1', '2.1', '11.1', '9.3'];


/** One on/off option: the box sits beside its label, not across the column from it. */
const OptionCheck = ({ id, label, checked, onChange, disabled }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) => (
  <label htmlFor={id} className="flex cursor-pointer items-center gap-2 text-sm">
    <Checkbox id={id} disabled={disabled} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
    <span>{label}</span>
  </label>
);

/** A myDATA tax-category reference row (withholding / fees / other taxes / stamp duty). */
type TaxRef = { code: string; description: string; rate: number | null; rate_kind: 'percent' | 'amount' | 'per_unit' };

/** Resolve a line's tax amount for one bucket. */
const taxAmountOf = (refs: TaxRef[], code: string, manualAmount: string, lineNet: number, quantity = 1): number => {
  if (!code) return 0;
  const r = refs.find((x) => x.code === code);
  if (r && r.rate_kind === 'percent') return lineNet * (Number(r.rate) || 0) / 100;
  if (r && r.rate_kind === 'per_unit' && r.rate != null) return Number(r.rate) * quantity;
  return parseDecimalOr(manualAmount, 0);
};
/** True when the chosen category derives its own amount, so the box is read-only. */
const isDerivedCat = (refs: TaxRef[], code: string): boolean => {
  const r = refs.find((x) => x.code === code);
  return !!r && (r.rate_kind === 'percent' || (r.rate_kind === 'per_unit' && r.rate != null));
};
/**
 * One row of the document-level tax declaration (myDATA `taxesTotals`).
 *
 * `amount` is only ever typed by hand for a category AADE publishes no rate for; a 'percent'
 * category derives it from the document net and a 'per_unit' one from the document's total
 * quantity, exactly as the per-line boxes do.
 */
interface DocTaxRow {
  /** AADE taxType 1..5, as a string because that is what a Select gives back. */
  tax_type: string;
  /** Code within that bucket's table. Empty for deductions, which AADE gives no table. */
  tax_category: string;
  /**
   * How many pieces a 'per_unit' category applies to. STATED, never summed off the lines: a
   * document mixes units, so "total quantity" adds 2 m² of tile to 3 appliances and calls the
   * result pieces. Ignored by every other rate kind.
   */
  units: string;
  amount: string;
  /** myDATA `taxTypeLabel` — free text; where "Φόρος Ανακύκλωσης ΑΗΗΕ-5Γ01" goes. */
  label: string;
  reduces_payable: boolean;
}

const taxOptionLabel = (r: TaxRef): string => {
  if (r.rate_kind === 'percent') return `${r.description} — ${r.rate}%`;
  if (r.rate_kind === 'per_unit' && r.rate != null) return `${r.description} — ${r.rate}/unit`;
  return `${r.description} (amount)`;
};

const PRODUCT_SUGGEST_MIN = 3;

const shipColumns = (prefix: 'ship_from' | 'ship_to', a: ShipAddress | null) => ({
  [`${prefix}_street`]: a?.street.trim() || null, [`${prefix}_number`]: a?.number.trim() || null,
  [`${prefix}_postal`]: a?.postal.trim() || null, [`${prefix}_city`]: a?.city.trim() || null,
});

const EDIT_LINE_COLUMNS = 'id, description, sku, quantity, unit_price, unit, measurement_unit_code, discounted_price, '
  + 'selected_attributes, selected_color, selected_size, vat_category, vat_exemption_category, '
  + 'income_classification_type, income_classification_category, fees_category, fees_amount, '
  + 'stamp_duty_category, stamp_duty_amount, other_taxes_category, other_taxes_amount, deductions_amount, '
  + 'withheld_category, line_comments, invoice_detail_type, rec_type, product_id';

const emptyLine = (g?: Partial<LineItem>): LineItem => ({
  description: '', sku: '', quantity: '1', unit_price: '0', unit_cost: '', discount: '', unit: '',
  // A stored discount is always an amount.
  discount_mode: g?.discount ? 'amount' : 'percent',
  measurement_unit_code: '', selected_attributes: {}, color: '', size: '',
  vat_category: '', vat_exemption: '',
  income_classification_type: '',
  income_classification_category: '',
  fees_category: '', stamp_duty_category: '', other_taxes_category: '',
  fees: '', stamp_duty: '', other_taxes: '', deductions: '', line_comments: '',
  invoice_detail_type: '', is_other_taxes_line: false,
  // Merge any provided fields last so globals (unit/VAT/income class) AND prefills
  // (a real-estate commission line's description + unit_price) both apply.
  ...g,
});

// Best-effort extraction of color/size/unit from heterogeneous product metadata.
//
// #374 Phase 7 — a SINGULAR value only. `meta.variants[0]` and `dimensions[0]` were "the first of
// several", which is a guess wearing the costume of a fact: it pre-answered which colour the
// customer is being invoiced for, and an invoice is a fiscal record. Where the product genuinely
// offers a choice the operator now makes it in the variant picker, which ranks stocked values
// first; where it offers one value, that value is a fact and still flows through.
function pickFromMeta(meta: any): { color?: string; size?: string } {
  if (!meta || typeof meta !== 'object') return {};
  const app = meta.appearance ?? {};
  const dims = Array.isArray(meta.dimensions) ? meta.dimensions : [];
  const soleVariant = Array.isArray(meta.variants) && meta.variants.length === 1 ? meta.variants[0] : {};
  const soleDim = dims.length === 1 ? dims[0] : null;
  const color = app.color ?? app.colour ?? meta.color ?? soleVariant.color ?? '';
  const size = app.size ?? meta.size ?? soleVariant.format ?? soleVariant.size ?? (soleDim?.label ?? soleDim?.value ?? '');
  return { color: typeof color === 'string' ? color : '', size: typeof size === 'string' ? size : '' };
}

export const NewInvoiceDialog: React.FC<Props> = ({ workspaceId, open, onOpenChange, onCreated, initialCustomer, initialItems, initialDocType, initialNotes, initialCustomFields, initialCategoryId, editInvoiceId }) => {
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
  const togglePaidUpfront = (on: boolean) => {
    setPaidUpfront(on);
    if (on) { termsBeforeUpfront.current = paymentTermsDays; setPaymentTermsDays('0'); }
    else { setPaymentTermsDays(termsBeforeUpfront.current ?? '30'); termsBeforeUpfront.current = null; }
  };
  useEffect(() => {
    if (!workspaceId || !open || editInvoiceId) return;
    financeService.getActiveCashDiscountPct(workspaceId).then((p) => setCashPctText(p ? String(p) : '')).catch(() => {});
  }, [workspaceId, open, editInvoiceId]);

  // Validate the counterpart's VAT via VIES before invoicing (caches onto crm_companies).
  const validateCounterpartVat = async () => {
    if (!customer || customer.type !== 'company' || !customerAddr?.vat_number) return;
    try {
      setValidatingVat(true);
      const res = await validateVatViaVies({
        countryCode: customerAddr.country_code || 'EL',
        vatNumber: customerAddr.vat_number,
        companyId: customer.id,
        workspaceId,
      });
      const { data } = await supabase.from('crm_companies').select('*').eq('id', customer.id).maybeSingle();
      if (data) setCustomerAddr(data);
      toast({
        title: res.valid ? 'VAT validated (VIES)' : res.skipped_reason ? 'Validation skipped' : 'VAT not valid',
        description: res.message || res.legal_name || undefined,
        variant: res.valid === false && !res.skipped_reason ? 'destructive' : undefined,
      });
    } catch (e: any) {
      toast({ title: 'Validation failed', description: e?.message, variant: 'destructive' });
    } finally {
      setValidatingVat(false);
    }
  };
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
  const nextNumber = useMemo(() => {
    const c = seriesOptions.find((o) => o.id === chosenSeriesId);
    return c ? { series: c.series, number: c.next_number } : autoNext;
  }, [seriesOptions, chosenSeriesId, autoNext]);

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

  // ── Reset on open ──
  useEffect(() => {
    if (!open) return;
    setTab('details'); setEditing(null); setCatalogsReady(false); pendingEdit.current = null;
    // Pre-select the buyer when opened from a party page; the [customer] effect
    // below loads its address. Otherwise start blank.
    setCustomer(initialCustomer ?? null); setCustomerSearch(''); setCustomerOptions([]); setCustomerAddr(null);
    setClientDialogOpen(false);
    setDocumentType(initialDocType || '1.1'); setDocTypePinned(false); setActivityCode(''); setCurrency('EUR'); setVatRate('24'); setPaymentTermsDays('30');
    setIssueDate(todayLocalISO()); setNotes(initialNotes ?? '');
    setCategoryId(initialCategoryId ?? ''); setBranchCode('0'); setDocLanguage('en'); setWithholdingCode(''); setWithholdingAmount('');
    setPaymentMethodCode(String(MYDATA_PAYMENT_CODE.on_credit)); setPaymentMethodInfo(''); setVatSuspension(false); setSelfPricing(false); setSelfBillSupplierId(''); setExchangeRate('');
    setPricesIncludeVat(false); setDigitalFee(''); setRelatedDocument(''); setPrintTerms(true); setIncludeInMyf(true); setExcludeFromPnl(false); setMoveStock(true);
    setPrintOnlineCode(true); setInfoBox(''); setLogoMode('auto'); setSubmitNow(true); setSendEmail(false); setAutoNext(null); setChosenSeriesId('auto');
    setGUnit(''); setGVat(''); setGIncType(''); setGIncCat(''); setDocTaxes([]);
    setLines(initialItems && initialItems.length ? initialItems.map((it) => emptyLine(it)) : [emptyLine()]);
    setHasShipping(false); setFromAddr(EMPTY_SHIP_ADDRESS); setToAddr(EMPTY_SHIP_ADDRESS); setTransportDate(''); setTransportTime('');
    setVehicleNumber(''); setResponsible(''); setMovePurpose('1');
    setIsB2g(false); setB2gContractRef(''); setB2gBuyerRef(''); setB2gBuyerReg('');
    setB2gBuyerIdentifier(''); setB2gBudgetIdentifier(''); setB2gDueDate(''); setB2gCpv(''); setB2gPoRef('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCustomer?.id, initialCustomer?.type]);

  // Suppliers this workspace may self-bill for. An agreement row that is present but not active,
  // or missing its signed/authorized dates, is deliberately NOT offered — self_billing_blocks
  // would refuse it at issuance anyway, and offering it only moves the refusal later.
  useEffect(() => {
    if (!open) { setSelfBillSuppliers([]); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('finance_self_billing_agreements')
        .select('supplier_company_id, crm_companies!inner(id, name)')
        .eq('workspace_id', workspaceId)
        .eq('is_active', true)
        .not('agreement_signed_on', 'is', null)
        .not('issuer_vat_authorized_on', 'is', null);
      if (cancelled) return;
      const rows = (data ?? [])
        .map((r: any) => ({ id: r.crm_companies?.id as string, name: (r.crm_companies?.name as string) ?? '' }))
        .filter((r: { id?: string }) => !!r.id)
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
      setSelfBillSuppliers(rows);
    })();
    return () => { cancelled = true; };
  }, [open, workspaceId]);

  // The chosen supplier's full identity, so the live preview heads the document with the party
  // the envelope will name as issuer rather than with a bare name.
  useEffect(() => {
    if (!selfBillSupplierId) { setSelfBillSupplierRow(null); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from('crm_companies').select('*').eq('id', selfBillSupplierId).maybeSingle();
      if (!cancelled) setSelfBillSupplierRow(data ?? null);
    })();
    return () => { cancelled = true; };
  }, [selfBillSupplierId]);

  // ── Load catalogs + issuer ──
  useEffect(() => {
    if (!open) return;
    (async () => {
      const [allTypes, enabled, ic, cat, wh, mu, pm, feesR, stampR, otherR, fs, allSeries, expT, expC] = await Promise.all([
        invoicingSetupService.listReference('invoice_type'),
        invoicingSetupService.getDocTypeSettings(workspaceId),
        invoicingSetupService.listReference('income_classification_type'),
        invoicingSetupService.listReference('income_classification_category'),
        invoicingSetupService.listReference('withholding_tax'),
        invoicingSetupService.listReference('measurement_unit'),
        invoicingSetupService.listReference('payment_method'),
        invoicingSetupService.listReference('fees'),
        invoicingSetupService.listReference('stamp_duty'),
        invoicingSetupService.listReference('other_taxes'),
        supabase.from('finance_settings').select('*').eq('workspace_id', workspaceId).maybeSingle(),
        invoicingSetupService.listSeries(workspaceId),
        invoicingSetupService.listReference('expense_classification_type'),
        invoicingSetupService.listReference('expense_classification_category'),
      ]);
      const toTaxRef = (r: RefRow): TaxRef => ({ code: r.code, description: r.description, rate: r.rate, rate_kind: r.rate_kind });
      // Only offer enabled categories — deprecated myDATA codes (e.g. other-taxes 1/2,
      // which v1.0.9 forbids transmitting) are flagged is_enabled=false in mydata_reference.
      setWithholdings(wh.filter((r) => r.is_enabled).map(toTaxRef));
      setFeesRefs(feesR.filter((r) => r.is_enabled).map(toTaxRef));
      setStampRefs(stampR.filter((r) => r.is_enabled).map(toTaxRef));
      setOtherTaxRefs(otherR.filter((r) => r.is_enabled).map(toTaxRef));
      setUnits(mu.map((u) => ({ code: u.code, description: u.description })));
      setPaymentMethods(pm.map((p) => ({ code: p.code, description: p.description })));
      setIssuer(fs.data ?? null);
      setSubmitNow((fs.data as any)?.auto_send_to_aade !== false);
      // Prefill the invoice Notes with the workspace default (editable per-invoice).
      if (!editInvoiceId && (fs.data as any)?.default_invoice_notes) setNotes(String((fs.data as any).default_invoice_notes));
      financeCategoriesService.list(workspaceId).then(setCategories).catch(() => setCategories([]));
      servicesService.list(workspaceId).then(setServices).catch(() => setServices([]));
      financeService.listInvoiceBankAccounts(workspaceId).then(setPreviewBanks).catch(() => setPreviewBanks([]));
      invoicingSetupService.listBranches(workspaceId).then((b) => { setBranches(b); if (!editInvoiceId) setBranchCode(String(b.find((x) => x.branch_code === 0)?.branch_code ?? 0)); }).catch(() => setBranches([]));
      const enabledCodes = allTypes.filter((t) => docTypeEnabled(t.code, enabled)).map((t) => t.code);
      const issuableCodes = issuableDocTypeCodes(enabledCodes, allSeries ?? []);
      const visible = allTypes.filter((t) => issuableCodes.has(t.code));
      setDocTypes(visible.map((t) => ({ code: t.code, description: t.description })));
      setOffDocTypes(allTypes.filter((t) => t.is_enabled && !enabledCodes.includes(t.code)).map((t) => ({ code: t.code, description: t.description })));
      setIncTypes(ic.map((t) => ({ code: t.code, description: t.description })));
      setIncCats(cat.map((t) => ({ code: t.code, description: t.description })));
      setExpTypes(expT.map((t) => ({ code: t.code, description: t.description })));
      setExpCats(expC.map((t) => ({ code: t.code, description: t.description })));
      setDocDefaults(Object.fromEntries(Object.values(enabled).map((e) => [e.code, { type: e.default_income_classification_type, category: e.default_income_classification_category, wh: e.default_withholding_code }])));
      if (!editInvoiceId && visible.length && !visible.some((t) => t.code === '1.1')) setDocumentType(visible[0].code);
      setCatalogsReady(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspaceId]);

  // ── Customer search ──
  useEffect(() => {
    if (!open) return;
    const term = customerSearch.trim();
    if (term.length < 2) { setCustomerOptions([]); return; }
    const t = setTimeout(async () => {
      // Search across more than just the name — a short-name you remember might be
      // the email, the website domain, or the VAT number. `search_fold` holds all of them,
      // accent-folded, so a Greek customer is found however their name is typed.
      const like = foldedLike(term);
      const businessOnly = documentRequiresBusinessBuyer(documentType);
      let contactQuery = supabase.from('crm_contacts')
        .select('id, name, first_name, last_name, email, website, vat_number, contact_type')
        .ilike(CRM_SEARCH_COLUMN, like);
      if (businessOnly) contactQuery = contactQuery.or('vat_number.not.is.null,contact_type.eq.company');
      const [contacts, companies] = await Promise.all([
        contactQuery.limit(8),
        supabase.from('crm_companies')
          .select('id, name, email, website, vat_number')
          .ilike(CRM_SEARCH_COLUMN, like)
          .limit(8),
      ]);
      const opts: Customer[] = [];
      // Businesses first — they're the preferred billing target.
      for (const c of companies.data ?? []) {
        opts.push({
          type: 'company', id: c.id, source: 'business',
          label: c.name || c.email || c.id,
          sub: [c.vat_number ? `VAT ${c.vat_number}` : null, c.email, c.website].filter(Boolean).join(' · ') || undefined,
        });
      }
      for (const c of contacts.data ?? []) {
        if (businessOnly && isConsumerBuyer({ isCompany: false, vatNumber: c.vat_number, contactType: c.contact_type })) continue;
        opts.push({
          type: 'contact', id: c.id, source: 'person',
          label: c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || c.id,
          sub: [c.vat_number ? `VAT ${c.vat_number}` : null, c.email, c.website].filter(Boolean).join(' · ') || undefined,
        });
      }
      setCustomerOptions(opts);
    }, 200);
    return () => clearTimeout(t);
  }, [customerSearch, open, documentType]);

  // Load the workspace's buyer risk-gate rules once per open.
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const s = await financeService.getSettings(workspaceId);
        setRiskRules({
          block_inactive: s.risk_block_inactive_vat,
          block_unvalidated: s.risk_block_unvalidated_vat,
          warn_over: s.risk_warn_over_credit_limit,
          block_over: s.risk_block_over_credit_limit,
        });
      } catch { /* keep safe defaults */ }
    })();
  }, [open, workspaceId]);

  useEffect(() => {
    if (!customer) { setCustomerAddr(null); setBuyerOutstanding(0); return; }
    (async () => {
      const table = customer.type === 'company' ? 'crm_companies' : 'crm_contacts';
      const { data } = await supabase.from(table).select('*').eq('id', customer.id).maybeSingle();
      setCustomerAddr(data ?? null);
      // Adopt the party's defaults: ΜΥΦ inclusion and the default VAT-exemption category.
      if (!editInvoiceId && data && (data as any).include_in_myf === false) setIncludeInMyf(false);
      // Public-sector segment → default to B2G issuance + prefill the buyer registration id.
      if (!editInvoiceId && data && (data as any).contact_group === 'public_sector') {
        setIsB2g(true);
        if ((data as any).vat_number) setB2gBuyerReg(String((data as any).vat_number));
      }
      // Outstanding — via the canonical RPC so it nets unallocated on-account credit and counts
      // only inbound payments. Same number the invoice PDF prints as "Previous balance", so the
      // credit gate and the document can never disagree.
      const bal = await financeService.getCustomerBalance(workspaceId, {
        companyId: customer.type === 'company' ? customer.id : null,
        contactId: customer.type === 'contact' ? customer.id : null,
        excludeInvoiceId: editInvoiceId ?? null,
      }).catch(() => null);
      setBuyerOutstanding(Number(bal?.net_balance ?? 0));
    })();
  }, [customer, workspaceId, editInvoiceId]);

  useEffect(() => {
    setPartyOpenDocs({ drafts: [], orders: [] });
    if (!customer || editInvoiceId) return;
    let cancelled = false;
    const party = customer.type === 'company' ? { companyId: customer.id } : { contactId: customer.id };
    void Promise.all([
      financeService.listInvoices({
        workspaceId, status: ['draft'], limit: 5,
        ...(customer.type === 'company' ? { customerCompanyId: customer.id } : { customerContactId: customer.id }),
      }).catch(() => []),
      ordersService.listUninvoicedOutstanding({ workspaceId, ...party }).catch(() => []),
    ]).then(([drafts, orders]) => {
      if (cancelled) return;
      setPartyOpenDocs({
        drafts: drafts.map((d) => ({ id: d.id, label: invoiceDisplayNumber(d), total: Number(d.total ?? 0), currency: d.currency })),
        orders: orders.filter((o) => o.order_type === 'sales').slice(0, 5)
          .map((o) => ({ id: o.id, label: o.order_number ?? 'Order', outstanding: o.outstanding, currency: o.currency })),
      });
    });
    return () => { cancelled = true; };
  }, [customer, workspaceId, editInvoiceId]);

  // Reset the chosen sub-unit when the customer changes (the picker re-adopts the new
  // party's default unit, if any).
  useEffect(() => {
    const pending = pendingEdit.current;
    setAddrUnitId(pending?.addrUnitId ?? null);
    if (pending) pending.addrUnitId = null;
  }, [customer?.id]);

  // Edit mode: load the stored invoice once the catalogs have set their defaults, so nothing
  // the open-time effects write lands on top of what the document actually says.
  useEffect(() => {
    if (!open || !editInvoiceId || !catalogsReady) return;
    let cancelled = false;
    (async () => {
      // Named columns: the line cost is column-withheld (#358), and `*` refuses the whole read.
      const [{ data: inv, error: invErr }, { data: items, error: itemsErr }, { data: taxes, error: taxesErr }] = await Promise.all([
        supabase.from('invoices').select('*').eq('id', editInvoiceId).maybeSingle(),
        supabase.from('invoice_items').select(EDIT_LINE_COLUMNS).eq('invoice_id', editInvoiceId).order('added_at', { ascending: true }),
        supabase.from('invoice_taxes').select('*').eq('invoice_id', editInvoiceId).order('sort_order', { ascending: true }),
      ]);
      if (cancelled) return;
      const loadErr = invErr ?? itemsErr ?? taxesErr;
      if (loadErr || !inv || !items?.length) {
        toast({ title: 'Could not load the invoice for editing', description: loadErr?.message ?? 'Its lines could not be read.', variant: 'destructive' });
        onOpenChange(false);
        return;
      }
      const v = inv as any;
      const str = (x: unknown) => (x == null ? '' : String(x));
      let cust: Customer | null = null;
      if (v.customer_company_id || v.customer_contact_id) {
        const isCo = !!v.customer_company_id;
        const { data: party } = isCo
          ? await supabase.from('crm_companies').select('id, name, email').eq('id', v.customer_company_id).maybeSingle()
          : await supabase.from('crm_contacts').select('id, name, first_name, last_name, email').eq('id', v.customer_contact_id).maybeSingle();
        const p = party as any;
        cust = {
          type: isCo ? 'company' : 'contact',
          id: isCo ? v.customer_company_id : v.customer_contact_id,
          label: p?.name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.email || 'Customer',
        };
      }
      const costs = await financeService.invoiceItemCosts([v.id]);
      if (cancelled) return;
      pendingEdit.current = { addrUnitId: v.customer_address_unit_id ?? null, seriesId: v.chosen_series_id ?? null };
      setEditing({ status: v.status, number: invoiceDisplayNumber(v), total: Number(v.total ?? 0), settled: Math.max(0, Number(v.total ?? 0) - Number(v.amount_due ?? v.total ?? 0)) });
      setCustomer(cust);
      setDocumentType(v.document_type || '1.1'); setDocTypePinned(true);
      setActivityCode(v.activity_kad?.code ?? ''); setCurrency(v.currency || 'EUR'); setVatRate(str(v.vat_rate ?? 24));
      setPaymentTermsDays(str(v.payment_terms_days ?? 30));
      setIssueDate(v.issued_at ? toLocalISODate(new Date(v.issued_at)) : todayLocalISO());
      setNotes(v.notes ?? ''); setCategoryId(v.category_id ?? ''); setBranchCode(str(v.branch_code ?? 0));
      setDocLanguage(v.doc_language === 'el' ? 'el' : 'en');
      setPaymentMethodCode(str(v.payment_method_code)); setPaymentMethodInfo(v.payment_method_info ?? '');
      setVatSuspension(!!v.vat_payment_suspension);
      setSelfPricing(!!v.self_billed_supplier_company_id); setSelfBillSupplierId(v.self_billed_supplier_company_id ?? '');
      setExchangeRate(str(v.exchange_rate)); setPricesIncludeVat(!!v.prices_include_vat);
      setPaidUpfront(!!v.paid_upfront); setCashPctText(Number(v.cash_discount_pct) ? str(v.cash_discount_pct) : ''); setDigitalFee(Number(v.digital_transaction_fee) ? str(v.digital_transaction_fee) : '');
      setRelatedDocument(v.related_document ?? ''); setPrintTerms(v.print_terms !== false); setIncludeInMyf(v.include_in_myf !== false); setExcludeFromPnl(v.exclude_from_pnl === true);
      setPrintOnlineCode(v.print_online_code !== false); setInfoBox(v.info_box ?? ''); setLogoMode(v.logo_mode === 'none' ? 'none' : 'auto');
      setMoveStock(isServiceDocType(str(v.document_type)) || v.move_stock !== false); setSendEmail(false);
      setExpenseType(v.expense_classification_type ?? ''); setExpenseCategory(v.expense_classification_category ?? '');
      setHasShipping(!!v.has_shipping);
      setFromAddr({ street: v.ship_from_street ?? v.ship_from ?? '', number: v.ship_from_number ?? '', postal: v.ship_from_postal ?? '', city: v.ship_from_city ?? '' });
      setToAddr({ street: v.ship_to_street ?? v.ship_to ?? '', number: v.ship_to_number ?? '', postal: v.ship_to_postal ?? '', city: v.ship_to_city ?? '' });
      setTransportDate(v.transport_date ? String(v.transport_date).slice(0, 10) : '');
      setTransportTime(v.transport_time ? String(v.transport_time).slice(0, 5) : '');
      setVehicleNumber(v.vehicle_number ?? ''); setResponsible(v.responsible ?? ''); setMovePurpose(str(v.move_purpose || '1'));
      const b = v.b2g_details ?? {};
      setIsB2g(!!v.is_b2g); setB2gContractRef(b.contractReference ?? ''); setB2gBuyerRef(b.buyerReference ?? '');
      setB2gBuyerReg(b.buyerLegalRegistrationIdentifier ?? ''); setB2gBuyerIdentifier(b.buyerIdentifier ?? '');
      setB2gBudgetIdentifier(b.budgetIdentifier ?? ''); setB2gDueDate(b.dueDate ?? ''); setB2gCpv(b.cpvCode ?? ''); setB2gPoRef(b.purchaseOrderReference ?? '');
      const rows = (items ?? []) as any[];
      const wh = rows.find((r) => r.withheld_category != null);
      setWithholdingCode(wh ? str(wh.withheld_category) : '');
      setWithholdingAmount(Number(v.total_withheld_amount) ? str(v.total_withheld_amount) : '');
      setLines(rows.length ? rows.map((r) => {
        const pct = vatPctForCat(r.vat_category != null ? String(r.vat_category) : undefined, Number(v.vat_rate ?? 0));
        const unit = Number(r.unit_price ?? 0);
        return emptyLine({
          id: r.id, description: r.description ?? '', sku: r.sku ?? '', quantity: str(r.quantity ?? 1),
          unit_price: str(v.prices_include_vat ? Number((unit * (1 + pct / 100)).toFixed(4)) : unit),
          unit_cost: str(costs.get(r.id)?.unit_cost_snapshot), discount: Number(r.discounted_price) ? str(r.discounted_price) : '',
          unit: r.unit ?? '', measurement_unit_code: str(r.measurement_unit_code),
          selected_attributes: r.selected_attributes ?? {}, color: r.selected_color ?? '', size: r.selected_size ?? '',
          vat_category: str(r.vat_category), vat_exemption: str(r.vat_exemption_category),
          income_classification_type: r.income_classification_type ?? '', income_classification_category: r.income_classification_category ?? '',
          fees_category: str(r.fees_category), fees: Number(r.fees_amount) ? str(r.fees_amount) : '',
          stamp_duty_category: str(r.stamp_duty_category), stamp_duty: Number(r.stamp_duty_amount) ? str(r.stamp_duty_amount) : '',
          other_taxes_category: str(r.other_taxes_category), other_taxes: Number(r.other_taxes_amount) ? str(r.other_taxes_amount) : '',
          deductions: Number(r.deductions_amount) ? str(r.deductions_amount) : '', line_comments: r.line_comments ?? '',
          invoice_detail_type: str(r.invoice_detail_type), is_other_taxes_line: r.rec_type === 3, product_id: r.product_id ?? null,
        });
      }) : [emptyLine()]);
      setDocTaxes(((taxes ?? []) as any[]).map((t) => ({
        tax_type: str(t.tax_type), tax_category: str(t.tax_category), units: '',
        amount: str(t.tax_amount), label: t.label ?? '', reduces_payable: !!t.reduces_payable,
      })));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editInvoiceId, catalogsReady]);

  // Preview the series + next number for this doc type + establishment (read-only).
  useEffect(() => {
    if (!open) return;
    (async () => {
      const { data: br } = await supabase.from('finance_branches').select('id').eq('workspace_id', workspaceId).eq('branch_code', parseInt(branchCode, 10) || 0).maybeSingle();
      // A self-billed document draws from the SUPPLIER's single range, and an ordinary one must
      // never draw from it — previewing the wrong series prints a number the issue then contradicts.
      const base = supabase.from('document_series').select('id, series, next_number, branch_id').eq('workspace_id', workspaceId).eq('is_active', true);
      const { data: rows } = selfBillSupplierId
        ? await base.eq('self_billed_supplier_company_id', selfBillSupplierId)
        : await base.eq('doc_code', documentType).is('self_billed_supplier_company_id', null);
      const list = rows ?? [];
      const match = selfBillSupplierId
        ? list[0]
        : (list.find((r: any) => r.branch_id === (br as any)?.id) ?? list.find((r: any) => r.branch_id === null));
      setAutoNext(match ? { series: (match as any).series, number: (match as any).next_number } : null);
      setChosenSeriesId(pendingEdit.current?.seriesId ?? 'auto');
      if (pendingEdit.current) pendingEdit.current.seriesId = null;
      setSeriesOptions(selfBillSupplierId ? [] : list
        .filter((r: any) => r.branch_id === null || r.branch_id === (br as any)?.id)
        .map((r: any) => ({ id: r.id as string, series: r.series as string, next_number: r.next_number as number })));
    })();
  }, [open, workspaceId, documentType, branchCode, selfBillSupplierId]);

  // ── Product search (debounced) ──
  useEffect(() => {
    if (prodOpenRow === null) return;
    const term = prodSearch.trim();
    if (term.length < PRODUCT_SUGGEST_MIN) { setProdResults([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('products').select('id, name, sku, item_type, metadata, mydata_income_classification_type, mydata_income_classification_category, mydata_income_classification_type_retail, mydata_income_classification_category_retail').ilike('name', `%${term}%`).limit(8);
      setProdResults(data ?? []);
      const ids = (data ?? []).map((r: { id: string }) => r.id);
      if (ids.length === 0) return;
      const { data: imgs } = await supabase.rpc('get_product_variant_images', { p_pairs: ids.map((id: string) => ({ product_id: id })) });
      const m = new Map<string, string>();
      for (const r of (imgs ?? []) as Array<{ product_id: string; image_url: string | null }>) if (r.image_url) m.set(r.product_id, r.image_url);
      setProdImages(m);
    }, 200);
    return () => clearTimeout(t);
  }, [prodSearch, prodOpenRow]);

  const update = (idx: number, patch: Partial<LineItem>) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  // Free stock (on hand − reserved) per catalog line's product + chosen variant, from the same
  // SQL derivation the order form reads.
  const stockPairsSig = JSON.stringify(
    lines.filter((l) => l.product_id && l.item_type !== 'service')
      .map((l) => [l.product_id, variantKey(l.selected_attributes ?? {}) ?? null]),
  );
  const [stockByKey, setStockByKey] = useState<Map<string, VariantAvailability>>(new Map());
  useEffect(() => {
    const pairs = (JSON.parse(stockPairsSig) as Array<[string, string | null]>)
      .map(([productId, vk]) => ({ productId, variantKey: vk }));
    if (pairs.length === 0) { setStockByKey(new Map()); return; }
    let cancelled = false;
    void ordersService.availabilityFor(pairs).then((m) => { if (!cancelled) setStockByKey(m); });
    return () => { cancelled = true; };
  }, [stockPairsSig]);
  const stockLabel = (l: LineItem): { text: string; tone: string } | null => {
    if (!l.product_id || l.item_type === 'service') return null;
    const vk = variantKey(l.selected_attributes ?? {}) ?? null;
    const a = stockByKey.get(availabilityKey(l.product_id, vk));
    if (!a) return null;
    const free = vk ? a.exact : a.productTotal;
    const extra = vk && a.unassigned > 0 ? ` (+${a.unassigned} unassigned)` : '';
    const scope = vk ? 'this variant' : 'all variants';
    if (free <= 0 && !extra) return { text: `No free stock for ${scope}`, tone: 'text-primary' };
    return { text: `${free} free · ${scope}${extra}`, tone: free > 0 ? 'text-foreground' : 'text-primary' };
  };
  // Asked once per invoice, when focus leaves the first discount entered.
  const discountAsked = useRef(false);
  useEffect(() => { discountAsked.current = false; }, [open, editInvoiceId]);
  const [discountForAll, setDiscountForAll] = useState<LineItem | null>(null);
  const offerDiscountToAll = (idx: number) => {
    if (discountAsked.current || !isFirstLineDiscount(lines, idx)) return;
    discountAsked.current = true;
    setDiscountForAll(lines[idx]);
  };
  const addLine = () => setLines((prev) => [...prev, emptyLine({ measurement_unit_code: gUnit, vat_category: gVat, income_classification_type: gIncType, income_classification_category: gIncCat })]);
  const removeLine = (idx: number) => setLines((prev) => prev.filter((_, i) => i !== idx));

  // Apply a global default to every existing row.
  const applyGlobal = (field: keyof LineItem, value: string) => setLines((prev) => prev.map((l) => ({ ...l, [field]: value })));

  const pdfInput = useRef<HTMLInputElement>(null);
  const [readingPdf, setReadingPdf] = useState(false);
  const loadPdf = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) { toast({ title: 'That file is larger than 10 MB', variant: 'destructive' }); return; }
    setReadingPdf(true);
    try {
      const doc = await financeService.readDocumentRows(workspaceId, file);
      const ours = normalizeVat(issuer?.business_vat);
      const issuedByUs = !!ours && normalizeVat(doc.issuer_vat) === ours;
      const kept = lines.filter((l) => l.description.trim());
      const loaded = invoiceLinesFromDocument(doc, { pricesAreOurCost: !!doc.issuer_vat && !issuedByUs && (doc.currency ?? 'EUR') === 'EUR' });
      setLines([...kept, ...loaded.map((l) => emptyLine(l))]);
      setTab('items');

      const notes: string[] = [];
      if (kept.length === 0) setPricesIncludeVat(doc.prices_include_vat);
      else if (doc.prices_include_vat !== pricesIncludeVat) notes.push('Its prices treat VAT differently from the rows already here.');
      let formCurrency = currency;
      if (kept.length === 0 && doc.currency && ['EUR', 'USD', 'GBP'].includes(doc.currency)) { formCurrency = doc.currency; setCurrency(doc.currency); }
      if (doc.currency && doc.currency !== formCurrency) notes.push(`Its prices are in ${doc.currency}, not ${formCurrency}.`);

      const buyerVat = normalizeVat(doc.buyer_vat);
      if (!customer && buyerVat && buyerVat !== ours) {
        const [companies, contacts] = await Promise.all([
          supabase.from('crm_companies').select('id, name').eq('workspace_id', workspaceId).eq(CRM_VAT_COLUMN, buyerVat).limit(2),
          supabase.from('crm_contacts').select('id, name').eq('workspace_id', workspaceId).eq(CRM_VAT_COLUMN, buyerVat).limit(2),
        ]);
        const company = companies.data?.length === 1 ? companies.data[0] : null;
        const contact = !companies.data?.length && contacts.data?.length === 1 ? contacts.data[0] : null;
        if (company) setCustomer({ type: 'company', id: company.id, label: company.name ?? buyerVat, source: 'business' });
        else if (contact) setCustomer({ type: 'contact', id: contact.id, label: contact.name ?? buyerVat, source: 'person' });
        else notes.push(`It is addressed to ${doc.buyer_name ?? buyerVat}, who could not be matched in your CRM.`);
      }

      const otherVat = loaded.filter((l, i) => !l.vat_category && doc.rows[i].vat_rate != null).length;
      if (otherVat) notes.push(`${otherVat} ${otherVat === 1 ? 'row prints' : 'rows print'} 0% or a special VAT rate and got this invoice's default rate.`);
      const sum = rowsTotal(doc);
      if (sum != null && doc.total_net != null && !doc.prices_include_vat && Math.abs(sum - doc.total_net) > 0.05) {
        notes.push(`The rows add up to ${sum.toFixed(2)} but the document says ${doc.total_net.toFixed(2)}.`);
      }
      if (!issuedByUs) notes.push('Prices and discounts are the ones on the document. Set your own where they differ.');
      toast({ title: `${loaded.length} ${loaded.length === 1 ? 'row' : 'rows'} loaded. Check them before you issue`, description: notes.join(' ') || undefined });
    } catch (err) {
      toast({ title: 'Could not load the PDF', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally { setReadingPdf(false); }
  };

  /** Buyer-, variant- and volume-aware sell price for a catalog line; '' when none resolves. */
  const resolveCatalogPrice = async (
    productId: string, attrs: Record<string, string>, quantity: string, unitLabel: string | null,
  ): Promise<string> => {
    try {
      const qty = parseDecimalOr(quantity ?? '', 0);
      // Together or not at all — see the note on ordersService.resolveLinePricing.
      const breakArgs = unitLabel && qty > 0 ? { p_quantity: qty, p_unit: unitLabel } : {};
      const { data } = await supabase.rpc('get_product_price_for_workspace', {
        p_workspace_id: workspaceId,
        p_product_id: productId,
        p_company_id: customer?.type === 'company' ? customer.id : null,
        p_contact_id: customer?.type === 'contact' ? customer.id : null,
        p_audience: 'seller',
        p_variant_key: variantKey(attrs) ?? null,
        ...breakArgs,
      });
      const row = Array.isArray(data) ? data[0] : data;
      return row?.suggested_sell != null ? String(row.suggested_sell) : '';
    } catch { return ''; }
  };

  /** The variant's unit of sale (#580) as line fields; blank when the piece's unit is not stated. */
  const saleUnitFields = async (productId: string, attrs: Record<string, string>) => {
    const unit = (await productUomService.saleUnit(productId, variantKey(attrs) ?? null, workspaceId).catch(() => null))?.unit ?? null;
    return { unit: unit ?? '', measurement_unit_code: unit ? (unitDef(unit)?.mydataCode?.toString() ?? '') : '' };
  };

  /** A new variant is a different item: re-price it unless the operator has typed their own price. */
  const changeVariant = async (idx: number, next: { selected_attributes: Record<string, string>; selected_color: string | null; selected_size: string | null }) => {
    const line = lines[idx];
    update(idx, {
      selected_attributes: next.selected_attributes,
      color: next.selected_color ?? '',
      size: next.selected_size ?? '',
    });
    if (!line?.product_id) return;
    const unitFields = await saleUnitFields(line.product_id, next.selected_attributes);
    update(idx, unitFields);
    const untouched = !line.unit_price.trim() || line.unit_price === '0' || line.unit_price === line.auto_price;
    if (!untouched) return;
    const price = await resolveCatalogPrice(line.product_id, next.selected_attributes, line.quantity, unitFields.unit || null);
    update(idx, { unit_price: price, auto_price: price });
  };

  const pickProduct = async (idx: number, p: any) => {
    const meta = pickFromMeta(p.metadata);
    // #374 — seed the registry-keyed map, then PROJECT color/size out of it, the same contract
    // AddProductsSheet and LineIdentityPicker follow.
    const attrs: Record<string, string> = {};
    if (meta.color) attrs[COLOR_KEYS[0]] = meta.color;
    if (meta.size) attrs[SIZE_KEYS[0]] = meta.size;
    const projected = projectIdentity(attrs);
    const unitFields = await saleUnitFields(p.id, attrs);
    const price = await resolveCatalogPrice(p.id, attrs, lines[idx]?.quantity ?? '', unitFields.unit || null);
    // Cost is internal and optional; an unknown or foreign-currency cost stays blank rather than
    // landing as a wrong margin.
    const pc = (await productDetailService.costs([p.id])).get(p.id);
    const cost = pc?.cost != null && (!pc.cost_currency || pc.cost_currency === currency) ? String(pc.cost) : '';
    update(idx, {
      product_id: p.id,
      item_type: (p as { item_type?: string | null }).item_type ?? 'good',
      description: p.name ?? '',
      sku: p.sku ?? '',
      ...unitFields,
      selected_attributes: attrs,
      product_income: {
        type: p.mydata_income_classification_type ?? null,
        category: p.mydata_income_classification_category ?? null,
        typeRetail: p.mydata_income_classification_type_retail ?? null,
        categoryRetail: p.mydata_income_classification_category_retail ?? null,
      },
      color: projected.selected_color ?? '',
      size: projected.selected_size ?? '',
      ...(price ? { unit_price: price, auto_price: price } : {}),
      ...(cost && !lines[idx]?.unit_cost.trim() ? { unit_cost: cost } : {}),
    });
    setProdOpenRow(null); setProdSearch(''); setProdResults([]);
  };

  const pickService = (idx: number, s: ServiceItem) => {
    update(idx, {
      product_id: s.id,
      item_type: 'service',
      description: s.name,
      unit_price: s.list_price != null ? String(s.list_price) : '0',
      vat_category: s.vat_category != null ? String(s.vat_category) : '',
      income_classification_type: s.income_classification_type ?? gIncType,
      income_classification_category: s.income_classification_category ?? gIncCat,
      expanded: true,
    });
    setProdOpenRow(null); setProdSearch(''); setProdResults([]);
  };
  const matchedServices = (term: string) => term.length < PRODUCT_SUGGEST_MIN ? [] : services.filter((s) => s.name.toLowerCase().includes(term.toLowerCase())).slice(0, 6);

  // Shipping prefills
  const addrOf = (a: any): ShipAddress => ({
    street: a?.business_address ?? a?.street ?? a?.address ?? '', number: a?.business_street_number ?? a?.street_number ?? '',
    postal: a?.business_postal_code ?? a?.postal_code ?? '', city: a?.business_city ?? a?.city ?? '',
  });
  const useHqAddress = () => setFromAddr(addrOf(issuer));
  const useCustomerDelivery = () => setToAddr(addrOf(customerAddr));
  const toggleShipping = (on: boolean) => {
    setHasShipping(on);
    if (!on) return;
    if (!isCompleteShipAddress(fromAddr) && issuer) setFromAddr(addrOf(issuer));
    if (!isCompleteShipAddress(toAddr) && customerAddr) setToAddr(addrOf(customerAddr));
  };

  // Adopt whatever the shared dialog created (or matched). The ' (company)' suffix is load-bearing
  // — the preview strips exactly that to print the buyer's name (see the `customer` memo below).
  const adoptCreatedClient = (company: { id: string; name: string }) => {
    setCustomer({ type: 'company', id: company.id, label: `${company.name} (company)` });
    setCustomerSearch(''); setCustomerOptions([]);
  };

  // Pick a billing party from the search results. Business rollup: if the chosen
  // party is a PERSON attached to a company, the invoice is issued to the
  // BUSINESS (its details load), even though the operator searched by person.
  const pickCustomer = async (o: Customer) => {
    setCustomerSearch(''); setCustomerOptions([]);
    if (o.type === 'contact') {
      try {
        const companyId = await financeService.resolvePrimaryCompanyId(o.id);
        if (companyId) {
          const { data: comp } = await supabase.from('crm_companies').select('id, name').eq('id', companyId).maybeSingle();
          if (comp) {
            setCustomer({ type: 'company', id: comp.id, label: comp.name as string, source: 'business' });
            toast({
              title: 'Billed to the business',
              description: `${o.label} is linked to ${comp.name} — the invoice is issued to the business, not the person.`,
            });
            return;
          }
        }
      } catch { /* fall back to billing the person directly */ }
    }
    setCustomer(o);
  };

  // ── Totals (per-line VAT via category when set, else global rate) ──
  // Net for one line, honoring the VAT-inclusive toggle (price already contains VAT).
  const discountOf = (l: LineItem) =>
    lineDiscountAmount(parseDecimalOr(l.quantity, 0), parseDecimalOr(l.unit_price, 0), parseDecimalOr(l.discount, 0), l.discount_mode);
  const lineAmountOf = (l: LineItem) =>
    Math.max(0, parseDecimalOr(l.quantity, 0) * parseDecimalOr(l.unit_price, 0) - discountOf(l));
  const lineNetOf = (l: LineItem) => {
    const pct = vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0));
    const gross = lineAmountOf(l);
    return pricesIncludeVat ? extractNet(gross, pct) : gross;
  };
  const lineVatOf = (l: LineItem, pct: number) =>
    lineVat(round2(lineNetOf(l)), pricesIncludeVat ? lineAmountOf(l) : null, pct, pricesIncludeVat);
  /** A discount larger than qty × price is floored to a €0 line above, so it must be refused, not stored. */
  const discountExceedsLine = (l: LineItem) =>
    discountOf(l) > parseDecimalOr(l.quantity, 0) * parseDecimalOr(l.unit_price, 0) + 0.005;
  /** The reference table a document-tax bucket picks its category from. Deductions has none. */
  const refsForTaxType = useCallback((taxType: string): TaxRef[] => {
    switch (parseInt(taxType, 10)) {
      case 1: return withholdings;
      case 2: return feesRefs;
      case 3: return otherTaxRefs;
      case 4: return stampRefs;
      default: return [];
    }
  }, [withholdings, feesRefs, otherTaxRefs, stampRefs]);

  /**
   * A document-tax row's amount, on the same three rules the per-line boxes use: 'percent' over
   * the document NET, 'per_unit' over the document's total QUANTITY (a per-piece eco-levy), and
   * a typed amount for a category AADE publishes no rate for.
   */
  const docTaxAmountOf = useCallback((r: DocTaxRow, docNet: number): number => {
    const ref = refsForTaxType(r.tax_type).find((x) => x.code === r.tax_category);
    if (ref?.rate_kind === 'percent') return docNet * (Number(ref.rate) || 0) / 100;
    if (ref?.rate_kind === 'per_unit' && ref.rate != null) return Number(ref.rate) * parseDecimalOr(r.units, 0);
    return parseDecimalOr(r.amount, 0);
  }, [refsForTaxType]);

  /**
   * True when any line carries a tax of its own. myDATA takes ONE declaration per document:
   * the per-line fields OR `taxesTotals`. Stating a levy in both files it twice, and a doubled
   * tax is a valid number, so nothing downstream would ever raise.
   */
  const lineTaxesUsed = useMemo(
    () => !!withholdingCode
      || lines.some((l) => l.fees_category || l.stamp_duty_category || l.other_taxes_category
        || parseDecimalOr(l.deductions, 0) !== 0),
    [lines, withholdingCode],
  );

  const totals = useMemo(() => {
    let net = 0, vat = 0, fees = 0, stamp = 0, other = 0, deduct = 0;
    for (const l of lines) {
      // Rounded to cents HERE, because this is the value the line is PERSISTED with
      // (`net_value: Number(net.toFixed(2))` in itemsPayload). Accumulating the unrounded net and
      // rounding only the header produced a subtotal_net of 90.04 against stored lines summing to
      // 90.03 — myDATA rejects a document whose lines do not foot to the header. The header must
      // be the sum of what is actually transmitted, not of a more precise intermediate nobody
      // stores. (audit #271 item 6)
      const lineNet = round2(lineNetOf(l));
      const pct = vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0));
      /** VAT rounds PER LINE too (#351 B2). */
      net += lineNet; vat += lineVatOf(l, pct);
      // fees / stamp / other are category-driven: 'percent' computes net × rate%, 'per_unit'
      // computes rate × quantity (a per-piece eco-levy), 'amount' uses the typed amount.
      const lineQty = parseDecimalOr(l.quantity, 0);
      fees += taxAmountOf(feesRefs, l.fees_category, l.fees, lineNet, lineQty);
      stamp += taxAmountOf(stampRefs, l.stamp_duty_category, l.stamp_duty, lineNet, lineQty);
      other += taxAmountOf(otherTaxRefs, l.other_taxes_category, l.other_taxes, lineNet, lineQty);
      deduct += parseDecimalOr(l.deductions, 0);
    }
    // paid-upfront (cash) discount: scale net + vat proportionally (preserves per-line VAT rates).
    /**
     * The cash discount scales the LINES, so the header sums the scaled lines (#351 B2).
     *
     * `net * cashFactor` on the accumulated total is a more precise intermediate than the stored
     * lines carry — the same mistake the net comment above describes, one level up. Re-summing the
     * per-line rounded values keeps `subtotal_net` equal to `Σ net_value` and `vat_amount` equal
     * to `Σ invoice_items.vat_amount`, which is what myDATA checks and what the printed VAT
     * analysis prints.
     */
    const cashFactor = paidUpfront ? (1 - cashPct / 100) : 1;
    const cashDiscount = net * (1 - cashFactor);
    if (cashFactor !== 1) {
      let scaledNet = 0, scaledVat = 0;
      for (const l of lines) {
        const lineNet = round2(round2(lineNetOf(l)) * cashFactor);
        const pct = vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0));
        scaledNet += lineNet;
        scaledVat += round2(lineVatOf(l, pct) * cashFactor);
      }
      net = scaledNet; vat = scaledVat;
    }
    const digital = parseDecimalOr(digitalFee, 0);
    // Document-level withholding: a 'percent' category withholds net × rate%; an 'amount'
    // category uses the manually-entered withholding amount.
    const wh = withholdings.find((w) => w.code === withholdingCode);
    const withheld = !wh ? 0 : wh.rate_kind === 'percent' ? net * (Number(wh.rate) || 0) / 100 : parseDecimalOr(withholdingAmount, 0);

    /**
     * DOCUMENT MODE overrides every per-line bucket.
     *
     * myDATA offers the two declarations as alternatives — a tax stated on the line AND in
     * `taxesTotals` is filed twice — so when document rows exist they ARE the declaration.
     * Each row's sign comes from `mydataTaxPayableDelta`, whose authority is the SQL function
     * of the same name; this preview exists only because there is no invoice row yet for
     * `recompute_invoice_tax_totals` to derive from.
     */
    if (docTaxes.length) {
      const bucket = [0, 0, 0, 0, 0, 0];
      let delta = 0;
      for (const r of docTaxes) {
        const tt = parseInt(r.tax_type, 10);
        if (!tt) continue;
        const amt = round2(docTaxAmountOf(r, net));
        bucket[tt] += amt;
        delta += mydataTaxPayableDelta(tt, amt, r.reduces_payable);
      }
      return {
        net, vat,
        withheld: bucket[1], fees: bucket[2], other: bucket[3], stamp: bucket[4], deduct: bucket[5],
        digital, cashDiscount,
        total: net + vat + digital + delta,
        docMode: true,
      };
    }

    const total = net + vat + fees + stamp + other + digital - withheld - deduct;
    return { net, vat, fees, stamp, other, deduct, digital, withheld, cashDiscount, total, docMode: false };
  }, [lines, vatRate, withholdingCode, withholdingAmount, withholdings, feesRefs, stampRefs, otherTaxRefs, pricesIncludeVat, digitalFee, paidUpfront, cashPct, docTaxes, docTaxAmountOf]);

  // Buyer risk evaluation against the workspace rules. `vat_validated===false` means ΑΑΔΕ flagged
  // the ΑΦΜ inactive (or VIES rejected it); `null` means it was never checked. Credit limit lives
  // on the CRM company row; we compare current open balance + this invoice against it.
  const addressGap = useMemo(() => {
    const a = customerAddr;
    if (!a || addrUnitId || !normalizeVat(a.vat_number) || (issuer?.auto_send_to_aade === false && !submitNow)) return [];
    const billing = !!(a.billing_vat || a.billing_name || a.billing_street || a.billing_city);
    const has = (k: string) => !!((billing && String(a[`billing_${k}`] ?? '').trim()) || String(a[k] ?? '').trim());
    return [!has('city') && 'city', !has('postal_code') && 'postal code'].filter(Boolean) as string[];
  }, [customerAddr, addrUnitId, issuer?.auto_send_to_aade, submitNow]);
  // The customer is fixed in another tab: read it again when the operator comes back.
  useEffect(() => {
    if (!customer || !addressGap.length) return;
    const reread = async () => {
      const { data } = await supabase.from(customer.type === 'company' ? 'crm_companies' : 'crm_contacts').select('*').eq('id', customer.id).maybeSingle();
      if (data) setCustomerAddr(data);
    };
    window.addEventListener('focus', reread);
    return () => window.removeEventListener('focus', reread);
  }, [customer, addressGap.length]);

  const buyerRisk = useMemo(() => {
    const a = customerAddr;
    const hasVat = !!a?.vat_number;
    const inactiveVat = hasVat && a?.vat_validated === false;
    const unvalidatedVat = hasVat && (a?.vat_validated === null || a?.vat_validated === undefined);
    const creditLimit = a?.credit_limit != null ? Number(a.credit_limit) : null;
    const projected = buyerOutstanding + (totals.total || 0) - (editing?.settled ?? 0);
    const overCreditLimit = creditLimit != null && creditLimit > 0 && projected > creditLimit;
    const blocks: string[] = [];
    if (riskRules.block_inactive && inactiveVat) blocks.push('the buyer VAT number is inactive / not recognised');
    if (riskRules.block_unvalidated && unvalidatedVat) blocks.push('the buyer VAT has never been validated');
    if (riskRules.block_over && overCreditLimit) blocks.push('this invoice exceeds the buyer credit limit');
    const warns: string[] = [];
    if (riskRules.warn_over && !riskRules.block_over && overCreditLimit) {
      warns.push(`Pushes the buyer to ${projected.toFixed(2)} ${currency}, over their ${creditLimit!.toFixed(2)} ${currency} credit limit.`);
    }
    if (unvalidatedVat && !riskRules.block_unvalidated) {
      warns.push('Buyer VAT has not been validated against AADE/VIES.');
    }
    return { inactiveVat, unvalidatedVat, overCreditLimit, creditLimit, projected, blocks, warns, hardBlocked: blocks.length > 0 };
  }, [customerAddr, buyerOutstanding, totals.total, riskRules, currency, editing?.settled]);

  // Fiscal class of the (already rolled-up) buyer. Greek myDATA: businesses get
  // invoices (1.x/2.x); a private individual with no VAT gets a retail receipt
  // (11.x). AADE REJECTS an invoice issued to a VAT-less party, so steering the
  // consumer to a receipt is correctness, not just UX. A contact is treated as a
  // business when it carries a VAT number or contact_type='company' (the
  // person→company rollup has already converted linked contacts to companies).
  const buyerIsConsumer = useMemo(() => {
    if (!customer) return false;
    if (customer.type === 'company') return false;
    if (!customerAddr) return false; // contact row not loaded yet — don't restrict prematurely
    const a = customerAddr as any;
    // Shared rule — the same one the order flow and the payment dialog use. Do not re-derive.
    return isConsumerBuyer({ isCompany: false, vatNumber: a?.vat_number, contactType: a?.contact_type });
  }, [customer, customerAddr]);

  /**
   * PROPOSE the myDATA document type from both axes: who the buyer is, and what the lines supply.
   *
   * Only the buyer axis used to be steered — a consumer was pushed to 11.1 — so a services
   * document went out as a sale of goods whoever it was for. All four codes are valid and AADE
   * returns a MARK for any of them, which is why nothing ever complained.
   *
   * It only ever moves BETWEEN the four codes it owns. An operator who has deliberately chosen a
   * 9.3 delivery note or a 1.6 supplemental keeps it: proposing is not overriding.
   */
  const kadOptions = useMemo(() => (Array.isArray(issuer?.business_activities) ? issuer.business_activities : []) as { code: string; description: string; description_en: string; primary: boolean }[], [issuer]);
  // Null = the workspace default. The primary KAD IS the default, so picking it stores nothing.
  const chosenKad = useMemo(() => {
    const k = kadOptions.find((x) => x.code === activityCode);
    return k && !k.primary ? { code: k.code, description: k.description, description_en: k.description_en } : null;
  }, [kadOptions, activityCode]);
  // A hand-typed line says nothing about goods or services, so a chosen service document answers for it.
  const serviceDoc = isServiceDocType(documentType);
  const supplyKind = useMemo(() => {
    const kind = supplyKindOf(lines);
    return kind === 'unknown' && serviceDoc ? 'services' : kind;
  }, [lines, serviceDoc]);
  const lineIsService = useCallback((l: { item_type?: string | null }) => (l.item_type ? l.item_type === 'service' : serviceDoc), [serviceDoc]);
  const exemptionBuyerOf = useCallback((l: { item_type?: string | null }): ExemptionBuyer => ({
    place: buyerPlace(customerAddr?.billing_country_code || customerAddr?.country_code),
    hasVat: !!normalizeVat(customerAddr?.vat_number),
    supply: lineIsService(l) ? 'services' : l.item_type ? 'goods' : 'unknown',
  }), [customerAddr?.billing_country_code, customerAddr?.country_code, customerAddr?.vat_number, lineIsService]);
  const saleRegime = useMemo(
    () => saleRegimeForCountry(customerAddr?.country_code ?? null, !buyerIsConsumer),
    [customerAddr?.country_code, buyerIsConsumer],
  );
  const proposedDocType = useMemo(
    // `buyerIsConsumer` above is the shared rule already applied to this buyer. Passing it back in
    // as an identity keeps ONE answer to "is this a consumer" on this screen.
    () => mydataSalesDocumentType(
      buyerIsConsumer ? { isCompany: false } : { isCompany: true },
      supplyKind,
      saleRegime,
    ),
    [buyerIsConsumer, supplyKind, saleRegime],
  );
  // Product lines carry their own 24% category, so only a per-line pass reaches them; vat_pinned = set by hand.
  const zeroRated = !editInvoiceId && saleRegimeIsZeroRated(saleRegime, !!normalizeVat(customerAddr?.vat_number));
  useEffect(() => {
    setLines((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        if (l.vat_pinned) return l;
        if (zeroRated) {
          const cause = String(mydataSaleRegimeExemption(saleRegime, lineIsService(l) ? 'services' : 'goods') ?? (lineIsService(l) ? 4 : ''));
          if (vatCatRequiresExemption(l.vat_category)) {
            if (!l.vat_auto || l.vat_auto.cause === cause || l.vat_exemption !== l.vat_auto.cause) return l;
            changed = true;
            return { ...l, vat_exemption: cause, vat_auto: { ...l.vat_auto, cause } };
          }
          changed = true;
          return {
            ...l, vat_category: '7', vat_exemption: l.vat_exemption || cause,
            vat_auto: { category: l.vat_category, exemption: l.vat_exemption, cause },
          };
        }
        if (!l.vat_auto) return l;
        changed = true;
        const { vat_auto, ...rest } = l;
        return { ...rest, vat_category: vat_auto.category, vat_exemption: vat_auto.exemption };
      });
      return changed ? next : prev;
    });
  }, [zeroRated, saleRegime, lines, lineIsService]);

  const offType = offDocTypes.find((t) => t.code === documentType) ?? null;
  const turnOnType = async () => {
    if (!offType) return;
    try {
      await invoicingSetupService.setDocType(workspaceId, offType.code, { enabled: true });
      setDocTypes((prev) => [...prev, offType].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })));
      setOffDocTypes((prev) => prev.filter((t) => t.code !== offType.code));
    } catch (err) {
      toast({ title: `${offType.code} was not turned on`, description: err instanceof Error ? err.message : 'Ask the owner of the account to turn it on in Settings.', variant: 'destructive' });
    }
  };

  const AUTO_DOC_CODES = ['1.1', '2.1', '11.1', '11.2', '1.2', '1.3', '2.2', '2.3'];

  useEffect(() => {
    if (docTypePinned || !AUTO_DOC_CODES.includes(documentType)) return;
    if (documentType !== proposedDocType) setDocumentType(proposedDocType);
  }, [proposedDocType]); // eslint-disable-line react-hooks/exhaustive-deps

  // Switching to a document that takes no withholding clears the code, so a hidden one
  // can never ride along.
  const takesWithholding = documentTakesWithholding(documentType);
  /** 3.x — Τίτλος Κτήσης. Classifies into the EXPENSE ledger, not the income one. */
  const isExpenseDoc = documentType.split('.')[0] === '3';

  // Apply the configured default withholding for the active doc type once the doc-type
  // defaults have loaded (covers the common case where the operator never changes the
  // doc-type Select). Preserves an explicit choice via `cur ||`. #207
  useEffect(() => {
    if (!takesWithholding) { setWithholdingCode(''); setWithholdingAmount(''); return; }
    const def = docDefaults[documentType];
    if (def?.wh) setWithholdingCode((cur) => cur || def.wh!);
  }, [documentType, docDefaults, takesWithholding]);

  const applyDocDefault = (code: string) => {
    const def = docDefaults[code];
    if (def?.type && mydataIncomeTypeAllowed(code, def.type)) {
      setGIncType(def.type); setGIncCat(def.category ?? '');
      setLines((ls) => ls.map((l) => l.income_classification_type ? l : { ...l, income_classification_type: def.type!, income_classification_category: def.category ?? l.income_classification_category }));
    }
    // Pre-fill the configured default withholding for this doc type (only when the
    // operator hasn't already chosen one). #207
    if (def?.wh && documentTakesWithholding(code)) setWithholdingCode((cur) => cur || def.wh!);
  };

  /**
   * The income pair a line is filed under: the operator's choice, else the product's own codes,
   * else this document type's configured default, else what the type implies. Same precedence as
   * the envelope builder, so the screen shows what is transmitted; a service line on a goods
   * document is Service Provision Income, never Commodity Sales.
   */
  const incomeOf = (l: LineItem): { type: string; category: string; auto: boolean } => {
    if (l.income_classification_type || l.income_classification_category) {
      return { type: l.income_classification_type, category: l.income_classification_category, auto: false };
    }
    if (isExpenseDoc || MYDATA_INFORMATIONAL_INCOME_TYPES.includes(documentType)) return { type: '', category: '', auto: true };
    const retail = documentType.startsWith('11.');
    const pi = l.product_income;
    const def = docDefaults[documentType];
    const ok = (t: string | null | undefined) => (t && mydataIncomeTypeAllowed(documentType, t) ? t : null);
    const type = ok(retail ? pi?.typeRetail : pi?.type) || ok(def?.type) || mydataIncomeClassificationType(documentType);
    let category = (retail ? pi?.categoryRetail : pi?.category) || def?.category || mydataIncomeClassificationCategory(documentType);
    if (l.item_type === 'service' && category === 'category1_1') category = 'category1_3';
    return { type, category, auto: true };
  };

  const allowedIncTypes = useMemo(() => incTypes.filter((t) => mydataIncomeTypeAllowed(documentType, t.code)), [incTypes, documentType]);

  const newCustomFields = useCreateFormCustomFields('invoice');
  const cfPrefillKey = JSON.stringify(initialCustomFields ?? null);
  const applyCfPrefill = useRef(newCustomFields.prefill);
  applyCfPrefill.current = newCustomFields.prefill;
  useEffect(() => { if (open && !editInvoiceId) applyCfPrefill.current(JSON.parse(cfPrefillKey)); }, [open, editInvoiceId, cfPrefillKey]);
  const handleSave = async (draftOnly = false) => {
    if (discountForAll) return;
    const issuing = !draftOnly;
    const missingCf = editInvoiceId ? [] : newCustomFields.missing();
    if (missingCf.length) {
      setTab('options');
      toast({ title: 'Fill in the required fields', description: missingCf.join(', '), variant: 'destructive' });
      return;
    }
    // A self-billed document has no customer — the counterpart is us. It needs the supplier
    // instead, and the flag without one is the arrangement αυτοτιμολόγηση cannot be.
    if (selfPricing && !selfBillSupplierId) {
      setTab('taxes');
      toast({
        title: 'Pick the supplier you are self-billing for',
        description: 'A self-billed invoice is issued in the supplier\'s name, so the document has to say whose.',
        variant: 'destructive',
      });
      return;
    }
    if (!customer && !selfBillSupplierId) { setTab('details'); toast({ title: 'Pick a customer', variant: 'destructive' }); return; }
    const clean = lines.filter((l) => l.description.trim() && parseDecimalOr(l.quantity, 0) > 0);
    if (clean.length === 0) { setTab('items'); toast({ title: 'Add at least one line item', variant: 'destructive' }); return; }
    const variantProblems = await lineIdentityService.problems(clean.map((l, i) => ({
      key: String(i), productId: l.product_id, attributes: l.selected_attributes, text: l.description,
    }))).catch((e: unknown) => [e instanceof Error ? e.message : 'Could not check colour and size']);
    if (variantProblems.length) {
      setTab('items');
      toast({ title: 'Choose the colour and size', description: variantProblems.join(' · '), variant: 'destructive' });
      return;
    }
    // Blank is "not stated yet"; a free line is an explicit 0. A 9.x movement document prices nothing.
    const unpriced = documentType.startsWith('9.') ? undefined : clean.find((l) => !l.unit_price.trim());
    if (unpriced) {
      setTab('items');
      toast({ title: 'Enter a price', description: `"${unpriced.description.trim()}" has no price. Enter 0 if it is free.`, variant: 'destructive' });
      return;
    }
    const zeroLines = documentType.startsWith('9.') ? []
      : clean.filter((l) => vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0)) === 0);
    const reasonOf = (l: LineItem) => l.vat_exemption || String(customerAddr?.vat_exemption_reason ?? '');
    if (offType && !identityLocked && issuing) {
      setTab('details');
      toast({ title: `${offType.code} is turned off`, description: `Turn on "${offType.description}" under the document type, then issue.`, variant: 'destructive' });
      return;
    }
    if (domesticTypeWithForeignCause(documentType, exemptionBuyerOf({}).place, zeroLines.map(reasonOf))) {
      setTab('details');
      toast({ title: `${documentType} is for a sale made in Greece`, description: `This customer is abroad and the VAT is 0%. Use ${mydataSalesDocumentType({ isCompany: true }, documentType === '2.1' ? 'services' : 'goods', saleRegime)} instead.`, variant: 'destructive' });
      return;
    }
    const wrongReason = zeroLines.find((l) => reasonOf(l) && exemptionFit(Number(reasonOf(l)), exemptionBuyerOf(l)) === 'never');
    if (wrongReason) {
      setTab('items');
      toast({ title: `Reason ${reasonOf(wrongReason)} cannot be used here`, description: `"${wrongReason.description.trim()}": that 0% VAT reason does not apply to this customer. Pick another on the line.`, variant: 'destructive' });
      return;
    }
    const noVatReason = zeroLines.find((l) => !reasonOf(l));
    if (noVatReason) {
      setTab('items');
      toast({ title: 'Pick the reason for 0% VAT', description: `"${noVatReason.description.trim()}" has no VAT. AADE needs the reason on every 0% line.`, variant: 'destructive' });
      return;
    }
    const overDiscounted = clean.find(discountExceedsLine);
    if (overDiscounted) {
      setTab('items');
      toast({
        title: 'A discount is larger than its line',
        description: `"${overDiscounted.description.trim()}": the discount is more than quantity × price. Price / Unit is the price of one piece; Line Discount is taken off the whole line, as a % or an amount.`,
        variant: 'destructive',
      });
      return;
    }
    /**
     * ONE tax declaration per document. myDATA offers the per-line fields and `taxesTotals` as
     * alternatives; a levy stated in both is transmitted twice, and a doubled tax is a valid
     * number that no typecheck, no integrity probe and no AADE validation would ever flag.
     * Blocking is recoverable; a registered document overstating its taxes is not.
     */
    if (docTaxes.length && lineTaxesUsed) {
      setTab('taxes');
      toast({
        title: 'Taxes are declared twice',
        description: 'This document has both document-level charges and a per-line tax (an "Advanced taxes" box, or the document withholding, which is stored on every line). myDATA accepts one declaration or the other — clear one of them.',
        variant: 'destructive',
      });
      return;
    }
    if (hasShipping && (!isCompleteShipAddress(fromAddr) || !isCompleteShipAddress(toAddr))) {
      setTab('details');
      toast({ title: 'Complete the loading and delivery addresses', description: 'myDATA needs street, postal code and city for both places on a delivery note.', variant: 'destructive' });
      return;
    }
    if (buyerRisk.hardBlocked) {
      setTab('details');
      toast({
        title: 'Invoice blocked by risk check',
        description: `Cannot issue because ${buyerRisk.blocks.join('; ')}. Fix the buyer in CRM, or relax the rule under Finance → Settings → Buyer risk checks.`,
        variant: 'destructive',
      });
      return;
    }
    try {
      setBusy(true);
      const headerFields = {
        customer_contact_id: customer?.type === 'contact' ? customer.id : null,
        customer_company_id: customer?.type === 'company' ? customer.id : null,
        // Naming the supplier is what makes this self-billed; the flag follows it so the two can
        // never disagree about who the envelope says is issuing.
        self_billed_supplier_company_id: selfBillSupplierId || null,
        // parseDecimalOr, like the totals and the exemption gate. This was `Number(vatRate)`,
        // which yields NaN for a European decimal ('24,5') — so the STORED rate disagreed with
        // the totals the operator approved (parseDecimalOr gave 24.5) and with the exemption
        // gate (parseFloat gave 24). src/utils/decimal.ts is the one parser.
        currency, subtotal_net: Number(totals.net.toFixed(2)), vat_rate: parseDecimalOr(vatRate, 0),
        vat_amount: Number(totals.vat.toFixed(2)), total: Number(totals.total.toFixed(2)),
        total_withheld_amount: Number(totals.withheld.toFixed(2)),
        total_fees_amount: Number(totals.fees.toFixed(2)), total_stamp_duty_amount: Number(totals.stamp.toFixed(2)),
        total_other_taxes_amount: Number(totals.other.toFixed(2)), total_deductions_amount: Number(totals.deduct.toFixed(2)),
        payment_method_code: paymentMethodCode ? parseInt(paymentMethodCode, 10) : null,
        payment_method_info: paymentMethodInfo || null,
        vat_payment_suspension: vatSuspension, self_pricing: !!selfBillSupplierId,
        exchange_rate: currency !== 'EUR' && exchangeRate ? parseDecimalOr(exchangeRate, 0) : null,
        prices_include_vat: pricesIncludeVat,
        paid_upfront: paidUpfront,
        cash_discount_pct: paidUpfront ? cashPct : 0,
        digital_transaction_fee: parseDecimalOr(digitalFee, 0),
        related_document: relatedDocument || null,
        print_terms: printTerms, include_in_myf: includeInMyf, exclude_from_pnl: excludeFromPnl, print_online_code: printOnlineCode, move_stock: moveStock && !serviceDoc,
        info_box: infoBox || null, logo_mode: logoMode,
        payment_terms_days: parseInt(paymentTermsDays, 10) || 30, notes: notes || null,
        document_type: documentType, category_id: categoryId || null, branch_code: parseInt(branchCode, 10) || 0,
        // Only meaningful on a proof-of-expenditure document; null everywhere else so an income
        // document never carries a stray expense code.
        expense_classification_type: isExpenseDoc ? (expenseType || null) : null,
        expense_classification_category: isExpenseDoc ? (expenseCategory || null) : null,
        doc_language: docLanguage,
        activity_kad: chosenKad,
        chosen_series_id: chosenSeriesId !== 'auto' ? chosenSeriesId : null,
        customer_address_unit_id: addrUnitId,
        has_shipping: hasShipping,
        ship_from: hasShipping ? (formatShipAddress(fromAddr) || null) : null, ship_to: hasShipping ? (formatShipAddress(toAddr) || null) : null,
        ...shipColumns('ship_from', hasShipping ? fromAddr : null), ...shipColumns('ship_to', hasShipping ? toAddr : null),
        transport_date: hasShipping && transportDate ? transportDate : null, transport_time: hasShipping ? (transportTime || null) : null,
        vehicle_number: hasShipping ? (vehicleNumber || null) : null, responsible: hasShipping ? (responsible || null) : null,
        move_purpose: hasShipping ? movePurpose : null,
        // B2G (public-sector) flag + reference block (consumed by the connector).
        is_b2g: isB2g,
        b2g_details: isB2g ? {
          contractReference: b2gContractRef || null,
          buyerReference: b2gBuyerRef || null,
          buyerLegalRegistrationIdentifier: b2gBuyerReg || null,
          buyerIdentifier: b2gBuyerIdentifier || null,
          budgetIdentifier: b2gBudgetIdentifier || null,
          dueDate: b2gDueDate || null,
          cpvCode: b2gCpv || null,
          purchaseOrderReference: b2gPoRef || null,
        } : null,
      };

      // Distribute the document-level withholding across lines by net share, with the LAST
      // line taking the rounding remainder so Σ(line withheld) == the summary total exactly
      // (avoids a sub-cent myDATA cross-check mismatch).
      const sumNet = clean.reduce((s, l) => s + lineNetOf(l), 0);
      const totalWithheld = Number(totals.withheld.toFixed(2));
      let whAllocated = 0;
      const withheldByLine = clean.map((l, i) => {
        if (!withholdingCode || sumNet <= 0) return 0;
        if (i === clean.length - 1) return Number((totalWithheld - whAllocated).toFixed(2));
        const share = Number(((lineNetOf(l) / sumNet) * totalWithheld).toFixed(2));
        whAllocated = Number((whAllocated + share).toFixed(2));
        return share;
      });
      /**
       * The cash-discount factor the HEADER applies, applied to the lines too (#351 B2).
       *
       * `totals` scales net and vat by this after summing, while the stored `net_value` was the
       * unscaled line — so with "paid upfront" ticked, the lines did not foot to the header for
       * NET either, which is the very thing the comment in `totals` says was fixed. myDATA rejects
       * a document whose lines do not add up to its header.
       */
      const cashFactorForLines = paidUpfront ? (1 - cashPct / 100) : 1;

      const linePayload = clean.map((l, li) => {
        const q = parseDecimalOr(l.quantity, 0); const p = parseDecimalOr(l.unit_price, 0);
        const disc = discountOf(l);
        const pct = vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0));
        const net = lineNetOf(l);
        // Store the NET unit price so per-line myDATA VAT stays correct when prices include VAT.
        const unitNet = pricesIncludeVat ? extractNet(p, pct) : p;
        return {
          ...(l.id ? { id: l.id } : {}), description: l.description.trim(), sku: l.sku.trim() || null,
          quantity: q, unit_price: Number(unitNet.toFixed(4)), unit: l.unit || null,
          measurement_unit_code: l.measurement_unit_code ? parseInt(l.measurement_unit_code, 10) : null,
          discounted_price: disc || null,
          net_value: round2(round2(net) * cashFactorForLines),
          line_total: round2(round2(net) * cashFactorForLines),
          /** The line's own VAT, stored (#351 B2 + CLAUDE.md rule 1c). */
          vat_amount: round2(lineVatOf(l, pct) * cashFactorForLines),
          unit_cost_snapshot: l.unit_cost.trim() ? parseDecimalOr(l.unit_cost, 0) : null,
          selected_attributes: l.selected_attributes ?? {}, selected_color: l.color || null, selected_size: l.size || null,
          vat_category: l.vat_category ? parseInt(l.vat_category, 10) : null,
          // 0%-VAT lines fall back to the customer's default myDATA exemption
          // category (crm party.vat_exemption_reason) when the line leaves it blank.
          vat_exemption_category: l.vat_exemption
            ? parseInt(l.vat_exemption, 10)
            : (pct === 0 && customerAddr?.vat_exemption_reason
                ? (parseInt(String(customerAddr.vat_exemption_reason), 10) || null)
                : null),
          income_classification_type: incomeOf(l).type || null,
          income_classification_category: incomeOf(l).category || null,
          // myDATA per-line tax categories + amounts (a 'percent' category computes net × rate%).
          fees_category: l.fees_category ? parseInt(l.fees_category, 10) : null,
          fees_amount: Number(taxAmountOf(feesRefs, l.fees_category, l.fees, net, q).toFixed(2)),
          stamp_duty_category: l.stamp_duty_category ? parseInt(l.stamp_duty_category, 10) : null,
          stamp_duty_amount: Number(taxAmountOf(stampRefs, l.stamp_duty_category, l.stamp_duty, net, q).toFixed(2)),
          other_taxes_category: l.other_taxes_category ? parseInt(l.other_taxes_category, 10) : null,
          other_taxes_amount: Number(taxAmountOf(otherTaxRefs, l.other_taxes_category, l.other_taxes, net, q).toFixed(2)),
          deductions_amount: parseDecimalOr(l.deductions, 0),
          // Document-level withholding distributed by net share, with its category, so the
          // myDATA envelope carries per-line withheldCategory + withheldAmount (not summary-only).
          withheld_category: withholdingCode && withheldByLine[li] > 0 ? parseInt(withholdingCode, 10) : null,
          withheld_amount: withheldByLine[li],
          line_comments: l.line_comments || null,
          // myDATA line kind for a 1.5 third-party-sales clearance. Cleared on every other
          // document type: the picker is hidden there, so a value could only be a leftover
          // from switching type mid-edit, and myDATA rejects the field outside 1.5.
          invoice_detail_type: DETAIL_TYPE_DOC_CODES.has(documentType) && l.invoice_detail_type
            ? parseInt(l.invoice_detail_type, 10)
            : null,
          // AADE recType 3 — "Other Taxes Line with VAT". Stored so the envelope can say what
          // this line is; a levy filed as ordinary goods is a valid line stating the wrong fact.
          rec_type: l.is_other_taxes_line ? 3 : null,
          product_id: l.product_id || null,
        };
      });
      // Document-level taxes (myDATA `taxesTotals`). Written after the lines: their presence decides
      // the declaration mode, and `recompute_invoice_tax_totals` re-derives the header totals.
      const taxRows = docTaxes
        .map((r, i) => {
          const taxType = parseInt(r.tax_type, 10);
          const ref = refsForTaxType(r.tax_type).find((x) => x.code === r.tax_category);
          return {
            tax_type: taxType,
            tax_category: taxType === 5 || !r.tax_category ? null : parseInt(r.tax_category, 10),
            /**
             * myDATA `underlyingValue` is the MONETARY base a tax was computed on — the
             * provider's own template shows 0.30 withheld on an underlying 1.00. A piece count
             * is not that, so a per-unit levy states no base rather than transmitting a
             * quantity in a money field where nobody could tell the two apart.
             */
            underlying_value: ref?.rate_kind === 'percent' ? round2(totals.net) : null,
            tax_amount: round2(docTaxAmountOf(r, totals.net)),
            reduces_payable: r.reduces_payable,
            label: r.label.trim() || ref?.description || null,
            sort_order: i,
          };
        })
        .filter((r) => r.tax_type > 0 && r.tax_amount !== 0);

      // Edit: header, lines and taxes in one transaction. An issued invoice keeps its number,
      // type, series and issue date.
      if (editInvoiceId) {
        const { error: editErr } = await supabase.rpc('update_unfiled_invoice', {
          p_invoice_id: editInvoiceId, p_header: headerFields, p_items: linePayload, p_taxes: taxRows,
        });
        if (editErr) throw editErr;
        const wasDraft = editing?.status === 'draft';
        if (issuing && wasDraft) await financeService.markInvoiceIssued(editInvoiceId, issueDate || null);
        if (wasDraft ? issuing && submitNow : issuing) {
          let fr: any;
          try { fr = (await fiscalConnectorService.submitInvoice(editInvoiceId))?.fiscal; }
          catch (e: any) { fr = { ok: false, error: e?.message }; }
          if (fr?.ok === false || fr?.status === 'rejected') {
            toast({ title: 'Saved — NOT accepted by myDATA', description: fr.error ?? fr.errorMessage ?? 'The transmission failed.', variant: 'destructive' });
          } else if (fr?.status === 'accepted') {
            toast({ title: 'Saved and transmitted to myDATA', description: fr.mark ? `MARK ${fr.mark}` : undefined });
          }
        }
        toast({ title: 'Invoice updated', description: editing?.number || undefined });
        onCreated(editInvoiceId);
        return;
      }

      // Use a DERIVED draft number (no counter advance). The gapless myDATA series/aa is
      // allocated at issue by mark_invoice_issued — never at draft-create — so a deleted or
      // failed draft can't gap the legal serial sequence.
      const { data: draftNumber, error: numErr } = await supabase.rpc('next_invoice_number', { p_workspace_id: workspaceId });
      if (numErr) throw numErr;

      // Snapshot the workspace's invoice design template + resolved colors onto this invoice,
      // so changing the workspace template later never restyles an already-created invoice.
      const { data: tplSettings } = await supabase.from('finance_settings')
        .select('invoice_template_id, invoice_template_colors').eq('workspace_id', workspaceId).maybeSingle();
      const snapshotTemplateId = (tplSettings as any)?.invoice_template_id || DEFAULT_TEMPLATE_ID;
      const snapshotTemplateColors = resolveColors(snapshotTemplateId, (tplSettings as any)?.invoice_template_colors);

      const { data: invoice, error: insErr } = await supabase.from('invoices').insert({
        workspace_id: workspaceId,
        internal_number: draftNumber as string, series: null, series_number: null,
        // Always inserted as draft; issuing goes through mark_invoice_issued (gapless number).
        status: 'draft',
        ...headerFields,
        template_id: snapshotTemplateId, template_colors: snapshotTemplateColors,
        issued_at: null,
        due_at: null,
        custom_fields: newCustomFields.value as never,
      }).select().single();
      if (insErr) throw insErr;

      const { error: itemsErr } = await supabase.from('invoice_items').insert(
        linePayload.map((row) => ({ ...row, invoice_id: invoice.id })),
      );
      const { error: taxErr } = itemsErr ? { error: null } : await supabase.rpc('set_invoice_document_taxes', {
        p_invoice_id: invoice.id,
        p_rows: taxRows,
      });
      if (itemsErr || taxErr) {
        const { error: undoErr } = await supabase.rpc('delete_draft_invoice', { p_invoice_id: invoice.id });
        const cause = (itemsErr ?? taxErr)!;
        throw undoErr
          ? new Error(`${cause.message} — and the empty draft ${draftNumber as string} could not be removed (${undoErr.message}); delete it from Invoices.`)
          : cause;
      }

      // Issue now → allocate the gapless legal_number + issued_at + due_at via
      // the same RPC the quote flow uses. (Draft stays unnumbered.)
      // The date the operator picked, not today (#351 B3). It was offered, honoured in the
      // preview, and then thrown away — so revenue and VAT could land in a different period than
      // the one approved on screen.
      if (issuing) await financeService.markInvoiceIssued(invoice.id, issueDate || null);

      // Optional post-create actions chosen on the form.
      if (submitNow && issuing) {
        try {
          const sub = await fiscalConnectorService.submitInvoice(invoice.id);
          // Credit exhaustion at issue: the invoice is issued but the myDATA transmission
          // was blocked for lack of credits. Surface a top-up CTA; retransmit from the invoice page.
          /** EVERY fiscal failure is reported, not just the one with a code (#351 B1). */
          const fr = sub?.fiscal;
          if (fr && fr.ok === false && fr.code !== 'insufficient_credits') {
            toast({
              title: 'Invoice issued — NOT sent to myDATA',
              description: `${fr.error ?? 'The transmission failed.'} Retransmit from the invoice page once it is resolved.`,
              variant: 'destructive',
            });
          }
          if (fr && fr.ok === false && fr.code === 'insufficient_credits') {
            // The toast still says what happened to the DOCUMENT — it is issued and untransmitted,
            // and that is a legal fact the operator must not miss. The top-up itself moves to the
            // shared dialog: `navigate('/billing/credits')` from here left the finance flow to buy
            // the credits that would have finished it.
            toast({
              title: 'Out of credits — not sent to myDATA',
              description: `The invoice was issued but couldn't be transmitted (balance ${fr.balance ?? 0}). Top up, then retransmit from the invoice page.`,
              variant: 'destructive',
            });
            setTopUpRequest({ action: 'transmit this invoice to myDATA', balance: fr.balance ?? null });
          }
        } catch (e: any) { toast({ title: 'myDATA submission deferred', description: e?.message, variant: 'destructive' }); }
      }
      // The old catch swallowed this with "surfaced on detail" — but the detail page has no
      // email status to surface it on, so a failed send was invisible everywhere. Reported the
      // same way the myDATA branch above reports its failure.
      if (sendEmail) {
        try {
          await financeService.sendInvoiceEmail(invoice.id);
        } catch (emailErr: any) {
          toast({
            title: 'Invoice created — email NOT sent',
            description: emailErr?.message ?? 'The invoice was saved but the email could not be sent. Send it from the invoice page.',
            variant: 'destructive',
          });
        }
      }

      toast({ title: draftOnly ? 'Draft saved' : 'Invoice created', description: (draftNumber as string) ?? undefined });
      onCreated(invoice.id);
    } catch (err: any) {
      toast({ title: 'Failed', description: err.message ?? 'Error', variant: 'destructive', action: editBuyerToastAction(err) });
    } finally { setBusy(false); }
  };

  // ── Live preview: same renderer + workspace template/colors as the real PDF, driven by the form ──
  const previewTemplateId = issuer?.invoice_template_id || DEFAULT_TEMPLATE_ID;
  const previewSpec = useMemo(() => getTemplateSpec(previewTemplateId), [previewTemplateId]);
  const previewColors = useMemo(() => resolveColors(previewTemplateId, issuer?.invoice_template_colors), [previewTemplateId, issuer]);
  const dueDatePreview = useMemo(() => {
    // `new Date('2026-08-01')` is UTC midnight, but setDate/getDate read LOCAL components — west
    // of Greenwich the two disagree and the preview lands a day early. Parse at local midnight.
    const d = new Date(`${issueDate}T00:00:00`); d.setDate(d.getDate() + (parseInt(paymentTermsDays, 10) || 0));
    return toLocalISODate(d);
  }, [issueDate, paymentTermsDays]);
  const previewData = useMemo(() => buildInvoiceRenderData({
    invoice: {
      doc_language: 'en', currency, document_type: documentType, activity_kad: chosenKad,
      internal_number: (nextNumber?.number != null ? mydataDocNumber(nextNumber.series, nextNumber.number) : null) ?? 'DRAFT',
      issued_at: issueDate || null, due_at: dueDatePreview, related_document: relatedDocument || null,
      vat_rate: parseDecimalOr(vatRate, 0),
      cash_discount_pct: paidUpfront ? cashPct : 0,
      total: totals.total, amount_paid: 0, amount_due: totals.total,
      total_fees_amount: totals.fees, total_stamp_duty_amount: totals.stamp,
      total_other_taxes_amount: totals.other, total_deductions_amount: totals.deduct,
      total_withheld_amount: totals.withheld, digital_transaction_fee: totals.digital,
      payment_method_code: paymentMethodCode ? parseInt(paymentMethodCode, 10) : null,
      payment_method_info: paymentMethodInfo || null,
      has_shipping: hasShipping, ship_from: hasShipping ? formatShipAddress(fromAddr) : null, ship_to: hasShipping ? formatShipAddress(toAddr) : null,
      vehicle_number: hasShipping ? vehicleNumber : null, move_purpose: hasShipping ? movePurpose : null,
      print_terms: printTerms, print_online_code: printOnlineCode, info_box: infoBox || null,
      notes: notes || null, logo_mode: logoMode, fiscal_mark: null,
      self_billed_supplier_company_id: selfBillSupplierId || null,
    },
    items: lines.filter((l) => l.description.trim()).map((l) => {
      const pct = vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0));
      // Rounded, matching both the header accumulation and the value itemsPayload persists —
      // otherwise the preview renders a more precise net than the document ever carries.
      const net = round2(lineNetOf(l));
      return {
        description: l.description, sku: l.sku || null, quantity: parseDecimalOr(l.quantity, 0),
        unit: l.unit || null, measurement_unit_code: l.measurement_unit_code ? parseInt(l.measurement_unit_code, 10) : null,
        unit_price: parseDecimalOr(l.unit_price, 0), discounted_price: discountOf(l) || null, net_value: net, line_total: net,
        vat_category: l.vat_category ? parseInt(l.vat_category, 10) : null, vat_percent: pct,
        selected_attributes: l.selected_attributes ?? {}, selected_color: l.color || null, selected_size: l.size || null, line_comments: l.line_comments || null,
      };
    }),
    settings: issuer,
    selfBillSupplier: selfBillSupplierRow,
    customer: customerAddr ?? (customer ? { name: customer.label.replace(' (company)', '') } : null),
    branch: null, logoUrl: null, bankAccounts: previewBanks,
    // The document-level charges, as they will be stored — so what the operator approves on
    // screen names the same levies the customer's copy will, rather than one folded "Fees" row.
    documentTaxes: docTaxes.length
      ? docTaxes
        .map((r) => {
          const taxType = parseInt(r.tax_type, 10);
          const ref = refsForTaxType(r.tax_type).find((x) => x.code === r.tax_category);
          return {
            tax_type: taxType,
            tax_category: taxType === 5 || !r.tax_category ? null : parseInt(r.tax_category, 10),
            tax_amount: round2(docTaxAmountOf(r, totals.net)),
            reduces_payable: r.reduces_payable,
            label: r.label.trim() || ref?.description || null,
          };
        })
        .filter((r) => r.tax_type > 0 && r.tax_amount !== 0)
      : null,
  }), [chosenKad, issuer, previewBanks, previewColors, currency, documentType, nextNumber, issueDate, dueDatePreview, relatedDocument, vatRate, paidUpfront, cashPct, totals, paymentMethodCode, paymentMethodInfo, hasShipping, fromAddr, toAddr, vehicleNumber, movePurpose, printTerms, printOnlineCode, infoBox, notes, logoMode, lines, customer, customerAddr, selfBillSupplierId, selfBillSupplierRow, docTaxes, docTaxAmountOf, refsForTaxType]);

  const itemCount = useMemo(() => lines.filter((l) => l.description.trim()).length, [lines]);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[98vw] max-w-[1500px] h-[96vh] max-h-[96vh] overflow-hidden p-0 gap-0 flex flex-col" onOpenAutoFocus={(e) => { const search = document.getElementById('ni-customer-search'); if (search) { e.preventDefault(); search.focus(); } }}>
        <DialogHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b border-hairline py-3 pl-5 pr-14 shrink-0">
          <DialogTitle>{editing ? `Edit Invoice ${editing.number}` : 'New Invoice'}</DialogTitle><DialogDescription className="sr-only">{editing ? 'Change this invoice before it is filed with myDATA.' : 'Create a sales invoice or receipt and add its line items.'}</DialogDescription>
          {!editInvoiceId && (
            <>
              <input
                ref={pdfInput} type="file" className="hidden" aria-label="Load PDF" accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadPdf(f); }}
              />
              <Button size="sm" variant="outline" disabled={readingPdf} onClick={() => pdfInput.current?.click()} title="Copy the rows of an invoice, quote or price offer into this invoice (2 credits)">
                {readingPdf ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <FileUp className="mr-1 h-3.5 w-3.5" />}
                {readingPdf ? 'Reading…' : 'Load PDF'}
              </Button>
            </>
          )}
        </DialogHeader>

        {/* ───────── Editable form (left) + live styled-template preview (right) ───────── */}
        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 overflow-y-auto">
          <div className="mx-auto max-w-4xl px-5 pb-6 pt-2">
            <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="w-full">
              <TabsList className="sticky top-0 z-10 grid w-full grid-cols-4 bg-card">
                <TabsTrigger value="details">Details</TabsTrigger>
                <TabsTrigger value="items">Items{itemCount ? ` · ${itemCount}` : ''}</TabsTrigger>
                <TabsTrigger value="taxes">Taxes</TabsTrigger>
                <TabsTrigger value="options">Options</TabsTrigger>
              </TabsList>

              <TabsContent value="details" tabIndex={-1} className="mt-5 space-y-5">
            {/* Parties + document */}
            <FormSection
              title={selfPricing ? 'Billed To (You)' : 'Billed To'}
              action={!selfPricing && (
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => setClientDialogOpen(true)}>+ Add new client</button>
              )}
            >
              {selfPricing ? (
                <div className="rounded-md border border-hairline bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  This is a self-billed document, so the counterpart is your own business — there is no
                  customer to pick. The supplier issuing it is chosen on the Taxes tab.
                </div>
              ) : customer ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-2">
                    <span className="text-sm">{customer.label}</span>
                    <Button size="sm" variant="ghost" onClick={() => setCustomer(null)}>Change</Button>
                  </div>
                  {customer.type === 'company' && customerAddr?.vat_number && (
                    <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-1.5 text-xs">
                      <span className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">VAT {customerAddr.vat_number}</span>
                        {customerAddr.vat_validated
                          ? <Badge variant="outline" className="border-hairline text-foreground">VIES validated</Badge>
                          : <Badge variant="outline" className="border-primary/40 text-primary">Not validated</Badge>}
                      </span>
                      <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={validatingVat} onClick={validateCounterpartVat}>
                        {validatingVat ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Validate via VIES'}
                      </Button>
                    </div>
                  )}

                  {/* What this customer already owes, before this invoice. Same figure the PDF
                      prints as "Previous balance" — shown here so you know it at issue time. */}
                  {customer && Math.abs(buyerOutstanding) >= 0.01 && (
                    <div className="rounded-md border border-hairline bg-muted/40 px-3 py-2 text-xs flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">
                        {buyerOutstanding > 0 ? 'Already owes you' : 'Has credit with you'}
                      </span>
                      <span className="flex items-center gap-3">
                        <span className={`tabular-nums font-medium ${buyerOutstanding > 0 ? 'text-primary' : 'text-foreground'}`}>
                          {formatMoney(Math.abs(buyerOutstanding), currency)}
                        </span>
                        <span className="text-muted-foreground">
                          → total after this invoice{' '}
                          <span className="tabular-nums font-medium text-foreground">
                            {formatMoney(Math.max(0, buyerRisk.projected), currency)}
                          </span>
                        </span>
                      </span>
                    </div>
                  )}

                  {(partyOpenDocs.drafts.length > 0 || partyOpenDocs.orders.length > 0) && (
                    <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary space-y-1">
                      <div className="font-medium">This customer already has an open document — bill from it instead of starting a new one?</div>
                      {partyOpenDocs.drafts.map((d) => (
                        <div key={d.id} className="flex items-center justify-between gap-3">
                          <span>Draft invoice <span className="font-mono">{d.label}</span> · <span className="tabular-nums">{formatMoney(d.total, d.currency)}</span></span>
                          <Link to={`${FINANCE_BASE}/invoices/${d.id}`} onClick={() => onOpenChange(false)} className="text-primary hover:underline">Open draft</Link>
                        </div>
                      ))}
                      {partyOpenDocs.orders.map((o) => (
                        <div key={o.id} className="flex items-center justify-between gap-3">
                          <span>Order <span className="font-mono">{o.label}</span>, not yet invoiced · <span className="tabular-nums">{formatMoney(o.outstanding, o.currency)}</span> outstanding</span>
                          <Link to={`${FINANCE_BASE}/orders/${o.id}`} onClick={() => onOpenChange(false)} className="text-primary hover:underline">Open order</Link>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Buyer risk gate (ΑΑΔΕ status + credit limit). Hard blocks are red and disable
                      issuance; soft warnings are amber and informational. Rules: Finance → Settings. */}
                  {addressGap.length > 0 && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
                      <span>This customer has no {addressGap.join(' and ')}. AADE refuses the invoice without it. Add it, then come back here.</span>
                      <Link to={buyerEditUrl(customer.type, customer.id)} target="_blank" className="font-medium text-primary underline underline-offset-2">Edit customer</Link>
                    </div>
                  )}
                  {buyerRisk.hardBlocked && (
                    <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      <strong>Issuance blocked:</strong> {buyerRisk.blocks.join('; ')}. Fix the buyer in CRM or change the rule under Finance → Settings.
                    </div>
                  )}
                  {!buyerRisk.hardBlocked && buyerRisk.warns.length > 0 && (
                    <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary">
                      {buyerRisk.warns.map((w, i) => <div key={i}>⚠ {w}</div>)}
                    </div>
                  )}

                  {/* #426 -- credit control, derived server-side. The VAT-status checks above
                      stay client-side because they are a different question about the same
                      buyer; this one is the boundary, and it lives with the derivation. */}
                  <CreditControlNotice
                    workspaceId={workspaceId}
                    companyId={customer.type === 'company' ? customer.id : null}
                    contactId={customer.type === 'contact' ? customer.id : null}
                    amount={identityLocked ? Math.max(0, (totals.total || 0) - (editing?.total ?? 0)) : (totals.total || 0)}
                    onBlockedChange={setCreditBlocked}
                  />

                  {/* Bill-to address: main address or one of the party's sub-units. */}
                  <AddressUnitSelect
                    companyId={customer.type === 'company' ? customer.id : null}
                    contactId={customer.type === 'contact' ? customer.id : null}
                    value={addrUnitId}
                    onChange={(id, unit) => {
                      setAddrUnitId(id);
                      // The sub-unit wins over the party's own address: that IS the island rule.
                      setAddrUnitPostcode(unit?.postal_code ?? customerAddr?.postal_code ?? null);
                      setAddrUnitCountry(unit?.country_code ?? unit?.country ?? customerAddr?.country_code ?? null);
                    }}
                    label="Bill-To Address"
                    mainAddressLine={customerAddr ? formatAddressLine(customerAddr) : undefined}
                  />

                  {/* The rate follows where the goods LAND. Rendered beside the address because
                      that is where the decision is actually made. */}
                  <DeliveryVatNotice
                    standardCategory={gVat ? Number(gVat) : null}
                    postalCode={addrUnitPostcode ?? customerAddr?.postal_code ?? null}
                    countryCode={addrUnitCountry ?? customerAddr?.country_code ?? null}
                    onBlockedChange={setVatDestinationBlocked}
                  />
                </div>
              ) : (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input id="ni-customer-search" className="pl-8" placeholder={documentRequiresBusinessBuyer(documentType) ? 'Search businesses (VAT-registered)…' : 'Search contacts or companies…'} value={customerSearch} onChange={(e) => setCustomerSearch(e.target.value)} />
                  {customerOptions.length > 0 && (
                    <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-hairline bg-popover shadow-md max-h-72 overflow-y-auto">
                      {customerOptions.map((o) => (
                        <button key={`${o.type}-${o.id}`} type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted" onClick={() => pickCustomer(o)}>
                          <span className="min-w-0">
                            <span className="block truncate text-sm">{o.label}</span>
                            {o.sub && <span className="block truncate text-xs text-muted-foreground">{o.sub}</span>}
                          </span>
                          <Badge variant="outline" className={`shrink-0 text-xs ${o.source === 'business' ? 'border-primary/50 text-primary' : 'border-border text-muted-foreground'}`}>
                            {o.source === 'business' ? 'Business' : 'Person'}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  )}
                  {/* Searched and it isn't there yet — offer the create from the term already
                      typed, rather than making them clear the box and find "Add new client". */}
                  {customerSearch.trim().length >= 2 && customerOptions.length === 0 && (
                    <button
                      type="button"
                      className="mt-1 text-xs text-primary hover:underline"
                      onClick={() => setClientDialogOpen(true)}
                    >
                      + Add “{customerSearch.trim()}” as a new client
                    </button>
                  )}
                  {documentRequiresBusinessBuyer(documentType) && (
                    <p className="mt-1 text-xs text-muted-foreground">An invoice lists only businesses with a VAT number. For a private individual, choose Receipt.</p>
                  )}
                </div>
              )}
            </FormSection>

            <FormSection title="Document" className="border-t border-hairline pt-4">
            <FormGrid cols={4}>
              <FormField label="Type" className="col-span-full">
                {/* One control: common types as chips + the long myDATA tail in a "More types" dropdown.
                    For a private individual (no VAT) only retail receipts (11.x) + movement docs (9.x)
                    are offered — AADE rejects an invoice (1.x/2.x) issued to a VAT-less buyer.
                    11.2 (ΑΠΥ, service rendered) sits beside 11.1 because a consumer buying a
                    SERVICE gets that one, and leaving it out is how every retail service went out
                    as a sale of goods. */}
                {identityLocked ? (
                  <p className="text-sm">
                    <span className="font-medium">{documentType} — {docTypes.find((t) => t.code === documentType)?.description ?? 'Document'}</span>
                    <span className="block text-xs text-muted-foreground">Issued as {editing?.number}. Type, series and issue date stay as issued; everything else can change until myDATA returns a MARK.</span>
                  </p>
                ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const chips = ((buyerIsConsumer
                      ? [['11.1', 'Receipt'], ['11.2', 'Service Receipt'], ['9.3', 'Delivery Note']]
                      : [['1.1', 'Sales Invoice'], ['2.1', 'Service Invoice'], ['11.1', 'Receipt'], ['9.3', 'Delivery Note']]) as ReadonlyArray<readonly [string, string]>)
                      .filter(([code]) => docTypes.some((t) => t.code === code));
                    // A chip is a document FAMILY: it stays lit while a more specific type of
                    // its family (1.2, 2.3, …) is picked from the dropdown beside it.
                    const activeChip = (chips.find(([c]) => c === documentType) ?? chips.find(([c]) => c.split('.')[0] === documentType.split('.')[0]))?.[0];
                    return (
                      <HubSegmented
                        aria-label="Document Type"
                        options={chips.map(([value, label]) => ({ value, label }))}
                        value={activeChip ?? ''}
                        onChange={(chip) => {
                          const code = chip === '1.1' || chip === '2.1'
                            ? mydataSalesDocumentType({ isCompany: true }, chip === '2.1' ? 'services' : 'goods', saleRegime) : chip;
                          setDocTypePinned(false); setDocumentType(code); applyDocDefault(code);
                        }}
                      />
                    );
                  })()}
                  {(() => {
                    // Restrict the long tail to receipts + movement docs for consumers, and list
                    // the family of the selected chip first so Sales/Service show their own types.
                    const family = documentType.split('.')[0];
                    const tail = docTypes
                      .filter((t) => !buyerIsConsumer || t.code.startsWith('11') || t.code.startsWith('9'))
                      .filter((t) => t.code === documentType || docTypeFitsBuyer(t.code, exemptionBuyerOf({}).place));
                    const groups = groupDocTypes(tail).sort((a, b) => Number(b.family === family) - Number(a.family === family));
                    const isChipCode = COMMON_DOC_CODES.includes(documentType) || (buyerIsConsumer && documentType === '11.2');
                    return (
                      <Select value={isChipCode ? '' : documentType} onValueChange={(v) => { setDocTypePinned(true); setDocumentType(v); applyDocDefault(v); }}>
                        <SelectTrigger aria-label="More Document Types" className="h-8 w-auto max-w-full gap-1 px-3 text-xs font-medium"><SelectValue placeholder="More types…" /></SelectTrigger>
                        <SelectContent>
                          {groups.map((g) => (
                            <React.Fragment key={g.family}>
                              <div className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">{g.label}</div>
                              {g.items.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}{saleRegime !== 'domestic' && (t.code === '1.1' || t.code === '2.1') ? ' (only if supplied in Greece)' : ''}</SelectItem>)}
                            </React.Fragment>
                          ))}
                        </SelectContent>
                      </Select>
                    );
                  })()}
                  <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                    {nextNumber ? `Next number: ${mydataDocNumber(nextNumber.series, nextNumber.number) ?? ''}` : 'New series, starts at 1'}
                  </span>
                </div>
                )}
                {offType && !identityLocked && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>This document is {offType.code} ({offType.description}), which is turned off in your settings.</span>
                    <Button type="button" size="sm" variant="outline" onClick={() => void turnOnType()}><Check className="mr-1 h-3.5 w-3.5" /> Turn on {offType.code}</Button>
                  </div>
                )}
                {docTypes.length === 0 && (
                  <p className="text-xs text-primary">
                    No document types are available. Enable a type in <Link to="/finance?tab=settings&section=documents" className="underline underline-offset-2">Settings → Documents → Document Types &amp; Series</Link>, and switch its numbering series back on if it was turned off.
                  </p>
                )}
                {buyerIsConsumer && (
                  <p className="text-xs text-primary">
                    Private individual (no VAT) — issued as a retail receipt. Invoices require a business VAT number.
                  </p>
                )}
                {/* WHY this code, not just which. The type is transmitted to AADE and cannot be
                    changed afterwards without a credit note, so the reasoning belongs on screen
                    rather than in a rule nobody can see. Shown only while the proposal stands: once
                    the operator picks something outside the four codes it owns, this is no longer
                    an explanation of what is selected. */}
                {documentType === proposedDocType && (
                  <p className="text-xs text-muted-foreground">
                    {mydataSalesDocumentReason(
                      buyerIsConsumer ? { isCompany: false } : { isCompany: true },
                      supplyKind,
                    )}
                  </p>
                )}
                {saleRegime !== 'domestic' && (
                  <p className="text-xs text-primary">
                    {saleRegime === 'intra_community'
                      ? `The buyer is in ${customerAddr?.country_code}, so this is a ${supplyKind === 'services' ? '2.2' : '1.2'} at 0% VAT. Their VAT number must be validated in VIES.${supplyKind === 'services' ? '' : ' Goods collected in Greece are a domestic sale: pick 1.1.'}`
                      : `The buyer is outside the EU (${customerAddr?.country_code}), so this is a ${supplyKind === 'services' ? '2.3' : '1.3'} at 0% VAT.`}
                    {zeroRated
                      ? ' The lines are set to 0% with the usual reason; you can change both.'
                      : saleRegime === 'intra_community' ? ' The buyer has no VAT number on file, so the lines stay at the domestic rate.' : ''}
                  </p>
                )}
                {seriesOptions.length > 1 && !identityLocked && (
                  <Select value={chosenSeriesId} onValueChange={setChosenSeriesId}>
                    <SelectTrigger aria-label="Numbering Series" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Automatic</SelectItem>
                      {seriesOptions.map((o) => <SelectItem key={o.id} value={o.id}>Series {o.series} · next {o.next_number}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </FormField>
              <FormField label="Date Issued" htmlFor="ni-issue-date">
                <Input id="ni-issue-date" type="date" className="h-9" value={issueDate} disabled={identityLocked} onChange={(e) => setIssueDate(e.target.value)} />
              </FormField>
              <FormField label="Related Document" htmlFor="ni-related" optional className="sm:col-span-2">
                <Input id="ni-related" className="h-9" value={relatedDocument} onChange={(e) => setRelatedDocument(e.target.value)} placeholder="Invoice no. or MARK" />
              </FormField>
              {/* Document language selector deferred until translations launch — invoices are English-only for now. */}
              {kadOptions.length > 1 && (
                <FormField label="Activity (KAD) Printed on the Document" htmlFor="ni-kad" className="col-span-full">
                  <Select value={activityCode || kadOptions.find((k) => k.primary)?.code || ''} onValueChange={setActivityCode}>
                    <SelectTrigger id="ni-kad" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>{kadOptions.map((k) => <SelectItem key={k.code} value={k.code}>{k.code} — {k.description_en || k.description}{k.primary ? ' (default)' : ''}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
              )}
              {branches.length > 1 && (
                <FormField label="Establishment" htmlFor="ni-branch" className="col-span-full">
                  <Select value={branchCode} onValueChange={setBranchCode} disabled={identityLocked}>
                    <SelectTrigger id="ni-branch" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={String(b.branch_code)}>#{b.branch_code} {b.name}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
              )}
            </FormGrid>
            </FormSection>

            <FormSection title="Terms" className="border-t border-hairline pt-4">
            <FormGrid cols={3}>
              <FormField label="Payment" htmlFor="ni-pay-mode">
                <Select value={paidUpfront ? 'upfront' : 'terms'} onValueChange={(v) => togglePaidUpfront(v === 'upfront')}>
                  <SelectTrigger id="ni-pay-mode" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="terms">Payment Terms</SelectItem><SelectItem value="upfront">Pay Upfront</SelectItem></SelectContent>
                </Select>
              </FormField>
              {paidUpfront ? (
                <FormField label="Pay Upfront Discount (%)" htmlFor="ni-cash-pct" optional className="sm:col-span-2"
                  hint={<>Taken off every line. The usual rate is set in <Link to="/finance?tab=settings&section=pricing&rule=cash_payment" target="_blank" className="text-primary underline underline-offset-2">Settings → Pricing</Link>.</>}>
                  <Input id="ni-cash-pct" className="h-9" inputMode="decimal" value={cashPctText} onChange={(e) => setCashPctText(e.target.value)} placeholder="0" />
                </FormField>
              ) : (<>
                <FormField label="Payment Terms (Days)" htmlFor="ni-terms">
                  <Input id="ni-terms" type="number" min="0" className="h-9" value={paymentTermsDays} onChange={(e) => setPaymentTermsDays(e.target.value)} />
                </FormField>
                <FormField label="Due Date" htmlFor="ni-due-date">
                  <Input
                    id="ni-due-date" type="date" className="h-9" min={issueDate} value={dueDatePreview}
                    onChange={(e) => {
                      const days = calendarDaysBetween(issueDate, e.target.value);
                      if (days !== null && days >= 0) setPaymentTermsDays(String(days));
                    }}
                  />
                </FormField>
              </>)}
              <FormField label="Currency" htmlFor="ni-currency">
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger id="ni-currency" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="EUR">EUR (€)</SelectItem><SelectItem value="USD">USD ($)</SelectItem><SelectItem value="GBP">GBP (£)</SelectItem></SelectContent>
                </Select>
              </FormField>
              <FormField label="Default VAT %" htmlFor="ni-vat-rate">
                <Input id="ni-vat-rate" type="text" inputMode="decimal" className="h-9" value={vatRate} onChange={(e) => setVatRate(e.target.value)} />
              </FormField>
              <FormField label="Category" htmlFor="ni-category" optional>
                <Select value={categoryId || 'none'} onValueChange={(v) => setCategoryId(v === 'none' ? '' : v)}>
                  <SelectTrigger id="ni-category" className="h-9"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">None</SelectItem>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
            </FormGrid>
            </FormSection>

            {/* Shipping — combined invoice + delivery note (document-level, kept high near the doc type) */}
            {(!serviceDoc || hasShipping) && <FormSection title="Shipping" className="border-t border-hairline pt-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">Invoice with shipping</div>
                  <p className="text-xs text-muted-foreground">The invoice is also the delivery note (Τιμολόγιο – Δελτίο Αποστολής) and is filed with myDATA as one.</p>
                </div>
                <Switch aria-label="Invoice with shipping" checked={hasShipping} onCheckedChange={toggleShipping} />
              </div>
              {hasShipping && (
                <FormGrid cols={4}>
                  <FormField
                    label="Loading Place"
                    htmlFor="ni-ship-from-street"
                    className="sm:col-span-2"
                    hint={<button type="button" className="inline-flex items-center gap-1 text-xs text-primary hover:underline" onClick={useHqAddress}><MapPin className="h-3 w-3" /> Use HQ details</button>}
                  >
                    <ShipAddressFields idPrefix="ni-ship-from" value={fromAddr} onChange={setFromAddr} />
                  </FormField>
                  <FormField
                    label="Delivery Place"
                    htmlFor="ni-ship-to-street"
                    className="sm:col-span-2"
                    hint={<button type="button" className="inline-flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-40" disabled={!customerAddr} onClick={useCustomerDelivery}><MapPin className="h-3 w-3" /> Customer delivery address</button>}
                  >
                    <ShipAddressFields idPrefix="ni-ship-to" value={toAddr} onChange={setToAddr} />
                  </FormField>
                  <FormField label="Date" htmlFor="ni-transport-date"><Input id="ni-transport-date" type="date" className="h-8 text-xs" value={transportDate} onChange={(e) => setTransportDate(e.target.value)} /></FormField>
                  <FormField label="Time" htmlFor="ni-transport-time"><Input id="ni-transport-time" type="time" className="h-8 text-xs" value={transportTime} onChange={(e) => setTransportTime(e.target.value)} /></FormField>
                  <FormField label="Vehicle" htmlFor="ni-vehicle"><Input id="ni-vehicle" className="h-8 text-xs" value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="ABC-1234" /></FormField>
                  <FormField label="Responsible" htmlFor="ni-responsible"><Input id="ni-responsible" className="h-8 text-xs" value={responsible} onChange={(e) => setResponsible(e.target.value)} /></FormField>
                  <FormField label="Purpose" htmlFor="ni-move-purpose" className="sm:col-span-2 md:col-span-4">
                    <Select value={movePurpose} onValueChange={setMovePurpose}>
                      <SelectTrigger id="ni-move-purpose" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{SELECTABLE_MOVE_PURPOSES.map((p) => <SelectItem key={p.code} value={String(p.code)}>{p.code} — {p.en}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                </FormGrid>
              )}
            </FormSection>}
              </TabsContent>

              <TabsContent value="items" tabIndex={-1} className="mt-5 space-y-5">
            {/* Line items */}
            <FormSection title="Items / Services">
              <div className="flex items-center justify-end">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                    <Checkbox className="h-3.5 w-3.5" checked={pricesIncludeVat} onCheckedChange={(v) => setPricesIncludeVat(v === true)} />
                    Prices include VAT
                  </label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button size="sm" variant="outline">
                        Row defaults{(gUnit || gVat || gIncType || gIncCat) ? ' •' : ''}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-72 space-y-2">
                      <p className="text-xs text-muted-foreground">Applied to every row.</p>
                      <Select value={gUnit || 'none'} onValueChange={(v) => { const val = v === 'none' ? '' : v; setGUnit(val); setLines((prev) => prev.map((l) => ({ ...l, measurement_unit_code: val, unit: '' }))); }}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Measurement unit" /></SelectTrigger>
                        <SelectContent><SelectItem value="none">Unit…</SelectItem>{units.map((u) => <SelectItem key={u.code} value={u.code}>{u.description}</SelectItem>)}</SelectContent>
                      </Select>
                      <Select value={gVat || 'none'} onValueChange={(v) => { const val = v === 'none' ? '' : v; setGVat(val); setLines((prev) => prev.map((l) => ({ ...l, vat_category: val, vat_pinned: true }))); }}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="VAT category" /></SelectTrigger>
                        <SelectContent><SelectItem value="none">VAT category…</SelectItem>{VAT_CATEGORIES.map((v) => <SelectItem key={v.code} value={v.code}>{v.label}</SelectItem>)}</SelectContent>
                      </Select>
                      <Select value={gIncType || 'none'} onValueChange={(v) => { const val = v === 'none' ? '' : v; setGIncType(val); applyGlobal('income_classification_type', val); }}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Income type" /></SelectTrigger>
                        <SelectContent><SelectItem value="none">Income type…</SelectItem>{allowedIncTypes.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>)}</SelectContent>
                      </Select>
                      <Select value={gIncCat || 'none'} onValueChange={(v) => { const val = v === 'none' ? '' : v; setGIncCat(val); applyGlobal('income_classification_category', val); }}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Income Category" /></SelectTrigger>
                        <SelectContent><SelectItem value="none">Income category…</SelectItem>{incCats.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>)}</SelectContent>
                      </Select>
                    </PopoverContent>
                  </Popover>
                  <Button size="sm" variant="outline" onClick={addLine}><Plus className="h-3 w-3 mr-1" /> Add row</Button>
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
                  <span className="w-4" /><span className="flex-1">Description</span>
                  <span className="w-14 text-right">Qty</span><span className="w-16">Unit</span><span className="w-20 text-right">Price / Unit</span>
                  <span className="w-24 text-right">Line Discount</span><span className="w-16 text-right">VAT</span>
                  <span className="w-20 text-right">Net</span><span className="w-20 text-right">Total incl. VAT</span>
                  {lines.length > 1 && <span className="w-3.5" />}
                </div>
                {lines.map((l, idx) => {
                  const lineNet = lineNetOf(l);
                  const linePct = vatPctForCat(l.vat_category || undefined, parseDecimalOr(vatRate, 0));
                  return (
                    <div key={idx} className="rounded-md border border-hairline">
                      <div className="flex items-start gap-2 p-2">
                        <button aria-label="Show or hide details" type="button" tabIndex={-1} className="mt-2 text-muted-foreground" onClick={() => update(idx, { expanded: !l.expanded })}>
                          {l.expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        <div className="flex-1 space-y-1">
                          <div className="relative">
                            <Input
                              className="h-8 text-sm"
                              placeholder="Description — type 3+ letters to find a product or service"
                              value={l.description}
                              onChange={(e) => {
                                const v = e.target.value;
                                update(idx, { description: v });
                                if (l.product_id || v.trim().length < PRODUCT_SUGGEST_MIN) { setProdOpenRow(null); setProdResults([]); return; }
                                if (prodOpenRow !== idx) setProdResults([]);
                                setProdOpenRow(idx); setProdSearch(v);
                              }}
                              onBlur={() => setProdOpenRow((cur) => (cur === idx ? null : cur))}
                              onKeyDown={(e) => { if (e.key === 'Escape') setProdOpenRow(null); }}
                            />
                            {prodOpenRow === idx && !l.product_id && (matchedServices(prodSearch.trim()).length > 0 || prodResults.length > 0) && (
                              <div className="absolute left-0 top-full z-20 mt-1 max-h-96 w-full min-w-[min(26rem,calc(100vw-2rem))] overflow-auto rounded-md border border-hairline bg-popover p-1 shadow-overlay">
                                {matchedServices(prodSearch.trim()).map((s) => (
                                  <button key={`s-${s.id}`} type="button" tabIndex={-1} className="flex w-full items-center gap-3 rounded-sm px-2 py-2 text-left hover:bg-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => pickService(idx, s)}>
                                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-sm border border-hairline bg-surface-sunken"><Wrench className="h-5 w-5 text-muted-foreground" /></span>
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate text-sm font-medium">{s.name}</span>
                                      {s.list_price != null && <span className="block text-xs text-muted-foreground tabular-nums">{formatMoney(Number(s.list_price), currency)}</span>}
                                    </span>
                                    <Badge variant="info" className="shrink-0">Service</Badge>
                                  </button>
                                ))}
                                {prodResults.map((pr) => {
                                  const img = prodImages.get(pr.id);
                                  const m = (pr.metadata ?? {}) as Record<string, unknown>;
                                  const count = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).length : 0);
                                  const formats = count('available_formats') || count('available_sizes');
                                  const colours = count('color');
                                  const sub = [
                                    typeof m.brand === 'string' ? m.brand : (typeof m.factory_name === 'string' ? m.factory_name : null),
                                    pr.sku,
                                    formats > 1 ? `${formats} formats` : null,
                                    colours > 1 ? `${colours} colours` : null,
                                  ].filter(Boolean).join(' · ');
                                  const isService = pr.item_type === 'service';
                                  return (
                                    <button key={pr.id} type="button" tabIndex={-1} className="flex w-full items-center gap-3 rounded-sm px-2 py-2 text-left hover:bg-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => pickProduct(idx, pr)}>
                                      <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-hairline bg-surface-sunken">
                                        {img
                                          ? <img src={img} alt="" loading="lazy" className="h-full w-full object-cover" />
                                          : isService ? <Wrench className="h-5 w-5 text-muted-foreground" /> : <Package className="h-5 w-5 text-muted-foreground" />}
                                      </span>
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate text-sm font-medium">{pr.name}</span>
                                        {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
                                      </span>
                                      <Badge variant={isService ? 'info' : 'neutral'} className="shrink-0">{isService ? 'Service' : 'Product'}</Badge>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          {l.product_id ? (() => {
                            const stock = stockLabel(l);
                            return (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                <span className="inline-flex items-center gap-1 text-primary"><Package className="h-3 w-3" /> Linked product</span>
                                <LineIdentityPicker
                                  productId={l.product_id}
                                  value={l.selected_attributes ?? {}}
                                  onChange={(next) => { void changeVariant(idx, next); }}
                                />
                                {stock && <span className={`tabular-nums ${stock.tone}`}>{stock.text}</span>}
                              </div>
                            );
                          })() : (l.color || l.size) ? (
                            <div className="text-xs text-muted-foreground">{[l.color, l.size].filter(Boolean).join(' / ')}</div>
                          ) : null}
                        </div>
                        <div className="w-14"><Input className="h-8 text-right text-sm" type="text" inputMode="decimal" value={l.quantity} onChange={(e) => update(idx, { quantity: e.target.value })} placeholder="Qty" /></div>
                        <div className="w-16">
                          {/* Picking a code clears `unit`: a stored label outranks the code on both the print and the envelope. */}
                          <Select value={l.measurement_unit_code || (l.unit ? 'label' : 'none')} onValueChange={(v) => { if (v !== 'label') update(idx, { measurement_unit_code: v === 'none' ? '' : v, unit: '' }); }}>
                            <SelectTrigger className="h-8 px-2 text-xs" title="Unit of measure for this line">
                              <SelectValue>{l.measurement_unit_code ? UNIT_LABEL_BY_CODE[Number(l.measurement_unit_code)] : (l.unit || 'Unit')}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">—</SelectItem>
                              {!l.measurement_unit_code && l.unit && <SelectItem value="label">{l.unit}</SelectItem>}
                              {units.map((u) => <SelectItem key={u.code} value={u.code}>{u.description}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="w-20"><Input className="h-8 text-right text-sm" type="text" inputMode="decimal" value={l.unit_price} onChange={(e) => update(idx, { unit_price: e.target.value })} placeholder="Price" title="Price of one unit. The line total is quantity × this, less the line discount." /></div>
                        <div role="group" aria-label="Line discount" className="flex w-24 gap-1" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) offerDiscountToAll(idx); }}><Input aria-label="Line discount" className={`h-8 min-w-0 flex-1 px-2 text-right text-sm ${discountExceedsLine(l) ? 'border-destructive text-destructive' : ''}`} type="text" inputMode="decimal" value={l.discount} onChange={(e) => update(idx, { discount: e.target.value })} placeholder="0" aria-invalid={discountExceedsLine(l)} title={discountExceedsLine(l) ? 'Discount is larger than quantity × price — did you mean to enter it as the Price?' : `Taken off the whole line: ${discountOf(l).toFixed(2)} ${currency}`} />
                          <Button
                            type="button" size="sm" variant="outline" className="h-8 w-8 shrink-0 px-0"
                            aria-label={l.discount_mode === 'percent' ? 'Discount is a percentage. Switch to an amount' : 'Discount is an amount. Switch to a percentage'}
                            title={l.discount_mode === 'percent' ? 'Percentage. Click for an amount' : 'Amount. Click for a percentage'}
                            onClick={() => update(idx, { discount_mode: l.discount_mode === 'percent' ? 'amount' : 'percent' })}
                          >{l.discount_mode === 'percent' ? <Percent className="h-3.5 w-3.5" /> : <Banknote className="h-3.5 w-3.5" />}</Button>
                        </div>
                        <div className="w-16">
                          <Select value={l.vat_category || 'none'} onValueChange={(v) => update(idx, { vat_category: v === 'none' ? '' : v, vat_pinned: true })}>
                            <SelectTrigger className="h-8 px-2 text-xs" title="VAT rate for this line"><SelectValue>{linePct}%</SelectValue></SelectTrigger>
                            <SelectContent><SelectItem value="none">Default ({vatRate}%)</SelectItem>{VAT_CATEGORIES.map((v) => <SelectItem key={v.code} value={v.code}>{v.label}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                        <div className="w-20 pt-2 text-right text-sm tabular-nums">{lineNet.toFixed(2)}</div>
                        <div className="w-20 pt-2 text-right text-sm font-medium tabular-nums" title="Line total including VAT">{(lineNet * (1 + linePct / 100)).toFixed(2)}</div>
                        {lines.length > 1 && <button aria-label="Delete" type="button" tabIndex={-1} className="mt-2 text-muted-foreground hover:text-destructive" onClick={() => removeLine(idx)}><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                      {linePct === 0 && !documentType.startsWith('9.') && (
                        <LineVatExemption
                          id={`${uid}-vat-exemption-${idx}`}
                          value={l.vat_exemption}
                          onChange={(code) => update(idx, { vat_exemption: code })}
                          buyer={exemptionBuyerOf(l)}
                          suggestion={customerAddr ? suggestVatExemption({
                            buyerCountry: customerAddr.country_code, buyerVatNumber: customerAddr.vat_number,
                            buyerVatValidated: customerAddr.vat_validated, supply: exemptionBuyerOf(l).supply,
                          }) : null}
                          inherited={customerAddr?.vat_exemption_reason ? String(customerAddr.vat_exemption_reason) : null}
                        />
                      )}
                      {l.expanded && (
                        <div className="grid grid-cols-2 gap-2 border-t border-hairline bg-muted/20 p-3 sm:grid-cols-3">
                          <div className="space-y-1"><Label htmlFor={`${uid}-sku-${idx}`} className="text-xs text-muted-foreground">SKU</Label><Input id={`${uid}-sku-${idx}`} className="h-7 text-xs" value={l.sku} onChange={(e) => update(idx, { sku: e.target.value })} /></div>
                          {/* A catalog line picks its variant on the row itself; only a hand-typed line keeps free text. */}
                          {l.product_id ? null : (
                            <>
                              <div className="space-y-1"><Label htmlFor={`${uid}-color-${idx}`} className="text-xs text-muted-foreground">Color</Label><Input id={`${uid}-color-${idx}`} className="h-7 text-xs" value={l.color} onChange={(e) => update(idx, { color: e.target.value })} /></div>
                              <div className="space-y-1"><Label htmlFor={`${uid}-size-${idx}`} className="text-xs text-muted-foreground">Size / Format</Label><Input id={`${uid}-size-${idx}`} className="h-7 text-xs" value={l.size} onChange={(e) => update(idx, { size: e.target.value })} /></div>
                            </>
                          )}
                          <div className="space-y-1"><Label htmlFor={`${uid}-unit-cost-${idx}`} className="text-xs text-muted-foreground">Your Cost / Unit</Label><Input id={`${uid}-unit-cost-${idx}`} className="h-7 text-xs text-right" type="text" inputMode="decimal" value={l.unit_cost} onChange={(e) => update(idx, { unit_cost: e.target.value })} placeholder="—" /><p className="text-xs text-muted-foreground">What one piece costs you. Internal, for your profit; never printed.</p></div>
                          <div className="space-y-1 sm:col-span-2">
                            {(() => {
                              const inc = incomeOf(l);
                              // Choosing either half pins both, so a later doc-type change cannot re-derive one half under the other.
                              const pin = (patch: Partial<LineItem>) => update(idx, {
                                income_classification_type: inc.type, income_classification_category: inc.category, ...patch,
                              });
                              return (
                                <>
                                  <Label className="text-xs text-muted-foreground">
                                    Income Classification (myDATA){inc.auto && inc.type ? <span className="ml-1 font-normal">· set from the document type</span> : null}
                                  </Label>
                                  <div className="grid grid-cols-2 gap-2">
                                    <Select value={inc.type || 'none'} onValueChange={(v) => pin({ income_classification_type: v === 'none' ? '' : v })}>
                                      <SelectTrigger className="h-7 text-xs" title="Income type (E3 code)"><SelectValue placeholder="Type" /></SelectTrigger>
                                      <SelectContent><SelectItem value="none">—</SelectItem>{allowedIncTypes.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>)}</SelectContent>
                                    </Select>
                                    <Select value={inc.category || 'none'} onValueChange={(v) => pin({ income_classification_category: v === 'none' ? '' : v })}>
                                      <SelectTrigger className="h-7 text-xs" title="Income category"><SelectValue placeholder="Category" /></SelectTrigger>
                                      <SelectContent><SelectItem value="none">—</SelectItem>{incCats.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>)}</SelectContent>
                                    </Select>
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                          {/* A 1.5 document carries clearance lines and commission-fee lines together;
                              myDATA needs each line to say which it is. Offered on 1.5 only — it is the
                              only type that accepts invoiceDetailType. */}
                          {DETAIL_TYPE_DOC_CODES.has(documentType) && (
                            <div className="space-y-1">
                              <Label htmlFor={`${uid}-invoice-detail-type-${idx}`} className="text-xs text-muted-foreground">Line Kind (Third-Party Sales)</Label>
                              <Select value={l.invoice_detail_type || 'none'} onValueChange={(v) => update(idx, { invoice_detail_type: v === 'none' ? '' : v })}>
                                <SelectTrigger id={`${uid}-invoice-detail-type-${idx}`} className="h-7 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">—</SelectItem>
                                  {INVOICE_DETAIL_TYPES.map(([code, label]) => <SelectItem key={code} value={code}>{label}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                          <div className="space-y-1 sm:col-span-2">
                            <Label htmlFor={`${uid}-line-comments-${idx}`} className="text-xs text-muted-foreground">Line Comments</Label>
                            <Input id={`${uid}-line-comments-${idx}`} className="h-7 text-xs" value={l.line_comments} onChange={(e) => update(idx, { line_comments: e.target.value })} placeholder="Shown on this line of the invoice" />
                          </div>
                          <div className="sm:col-span-3">
                            <button type="button" className="text-xs text-primary hover:underline" onClick={() => update(idx, { advancedOpen: !l.advancedOpen })}>
                              {l.advancedOpen ? '− Hide' : '+ Advanced taxes'} (fees · stamp duty · other taxes · deductions)
                            </button>
                            {l.advancedOpen && (
                              <div className="mt-2 space-y-2">
                                {/* Pick a myDATA category per bucket: a "%" category auto-computes the
                                    amount from the line net; an "amount" category lets you type it. */}
                                {([
                                  { key: 'fees', label: 'Fees', refs: feesRefs, cat: l.fees_category, amt: l.fees, setCat: (v: string) => update(idx, { fees_category: v, fees: '' }), setAmt: (v: string) => update(idx, { fees: v }) },
                                  { key: 'stamp', label: 'Stamp Duty', refs: stampRefs, cat: l.stamp_duty_category, amt: l.stamp_duty, setCat: (v: string) => update(idx, { stamp_duty_category: v, stamp_duty: '' }), setAmt: (v: string) => update(idx, { stamp_duty: v }) },
                                  { key: 'other', label: 'Other Taxes', refs: otherTaxRefs, cat: l.other_taxes_category, amt: l.other_taxes, setCat: (v: string) => update(idx, { other_taxes_category: v, other_taxes: '' }), setAmt: (v: string) => update(idx, { other_taxes: v }) },
                                ] as const).map((b) => {
                                  const pctCat = isDerivedCat(b.refs, b.cat);
                                  const computed = taxAmountOf(b.refs, b.cat, b.amt, lineNetOf(l), parseDecimalOr(l.quantity, 0));
                                  return (
                                    <div key={b.key} className="grid grid-cols-[1fr_7rem] gap-2">
                                      <div className="space-y-1">
                                        <Label className="text-xs text-muted-foreground">{b.label}</Label>
                                        <Select value={b.cat || 'none'} onValueChange={(v) => b.setCat(v === 'none' ? '' : v)}>
                                          <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="None" /></SelectTrigger>
                                          <SelectContent><SelectItem value="none">None</SelectItem>{b.refs.map((r) => <SelectItem key={r.code} value={r.code}>{taxOptionLabel(r)}</SelectItem>)}</SelectContent>
                                        </Select>
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-xs text-muted-foreground">Amount ({currency})</Label>
                                        <Input className="h-7 text-xs text-right" type="text" inputMode="decimal"
                                          value={pctCat ? computed.toFixed(2) : b.amt}
                                          readOnly={!b.cat || pctCat}
                                          onChange={(e) => b.setAmt(e.target.value)}
                                          placeholder={b.cat ? '0.00' : '—'} />
                                      </div>
                                    </div>
                                  );
                                })}
                                <div className="grid grid-cols-[1fr_7rem] gap-2">
                                  <div className="space-y-1"><span className="font-semibold text-xs text-muted-foreground">Deductions</span><p className="pt-1.5 text-xs text-muted-foreground">Retained amount (no myDATA category).</p></div>
                                  <div className="space-y-1"><Label className="text-xs text-muted-foreground">Amount ({currency})</Label><Input className="h-7 text-xs text-right" type="text" inputMode="decimal" value={l.deductions} onChange={(e) => update(idx, { deductions: e.target.value })} placeholder="0.00" /></div>
                                </div>
                                {/* AADE recType 3. A levy billed on to the customer as its own
                                    VAT-bearing line has to say so, or myDATA reads it as goods. */}
                                <label className="flex items-start gap-2 pt-1">
                                  <input
                                    type="checkbox"
                                    className="mt-0.5"
                                    checked={l.is_other_taxes_line}
                                    onChange={(e) => update(idx, { is_other_taxes_line: e.target.checked })}
                                  />
                                  <span className="text-xs text-muted-foreground">
                                    This line is a levy that carries VAT (myDATA recType 3) — e.g. a recycling
                                    or eco-fee billed to the customer, not a product.
                                  </span>
                                </label>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </FormSection>
              </TabsContent>

              <TabsContent value="taxes" tabIndex={-1} className="mt-5 space-y-5">
            {/* Document taxes */}
            <FormSection title="Withholding & Fees">
            <FormGrid>
              {takesWithholding ? (
                <FormField label="Withholding Tax" htmlFor="ni-withholding">
                  <Select value={withholdingCode || 'none'} onValueChange={(v) => { setWithholdingCode(v === 'none' ? '' : v); setWithholdingAmount(''); }}>
                    <SelectTrigger id="ni-withholding" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">None</SelectItem>{withholdings.map((w) => <SelectItem key={w.code} value={w.code}>{taxOptionLabel(w)}</SelectItem>)}</SelectContent>
                  </Select>
                  {/* 'amount'-kind withholding (wage/solidarity/termination/…) has no rate to compute from. */}
                  {withholdingCode && !isDerivedCat(withholdings, withholdingCode) && (
                    <Input className="h-8 text-right text-sm" type="text" inputMode="decimal" value={withholdingAmount} onChange={(e) => setWithholdingAmount(e.target.value)} placeholder={`Withholding amount (${currency})`} />
                  )}
                </FormField>
              ) : (
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-semibold">Withholding Tax</p>
                  <p className="text-xs text-muted-foreground">
                    Available on sales and service invoices. Switch the document type to apply a withholding rate.
                  </p>
                </div>
              )}
              <FormField label="Digital Transaction Fee" htmlFor="ni-digital-fee">
                <Input id="ni-digital-fee" className="h-9 text-right" type="text" inputMode="decimal" value={digitalFee} onChange={(e) => setDigitalFee(e.target.value)} placeholder="0.00" />
              </FormField>
            </FormGrid>
            </FormSection>

            {/* -- Document-level charges (myDATA taxesTotals) -----------------------------
                The declaration a per-line box cannot make: SEVERAL rows of the same bucket,
                each named. A recycling levy is one AADE code (fees 17) charged at a different
                rate per AHHE appliance class, so the class lives in the row's own label. */}
            <FormSection
              title="Charges & Levies (Document Level)"
              className="border-t border-hairline pt-4"
              action={(
                <Button
                  type="button" size="sm" variant="outline" className="h-7 text-xs"
                  onClick={() => setDocTaxes((rows) => [...rows, {
                    tax_type: '2', tax_category: '', units: '', amount: '', label: '',
                    reduces_payable: defaultReducesPayable(2),
                  }])}
                >
                  Add charge
                </Button>
              )}
            >
              {docTaxes.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Use these for a levy the document charges as a whole &mdash; a recycling fee per
                  &Alpha;&Eta;&Eta;&Epsilon; class, &Epsilon;&Phi;&Kappa;, a stamp duty. Adding one here replaces the per-line
                  &ldquo;Advanced taxes&rdquo; boxes: myDATA takes one declaration or the other, never both.
                </p>
              ) : (
                <>
                  {lineTaxesUsed && (
                    <p className="rounded-sm border border-hairline bg-surface-sunken p-2 text-xs text-destructive">
                      Some lines also carry per-line taxes. myDATA accepts ONE declaration per
                      document &mdash; clear the per-line &ldquo;Advanced taxes&rdquo; boxes, or remove these rows.
                    </p>
                  )}
                  <div className="space-y-2">
                    {docTaxes.map((r, i) => {
                      const refs = refsForTaxType(r.tax_type);
                      const ref = refs.find((x) => x.code === r.tax_category);
                      const derived = !!ref && (ref.rate_kind === 'percent' || (ref.rate_kind === 'per_unit' && ref.rate != null));
                      const amount = docTaxAmountOf(r, totals.net);
                      const perUnit = ref?.rate_kind === 'per_unit' && ref.rate != null;
                      const patch = (v: Partial<DocTaxRow>) => setDocTaxes((rows) => rows.map((x, j) => (j === i ? { ...x, ...v } : x)));
                      return (
                        <div key={i} className="grid grid-cols-1 gap-2 rounded-sm border border-hairline p-2 sm:grid-cols-[8rem_1fr_1fr_7rem_auto]">
                          <div className="space-y-1">
                            <Label htmlFor={`${uid}-tax-type-${i}`} className="text-xs text-muted-foreground">Bucket</Label>
                            <Select
                              value={r.tax_type}
                              onValueChange={(v) => patch({
                                tax_type: v, tax_category: '', units: '', amount: '',
                                // The default is the bucket's natural sign, which reproduces the
                                // arithmetic that was hardcoded before this existed.
                                reduces_payable: defaultReducesPayable(parseInt(v, 10)),
                              })}
                            >
                              <SelectTrigger id={`${uid}-tax-type-${i}`} className="h-7 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {[1, 2, 3, 4, 5].map((t) => (
                                  <SelectItem key={t} value={String(t)}>{MYDATA_TAX_TYPE_LABEL[t]}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`${uid}-tax-category-${i}`} className="text-xs text-muted-foreground">AADE category</Label>
                            {MYDATA_TAX_TYPE_REF_CATEGORY[parseInt(r.tax_type, 10)] === null ? (
                              <p className="pt-1.5 text-xs text-muted-foreground">AADE publishes no table for deductions.</p>
                            ) : (
                              <Select value={r.tax_category || 'none'} onValueChange={(v) => patch({ tax_category: v === 'none' ? '' : v, units: '', amount: '' })}>
                                <SelectTrigger id={`${uid}-tax-category-${i}`} className="h-7 text-xs"><SelectValue placeholder="None" /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">None</SelectItem>
                                  {refs.map((x) => <SelectItem key={x.code} value={x.code}>{taxOptionLabel(x)}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            )}
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`${uid}-label-${i}`} className="text-xs text-muted-foreground">Label on the Document</Label>
                            <Input id={`${uid}-label-${i}`}
                              className="h-7 text-xs" value={r.label}
                              onChange={(e) => patch({ label: e.target.value })}
                              placeholder={ref?.description ?? 'e.g. Recycling fee AHHE-5G01'}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-muted-foreground">
                              {perUnit ? `Units x ${ref?.rate}` : `Amount (${currency})`}
                            </Label>
                            {perUnit ? (
                              // A per-piece levy applies to a COUNT the operator states. It is not
                              // the sum of the lines: a document mixes units, and adding m² to
                              // appliances produces a confident number that means nothing.
                              <Input
                                className="h-7 text-xs text-right" type="text" inputMode="decimal"
                                value={r.units}
                                onChange={(e) => patch({ units: e.target.value })}
                                placeholder="0"
                              />
                            ) : (
                              <Input
                                className="h-7 text-xs text-right" type="text" inputMode="decimal"
                                value={derived ? amount.toFixed(2) : r.amount}
                                readOnly={derived}
                                onChange={(e) => patch({ amount: e.target.value })}
                                placeholder="0.00"
                              />
                            )}
                            {perUnit && (
                              <p className="text-right text-xs text-muted-foreground">= {amount.toFixed(2)} {currency}</p>
                            )}
                          </div>
                          <div className="flex items-end gap-2 pb-1">
                            <label className="flex items-center gap-1 text-xs text-muted-foreground">
                              <input type="checkbox" checked={r.reduces_payable} onChange={(e) => patch({ reduces_payable: e.target.checked })} />
                              reduces payable
                            </label>
                            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs"
                              onClick={() => setDocTaxes((rows) => rows.filter((_, j) => j !== i))}>
                              Remove
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    &ldquo;Reduces payable&rdquo; is AADE&rsquo;s own flag: on a withholding or deduction it means the
                    amount is subtracted; on a fee, other tax or stamp duty it means the amount is
                    declared but NOT added. The default is what the bucket does by nature.
                  </p>
                </>
              )}
            </FormSection>

            {/* Payment */}
            <FormSection title="Payment" className="border-t border-hairline pt-4">
              <FormGrid>
                <FormField label="Payment Method (myDATA)" htmlFor="ni-payment-method">
                  <Select value={paymentMethodCode} onValueChange={setPaymentMethodCode}>
                    <SelectTrigger id="ni-payment-method" className="h-9"><SelectValue placeholder="Payment method…" /></SelectTrigger>
                    <SelectContent>{paymentMethods.map((p) => <SelectItem key={p.code} value={p.code}>{p.code} — {p.description}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
                {/* Only on an invoice that already carries one: bank accounts, method and terms cover the rest. */}
                {paymentMethodInfo && (
                <FormField label="Payment Note" htmlFor="ni-payment-note" optional>
                  <Input id="ni-payment-note" className="h-9" value={paymentMethodInfo} onChange={(e) => setPaymentMethodInfo(e.target.value)} placeholder="e.g. IBAN, card ref, “on credit”" />
                  <p className="text-xs text-muted-foreground">Printed beside the payment method and sent to myDATA with it. General text goes in Notes.</p>
                </FormField>
                )}
                {currency !== 'EUR' && (
                  <FormField label="Exchange Rate → EUR" htmlFor="ni-exchange-rate">
                    <Input id="ni-exchange-rate" className="h-9" type="text" inputMode="decimal" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} placeholder="e.g. 1.0850" />
                  </FormField>
                )}
              </FormGrid>
              <div className="flex flex-wrap items-center gap-x-8 gap-y-2.5">
                <div className="flex items-center gap-1.5">
                  <OptionCheck id="newinvoice-vat-suspension" label="VAT Payment Suspension" checked={vatSuspension} onChange={setVatSuspension} />
                  <InfoHint label="VAT payment suspension" text="Tells myDATA that a special rule lets the VAT on this sale be left unpaid for now. It is not the same as 0% VAT. It also prints on the invoice. Leave it off unless your accountant asks for it." />
                </div>
                <OptionCheck
                  id="newinvoice-self-billed" label="Self-Billed (αυτοτιμολόγηση)" disabled={identityLocked} checked={selfPricing}
                  onChange={(on) => {
                    setSelfPricing(on);
                    if (on) setCustomer(null); // the counterpart becomes us
                    else setSelfBillSupplierId('');
                  }}
                />
              </div>
              {/* The document is issued in the SUPPLIER's name — their ΑΦΜ, their income, their VAT —
                  and we are the counterpart. Only suppliers with a signed agreement and an ΑΦΜ
                  authorized on the provider account are offered. */}
              {selfPricing && (
                <div className="rounded-sm border border-hairline bg-surface-sunken p-3">
                  <FormField
                    label="Supplier this invoice is issued for"
                    htmlFor="ni-selfbill-supplier"
                    hint={selfBillSuppliers.length
                      ? 'The supplier is the ISSUER on this document and your business is the counterpart. It is booked as a purchase, not as revenue, and a supplier bill is raised with it.'
                      : 'A supplier becomes available here once their written self-billing agreement and their ΑΦΜ authorization on the e-invoicing provider are recorded under Finance → Settings → e-Invoicing.'}
                  >
                    <Select value={selfBillSupplierId} onValueChange={setSelfBillSupplierId}>
                      <SelectTrigger id="ni-selfbill-supplier" className="h-9">
                        <SelectValue placeholder={selfBillSuppliers.length ? 'Pick the supplier…' : 'No supplier is set up for self-billing'} />
                      </SelectTrigger>
                      <SelectContent>
                        {selfBillSuppliers.map((s) => (
                          <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                </div>
              )}
              {/* A Τίτλος Κτήσης records what WE paid someone not obliged to invoice us, so AADE
                  classifies it in the expense ledger and refuses an income classification (231).
                  Which expense it was — goods bought, a service received — is a tax fact only the
                  operator knows, so it is asked here rather than guessed; without it the document
                  cannot be transmitted. */}
              {isExpenseDoc && (
                <FormGrid>
                  <FormField label="Expense Category (myDATA)" htmlFor="ni-expense-category" hint="Required for a proof of expenditure.">
                    <Select value={expenseCategory} onValueChange={setExpenseCategory}>
                      <SelectTrigger id="ni-expense-category"><SelectValue placeholder="Choose a category…" /></SelectTrigger>
                      <SelectContent>
                        {expCats.map((c) => (
                          <SelectItem key={c.code} value={c.code}>{c.code} — {c.description}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Expense Type (myDATA)" htmlFor="ni-expense-type" hint="Required for a proof of expenditure.">
                    <Select value={expenseType} onValueChange={setExpenseType}>
                      <SelectTrigger id="ni-expense-type"><SelectValue placeholder="Choose a type…" /></SelectTrigger>
                      <SelectContent>
                        {expTypes.map((t) => (
                          <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                </FormGrid>
              )}
            </FormSection>
              </TabsContent>

              <TabsContent value="options" tabIndex={-1} className="mt-5 space-y-5">
            <FormSection title="Printed on the Document">
              <FormField label="Notes" htmlFor="ni-notes" optional>
                <Textarea id="ni-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes shown on the invoice" />
              </FormField>
              <FormField label="Info Box" htmlFor="ni-info-box" optional hint="Up to 250 characters.">
                <Input id="ni-info-box" className="h-9" maxLength={250} value={infoBox} onChange={(e) => setInfoBox(e.target.value)} placeholder="e.g. warranty or delivery terms" />
              </FormField>
              <FormGrid>
                <FormField label="Logo" htmlFor="newinvoice-logo-mode">
                  <Select value={logoMode} onValueChange={(v: any) => setLogoMode(v)}>
                    <SelectTrigger id="newinvoice-logo-mode" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="auto">Business Logo</SelectItem><SelectItem value="none">No Logo</SelectItem></SelectContent>
                  </Select>
                </FormField>
                <div className="space-y-2 sm:pt-6">
                  <OptionCheck id="newinvoice-print-qr" label="Print Online Code / QR" checked={printOnlineCode} onChange={setPrintOnlineCode} />
                  <div className="flex items-center gap-1.5">
                    <OptionCheck id="newinvoice-print-terms" label="Print Terms & Comments" checked={printTerms} onChange={setPrintTerms} />
                    <Link to="/finance?tab=settings&section=documents&focus=terms" target="_blank" rel="noreferrer" title="Open your terms and comments" aria-label="Open your terms and comments in a new tab" className="text-muted-foreground hover:text-foreground">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </FormGrid>
            </FormSection>

            <FormSection title="When Issued" className="border-t border-hairline pt-4">
              <div className="grid gap-x-3 gap-y-2.5 sm:grid-cols-2">
                <OptionCheck id="newinvoice-submit-mydata" label="Send to AADE on Issue" checked={submitNow} onChange={setSubmitNow} />
                <OptionCheck id="newinvoice-send-email" label="Send by Email on Create" checked={sendEmail} onChange={setSendEmail} />
                <OptionCheck id="newinvoice-include-myf" label="Include in MYF Report" checked={includeInMyf} onChange={setIncludeInMyf} />
                {!serviceDoc && <OptionCheck id="newinvoice-move-stock" label="Move Stock on Issue" checked={moveStock} onChange={setMoveStock} />}
                <OptionCheck id="newinvoice-exclude-pnl" label="Exclude from P&L" checked={excludeFromPnl} onChange={setExcludeFromPnl} />
              </div>
            </FormSection>

            {/* Hidden for retail (11.x) documents. */}
            {!documentType.startsWith('11') && (
              <FormSection title="Public Sector (B2G)" className="border-t border-hairline pt-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <label htmlFor="newinvoice-b2g" className="cursor-pointer text-sm font-medium">Public-Sector Invoice</label>
                    <p className="text-xs text-muted-foreground">Sent on the same myDATA envelope, with the references from the contracting authority.</p>
                  </div>
                  <Switch id="newinvoice-b2g" checked={isB2g} onCheckedChange={setIsB2g} />
                </div>
                {isB2g && (
                  <FormGrid>
                      <FormField label="Contract Reference (ΑΔΑΜ)" htmlFor="ni-b2g-contract"><Input id="ni-b2g-contract" className="h-9" value={b2gContractRef} onChange={(e) => setB2gContractRef(e.target.value)} placeholder="e.g. 20SYMV006467658" /></FormField>
                      <FormField label="Buyer Reference" htmlFor="ni-b2g-buyer-ref"><Input id="ni-b2g-buyer-ref" className="h-9" value={b2gBuyerRef} onChange={(e) => setB2gBuyerRef(e.target.value)} placeholder="contracting authority" /></FormField>
                      <FormField label="Buyer Legal Registration Id" htmlFor="ni-b2g-buyer-reg" optional hint="Defaults to the buyer's VAT number."><Input id="ni-b2g-buyer-reg" className="h-9" value={b2gBuyerReg} onChange={(e) => setB2gBuyerReg(e.target.value)} /></FormField>
                      <FormField label="Buyer Identifier (ΚΗΜΔΗΣ/KAE)" htmlFor="ni-b2g-buyer-id"><Input id="ni-b2g-buyer-id" className="h-9" value={b2gBuyerIdentifier} onChange={(e) => setB2gBuyerIdentifier(e.target.value)} placeholder="e.g. 1007.909.0001" /></FormField>
                      <FormField label="Budget Identifier" htmlFor="ni-b2g-budget"><Input id="ni-b2g-budget" className="h-9" value={b2gBudgetIdentifier} onChange={(e) => setB2gBudgetIdentifier(e.target.value)} placeholder="ΚΑΕ / budget code" /></FormField>
                      <FormField label="Payment Due Date" htmlFor="ni-b2g-due"><Input id="ni-b2g-due" type="date" className="h-9" value={b2gDueDate} onChange={(e) => setB2gDueDate(e.target.value)} /></FormField>
                      <FormField label="CPV code" htmlFor="ni-b2g-cpv" hint="Used on lines whose product has none."><Input id="ni-b2g-cpv" className="h-9" value={b2gCpv} onChange={(e) => setB2gCpv(e.target.value)} placeholder="e.g. 44111000-4" /></FormField>
                      <FormField label="Purchase Order Reference" htmlFor="ni-b2g-po" optional><Input id="ni-b2g-po" className="h-9" value={b2gPoRef} onChange={(e) => setB2gPoRef(e.target.value)} /></FormField>
                  </FormGrid>
                )}
              </FormSection>
            )}
                {!editInvoiceId && newCustomFields.section}
              </TabsContent>
            </Tabs>
          </div>
          </div>

          {/* Live preview — same renderer + active workspace template/colors as the real PDF. */}
          <div className="hidden lg:flex w-[560px] xl:w-[600px] shrink-0 flex-col border-l border-hairline bg-surface-sunken">
            <div className="flex items-center justify-between px-4 h-10 shrink-0 border-b border-hairline">
              <span className="text-xs font-semibold text-muted-foreground">Live Preview</span>
              <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-xs" onClick={() => setShowPreview(true)}>
                <Eye className="h-3.5 w-3.5" /> Full size
              </Button>
            </div>
            <div className="flex-1 overflow-auto p-4 no-card-hover">
              <div className="mx-auto w-fit [zoom:0.64] xl:[zoom:0.69]"><InvoiceDocument spec={previewSpec} colors={previewColors} data={previewData} /></div>
            </div>
          </div>
        </div>

        <DialogFooter className="border-t border-hairline px-5 py-3 shrink-0 sm:justify-start">
          <Button variant="outline" className="mr-auto" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button variant="outline" onClick={() => setShowPreview(true)} disabled={busy}><Eye className="h-4 w-4 mr-1.5" /> Preview</Button>
          <Button variant="outline" onClick={() => handleSave(true)} disabled={busy || docTypes.length === 0 || (!!editInvoiceId && !editing)} title={identityLocked ? 'Save the changes without sending to AADE' : 'Save without a legal number — open it later to edit and issue'}>{identityLocked ? 'Save changes' : 'Save draft'}</Button>
          {/* #443: an unclassifiable delivery destination blocks the same way a buyer-risk
              hard block does. A wrong VAT rate is a valid percentage — nothing downstream can
              catch it, and it reaches AADE that way. */}
          <Button
            onClick={() => handleSave(false)}
            disabled={busy || buyerRisk.hardBlocked || vatDestinationBlocked || addressGap.length > 0 || creditBlocked || docTypes.length === 0 || (!!editInvoiceId && !editing)}
            title={
              docTypes.length === 0
                ? 'No active document type — configure one in Settings → Documents'
                : addressGap.length > 0
                  ? `The customer has no ${addressGap.join(' and ')}`
                : vatDestinationBlocked
                  ? 'The delivery destination could not be classified for VAT — give it a postcode'
                  : (buyerRisk.hardBlocked ? buyerRisk.blocks.join('; ') : undefined)
            }
          >{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : identityLocked ? 'Save & send to AADE' : editing ? 'Save & issue' : 'Create invoice'}</Button>
        </DialogFooter>

        {/* Full styled-template preview overlay (Oxygen-style "Προεπισκόπηση") */}
        {showPreview && (
          <div className="absolute inset-0 z-50 flex flex-col bg-surface-sunken">
            <div className="flex items-center justify-between border-b border-hairline bg-background px-4 h-14 shrink-0">
              <span className="text-sm font-medium">Invoice preview</span>
              <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setShowPreview(false)}><ChevronLeft className="h-4 w-4" /> Back to edit</Button>
            </div>
            <div className="flex-1 overflow-auto flex justify-center px-6 py-6 no-card-hover">
              <div className="h-fit"><InvoiceDocument spec={previewSpec} colors={previewColors} data={previewData} /></div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    {/* Sibling, not a child — nesting two Radix dialogs fights over the focus trap and Esc. */}
    <QuickAddCompanyDialog
      open={clientDialogOpen}
      onOpenChange={setClientDialogOpen}
      workspaceId={workspaceId}
      initialName={customerSearch.trim()}
      role="customer"
      title="New client"
      description="Look the VAT / ΑΦΜ up to pull the registered name and address — the buyer identity that goes on the invoice and into myDATA."
      onCreated={adoptCreatedClient}
    />

    <AlertDialog open={!!discountForAll} onOpenChange={(o) => { if (!o) setDiscountForAll(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Apply to all lines?</AlertDialogTitle>
          <AlertDialogDescription>
            {discountForAll?.discount_mode === 'percent'
              ? `Every line on this invoice gets the same ${discountForAll.discount}% discount.`
              : `Every line on this invoice gets ${discountForAll?.discount} ${currency} off its own total.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>No</AlertDialogCancel>
          <AlertDialogAction onClick={() => { if (discountForAll) setLines((prev) => applyDiscountToAll(prev, discountForAll)); }}>Yes</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <CreditTopUpDialog
      open={!!topUpRequest}
      request={topUpRequest ?? undefined}
      onClose={() => setTopUpRequest(null)}
    />
    </>
  );
};

function calendarDaysBetween(from: string, to: string): number | null {
  const parts = (iso: string) => iso.split('-').map(Number);
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  if (!fy || !fm || !fd || !ty || !tm || !td) return null;
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}
