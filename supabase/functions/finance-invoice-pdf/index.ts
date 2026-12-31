// deno-lint-ignore-file no-explicit-any
// Renders a customer-facing legal invoice/receipt PDF (A4) with full myDATA fields:
// issuer + establishment, customer, line items, VAT breakdown, totals, the MARK and a
// scannable QR. The field-label language is per-invoice (invoices.doc_language 'el'|'en').
// NOTE ON GREEK STRINGS: the label dictionary below intentionally contains Greek. This is
// a legal tax document (παραστατικό) the customer/accountant files — NOT the app UI. The
// English-only-UI rule applies to the interface, not to this generated document; the user
// explicitly asked for a per-invoice GR/EN choice. A Unicode font is embedded so Greek
// glyphs (and Greek customer names/addresses, regardless of language) render correctly.
import { createClient } from '@supabase/supabase-js';
import { jsonResponse as json } from '../_shared/http.ts';
import { ensureInvoiceRf } from '../_shared/payments/invoice-rf.ts';
import { invoicePaymentPolicy, invoiceRevtag } from '../_shared/payments/buyer-options.ts';
import { PDFDocument, rgb, degrees, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { embedOpenSans } from '../_shared/fonts/open-sans.ts';
import qrcode from 'qrcode-generator';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability, isCronAuthorized, isServiceRoleRequest } from '../_shared/auth.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { getSpec, resolveColorsHex, toPdfColors, type TemplateSpec, type InvoicePdfColors } from './templates.ts';
// Generated mirrors of the frontend modules (npm run finance:mirror) — the preview and this
// generator MUST resolve the printed party and the VAT-exemption ground the same way.
import {
  resolvePrintedCounterparty, applyAddressUnit, partyAddressLines,
} from '../_shared/finance/invoice-party.ts';
import { normalizeVat } from '../_shared/crm/vatNormalize.generated.ts';
import { mydataExemptionLabel, reverseChargeNote } from '../_shared/finance/vat-exemptions.ts';
import { buyerPlace } from '../_shared/vatCountries.generated.ts';
import { buildInvoiceInputFromDb, buildCreditNoteInputFromDb } from '../_shared/fiscal/invoice-builder.ts';
import { serialiseEn16931Ubl } from '../_shared/fiscal/en16931-ubl.ts';
import { printedQrUrl } from '../_shared/fiscal/delivery-lifecycle.ts';
import { lineDetailLabel } from '../_shared/finance/configured-options.ts';
import { partsNotInName } from '../_shared/finance/line-name.ts';

/** #374 Phase 6 — attach each line's full chosen variant, derived by SQL `variant_label`. */
async function attachVariantLabels(supabase: any, items: any[]): Promise<void> {
  if (!items?.length) return;
  try {
    const { data } = await supabase.rpc('get_variant_labels', {
      p_rows: items.map((it) => ({
        key: String(it.id),
        product_id: it.product_id ?? null,
        attributes: it.selected_attributes ?? {},
      })),
    });
    const byId: Record<string, string> = {};
    for (const r of (data ?? []) as Array<{ row_key: string; label: string | null }>) {
      if (r.label) byId[r.row_key] = r.label;
    }
    for (const it of items) it._variant_label = byId[String(it.id)] ?? null;
  } catch { /* the line still prints; it just says less */ }
}

/**
 * The identity detail for a line: its chosen VARIANT and its chosen CONFIGURATION.
 *
 * Both, because a product can have both — the variant is what it is, the configuration is what was
 * added to it — and the deltas are already inside `unit_price`. A document that omits the options
 * states a total the reader cannot account for (#375, rule 1c). The options come from the line's
 * frozen `configured_options`, never from a live read of the option tables: renaming an option
 * next spring must not rewrite an invoice issued last autumn.
 */
function variantOf(it: any): string {
  const parts = it?._variant_label
    ? String(it._variant_label).split(' · ')
    : [it?.selected_color, it?.selected_size];
  const variant = partsNotInName(it?.description, parts).join(' · ');
  return lineDetailLabel(variant, it?.configured_options);
}


type Lang = 'el' | 'en';
const LABELS: Record<Lang, Record<string, string>> = {
  el: {
    invoice: 'ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ', service: 'ΤΙΜΟΛΟΓΙΟ ΠΑΡΟΧΗΣ ΥΠΗΡΕΣΙΩΝ',
    receipt: 'ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ', creditNote: 'ΠΙΣΤΩΤΙΚΟ ΤΙΜΟΛΟΓΙΟ', deliveryNote: 'ΔΕΛΤΙΟ ΑΠΟΣΤΟΛΗΣ',
    receivingNote: 'ΔΕΛΤΙΟ ΠΟΣΟΤΙΚΗΣ ΠΑΡΑΛΑΒΗΣ',
    retailCreditNote: 'ΠΙΣΤΩΤΙΚΟ ΣΤΟΙΧΕΙΟ ΛΙΑΝΙΚΗΣ',
    issuer: 'ΕΚΔΟΤΗΣ', customer: 'ΠΕΛΑΤΗΣ', vatNo: 'ΑΦΜ', taxOffice: 'ΔΟΥ', profession: 'Δραστηριότητα',
    selfBilled: 'ΑΥΤΟΤΙΜΟΛΟΓΗΣΗ',
    selfBilledBy: 'Εκδόθηκε με αυτοτιμολόγηση από',
    selfBilledSupplierUnavailable: 'Αυτοτιμολόγηση: τα στοιχεία του προμηθευτή δεν είναι διαθέσιμα',
    phone: 'Τηλ.', email: 'Email', establishment: 'Εγκατάσταση',
    number: 'Αριθμός', series: 'Σειρά', date: 'Ημερομηνία', due: 'Λήξη',
    descr: 'Περιγραφή', qty: 'Ποσ.', unit: 'Μ.Μ.', unitPrice: 'Τιμή Μον.', net: 'Καθαρή Αξία',
    vatPct: 'ΦΠΑ%', vatAmt: 'Αξία ΦΠΑ', lineTotal: 'Σύνολο',
    vatAnalysis: 'Ανάλυση ΦΠΑ', subtotalNet: 'Καθαρή Αξία', totalVat: 'Σύνολο ΦΠΑ',
    price: 'Αξία', discount: 'Έκπτωση', priceAfterDiscount: 'Αξία μετά Έκπτωσης',
    withheld: 'Παρακρατήσεις', total: 'Σύνολο', paid: 'Πληρωμένο', due2: 'Υπόλοιπο',
    prevBalance: 'Προηγούμενο υπόλοιπο', prevCredit: 'Προηγούμενη πίστωση', totalWithPrev: 'Συνολικό οφειλόμενο',
    vatSuspended: 'ΦΠΑ σε αναστολή', payOnline: 'Πληρωμή / προβολή online', scanToPay: 'Σαρώστε για πληρωμή', viewOnline: 'Προβολή online', scanToView: 'Σαρώστε για προβολή',
    fees: 'Τέλη', stamp: 'Χαρτόσημο', otherTaxes: 'Λοιποί Φόροι', deductions: 'Κρατήσεις',
    digitalFee: 'Ψηφιακό Τέλος Συναλλαγής', related: 'Σχετ. Παραστατικό',
    paymentMethod: 'Τρόπος Πληρωμής', bank: 'Τραπεζικός Λογαριασμός', registry: 'ΓΕΜΗ', website: 'Ιστότοπος',
    empa: 'ΑΜΠ (ΕΜΠΑ)',
    rfCode: 'Κωδικός πληρωμής (RF)', rfNote: 'Πληρώστε με τραπεζικό έμβασμα χρησιμοποιώντας αυτόν τον κωδικό ως αιτιολογία — δεν χρειάζεται IBAN.',
    mark: 'ΜΑΡΚ', uid: 'UID', verify: 'Σαρώστε για το διαβιβασμένο παραστατικό',
    movement: 'ΣΤΟΙΧΕΙΑ ΔΙΑΚΙΝΗΣΗΣ', loadingPlace: 'Τόπος φόρτωσης', deliveryPlace: 'Τόπος παράδοσης',
    vehicle: 'Όχημα', purpose: 'Σκοπός', notes: 'Σημειώσεις', page: 'Σελίδα', of: 'από',
    recipient: 'ΛΗΠΤΗΣ', totalQty: 'Σύνολο ποσότητας', transportDate: 'Ημ/νία μεταφοράς',
    salesOrder: 'ΕΠΙΒΕΒΑΙΩΣΗ ΠΑΡΑΓΓΕΛΙΑΣ', purchaseOrder: 'ΠΑΡΑΓΓΕΛΙΑ ΑΓΟΡΑΣ', supplier: 'ΠΡΟΜΗΘΕΥΤΗΣ',
    paymentReceipt: 'ΑΠΟΔΕΙΞΗ ΕΙΣΠΡΑΞΗΣ', received: 'Εισπράχθηκε', method: 'Τρόπος πληρωμής',
    appliedTo: 'Εξόφληση', reference: 'Αναφορά', thankYou: 'Ευχαριστούμε για την πληρωμή σας.',
    contact: 'Επικοινωνία', office: 'Έδρα', value: 'Αξία', amountPaid: 'Ποσό πληρωμής',
    inWords: 'Ολογράφως', receivedBy: 'Ο λαβών', newBalance: 'Νέο υπόλοιπο', serial: 'Α/Α', code: 'Κωδ.',
    orderDetails: 'ΣΤΟΙΧΕΙΑ ΠΑΡΑΓΓΕΛΙΑΣ', billTo: 'ΣΤΟΙΧΕΙΑ ΧΡΕΩΣΗΣ', shipTo: 'ΣΤΟΙΧΕΙΑ ΔΙΑΚΙΝΗΣΗΣ',
    itemCode: 'Κωδ. Είδους', itemDescr: 'Περιγραφή Είδους', itemComment: 'Σχόλιο Είδους',
    order: 'Παραγγελία', invoiceNo: 'Τιμολόγιο', orderNotes: 'Σημείωση παραγγελίας',
    receiptDetails: 'ΣΤΟΙΧΕΙΑ ΑΠΟΔΕΙΞΗΣ', paidTo: 'ΣΤΟΙΧΕΙΑ ΔΙΚΑΙΟΥΧΟΥ', settledDocs: 'ΣΤΟΙΧΕΙΑ ΕΞΟΦΛΗΣΗΣ',
    lineNo: '#', lineDiscount: 'Έκπτωση', lineOtherTaxes: 'Λοιποί Φόροι', totalValue: 'Συνολική Αξία',
    authCode: 'Κωδ. Αυθεντικοποίησης', docType: 'Είδος Παραστατικού', time: 'Ώρα',
    transmittedVia: 'Διαβίβαση μέσω', posPayment: 'ΠΛΗΡΩΜΗ ΜΕΣΩ POS',
    posTxn: 'Ταυτότητα Πληρωμής', posTerminal: 'Τερματικό', posSignature: 'Υπογραφή Παρόχου',
    correlated: 'Συσχετιζόμενα Παραστατικά', currency: 'Νόμισμα', fxRate: 'Ισοτιμία',
    payable: 'Πληρωτέο Ποσό', charges: 'Επιβαρύνσεις', exemptionNote: 'Αιτία απαλλαγής ΦΠΑ',
    deliveryInfo: 'ΣΤΟΙΧΕΙΑ ΠΑΡΑΔΟΣΗΣ',
    document: 'Παραστατικό', supplierBill: 'Παραστατικό προμηθευτή', onAccount: 'Πληρωμή έναντι λογαριασμού',
    allocated: 'Κατανεμημένο', unallocated: 'Έναντι λογαριασμού', remarks: 'Παρατηρήσεις',
    preInvoice: 'ΠΡΟΤΙΜΟΛΟΓΙΟ', preInvoiceNote: 'Δεν αποτελεί φορολογικό παραστατικό.',
  },
  en: {
    invoice: 'SALES INVOICE', service: 'SERVICE INVOICE',
    receipt: 'RETAIL RECEIPT', creditNote: 'CREDIT NOTE', deliveryNote: 'DELIVERY NOTE',
    receivingNote: 'GOODS RECEIPT NOTE',
    retailCreditNote: 'RETAIL CREDIT NOTE',
    issuer: 'ISSUER', customer: 'CUSTOMER', vatNo: 'VAT No.', taxOffice: 'Tax Office', profession: 'Activity',
    selfBilled: 'SELF-BILLED',
    selfBilledBy: 'Self-Billed by',
    selfBilledSupplierUnavailable: 'Self-Billed Document: Supplier Identity Unavailable',
    phone: 'Tel.', email: 'Email', establishment: 'Establishment',
    number: 'Number', series: 'Series', date: 'Date', due: 'Due',
    descr: 'Description', qty: 'Qty', unit: 'Unit', unitPrice: 'Unit Price', net: 'Net',
    vatPct: 'VAT%', vatAmt: 'VAT', lineTotal: 'Total',
    vatAnalysis: 'VAT Analysis', subtotalNet: 'Net Total', totalVat: 'Total VAT',
    price: 'Price', discount: 'Discount', priceAfterDiscount: 'Price After Discount',
    withheld: 'Withholding', total: 'Total', paid: 'Paid', due2: 'Balance',
    prevBalance: 'Previous Balance', prevCredit: 'Previous Credit', totalWithPrev: 'Total Outstanding',
    vatSuspended: 'VAT Payment Suspended', payOnline: 'Pay / View Online', scanToPay: 'Scan to Pay Online', viewOnline: 'View Online', scanToView: 'Scan to View Online',
    fees: 'Fees', stamp: 'Stamp Duty', otherTaxes: 'Other Taxes', deductions: 'Deductions',
    digitalFee: 'Digital Transaction Fee', related: 'Related Doc',
    paymentMethod: 'Payment Method', bank: 'Bank Account', registry: 'Reg. No.', website: 'Website',
    empa: 'EPR Reg. (AMP)',
    rfCode: 'Bank Transfer Code (RF)', rfNote: 'Pay by Bank Transfer Using This Code As the Payment Reference — No IBAN Needed.',
    mark: 'MARK', uid: 'UID', verify: 'Scan for the Filed Document',
    movement: 'TRANSPORT DETAILS', loadingPlace: 'Loading Place', deliveryPlace: 'Delivery Place',
    vehicle: 'Vehicle', purpose: 'Purpose', notes: 'Notes', page: 'Page', of: 'of',
    recipient: 'RECIPIENT', totalQty: 'Total Quantity', transportDate: 'Transport Date',
    salesOrder: 'ORDER CONFIRMATION', purchaseOrder: 'PURCHASE ORDER', supplier: 'SUPPLIER',
    paymentReceipt: 'PAYMENT RECEIPT', received: 'Received', method: 'Payment Method',
    appliedTo: 'Applied To', reference: 'Reference', thankYou: 'Thank You for Your Payment.',
    contact: 'Contact', office: 'Registered Office', value: 'Value', amountPaid: 'Amount Paid',
    inWords: 'In Words', receivedBy: 'Received By', newBalance: 'New Balance', serial: 'No.', code: 'Code',
    orderDetails: 'ORDER DETAILS', billTo: 'BILL TO', shipTo: 'SHIP TO',
    itemCode: 'Item Code', itemDescr: 'Description', itemComment: 'Comment',
    order: 'Order', invoiceNo: 'Invoice', orderNotes: 'Order Note',
    receiptDetails: 'RECEIPT DETAILS', paidTo: 'PAID TO', settledDocs: 'SETTLEMENT DETAILS',
    lineNo: '#', lineDiscount: 'Discount', lineOtherTaxes: 'Other Taxes', totalValue: 'Total Value',
    authCode: 'Auth Code', docType: 'Document Type', time: 'Time',
    transmittedVia: 'Transmitted via', posPayment: 'CARD / IRIS PAYMENT',
    posTxn: 'Payment Identity', posTerminal: 'Terminal', posSignature: 'Provider Signature',
    correlated: 'Correlated Documents', currency: 'Currency', fxRate: 'Exchange Rate',
    payable: 'Payable Amount', charges: 'Charges', exemptionNote: 'VAT Exemption Ground',
    deliveryInfo: 'DELIVERY INFORMATION',
    document: 'Document', supplierBill: 'Supplier Bill', onAccount: 'Payment on Account',
    allocated: 'Allocated', unallocated: 'On Account', remarks: 'Remarks',
    preInvoice: 'PRE-INVOICE', preInvoiceNote: 'Not a Tax Document.',
  },
};

// One source (#391) — the generated mirror. `Record<PaymentMethod, …>` rather than
// `Record<string, …>`: a seventh method then fails `deno check` here instead of
// silently printing its raw column value on a customer's receipt.
import {
  type PaymentMethod, isPaymentMethod, mydataPaymentLabel,
} from '../_shared/paymentVocabulary.generated.ts';
import { movePurposeLabel, MYDATA_MOVE_PURPOSE_OTHER, receivingNotePurposeLabel, MYDATA_RECEIVING_NOTE_PURPOSE_OTHER } from '../_shared/fiscal/fiscalVocabulary.generated.ts';
import { customFieldsForSurface, type SurfaceField } from '../_shared/custom-fields-surface.ts';

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank_transfer: 'Bank Transfer', cash: 'Cash', card: 'Card', check: 'Check', iris: 'IRIS', other: 'Other',
};

// The myDATA CODE → name (AADE 8.12) comes from `mydataPaymentLabel` in the mirrored
// vocabulary, not from a local map. The local one here was AADE's list rotated by two, so a
// register receipt written as 7 (POS / e-POS) printed as "Domestic account" — a Greek
// παραστατικό carries the method in its header band, so the name is on the document itself.

function docTitle(documentType: string | null, L: Record<string, string>, status?: string | null): string {
  // A DRAFT sales/service invoice is a pre-invoice (προτιμολόγιο): numbered but not issued
  // and never transmitted to myDATA, so it must NOT print as a fiscal "SALES INVOICE".
  // Retail receipts (11.x), credit notes (5.x) and delivery notes (9.3) keep their own titles.
  const isSalesOrService = !documentType || /^[12]\./.test(documentType);
  if (status === 'draft' && isSalesOrService) return L.preInvoice;
  switch (documentType) {
    case '2.1': case '2.2': case '2.3': case '2.4': return L.service;
    // 11.4 is the RETAIL CREDIT note — it sat in the receipt row and printed as
    // "ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ", i.e. a refund document titled as a sale.
    case '11.4': return L.retailCreditNote;
    case '11.1': case '11.2': case '11.3': case '11.5': return L.receipt;
    case '5.1': case '5.2': return L.creditNote;
    // The whole 9.x dispatch family prints as a delivery note; 10.x is a QUANTITATIVE
    // RECEIPT, a different document — falling through to L.invoice titled it 'INVOICE'.
    case '9.1': case '9.2': case '9.3': return L.deliveryNote;
    case '10.1': case '10.2': return L.receivingNote;
    default: return L.invoice;
  }
}

const A4 = { w: 595.28, h: 841.89 };
const M = 40;

function fmtMoney(n: any, currency: string, lang: Lang): string {
  const v = Number(n ?? 0);
  const s = new Intl.NumberFormat(lang === 'el' ? 'el-GR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  const sym = currency === 'EUR' ? '€' : currency;
  return `${s} ${sym}`;
}


/** Signed URL for a stored PDF — or null when the object is not actually there. */
// Typed by what the helper actually uses rather than by a SupabaseClient
// generic: `ReturnType<typeof createClient>` instantiates the generics
// differently from the client this function builds, and the mismatch is noise
// with no bearing on the behaviour.
interface StorageApi {
  from(bucket: string): {
    list(
      path: string,
      opts: { search?: string; limit?: number },
    ): Promise<{ data: Array<{ name: string }> | null; error: unknown }>;
    createSignedUrl(
      path: string,
      expiresIn: number,
    ): Promise<{ data: { signedUrl: string } | null }>;
  };
}

async function signedIfPresent(storage: StorageApi, path: string): Promise<string | null> {
  const slash = path.lastIndexOf('/');
  const dir = slash === -1 ? '' : path.slice(0, slash);
  const file = slash === -1 ? path : path.slice(slash + 1);
  try {
    const { data: found, error } = await storage
      .from('pdf-documents')
      .list(dir, { search: file, limit: 100 });
    // Fail CLOSED on a list error: treat it as "unknown", not "present". Serving
    // a dead URL is worse than re-rendering a PDF we already had.
    if (error || !found?.some((f) => f.name === file)) return null;
  } catch {
    return null;
  }
  const { data: signed } = await storage.from('pdf-documents').createSignedUrl(path, 60 * 60 * 24 * 7);
  return signed?.signedUrl ?? null;
}

Deno.serve(withApiLogging('finance-invoice-pdf', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // Body is parsed BEFORE auth so we can tell an internal receipt call apart from a
  // user-driven render (the two authenticate differently — see below).
  let kind: 'invoice' | 'credit_note' | 'delivery_note' | 'payment_receipt' = 'invoice';
  let docId = '';
  let regenerate = false;
  let en16931 = false;
  try {
    const body = await req.json();
    regenerate = !!body.regenerate;
    en16931 = body.format === 'en16931';
    if (body.credit_note_id) { kind = 'credit_note'; docId = body.credit_note_id; }
    else if (body.delivery_note_id) { kind = 'delivery_note'; docId = body.delivery_note_id; }
    else if (body.payment_id) { kind = 'payment_receipt'; docId = body.payment_id; }
    else if (body.invoice_id) { kind = 'invoice'; docId = body.invoice_id; }
    else return json({ error: 'invoice_id, credit_note_id, delivery_note_id or payment_id is required' }, 400);
  } catch {
    return json({ error: 'invalid body' }, 400);
  }

  // Internal callers carry no user, and the document id alone decides the workspace: a payment
  // receipt for the Stripe webhook (service key or cron secret), or a document for
  // finance-pay-invoice / public-document after they resolved the customer's token (service key).
  const internal = (kind === 'payment_receipt' && isCronAuthorized(req))
    || (kind !== 'payment_receipt' && isServiceRoleRequest(req));
  let authUserId: string | null = null;
  if (!internal) {
    const auth = await authenticate(req, { requireUser: true });
    if (!auth.success) return json({ error: auth.error ?? 'Unauthorized' }, 401);
    authUserId = auth.userId;
  } else {
    // authenticate() normally does this; internal calls must bootstrap secrets themselves.
    await bootstrapForFunction();
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const TABLE = kind === 'credit_note' ? 'credit_notes' : kind === 'delivery_note' ? 'delivery_notes' : kind === 'payment_receipt' ? 'payments' : 'invoices';
  const OUT = kind === 'credit_note' ? 'credit-note-output' : kind === 'delivery_note' ? 'delivery-note-output' : kind === 'payment_receipt' ? 'payment-receipt-output' : 'invoice-output';
  const PREFIX = kind === 'credit_note' ? 'cn' : kind === 'delivery_note' ? 'dn' : kind === 'payment_receipt' ? 'pr' : 'inv';

  const { data: row } = await supabase.from(TABLE).select('*').eq('id', docId).maybeSingle();
  if (!row) return json({ error: `${kind} not found` }, 404);
  // Tenancy: a finance user may only render documents in a workspace they belong to.
  // (Internal receipt calls have no user; their trust comes from the service secret.)
  if (!internal && !(await userHasWorkspaceCapability(supabase, authUserId, row.workspace_id,
    kind === 'delivery_note' ? ['finance.manage', 'sales.portal', 'warehouse.manage'] : ['finance.manage', 'sales.portal']))) {
    return json({ error: 'Not authorized for this document' }, 403);
  }

  if (en16931) {
    if (kind !== 'invoice' && kind !== 'credit_note') {
      return json({ error: 'format en16931 covers invoices and credit notes' }, 400);
    }
    let result;
    try {
      const input = kind === 'invoice'
        ? await buildInvoiceInputFromDb(supabase, docId)
        : await buildCreditNoteInputFromDb(supabase, docId);
      result = serialiseEn16931Ubl(input);
    } catch (e) {
      return json({ error: `Could not build the document: ${e instanceof Error ? e.message : String(e)}` }, 422);
    }
    if (!result.ok) return json({ error: `This document cannot be expressed as EN 16931: ${result.refusals.join('; ')}`, refusals: result.refusals }, 422);
    return json({ format: 'en16931', file_name: result.fileName, xml: result.xml, warnings: result.warnings });
  }

  // Both cache branches below verify the object is REALLY there before claiming a
  // hit; a missing file falls through and rebuilds rather than returning a dead URL.
  if (!regenerate && row.pdf_storage_path && row.pdf_generation_status === 'completed') {
    const url = await signedIfPresent(supabase.storage, row.pdf_storage_path);
    if (url) return json({ ok: true, pdf_url: url, pdf_storage_path: row.pdf_storage_path, cached: true });
  }

  // A payment receipt (απόδειξη είσπραξης) is a proof-of-payment the customer already
  // holds. Once one has been issued (receipt_number assigned + PDF stored), never silently
  // re-render it for a DIFFERENT amount — that would hand the customer a second receipt whose
  // figure no longer matches the one they have. Applying credit no longer mutates payment
  // amounts (it allocates), so this is defense-in-depth: serve the issued copy unchanged.
  if (kind === 'payment_receipt' && (row as any).receipt_number && row.pdf_storage_path) {
    const url = await signedIfPresent(supabase.storage, row.pdf_storage_path);
    if (url) return json({ ok: true, pdf_url: url, pdf_storage_path: row.pdf_storage_path, cached: true });
    console.warn(
      `[finance-invoice-pdf] receipt ${(row as any).receipt_number} (payment ${docId}) had a stored ` +
      `path but no file — restoring it under the same number and amount.`,
    );
  }

  try {
    await supabase.from(TABLE).update({ pdf_generation_status: 'generating' }).eq('id', docId);

    // ── Payment receipt (απόδειξη είσπραξης) — its own clean acknowledgment layout,
    //    not a VAT invoice. Settles inbound money against one or more invoices. ──
    if (kind === 'payment_receipt') {
      const receiptNumber = (row as any).receipt_number || `PR-${String(docId).slice(0, 8).toUpperCase()}`;
      const [{ data: fsP }, { data: allocs }, { data: orderP }, { data: hrP }] = await Promise.all([
        supabase.from('finance_settings').select('*').eq('workspace_id', row.workspace_id).maybeSingle(),
        supabase.from('payment_allocations')
          .select('amount, invoice:invoices(internal_number, display_number, fiscal_mark), supplier_bill:supplier_bills(supplier_bill_number), order:orders(order_number)')
          .eq('payment_id', docId),
        row.order_id
          ? supabase.from('orders').select('order_number, notes').eq('id', row.order_id).maybeSingle()
          : Promise.resolve({ data: null } as any),
        supabase.from('hr_settings').select('timezone').eq('workspace_id', row.workspace_id).maybeSingle(),
      ]);
      let custP: any = null;
      if (row.counterparty_company_id) {
        const { data } = await supabase.from('crm_companies').select('*').eq('id', row.counterparty_company_id).maybeSingle();
        custP = data;
      } else if (row.counterparty_contact_id) {
        const { data } = await supabase.from('crm_contacts').select('*').eq('id', row.counterparty_contact_id).maybeSingle();
        custP = data;
      }
      let logoP: Uint8Array | null = null;
      if (fsP?.business_logo_path) {
        try {
          const { data: lf } = await supabase.storage.from('generation-images').download(fsP.business_logo_path);
          if (lf) logoP = new Uint8Array(await lf.arrayBuffer());
        } catch { /* logo optional */ }
      }
      // Bank the money moved through (shown as "method: bank" on the receipt).
      let bankAccountName: string | null = null;
      if (row.bank_account_id) {
        const { data: ba } = await supabase.from('finance_bank_accounts').select('name').eq('id', row.bank_account_id).maybeSingle();
        bankAccountName = (ba as any)?.name ?? null;
      }
      // New balance = the party's AR position after this payment. Positive = still owes;
      // negative = in credit. Delegated to get_customer_open_balance so there is exactly ONE
      // definition of a customer balance in the platform.
      let newBalance: number | null = null;
      if (row.direction === 'in' && (row.counterparty_company_id || row.counterparty_contact_id)) {
        try {
          const { data: bal } = await supabase.rpc('get_customer_open_balance', {
            p_workspace_id: row.workspace_id,
            p_company_id: row.counterparty_company_id ?? null,
            p_contact_id: row.counterparty_company_id ? null : (row.counterparty_contact_id ?? null),
          });
          if (bal && typeof (bal as any).net_balance === 'number') newBalance = (bal as any).net_balance;
        } catch { /* balance optional */ }
      }
      const langP: Lang = fsP?.default_doc_language === 'el' ? 'el' : 'en';
      // Same palette as the workspace's invoices, so the receipt is on-brand. The receipt is
      // always drawn in the "commercial" (delivery-note) visual language regardless of the
      // chosen invoice template — colors are the only thing the template contributes.
      const colorsP = toPdfColors(resolveColorsHex(fsP?.invoice_template_id, fsP?.invoice_template_colors));
      const bytes = await buildPaymentReceiptPdf({
        payment: row, allocations: allocs ?? [], fs: fsP, customer: custP, lang: langP, logo: logoP,
        receiptNumber, bankAccountName, newBalance, colors: colorsP,
        orderNumber: orderP?.order_number ?? null, orderNotes: orderP?.notes ?? null, tz: hrP?.timezone ?? null,
      });
      const pPath = `${OUT}/${docId}/${PREFIX}-${docId}.pdf`;
      const { error: upPErr } = await supabase.storage.from('pdf-documents').upload(pPath, bytes, { upsert: true, contentType: 'application/pdf' });
      if (upPErr) throw upPErr;
      await supabase.from(TABLE).update({
        receipt_number: receiptNumber, pdf_storage_path: pPath, pdf_generation_status: 'completed', pdf_generated_at: new Date().toISOString(),
      }).eq('id', docId);
      const { data: signedP } = await supabase.storage.from('pdf-documents').createSignedUrl(pPath, 60 * 60 * 24 * 7);
      return json({ ok: true, pdf_url: signedP?.signedUrl, pdf_storage_path: pPath, receipt_number: receiptNumber });
    }

    // Normalize each document kind into the shape buildPdf expects.
    let inv: any = row;
    let items: any[] = [];
    /**
     * Document-level charges (myDATA `taxesTotals`), when the document declares its taxes that
     * way. Each is PRINTED under its own name: a figure that is stored and transmitted is
     * printed (CLAUDE.md rule 1c), and here the label is the part the header totals cannot
     * carry — four ΑΗΗΕ recycling classes collapse into one "Fees" number without it.
     */
    let documentTaxes: any[] = [];
    if (kind === 'invoice') {
      const [{ data }, { data: dt, error: dtErr }] = await Promise.all([
        supabase.from('invoice_items').select('*').eq('invoice_id', docId).order('added_at'),
        supabase.from('invoice_taxes')
          .select('tax_type, tax_category, tax_amount, reduces_payable, label')
          .eq('invoice_id', docId).order('sort_order'),
      ]);
      // A FAILED read is not "no charges". Falling through prints a document missing every levy
      // we filed with AADE, and nothing about it looks wrong — the same reasoning that makes
      // `assertFiscalLines` refuse rather than transmit an empty document.
      if (dtErr) throw new Error(`could not read document-level taxes for invoice ${docId}: ${dtErr.message}`);
      items = data ?? [];
      documentTaxes = dt ?? [];
      await attachVariantLabels(supabase, items);
    } else if (kind === 'credit_note') {
      const [{ data: cnItems, error: cnItemsErr }, { data: srcInv, error: srcInvErr }, { data: cnTaxes, error: cnTaxErr }] = await Promise.all([
        supabase.from('credit_note_items').select('*').eq('credit_note_id', docId).order('created_at'),
        row.invoice_id ? supabase.from('invoices').select('customer_company_id, customer_contact_id, vat_rate, counterparty_snapshot, doc_language').eq('id', row.invoice_id).maybeSingle() : Promise.resolve({ data: null, error: null } as any),
        supabase.from('credit_note_taxes')
          .select('tax_type, tax_category, tax_amount, reduces_payable, label')
          .eq('credit_note_id', docId).order('sort_order'),
      ]);
      if (cnItemsErr || srcInvErr) throw new Error(`could not read credit note ${docId}: ${(cnItemsErr ?? srcInvErr).message}`);
      if (cnTaxErr) throw new Error(`could not read document-level taxes for credit note ${docId}: ${cnTaxErr.message}`);
      items = cnItems ?? [];
      documentTaxes = cnTaxes ?? [];
      inv = {
        ...row, internal_number: row.credit_note_number, vat_rate: srcInv?.vat_rate ?? 24,
        customer_company_id: srcInv?.customer_company_id ?? null, customer_contact_id: srcInv?.customer_contact_id ?? null,
        counterparty_snapshot: srcInv?.counterparty_snapshot ?? null, doc_language: srcInv?.doc_language ?? null,
        related_document: row.correlated_mark ?? null, notes: row.reason ?? null,
      };
    } else {
      const { data, error } = await supabase.from('delivery_note_items').select('*').eq('delivery_note_id', docId).order('created_at');
      if (error) throw new Error(`could not read the delivery note lines: ${error.message}`);
      items = (data ?? []).map((it: any) => ({ ...it, unit_price: 0, net_value: 0, line_total: 0, vat_category: 8 }));
      inv = {
        ...row, internal_number: row.delivery_note_number,
        // The PRINTED document must say what the TRANSMITTED one says (rule 1c). Hardcoding
        // 9.3 printed every goods-receipt note as a Δελτίο Αποστολής while it was transmitted
        // as a 10.x ΔΠΠ. Same derivation as `buildDeliveryNoteInputFromDb`.
        document_type: row.mydata_document_type ?? (row.kind === 'receipt' ? '10.2' : '9.3'),
        total: 0, currency: 'EUR',
        has_shipping: true, vat_rate: 0,
        // A movement document prices nothing: printed as quantities only, never as zero money.
        _movement_only: true,
      };
    }

    const { data: fs, error: fsErr } = await supabase.from('finance_settings').select('*').eq('workspace_id', inv.workspace_id).maybeSingle();
    if (fsErr) throw new Error(`could not read the business details: ${fsErr.message}`);

    // Bank details printed on the invoice come SOLELY from the treasury accounts flagged
    // "Show on invoice" (Settings → Bank accounts) — the single source of truth. The old
    // Business Identity list + legacy bank_* columns were retired. Always override so the
    // legacy finance_settings.bank_accounts jsonb is never printed.
    const payPolicy = await invoicePaymentPolicy(supabase, inv.id).catch(() => null);
    if (fs && payPolicy?.bankTransfer === false) {
      (fs as any).bank_accounts = [];
    } else if (fs) {
      const { data: treasuryAccts, error: acctErr } = await supabase
        .from('finance_bank_accounts')
        .select('name, kind, iban, account_ref')
        .eq('workspace_id', inv.workspace_id)
        .eq('is_active', true)
        .eq('show_on_invoice', true)
        .order('sort_order', { ascending: true });
      if (acctErr) throw new Error(`could not read the bank accounts: ${acctErr.message}`);
      (fs as any).bank_accounts = (treasuryAccts ?? []).map((a: any) =>
        a.kind === 'bank'
          ? { type: 'bank', bank_name: a.name, iban: a.iban ?? '', beneficiary: (fs as any).business_name ?? '' }
          : { type: 'other', label: a.name, notes: a.account_ref ?? a.iban ?? '' },
      );

      const tag = await invoiceRevtag(supabase, inv.workspace_id);
      if (tag) {
        (fs as any).bank_accounts.push({ type: 'other', label: 'Revolut', notes: `@${tag} — instant in-app payment` });
      }
    }

    let customer: any = null;
    if (inv.customer_company_id) {
      const { data, error } = await supabase.from('crm_companies').select('*').eq('id', inv.customer_company_id).maybeSingle();
      if (error) throw new Error(`could not read the customer: ${error.message}`);
      customer = data;
    } else if (inv.customer_contact_id) {
      const { data, error } = await supabase.from('crm_contacts').select('*').eq('id', inv.customer_contact_id).maybeSingle();
      if (error) throw new Error(`could not read the customer: ${error.message}`);
      customer = data;
    }

    // SELF-BILLING (αυτοτιμολόγηση): the supplier is the ISSUER of this document, so their
    // identity heads the page and ours moves to the bill-to block.
    let selfBillSupplier: any = null;
    if (inv.self_billed_supplier_company_id) {
      const { data, error } = await supabase.from('crm_companies').select('*')
        .eq('id', inv.self_billed_supplier_company_id).maybeSingle();
      if (error) throw new Error(`could not read the supplier: ${error.message}`);
      selfBillSupplier = data;
    }
    // The sub-unit the goods go to. It also carries the myDATA branch number on the
    // transmitted envelope, so a document re-addressed for AADE must print that address
    // rather than the party's head office.
    let addressUnit: any = null;
    if (inv.customer_address_unit_id) {
      const { data, error } = await supabase.from('crm_address_units').select('*')
        .eq('id', inv.customer_address_unit_id).maybeSingle();
      if (error) throw new Error(`could not read the delivery address: ${error.message}`);
      addressUnit = data;
    }

    // AADE authentication code — issued alongside the MARK and stored on the submission row.
    // It belongs on the printed document: it is what verifies the document off-line.
    let authCode: string | null = null;
    // Novus prints "Transmission Failure_1" on a document issued while it was unreachable, and
    // "_2" on one it queued because AADE was.
    let transmissionFailure: 1 | 2 | null = inv.fiscal_status === 'offline' ? 2 : null;
    if (!transmissionFailure && inv.fiscal_mark) {
      const { data: tf } = await supabase.from('fiscal_submissions')
        .select('sent_transmission_failure')
        .eq('document_table', kind === 'credit_note' ? 'credit_notes' : kind === 'delivery_note' ? 'delivery_notes' : 'invoices')
        .eq('document_id', docId)
        .eq('status', 'accepted')
        .order('created_at', { ascending: false })
        .limit(1).maybeSingle();
      if ((tf as any)?.sent_transmission_failure === 1) transmissionFailure = 1;
    }
    let transmittedBy: string | null = null;
    let providerAttribution: string | null = null;
    let posPayments: any[] = [];
    if (inv.fiscal_mark && kind !== 'delivery_note') {
      // Keyed on the document ITSELF, not on the correlated source invoice. Keying on
      // `invoice_id` meant a credit note and the invoice it corrects shared one lookup: after
      // issuing invoice I and credit notes C1 and C2 against it, this returned the newest
      // submission for I — so I could print C2's authentication code beside I's own MARK.
      const { data } = await supabase.from('fiscal_submissions')
        .select('authentication_code, created_at')
        .eq('document_table', kind === 'credit_note' ? 'credit_notes' : 'invoices')
        .eq('document_id', docId)
        .not('authentication_code', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1).maybeSingle();
      authCode = (data as any)?.authentication_code ?? null;
    }

    // WHICH CONNECTOR CARRIED IT — resolved independently of the authentication code.
    // Chaining this onto the auth-code lookup made the attribution vanish in two real cases: a
    // DELIVERY NOTE (excluded from that lookup, yet it carries a MARK and prints one) and any
    // document whose accepted submission stored no authentication code — the POS completion row
    // stores none at all. A mandatory field that disappears whenever a neighbouring one is null
    // is not a field, it is a coincidence.
    if (inv.fiscal_mark) {
      transmittedBy = inv.fiscal_connector_slug ?? null;
      if (!transmittedBy) {
        const { data } = await supabase.from('fiscal_submissions')
          .select('connector_slug, created_at')
          .eq('document_table', kind === 'credit_note' ? 'credit_notes' : kind === 'delivery_note' ? 'delivery_notes' : 'invoices')
          .eq('document_id', docId)
          .not('connector_slug', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1).maybeSingle();
        transmittedBy = (data as any)?.connector_slug ?? null;
      }
    }

    // WHO TRANSMITTED IT, named on the paper.
    if (transmittedBy) {
      const { data } = await supabase.from('fiscal_connectors')
        .select('legal_display_name, legal_website')
        .eq('slug', transmittedBy).maybeSingle();
      if ((data as any)?.legal_display_name) {
        providerAttribution = [(data as any).legal_display_name, (data as any).legal_website]
          .filter(Boolean).join(' | ');
      }
    }

    // The workspace's own clock — see `fiscalTz` in the renderer for why the document is dated
    // by it and not by the server.
    const { data: hrTz } = await supabase.from('hr_settings')
      .select('timezone').eq('workspace_id', inv.workspace_id).maybeSingle();
    const workspaceTz: string | null = (hrTz as any)?.timezone ?? null;

    // THE PAYMENT THAT UNLOCKED THE DOCUMENT.
    // Same rules: when a payment was completed against a provider signature, the document must
    // carry the Unique Payment Identity — the transaction id — together with the signature that
    // was used to complete it, FOR EACH AMOUNT PAYABLE SEPARATELY. Hence every completed
    // signature, not just the newest: a receipt settled in two card taps has two of them.
    if (kind !== 'delivery_note' && kind !== 'credit_note') {
      const { data } = await supabase.from('pos_signatures')
        .select('transaction_id, signature_token, payment_amount, tip_amount, final_payment_type, payment_type, terminal_id, completed_at')
        .eq('invoice_id', docId)
        .eq('status', 'completed')
        .order('completed_at', { ascending: true });
      posPayments = (data as any[]) ?? [];
    }

    let branch: any = null;
    if (Number(inv.branch_code ?? 0) > 0) {
      const { data } = await supabase.from('finance_branches').select('*').eq('workspace_id', inv.workspace_id).eq('branch_code', inv.branch_code).maybeSingle();
      branch = data;
    }

    // Linked order — surface its number on the document and carry the customer's
    // order note (entered when the order was placed) onto the printed notes.
    if (inv.order_id) {
      const { data: ord } = await supabase.from('orders').select('order_number, notes').eq('id', inv.order_id).maybeSingle();
      if (ord?.order_number) inv.order_number = ord.order_number;
      if (ord?.notes) inv.order_notes = ord.notes;
    }

    // The delivery notes this invoice bills are transmitted as multipleConnectedMarks, so the
    // paper names them too.
    if (kind === 'invoice') {
      const { data: dns } = await supabase.from('delivery_notes')
        .select('delivery_note_number, fiscal_mark, issued_at')
        .eq('invoice_id', docId).eq('kind', 'dispatch').eq('status', 'invoiced')
        .order('issued_at', { ascending: true });
      const listed = ((dns as any[]) ?? [])
        .map((d) => [d.delivery_note_number, d.fiscal_mark ? `MARK ${d.fiscal_mark}` : null].filter(Boolean).join(' '))
        .filter(Boolean);
      if (listed.length) inv.related_document = [inv.related_document, ...listed].filter(Boolean).join(', ');
    }

    // Custom fields the workspace chose to print, projected by the server allowlist (#290).
    const cfLang = inv.doc_language === 'el' ? 'el' : 'en';
    inv._custom_fields = kind === 'invoice'
      ? await customFieldsForSurface(supabase, 'invoice', inv.id, 'invoice_pdf', cfLang)
      : kind === 'delivery_note' && inv.order_id
        ? await customFieldsForSurface(supabase, 'order', inv.order_id, 'delivery_note', cfLang)
        : [];

    // Business logo (generation-images/business-logos/…) — embedded in the header.
    // Not on a self-billed document: the header is the SUPPLIER's identity, and our mark on it
    // would say we issued it.
    let logo: Uint8Array | null = null;
    if (fs?.business_logo_path && !inv.self_billed_supplier_company_id) {
      try {
        const { data: lf } = await supabase.storage.from('generation-images').download(fs.business_logo_path);
        if (lf) logo = new Uint8Array(await lf.arrayBuffer());
      } catch { /* logo optional */ }
    }

    // Carry-forward: what this customer already owed us BEFORE this document, so the invoice
    // shows their true position and not just this one line. Excludes the current invoice and
    // counts only inbound payments (an expense we paid them is AP, not AR). Opt-out per
    // workspace via finance_settings.invoice_show_previous_balance.
    let priorBalance: number | null = null;
    if (fs?.invoice_show_previous_balance !== false && (inv.customer_company_id || inv.customer_contact_id)) {
      try {
        const { data: pb } = await supabase.rpc('get_customer_prior_balance', {
          p_workspace_id: inv.workspace_id,
          p_company_id: inv.customer_company_id ?? null,
          p_contact_id: inv.customer_company_id ? null : (inv.customer_contact_id ?? null),
          p_exclude_invoice_id: inv.id,
          p_as_of: inv.issued_at ?? null,
        });
        const v = (pb as any)?.prior_balance;
        if (typeof v === 'number' && Math.abs(v) >= 0.01) priorBalance = v;
      } catch { /* carry-forward is informational — never block the document */ }
    }

    // English is the default; Greek only when explicitly chosen (until translations launch).
    const lang: Lang = inv.doc_language === 'el' ? 'el' : 'en';
    // Template: per-invoice snapshot wins, else workspace setting, else 'classic'.
    const templateId = inv.template_id || fs?.invoice_template_id || 'classic';
    const spec = getSpec(templateId);
    const colors = toPdfColors(resolveColorsHex(templateId, inv.template_colors ?? fs?.invoice_template_colors));

    // Pay / view-online link (invoices only, when enabled + still payable). Mint a token if
    // the invoice has none / an expired one — mint_invoice_pay_token persists it on the row.
    let payUrl: string | null = null;
    if (kind === 'invoice' && fs?.invoice_show_pay_link !== false
        && inv.status !== 'void' && inv.status !== 'credit_noted'
        && Number(inv.amount_due ?? inv.total ?? 0) > 0.005) {
      try {
        let token = inv.pay_token as string | null;
        const exp = inv.pay_token_expires_at ? new Date(inv.pay_token_expires_at) : null;
        if (!token || (exp && exp.getTime() < Date.now())) {
          const { data: tk } = await supabase.rpc('mint_invoice_pay_token', { p_invoice_id: inv.id, p_ttl_days: 90 });
          if (tk) token = tk as string;
        }
        if (token) {
          const base = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
          payUrl = `${base}/pay/${token}`;
        }
      } catch { /* pay link is best-effort — never block the PDF */ }
    }

    // Viva RF bank-transfer code, printed next to the IBANs so a customer holding only the
    // PDF (no pay link) can still pay by bank transfer. Never-expiring, minted once per
    // invoice+amount and reused. Best-effort: returns null (and prints nothing) unless the
    // workspace has Viva bank_reference enabled for a EUR document that is still payable.
    let rfCode: string | null = null;
    if (kind === 'invoice' && inv.status !== 'void' && inv.status !== 'credit_noted'
        && Number(inv.amount_due ?? inv.total ?? 0) > 0.005) {
      try {
        const rf = await ensureInvoiceRf(supabase, inv.id);
        rfCode = rf?.rfCode ?? null;
      } catch { /* RF is best-effort — never block the PDF */ }
    }

    const pdfBytes = await buildPdf({ inv, items, documentTaxes, fs, customer, selfBillSupplier, addressUnit, authCode, transmissionFailure, providerAttribution, posPayments, tz: workspaceTz, branch, lang, logo, spec, colors, priorBalance, payUrl, rfCode });

    const path = `${OUT}/${docId}/${PREFIX}-${docId}.pdf`;
    const { error: upErr } = await supabase.storage.from('pdf-documents').upload(path, pdfBytes, { upsert: true, contentType: 'application/pdf' });
    if (upErr) throw upErr;

    await supabase.from(TABLE).update({
      pdf_storage_path: path, pdf_generation_status: 'completed', pdf_generated_at: new Date().toISOString(),
    }).eq('id', docId);

    const { data: signed } = await supabase.storage.from('pdf-documents').createSignedUrl(path, 60 * 60 * 24 * 7);
    return json({ ok: true, pdf_url: signed?.signedUrl, pdf_storage_path: path });
  } catch (err: any) {
    await supabase.from(TABLE).update({ pdf_generation_status: 'failed' }).eq('id', docId);
    return json({ ok: false, error: err?.message ?? 'pdf generation failed' }, 500);
  }
}));

async function buildPdf(d: { inv: any; items: any[]; documentTaxes?: any[]; fs: any; customer: any; selfBillSupplier?: any; addressUnit?: any; authCode?: string | null; transmissionFailure?: 1 | 2 | null; providerAttribution?: string | null; posPayments?: any[]; tz?: string | null; branch: any; lang: Lang; logo?: Uint8Array | null; spec: TemplateSpec; colors: InvoicePdfColors; priorBalance?: number | null; payUrl?: string | null; rfCode?: string | null }): Promise<Uint8Array> {
  const { inv, items, fs, customer, selfBillSupplier, addressUnit, authCode, transmissionFailure, providerAttribution, posPayments, tz, branch, lang, logo, spec, colors, priorBalance, payUrl, rfCode } = d;
  const L = LABELS[lang];
  const isCommercial = spec.headerStyle === 'commercial';
  const movementOnly = !!inv._movement_only;
  // An invoice prints the provider's registered copy (Α.1128/2025); a movement prints AADE's QR or none.
  const fiscalQr = printedQrUrl(inv, movementOnly || inv.is_delivery_note === true);

  /**
   * The movement purpose as the customer's copy must state it — ONE builder for both layouts.
   * Two things were wrong: the commercial layout printed no purpose at all (only the
   * non-commercial block did), and neither printed the free text behind code 19, so a document
   * transmitted to AADE as "19 — Loan for use to subcontractor" read "Other transfers" on paper.
   * The printed document states what the transmitted one states, whichever template was picked.
   */
  const movePurposeLine = (): string => {
    // A ΔΠΠ states its reason as receivingNotePurpose, not movePurpose. It is stored and
    // transmitted, so it is PRINTED (rule 1c) — otherwise the paper says nothing about why
    // the goods were received while the envelope filed to AADE does.
    if (inv.receiving_note_purpose != null) {
      const label = `${inv.receiving_note_purpose} — ${receivingNotePurposeLabel(inv.receiving_note_purpose, lang)}`;
      const other = Number(inv.receiving_note_purpose) === MYDATA_RECEIVING_NOTE_PURPOSE_OTHER
        ? String(inv.other_receiving_note_purpose_title ?? '').trim()
        : '';
      return `${L.purpose}: ${other ? `${label} — ${other}` : label}`;
    }
    if (!inv.move_purpose) return '';
    const label = `${inv.move_purpose} — ${movePurposeLabel(inv.move_purpose, lang)}`;
    const other = Number(inv.move_purpose) === MYDATA_MOVE_PURPOSE_OTHER
      ? String(inv.other_move_purpose_title ?? '').trim()
      : '';
    return `${L.purpose}: ${other ? `${label} — ${other}` : label}`;
  };
  // Effective notes: the invoice's own notes, else the workspace default footer
  // (finance_settings.default_invoice_notes) — so documents created outside the
  // New Invoice dialog (POS, order→invoice, storefront) still print the footer.
  const effNotes = inv.print_terms !== false ? (inv.notes || fs?.default_invoice_notes || '') : '';
  const currency = inv.currency ?? 'EUR';
  const money = (n: any) => fmtMoney(n, currency, lang);
  // Template colors shadow the monochrome defaults so the rest of the layout code is unchanged.
  const INK = colors.text, MUTED = colors.muted, LINE = colors.line, HEADBG = colors.tableHeaderBg;
  const WHITE = rgb(1, 1, 1);

  const pdf = await PDFDocument.create();
  const { regular: font, bold } = await embedOpenSans(pdf);

  let page = pdf.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  const right = A4.w - M;

  const text = (s: any, x: number, yy: number, size: number, f: PDFFont = font, color = INK) =>
    page.drawText(String(s ?? ''), { x, y: yy, size, font: f, color });
  const textR = (s: any, xRight: number, yy: number, size: number, f: PDFFont = font, color = INK) => {
    const str = String(s ?? '');
    page.drawText(str, { x: xRight - f.widthOfTextAtSize(str, size), y: yy, size, font: f, color });
  };
  const wrap = (s: string, f: PDFFont, size: number, maxW: number): string[] => {
    const lines: string[] = [];
    // Honor explicit line breaks the user typed, THEN width-wrap each paragraph.
    for (const para of String(s ?? '').split(/\r?\n/)) {
      if (para.trim() === '') { lines.push(''); continue; }
      const words = para.split(/[ \t]+/).filter(Boolean); let cur = '';
      for (const w of words) {
        const t = cur ? cur + ' ' + w : w;
        if (f.widthOfTextAtSize(t, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
      }
      if (cur) lines.push(cur);
    }
    return lines.length ? lines : [''];
  };

  // ── Header (template-aware) ──
  // Bilingual issuer: on an English document prefer the *_en identity fields (name / address /
  // city / tax office / activity), falling back to the base (Greek) value when a translation
  // is missing. VAT, ΓΕΜΗ, phone, email, website, postal code are language-neutral.
  const en = lang === 'en';
  const bizName = (en ? (fs?.business_name_en || fs?.business_name) : fs?.business_name) || '';
  const bizAddress = en ? (fs?.business_address_en || fs?.business_address) : fs?.business_address;
  const bizCity = en ? (fs?.business_city_en || fs?.business_city) : fs?.business_city;
  const bizTaxOffice = en ? (fs?.business_tax_office_en || fs?.business_tax_office) : fs?.business_tax_office;
  const bizProfession = en ? (fs?.business_profession_en || fs?.business_profession) : fs?.business_profession;
  // SELF-BILLING (αυτοτιμολόγηση): the document is legally the SUPPLIER's invoice — their ΑΦΜ is
  // what the envelope transmits as `issuer` — so they head the page and our identity moves to the
  // bill-to block below. With the supplier row missing we say so rather than printing ourselves:
  // a document naming the wrong issuer is a valid-looking PDF that nothing downstream can catch.
  const selfBilledId = inv.self_billed_supplier_company_id ?? null;
  const selfBillRaw = selfBilledId && selfBillSupplier
    ? resolvePrintedCounterparty(null, selfBillSupplier)
    : null;
  const selfBillParty = selfBillRaw
    ? { ...selfBillRaw, vatNumber: normalizeVat(selfBillRaw.vatNumber) }
    : null;
  const issuerName = selfBilledId ? (selfBillParty?.name || '—') : bizName;
  const title = docTitle(inv.document_type, L, inv.status);
  const isPreInvoice = title === L.preInvoice;
  const ownerLines = [
    [bizAddress, fs?.business_street_number].filter(Boolean).join(' '),
    [fs?.business_postal_code, bizCity].filter(Boolean).join(' '),
    fs?.business_vat ? `${L.vatNo}: ${fs.business_vat}` : '',
    bizTaxOffice ? `${L.taxOffice}: ${bizTaxOffice}` : '',
    // ONE activity line. `business_profession` is the ΑΑΔΕ "Δραστηριότητα" and wins; the coarse
    // `main_activity` picklist stands in only for a workspace that never filled the free-text
    // field. Printing both gave the document two lines labelled "Activity", which reads as an
    // error rather than as extra detail.
    bizProfession || fs?.main_activity ? `${L.profession}: ${bizProfession || fs?.main_activity}` : '',
    [fs?.business_phone ? `${L.phone} ${fs.business_phone}` : '', fs?.business_email || ''].filter(Boolean).join('  ·  '),
    fs?.business_website ? `${L.website}: ${fs.business_website}` : '',
    fs?.business_gemi ? `${L.registry}: ${fs.business_gemi}` : '',
    // EMPA/AMP packaging-producer number. N. 4819/2021 art. 11(7) requires it on every sales
    // document of N. 4308/2014 arts. 8-14 -- invoice, retail receipt, credit note, delivery note
    // -- and YA 181504/2016 art. 9(e) repeats it for "all fiscal documents". It sits in the
    // ISSUER IDENTITY block rather than a template footer so one edit reaches every PDF path
    // (CLAUDE.md 1c: the printed document must say what the transmitted one says).
    fs?.business_amp ? `${L.empa}: ${fs.business_amp}` : '',
    branch ? `${L.establishment} #${branch.branch_code}: ${[branch.name, branch.address, branch.street_number, branch.postal_code, branch.city].filter(Boolean).join(' ')}` : '',
  ].filter(Boolean) as string[];
  const issuerLines = selfBilledId
    ? (selfBillParty ? partyAddressLines(selfBillParty, L) : [L.selfBilledSupplierUnavailable])
    : ownerLines;
  const locale = lang === 'el' ? 'el-GR' : 'en-GB';
  const issuedAt = inv.issued_at ? new Date(inv.issued_at) : null;
  // THE PRINTED DATE AND TIME ARE THE ISSUER'S, NOT THE SERVER'S.
  // Edge functions run in UTC, so `toLocaleDateString()` with no timezone renders the UTC day —
  // and a Greek business issuing at 00:30 Athens time would print YESTERDAY on a fiscal document
  // that AADE numbered under today. That is the CLAUDE.md §1b defect landing on the paper the
  // customer keeps.
  const fiscalTz = tz || 'Europe/Athens';
  const fmtIssueDate = (d: Date) => d.toLocaleDateString(locale, { timeZone: fiscalTz });
  const fmtIssueTime = (d: Date) => d.toLocaleTimeString(locale, {
    timeZone: fiscalTz, hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const paymentMethodLabel = mydataPaymentLabel(inv.payment_method_code, lang);
  const metaRows: [string, string][] = [
    // The myDATA document-type code (1.1, 2.1, 11.2 …) is what an auditor matches against the
    // transmitted envelope; the title alone does not identify it.
    inv.document_type ? [L.docType, String(inv.document_type)] : ['', ''],
    [L.number, String(inv.display_number ?? inv.internal_number ?? inv.legal_number ?? '')],
    inv.series ? [L.series, String(inv.series)] : ['', ''],
    selfBilledId ? [L.selfBilled, `${L.selfBilledBy} ${bizName || '—'}`] : ['', ''],
    [L.date, issuedAt ? fmtIssueDate(issuedAt) : ''],
    // Issue TIME orders two documents numbered on the same day. Stored all along, never printed.
    issuedAt ? [L.time, fmtIssueTime(issuedAt)] : ['', ''],
    inv.order_number ? [L.order, String(inv.order_number)] : ['', ''],
    inv.due_at ? [L.due, new Date(inv.due_at).toLocaleDateString(locale, { timeZone: 'UTC' })] : ['', ''],
    paymentMethodLabel ? [L.paymentMethod, paymentMethodLabel] : ['', ''],
    inv.related_document ? [L.correlated, String(inv.related_document)] : ['', ''],
  ].filter((r) => r[0]) as [string, string][];

  // Pre-embed the logo once so any layout branch can place it.
  let logoImg: any = null, logoW = 0, logoH = 0;
  if (logo && inv.logo_mode !== 'none') {
    try {
      logoImg = await (async () => { try { return await pdf.embedPng(logo); } catch { return await pdf.embedJpg(logo); } })();
      const s = Math.min(120 / logoImg.width, 46 / logoImg.height);
      logoW = logoImg.width * s; logoH = logoImg.height * s;
    } catch { logoImg = null; }
  }

  // The meta column sizes itself to its longest value ("Domestic Payments Account" is wider than
  // the old fixed 95pt label gutter and printed over its own label), and the issuer block wraps
  // to the space that leaves instead of running under it.
  const metaValW = Math.max(0, ...metaRows.map(([, v]) => bold.widthOfTextAtSize(v, 9)));
  const metaLabelW = Math.max(0, ...metaRows.map(([k]) => font.widthOfTextAtSize(k, 8.5)));
  const metaLabelRight = right - Math.max(95, metaValW + 12);
  const issuerMaxW = Math.max(170, metaLabelRight - metaLabelW - M - 16);
  const drawIssuerBlock = (x: number, topY: number, withLogo = true): number => {
    let yc = topY;
    if (withLogo && logoImg) { page.drawImage(logoImg, { x, y: yc - logoH, width: logoW, height: logoH }); yc -= logoH + 8; }
    const nameLines = wrap(issuerName, bold, 15, issuerMaxW);
    for (const nl of nameLines) { text(nl, x, yc - 12, 15, bold, INK); yc -= 18; }
    yc -= 4;
    for (const l of issuerLines) {
      for (const wl of wrap(l, font, 8.5, issuerMaxW)) { text(wl, x, yc, 8.5, font, MUTED); yc -= 11; }
    }
    return yc;
  };
  const drawMeta = (topY: number): number => {
    let my = topY;
    for (const [k, v] of metaRows) { textR(k, metaLabelRight, my, 8.5, font, MUTED); textR(v, right, my, 9, bold); my -= 12; }
    return my;
  };

  // Sidebar (Modern): vertical accent wordmark in the left page margin. Drawn rotated 90°
  // so it reads bottom-to-top; glyphs sit within the [0, M] gutter, clear of the body (x ≥ M).
  if (spec.headerStyle === 'sidebar' && issuerName) {
    const wmSize = 15;
    const wmW = bold.widthOfTextAtSize(issuerName, wmSize);
    page.drawText(issuerName, {
      x: 24, y: Math.max(M, (A4.h - wmW) / 2), size: wmSize, font: bold,
      color: colors.accent, rotate: degrees(90),
    });
  }

  if (spec.headerStyle === 'commercial') {
    // Logo top-left, document title + QR top-right, issuer identity block (home badge) below.
    const topY = y;
    let leftBottom = topY;
    if (logoImg) { page.drawImage(logoImg, { x: M, y: topY - logoH, width: logoW, height: logoH }); leftBottom = topY - logoH; }
    textR(title, right, topY - 11, 12, bold, colors.accent);
    const docNumber = String(inv.display_number ?? inv.internal_number ?? inv.legal_number ?? '');
    let titleBottom = topY - 18;
    if (docNumber) { textR(`${L.number}: ${docNumber}`, right, topY - 25, 9, bold, INK); titleBottom = topY - 31; }
    let qrBottom = titleBottom;
    if (fiscalQr && inv.print_online_code !== false) {
      const qs = 68;
      drawQr(page, fiscalQr, right - qs, titleBottom - 4 - qs, qs);
      textR(L.verify, right, titleBottom - 4 - qs - 9, 6.5, font, MUTED);
      qrBottom = titleBottom - 4 - qs - 12;
    }
    const iy = logoImg ? Math.min(leftBottom - 16, topY - 20) : topY + 1;
    drawBadge(page, 'home', M + 9, iy - 9, 9, colors.accent);
    text(issuerName, M + 26, iy - 12, 15, bold, INK);
    let jy = iy - 26;
    for (const l of issuerLines) { text(l, M + 26, jy, 8.5, font, MUTED); jy -= 11; }
    y = Math.min(jy, qrBottom) - 6;
  } else if (spec.headerStyle === 'band') {
    const bandH = 70;
    page.drawRectangle({ x: 0, y: A4.h - bandH, width: A4.w, height: bandH, color: colors.headerBg });
    let nx = M;
    if (logoImg) { page.drawImage(logoImg, { x: M, y: A4.h - bandH + (bandH - logoH) / 2, width: logoW, height: logoH }); nx = M + logoW + 12; }
    text(issuerName, nx, A4.h - bandH / 2 - 5, 16, bold, colors.headerText);
    textR(title, right, A4.h - bandH / 2 - 6, 18, bold, colors.headerText);
    y = A4.h - bandH - 18;
    let iy = y; for (const l of issuerLines) { text(l, M, iy, 8.5, font, MUTED); iy -= 11; }
    const metaEnd = drawMeta(y);
    y = Math.min(iy, metaEnd) - 6;
  } else if (spec.headerStyle === 'minimal') {
    text(title, M, y - 30, 34, bold, INK);
    const metaEnd = drawMeta(y - 6);
    y = Math.min(y - 48, metaEnd) - 10;
    y = drawIssuerBlock(M, y, true) - 6;
  } else if (spec.titleStyle === 'left-xl') {
    text(title, M, y - 26, 30, bold, INK);
    const metaEnd = drawMeta(y - 6);
    const issEnd = drawIssuerBlock(M, y - 44, true);
    y = Math.min(issEnd, metaEnd) - 6;
  } else {
    // classic split: issuer left, title + meta right.
    const issEnd = drawIssuerBlock(M, y, true);
    textR(title, right, y - 2, 18, bold, colors.accent);
    const metaEnd = drawMeta(y - 24);
    y = Math.min(issEnd, metaEnd) - 6;
  }

  page.drawLine({ start: { x: M, y }, end: { x: right, y }, thickness: 0.7, color: LINE });
  y -= 16;

  // A pre-invoice is not a fiscal document — say so plainly on the page.
  if (isPreInvoice) { text(L.preInvoiceNote, M, y, 8, font, MUTED); y -= 14; }

  // ── Customer / parties block ──
  // The BILLING party, resolved exactly as the myDATA envelope resolves it: the identity frozen
  // onto the document at issue wins over the live CRM row, and a separate billing identity wins
  // over the party's own. This function used to read the live row, so a renamed customer
  // rewrote every past PDF and a re-homed one rendered with no name at all.
  const billToRaw = resolvePrintedCounterparty(inv.counterparty_snapshot?.row ?? null, customer);
  // The VAT number is normalized to the spelling the ENVELOPE carries. `partyFromCrm` strips the
  // Greek EL/GR prefix before transmitting (the provider 401s on the prefixed form), and this
  // file's contract is that the printed document says what the transmitted one says
  // (CLAUDE.md §1c). It is applied here rather than inside `resolvePrintedCounterparty` because
  // that module is a byte-mirrored source and has to stay import-free.
  const billTo = billToRaw ? { ...billToRaw, vatNumber: normalizeVat(billToRaw.vatNumber) } : null;
  // On a self-billed document WE are the party billed, because the supplier heads it as issuer.
  const custName = selfBilledId ? (bizName || '—') : (billTo?.name || '—');
  const custLines = selfBilledId ? ownerLines : (billTo ? partyAddressLines(billTo, L) : []);
  // Where the goods GO, when that is not where the bill goes.
  const deliveryParty = billTo && addressUnit ? applyAddressUnit(billTo, addressUnit) : null;
  const deliveryName: string = addressUnit?.name ? String(addressUnit.name) : '';
  const deliveryLines: string[] = deliveryParty ? partyAddressLines(deliveryParty, L, { compact: true }) : [];

  if (isCommercial) {
    // Three icon-headed columns: order details · bill-to · ship-to (reference layout).
    const colW = (right - M - 20) / 3;
    const colX = [M, M + colW + 10, M + 2 * colW + 20];
    const orderLines = metaRows.map(([k, v]) => `${k}: ${v}`);
    const shipLines = deliveryLines.length
      ? deliveryLines
      : inv.has_shipping
        ? [
            inv.ship_to ? `${L.deliveryPlace}: ${inv.ship_to}` : '',
            inv.ship_from ? `${L.loadingPlace}: ${inv.ship_from}` : '',
            inv.vehicle_number ? `${L.vehicle}: ${inv.vehicle_number}` : '',
            movePurposeLine(),
          ].filter(Boolean)
        : custLines;
    const columns: [BadgeGlyph, string, string, string[]][] = [
      ['order', L.orderDetails, '', orderLines],
      ['bill', L.billTo, custName, custLines],
      ['ship', deliveryLines.length ? L.deliveryInfo : L.shipTo, deliveryName, shipLines],
    ];
    let colBottom = y;
    for (let i = 0; i < columns.length; i++) {
      const [glyph, header, name, lines] = columns[i];
      const cx = colX[i];
      drawBadge(page, glyph, cx + 8, y - 8, 8, colors.accent);
      text(header, cx + 22, y - 11, 8, bold, colors.accent);
      page.drawLine({ start: { x: cx + 22, y: y - 17 }, end: { x: cx + colW, y: y - 17 }, thickness: 0.4, color: LINE });
      let cyy = y - 28;
      if (name) { text(name, cx, cyy, 9, bold, INK); cyy -= 12; }
      for (const l of lines) {
        for (const wl of wrap(l, font, 8, colW - 4)) { text(wl, cx, cyy, 8, font, MUTED); cyy -= 10; }
      }
      colBottom = Math.min(colBottom, cyy);
    }
    y = colBottom - 8;
  } else {
    // Bill-to on the left; delivery, when it differs, in a second column beside it rather
    // than pushed off the page — a reader compares the two.
    const hasDelivery = deliveryLines.length > 0;
    const colW = hasDelivery ? (right - M) / 2 - 10 : right - M;
    const topY = y;
    text(movementOnly ? L.recipient : L.customer, M, y, 9, bold, MUTED);
    y -= 13;
    for (const cl of wrap(custName, bold, 11, colW)) { text(cl, M, y, 11, bold); y -= 13; }
    for (const l of custLines) {
      for (const wl of wrap(l, font, 8.5, colW)) { text(wl, M, y, 8.5, font, MUTED); y -= 11; }
    }
    if (hasDelivery) {
      const dx = M + colW + 20;
      let dy = topY;
      text(L.deliveryInfo, dx, dy, 9, bold, MUTED);
      dy -= 13;
      if (deliveryName) { for (const dl of wrap(deliveryName, bold, 10, colW)) { text(dl, dx, dy, 10, bold); dy -= 12; } }
      for (const l of deliveryLines) {
        for (const wl of wrap(l, font, 8.5, colW)) { text(wl, dx, dy, 8.5, font, MUTED); dy -= 11; }
      }
      y = Math.min(y, dy);
    }
    y -= 8;
  }

  // ── Items table ──
  // Every myDATA figure the line carries has to be visible: without the discount column a
  // discounted line reads "2 x 100.00 -> Net 150.00" on the customer's copy, and without the
  // per-line VAT and other-taxes columns the only place those amounts appear is a document
  // total nobody can tie back to a line.
  const anyDiscount = (items ?? []).some((it: any) => Number(it.discounted_price ?? 0) > 0);
  const anyOtherTaxes = (items ?? []).some((it: any) => Number(it.other_taxes_amount ?? 0) > 0);
  // Right-aligned money columns, laid out from the right edge inward, so the description
  // absorbs whatever is left over instead of the layout breaking when a column appears.
  const W = { total: 54, otherTax: 46, vatAmt: 46, vatPct: 30, net: 54, disc: 46, price: 54, unit: 26, qty: 34, no: 14 };
  const xTotal = right;
  const xOtherTax = xTotal - W.total;
  const xVatAmt = anyOtherTaxes ? xOtherTax - W.otherTax : xOtherTax;
  const xVatPct = xVatAmt - W.vatAmt;
  const xNet = xVatPct - W.vatPct;
  const xDisc = xNet - W.net;
  const xPrice = anyDiscount ? xDisc - W.disc : xDisc;
  const xUnit = movementOnly ? right - 34 : xPrice - W.price - W.unit;
  const xQty = xUnit - 4;
  const xDescr = M + W.no + 4;
  const descrW = xQty - W.qty - xDescr - 6;
  const drawHead = () => {
    if (movementOnly) {
      page.drawRectangle({ x: M, y: y - 3, width: right - M, height: 16, color: HEADBG });
      text(L.lineNo, M + 2, y, 8, bold);
      text(L.descr, xDescr, y, 8, bold);
      textR(L.qty, xQty, y, 8, bold);
      text(L.unit, xUnit, y, 8, bold);
      y -= 18;
      return;
    }
    if (isCommercial) {
      page.drawRectangle({ x: M, y: y - 3, width: right - M, height: 15, color: HEADBG });
      text(L.itemCode, M + 2, y, 7.5, bold);
      text(L.itemDescr, 112, y, 7.5, bold);
      textR(L.qty, xQty, y, 7.5, bold);
      text(L.unit, xUnit, y, 7.5, bold);
      textR(L.unitPrice, xPrice, y, 7.5, bold);
      if (anyDiscount) textR(L.lineDiscount, xDisc, y, 7.5, bold);
      textR(L.net, xNet, y, 7.5, bold);
      textR(L.vatPct, xVatPct, y, 7.5, bold);
      textR(L.vatAmt, xVatAmt, y, 7.5, bold);
      if (anyOtherTaxes) textR(L.lineOtherTaxes, xOtherTax, y, 7.5, bold);
      textR(L.totalValue, xTotal, y, 7.5, bold);
      y -= 18;
      return;
    }
    if (spec.tableHeaderFill) {
      page.drawRectangle({ x: M, y: y - 3, width: right - M, height: 16, color: HEADBG });
    }
    text(L.lineNo, M + 2, y, 8, bold);
    text(L.descr, xDescr, y, 8, bold);
    textR(L.qty, xQty, y, 8, bold);
    text(L.unit, xUnit, y, 8, bold);
    textR(L.unitPrice, xPrice, y, 8, bold);
    if (anyDiscount) textR(L.lineDiscount, xDisc, y, 8, bold);
    textR(L.net, xNet, y, 8, bold);
    textR(L.vatPct, xVatPct, y, 8, bold);
    textR(L.vatAmt, xVatAmt, y, 8, bold);
    if (anyOtherTaxes) textR(L.lineOtherTaxes, xOtherTax, y, 8, bold);
    textR(L.totalValue, xTotal, y, 8, bold);
    if (!spec.tableHeaderFill) {
      page.drawLine({ start: { x: M, y: y - 5 }, end: { x: right, y: y - 5 }, thickness: 1, color: LINE });
    }
    y -= 18;
  };
  const newPage = () => { page = pdf.addPage([A4.w, A4.h]); y = A4.h - M; };
  drawHead();

  const vatByRate: Record<string, { net: number; vat: number }> = {};
  // Distinct exemption grounds cited by the 0%-VAT lines, in first-cited order. The legal
  // ground for charging no VAT must appear on the document; we have stored and transmitted the
  // myDATA category all along and never printed it.
  const exemptionCodes: number[] = [];
  const exemptionMarker = (code: number | null): string => {
    if (!code) return '';
    const i = exemptionCodes.indexOf(code);
    return i < 0 ? '' : `(${i + 1})`;
  };
  let totNet = 0, totOtherTaxes = 0;
  const qtyByUnit = new Map<string, number>();
  let lineNo = 0;
  // myDATA VAT category → percent (used when a line carries an explicit category).
  const VAT_PCT_BY_CAT: Record<number, number> = { 1: 24, 2: 13, 3: 6, 4: 17, 5: 9, 6: 4, 7: 0, 8: 0 };
  const UNIT_LABEL: Record<number, string> = { 1: 'pcs', 2: 'kg', 3: 'lt', 4: 'm', 5: 'm²', 6: 'm³' };
  for (const it of items) {
    const qty = Number(it.quantity ?? 1);
    const net = Number(it.net_value ?? it.line_total ?? Number(it.unit_price ?? 0) * qty);
    const pct = it.vat_category != null && VAT_PCT_BY_CAT[Number(it.vat_category)] !== undefined
      ? VAT_PCT_BY_CAT[Number(it.vat_category)]
      : Number(it.vat_percent ?? inv.vat_rate ?? 0);
    const vat = Number(it.vat_amount ?? (net * pct) / 100);
    // `discounted_price` holds a discount AMOUNT on an invoice line (net = qty x price - disc),
    // NOT a discounted unit price the way the identically-named quote column does.
    const lineDisc = Number(it.discounted_price ?? 0) || 0;
    const lineOther = Number(it.other_taxes_amount ?? 0) || 0;
    const exCode = pct === 0 && it.vat_exemption_category != null
      ? (Number(it.vat_exemption_category) || null)
      : null;
    if (exCode && !exemptionCodes.includes(exCode)) exemptionCodes.push(exCode);
    totNet += net; totOtherTaxes += lineOther;
    lineNo += 1;
    const key = String(pct);
    vatByRate[key] = vatByRate[key] || { net: 0, vat: 0 };
    vatByRate[key].net += net; vatByRate[key].vat += vat;

    if (isCommercial && !movementOnly) {
      const detailC = [variantOf(it), it.line_comments].filter(Boolean).join(' — ');
      const unitLabelC = it.unit ?? (it.measurement_unit_code != null ? UNIT_LABEL[Number(it.measurement_unit_code)] : '') ?? '';
      const codeLines = wrap(String(it.sku ?? '—'), font, 8, 64);
      const commDescrW = Math.max(60, xQty - W.qty - 112 - 6);
      const dLinesC = wrap([it.description ?? 'Item', detailC].filter(Boolean).join(' — '), font, 8, commDescrW);
      const rowHC = Math.max(13, Math.max(codeLines.length, dLinesC.length, 1) * 10 + 4);
      if (y - rowHC < M + 150) { newPage(); drawHead(); }
      let cyCode = y; for (const l of codeLines) { text(l, M + 2, cyCode, 8, font, MUTED); cyCode -= 10; }
      let cyD = y; for (const l of dLinesC) { text(l, 112, cyD, 8); cyD -= 10; }
      textR(qty, xQty, y, 8);
      text(unitLabelC, xUnit, y, 8);
      textR(money(it.unit_price ?? 0), xPrice, y, 8);
      if (anyDiscount) textR(lineDisc > 0 ? `- ${money(lineDisc)}` : '—', xDisc, y, 8);
      textR(money(net), xNet, y, 8);
      textR(`${pct}%${exemptionMarker(exCode)}`, xVatPct, y, 8);
      textR(money(vat), xVatAmt, y, 8);
      if (anyOtherTaxes) textR(lineOther > 0 ? money(lineOther) : '—', xOtherTax, y, 8);
      textR(money(Math.round((net + vat + lineOther) * 100) / 100), xTotal, y, 8);
      y -= rowHC;
      page.drawLine({ start: { x: M, y: y + 9 }, end: { x: right, y: y + 9 }, thickness: 0.4, color: LINE });
      continue;
    }

    const dLines = wrap(it.description ?? 'Item', font, 8.5, descrW);
    const detail = [variantOf(it), it.line_comments, it.sku].filter(Boolean).join(' — ');
    const detailLines = detail ? wrap(detail, font, 7.5, descrW) : [];
    const rowH = Math.max(13, dLines.length * 10 + detailLines.length * 10 + 3);
    if (y - rowH < M + 150) { newPage(); drawHead(); }
    let ly = y;
    text(lineNo, M + 2, y, 8, font, MUTED);
    for (const dl of dLines) { text(dl, xDescr, ly, 8.5); ly -= 10; }
    for (const dl of detailLines) { text(dl, xDescr, ly, 7.5, font, MUTED); ly -= 10; }
    const unitLabel = it.unit ?? (it.measurement_unit_code != null ? UNIT_LABEL[Number(it.measurement_unit_code)] : '') ?? '';
    textR(qty, xQty, y, 8.5);
    text(unitLabel, xUnit, y, 8.5);
    qtyByUnit.set(unitLabel, (qtyByUnit.get(unitLabel) ?? 0) + qty);
    if (!movementOnly) {
      textR(money(it.unit_price ?? 0), xPrice, y, 8.5);
      if (anyDiscount) textR(lineDisc > 0 ? `- ${money(lineDisc)}` : '—', xDisc, y, 8.5);
      textR(money(net), xNet, y, 8.5);
      textR(`${pct}%${exemptionMarker(exCode)}`, xVatPct, y, 8.5);
      textR(money(vat), xVatAmt, y, 8.5);
      if (anyOtherTaxes) textR(lineOther > 0 ? money(lineOther) : '—', xOtherTax, y, 8.5);
      textR(money(Math.round((net + vat + lineOther) * 100) / 100), xTotal, y, 8.5);
    }
    y -= rowH;
    page.drawLine({ start: { x: M, y: y + 8.5 }, end: { x: right, y: y + 8.5 }, thickness: 0.4, color: LINE });
  }

  // ── VAT-exemption grounds ──
  // The legal reason a line carries no VAT. Printed directly under the table so the footnote
  // marker on the rate has something to point at.
  if (exemptionCodes.length) {
    if (y < M + 190) newPage();
    y -= 6;
    const vatBuyer = { place: buyerPlace(billTo?.countryCode), hasVat: !!billTo?.vatNumber };
    for (let i = 0; i < exemptionCodes.length; i++) {
      const code = exemptionCodes[i];
      const label = [mydataExemptionLabel(code, lang) ?? String(code), reverseChargeNote(code, vatBuyer, lang)].filter(Boolean).join('. ');
      for (const wl of wrap(`(${i + 1}) ${L.exemptionNote}: ${label}`, font, 7.5, right - M)) {
        text(wl, M, y, 7.5, font, MUTED); y -= 10;
      }
    }
  }

  if (movementOnly) {
    y -= 4;
    for (const [unitLabel, q] of qtyByUnit) {
      text(L.totalQty, xDescr, y, 8.5, bold);
      textR(Math.round(q * 1000) / 1000, xQty, y, 8.5, bold);
      text(unitLabel, xUnit, y, 8.5, bold);
      y -= 13;
    }
    y -= 8;
  } else {
    // ── Totals + VAT analysis ──
    if (y < M + 170) newPage();
    y -= 14;

    // The cash (paid-upfront) discount is an order-level figure that is NOT distributed to the
    // lines, so the per-rate aggregates above are pre-discount and every printed figure derived
    // from them has to be scaled by the same factor. This block used to print the per-rate rows
    // BEFORE cashFactor was even computed — pre-discount rows sitting beside post-discount
    // totals on the same document — and separately rounded its own running VAT sum for the
    // total instead of summing the rows it had just printed. Both are fixed by deriving everything
    const cashPct = Number(inv.cash_discount_pct ?? 0);
    const cashFactor = cashPct > 0 && cashPct < 100 ? 1 - cashPct / 100 : 1;
    const r2n = (n: number) => Math.round(n * 100) / 100;
    const vatRows = Object.entries(vatByRate)
      .map(([pct, agg]) => {
        const net = r2n(agg.net * cashFactor);
        const vat = r2n(agg.vat * cashFactor);
        return { pct: Number(pct), net, vat, total: r2n(net + vat) };
      })
      .sort((a, b) => b.pct - a.pct);
    const netAfter = r2n(vatRows.reduce((t, v) => t + v.net, 0));
    const vatAfter = r2n(vatRows.reduce((t, v) => t + v.vat, 0));

    // The per-rate table. It was two lines of grey text on a document whose entire purpose is
    // letting a reader verify the VAT, so it is a real table now — and it foots, because the
    // total is the sum of these printed rows rather than a separately-rounded parallel sum.
    const drawVatTable = (x: number, topY: number): number => {
      let ty = topY;
      text(L.vatAnalysis, x, ty, 8, bold, MUTED); ty -= 12;
      const colW = [34, 62, 56, 62];
      const edges = colW.reduce<number[]>((acc, w) => [...acc, (acc[acc.length - 1] ?? x) + w], []);
      const heads = [L.vatPct, L.net, L.vatAmt, L.totalValue];
      for (let i = 0; i < heads.length; i++) {
        if (i === 0) text(heads[i], x, ty, 7, bold, MUTED);
        else textR(heads[i], edges[i], ty, 7, bold, MUTED);
      }
      ty -= 3;
      page.drawLine({ start: { x, y: ty }, end: { x: edges[3], y: ty }, thickness: 0.4, color: LINE });
      ty -= 10;
      for (const v of vatRows) {
        text(`${v.pct}%`, x, ty, 8, font, INK);
        textR(money(v.net), edges[1], ty, 8);
        textR(money(v.vat), edges[2], ty, 8);
        textR(money(v.total), edges[3], ty, 8);
        ty -= 11;
      }
      if (vatRows.length > 1) {
        ty += 3;
        page.drawLine({ start: { x, y: ty }, end: { x: edges[3], y: ty }, thickness: 0.4, color: LINE });
        ty -= 11;
        text(L.total, x, ty, 8, bold, INK);
        textR(money(netAfter), edges[1], ty, 8, bold);
        textR(money(vatAfter), edges[2], ty, 8, bold);
        textR(money(r2n(netAfter + vatAfter)), edges[3], ty, 8, bold);
        ty -= 11;
      }
      return ty;
    };

    // Charges, itemised on the left. They enter the totals column as ONE line, because listing
    // them in both places puts the same figures on the document twice.
    const fees = Number(inv.total_fees_amount ?? 0), stamp = Number(inv.total_stamp_duty_amount ?? 0);
    // Header total when the document carries one, else the sum of the per-line amounts.
    const otherTax = Number(inv.total_other_taxes_amount ?? 0) || r2n(totOtherTaxes);
    const deductions = Number(inv.total_deductions_amount ?? 0);
    const digitalFee = Number(inv.digital_transaction_fee ?? 0);
    const withheld = Number(inv.total_withheld_amount ?? 0);
    const chargeRows: [string, number][] = [];
    const docTaxRows = d.documentTaxes ?? [];
    if (docTaxRows.length) {
      // DOCUMENT MODE — one row per declared charge, named as it was declared and transmitted.
      // A row whose `reduces_payable` flag cancels its natural effect is declared but not
      // charged, so it does not appear in a column the reader adds up.
      for (const t of docTaxRows) {
        const taxType = Number(t.tax_type);
        const deductive = taxType === 1 || taxType === 5;
        const counts = deductive ? !!t.reduces_payable : !t.reduces_payable;
        if (!counts) continue;
        const fallback = taxType === 1 ? L.withheld
          : taxType === 2 ? L.fees
          : taxType === 3 ? L.otherTaxes
          : taxType === 4 ? L.stamp
          : L.deductions;
        const amount = Math.abs(Number(t.tax_amount ?? 0));
        if (!amount) continue;
        chargeRows.push([String(t.label ?? '').trim() || fallback, deductive ? -amount : amount]);
      }
      if (digitalFee > 0) chargeRows.push([L.digitalFee, digitalFee]);
    } else {
      if (fees > 0) chargeRows.push([L.fees, fees]);
      if (stamp > 0) chargeRows.push([L.stamp, stamp]);
      if (otherTax > 0) chargeRows.push([L.otherTaxes, otherTax]);
      if (digitalFee > 0) chargeRows.push([L.digitalFee, digitalFee]);
      if (deductions > 0) chargeRows.push([L.deductions, -deductions]);
      if (withheld > 0) chargeRows.push([L.withheld, -withheld]);
    }
    const chargesNet = r2n(chargeRows.reduce((t, [, v]) => t + v, 0));
    const CHARGES_W = 190;
    const drawCharges = (x: number, topY: number): number => {
      if (!chargeRows.length) return topY;
      let ty = topY;
      text(L.charges, x, ty, 8, bold, MUTED); ty -= 12;
      // Reserve the widest amount in the block, so every label wraps against the same edge and
      // the money column stays a column.
      const moneyW = Math.max(...chargeRows.map(([, v]) => font.widthOfTextAtSize(money(Math.abs(v)), 8)));
      const labelW = CHARGES_W - moneyW - 10;
      for (const [label, value] of chargeRows) {
        const lines = wrap(`${value < 0 ? '(-)' : '(+)'} ${label}`, font, 8, labelW);
        text(lines[0], x, ty, 8, font, MUTED);
        textR(money(Math.abs(value)), x + CHARGES_W, ty, 8, font, MUTED);
        ty -= 11;
        // Continuation lines are indented past the (+)/(-) marker so the sign reads as belonging
        // to the whole charge rather than to the first fragment of its name.
        for (const cont of lines.slice(1)) { text(`    ${cont}`, x, ty, 8, font, MUTED); ty -= 10; }
      }
      return ty - 4;
    };

    // Left column: the VAT table always; the commercial template stacks its notes beneath it
    // (the reference's bottom-left Παρατηρήσεις).
    let vy = y;
    if (vatRows.length) vy = drawVatTable(M, vy) - 6;
    vy = drawCharges(M, vy);
    if (isCommercial) {
      if (effNotes) {
        text(L.notes, M, vy, 8, bold, MUTED); vy -= 13;
        for (const nl of wrap(effNotes, font, 8.5, right - M - 240)) { text(nl, M, vy, 8.5, font, MUTED); vy -= 11; }
      }
      if (inv.order_notes) {
        vy -= 3;
        text(L.orderNotes, M, vy, 8, bold, colors.accent); vy -= 12;
        for (const nl of wrap(String(inv.order_notes), font, 8.5, right - M - 240)) { text(nl, M, vy, 8.5, font, MUTED); vy -= 11; }
      }
      for (const f of (inv._custom_fields ?? []) as SurfaceField[]) {
        vy -= 3;
        for (const nl of wrap(`${f.label}: ${f.value}`, font, 8.5, right - M - 240)) { text(nl, M, vy, 8.5, font, MUTED); vy -= 11; }
      }
    }

    // Totals (right box)
    const boxX = right - 220;
    const totalsTop = y + 10;
    const row = (k: string, v: string, b = false) => {
      if (isCommercial) {
        // Reference layout: label left-aligned in the totals column, value right, hairline under.
        text(k, boxX, y, b ? 10 : 9, b ? bold : font, INK);
        textR(v, right, y, b ? 11 : 9.5, b ? bold : font);
        page.drawLine({ start: { x: boxX, y: y - 6 }, end: { x: right, y: y - 6 }, thickness: 0.4, color: LINE });
        y -= 20;
        return;
      }
      textR(k, right - 110, y, b ? 10 : 9, b ? bold : font, b ? INK : MUTED);
      textR(v, right, y, b ? 11 : 9.5, b ? bold : font);
      y -= b ? 16 : 13;
    };
    // Universal breakdown: Price / Discount / Price after Discount / Currency / VAT.
    // `netAfter` and `vatAfter` are the sums of the printed VAT-analysis rows (see above).
    if (cashFactor < 1) {
      row(L.price, money(totNet));
      row(L.discount, `- ${money(r2n(totNet - netAfter))}`);
      row(L.priceAfterDiscount, money(netAfter));
    } else {
      row(L.subtotalNet, money(netAfter));
    }
    row(L.currency, currency);
    // Only meaningful on a foreign-currency document: the rate the figures were converted at.
    const fxRate = Number(inv.exchange_rate ?? inv.fx_rate_to_base ?? 0);
    const fxBase = fs?.base_currency ?? 'EUR';
    if (currency !== fxBase && fxRate > 0) row(L.fxRate, `1 ${currency} = ${fxRate} ${fxBase}`);
    row(L.totalVat, money(vatAfter));
    // The stored total is authoritative (it is the myDATA/MARK figure). The fallback — for a
    // document that never stored one — is built from the SAME post-discount figures printed
    // above, not from the raw pre-discount line sums, which disagreed with them.
    // In DOCUMENT mode a row flagged `reducesPayable` is declared at its full amount in the
    // bucket total AND left out of the payable, so re-adding the buckets here would contradict
    // the charge list printed on the left. `tax_payable_delta` is that number, derived in SQL.
    const taxDelta = docTaxRows.length
      ? Number(inv.tax_payable_delta ?? 0) + digitalFee
      : fees + stamp + otherTax + digitalFee - withheld - deductions;
    const grand = Number(inv.total ?? r2n(netAfter + vatAfter + taxDelta));
    if (chargesNet !== 0) row(L.charges, `${chargesNet < 0 ? '- ' : ''}${money(Math.abs(chargesNet))}`);
    // Grand total — presentation per template.
    if (isCommercial) {
      // Large amount-due like the reference receipt (the preceding row already ruled off).
      text(L.total, boxX, y - 10, 10, bold, INK);
      textR(money(grand), right, y - 16, 22, bold, INK);
      y -= 28;
    } else if (spec.totalsBoxStyle === 'accent') {
      page.drawRectangle({ x: boxX, y: y - 4, width: right - boxX, height: 18, color: colors.accent });
      textR(L.total, right - 110, y + 1, 10, bold, WHITE);
      textR(money(grand), right, y + 1, 11, bold, WHITE);
      y -= 20;
    } else if (spec.totalsBoxStyle === 'accent-text') {
      // Modern: accent rule + accent-colored amount-due text (no filled box).
      page.drawLine({ start: { x: boxX, y: y + 4 }, end: { x: right, y: y + 4 }, thickness: 0.7, color: colors.accent });
      y -= 4;
      textR(L.total, right - 110, y, 10, bold, colors.accent);
      textR(money(grand), right, y, 11, bold, colors.accent);
      y -= 16;
    } else {
      page.drawLine({ start: { x: boxX, y: y + 4 }, end: { x: right, y: y + 4 }, thickness: 0.7, color: LINE });
      y -= 4;
      row(L.total, money(grand), true);
    }
    // Amount paid / balance due (mirrors the HTML preview).
    const amountPaid = Number(inv.amount_paid ?? 0);
    const amountDue = Number(inv.amount_due ?? grand);
    // The payable bar earns its place when it says something the grand total does not — either
    // the template gives the total no visual weight of its own, or part of it is already paid so
    // the two numbers genuinely differ. On `commercial` (22pt amount) and `accent` (filled box)
    // with nothing paid it would be the same figure twice in a row.
    const templateEmphasisesTotal = isCommercial || spec.totalsBoxStyle === 'accent';
    const showPayableBar = !templateEmphasisesTotal || amountPaid > 0;
    if (amountPaid > 0) {
      row(L.paid, `- ${money(amountPaid)}`);
      // The bar below carries the balance; a "Balance" row here would repeat it one line apart.
      if (!showPayableBar) row(L.due2, money(amountDue), true);
    }
    if (showPayableBar) {
      y -= 8;
      page.drawRectangle({ x: boxX, y: y - 6, width: right - boxX, height: 20, color: colors.accent });
      text(L.payable, boxX + 6, y, 9, bold, WHITE);
      textR(money(amountDue), right - 6, y - 1, 12, bold, WHITE);
      y -= 26;
    }
    // ── Carry-forward (informational) ──
    // Sits BELOW the grand total and never feeds it: `grand` is the myDATA/MARK figure for this
    // document alone. This block only tells the customer what they already owed on top of it.
    if (typeof priorBalance === 'number' && Math.abs(priorBalance) >= 0.01) {
      const thisDue = Number(inv.amount_due ?? grand);
      page.drawLine({ start: { x: boxX, y: y + 5 }, end: { x: right, y: y + 5 }, thickness: 0.4, color: LINE });
      y -= 3;
      if (priorBalance > 0) {
        row(L.prevBalance, money(priorBalance));
        row(L.totalWithPrev, money(Math.round((thisDue + priorBalance) * 100) / 100), true);
      } else {
        // Customer is in credit — show it as a credit, and never print a negative "total due".
        row(L.prevCredit, `- ${money(Math.abs(priorBalance))}`);
        row(L.totalWithPrev, money(Math.max(0, Math.round((thisDue + priorBalance) * 100) / 100)), true);
      }
    }
    if (spec.totalsBoxStyle === 'boxed') {
      page.drawRectangle({ x: boxX - 8, y: y - 2, width: (right - boxX) + 14, height: totalsTop - (y - 2), borderColor: LINE, borderWidth: 1 });
    }
    y = Math.min(y, vy) - 6;

  }

  // ── VAT-suspension / reverse-charge legal note ──
  // When ΦΠΑ is suspended (e.g. art. 39a), the paper document must say so — the flag was
  // already transmitted to myDATA but never surfaced on the customer copy until now.
  if (inv.vat_payment_suspension) {
    if (y < M + 80) newPage();
    text(L.vatSuspended, M, y, 9, bold, colors.accent); y -= 14;
  }

  // ── Payment method + bank details ──
  const payBits: string[] = [];
  if (paymentMethodLabel) payBits.push(`${L.paymentMethod}: ${paymentMethodLabel}`);
  if (inv.payment_method_info) payBits.push(String(inv.payment_method_info));
  // Payment accounts to print — sourced solely from the treasury accounts flagged
  // "Show on invoice" (mapped onto fs.bank_accounts above). No legacy fallback.
  // NOT on a self-billed document: there the SUPPLIER is the payee and we are the payer, so our
  // IBANs, our Revtag and the hosted pay link would invite them to settle their own invoice into
  // our account. Money moving the wrong way on a page that otherwise reads perfectly.
  const accounts: any[] = (!selfBilledId && Array.isArray(fs?.bank_accounts)) ? fs.bank_accounts : [];
  const accountLines: string[] = [];
  for (const a of accounts) {
    let detail = '';
    if (a?.type === 'bank') {
      detail = [a.bank_name, a.iban ? `IBAN ${a.iban}` : '', a.bic ? `BIC ${a.bic}` : '', a.beneficiary].filter(Boolean).join('  ·  ');
    } else if (a?.type === 'paypal') {
      detail = ['PayPal', a.paypal_email, a.url].filter(Boolean).join('  ·  ');
    } else {
      detail = [a.url, a.notes].filter(Boolean).join('  ·  ');
    }
    if (detail) accountLines.push(a?.label ? `${a.label}: ${detail}` : detail);
  }
  // ── Viva RF bank-transfer code — ABOVE the bank details, deliberately. ──
  //    It read as a footnote to the IBANs when it is the opposite: an RF code makes them
  //    unnecessary. Twenty digits pasted into a banking app reconcile themselves, where paying an
  //    IBAN by hand means a reference we then have to match on text — the path that produces
  //    unmatched money in the feed. Whichever is listed first is the one most people use, so the
  //    one that settles itself goes first. The IBANs stay: RF is Greek-domestic and EUR-only.
  if (rfCode && !selfBilledId && !movementOnly) {
    if (y < M + 60) newPage();
    const rfColor = spec.headerStyle === 'sidebar' ? colors.accent : MUTED;
    text(`${L.rfCode}: ${rfCode}`, M, y, 9, bold, rfColor); y -= 11;
    for (const nl of wrap(L.rfNote, font, 7.5, right - M)) { text(nl, M, y, 7.5, font, MUTED); y -= 9; }
    y -= 4;
  }

  if (!movementOnly && (payBits.length || accountLines.length)) {
    if (y < M + 110) newPage();
    // Sidebar (Modern) prints bank details in the accent color, like the design reference.
    const bankColor = spec.headerStyle === 'sidebar' ? colors.accent : MUTED;
    for (const pb of payBits) { text(pb, M, y, 8.5, font, MUTED); y -= 11; }
    accountLines.forEach((line, i) => {
      if (y < M + 60) newPage();
      text(i === 0 ? `${L.bank}: ${line}` : line, M, y, 8.5, font, bankColor); y -= 11;
    });
    y -= 4;
  }

  // ── Pay / view online (→ /pay/{token}) — a scannable QR + the link, so the customer
  //    holding the PDF can open their online page and pay. Distinct from the myDATA verify
  //    QR (that one proves the document to the tax authority; this one takes payment). ──
  if (payUrl && !selfBilledId) {
    if (y < M + 100) newPage();
    const qs = 64;
    const blockTop = y;
    const payable = Number(inv.amount_due ?? inv.total ?? 0) > 0.005;
    drawQr(page, payUrl, right - qs, blockTop - qs, qs);
    textR(payable ? L.scanToPay : L.scanToView, right, blockTop - qs - 9, 7, font, MUTED);
    text(payable ? L.payOnline : L.viewOnline, M, blockTop - 10, 9, bold, colors.accent);
    let py = blockTop - 24;
    for (const ul of wrap(payUrl, font, 8.5, right - M - qs - 16)) {
      text(ul, M, py, 8.5, font, spec.headerStyle === 'sidebar' ? colors.accent : MUTED); py -= 11;
    }
    y = Math.min(py, blockTop - qs - 12) - 8;
  }

  // ── Movement block (9.3 / invoice-with-shipping) ── (commercial shows ship-to in header columns)
  if ((!isCommercial || movementOnly) && inv.has_shipping) {
    if (y < M + 120) newPage();
    page.drawLine({ start: { x: M, y }, end: { x: right, y }, thickness: 0.5, color: LINE }); y -= 14;
    text(L.movement, M, y, 9, bold, MUTED); y -= 13;
    const place = (street: any, num: any, postal: any, city: any) =>
      [[street, num].filter(Boolean).join(' '), [postal, city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const loadingAt = place(inv.ship_from_street || inv.ship_from, inv.ship_from_number, inv.ship_from_postal, inv.ship_from_city)
      || (movementOnly ? place(fs?.business_address, fs?.business_street_number, fs?.business_postal_code, fs?.business_city) : '');
    const deliveryAt = place(inv.ship_to_street || inv.ship_to, inv.ship_to_number, inv.ship_to_postal, inv.ship_to_city)
      || (movementOnly ? place(customer?.billing_street ?? customer?.street, customer?.billing_street_number ?? customer?.street_number,
        customer?.billing_postal_code ?? customer?.postal_code, customer?.billing_city ?? customer?.city) : '');
    const mv = [
      loadingAt ? `${L.loadingPlace}: ${loadingAt}` : '',
      deliveryAt ? `${L.deliveryPlace}: ${deliveryAt}` : '',
      inv.transport_date ? `${L.transportDate}: ${String(inv.transport_date).slice(0, 10)}` : '',
      inv.vehicle_number ? `${L.vehicle}: ${inv.vehicle_number}` : '',
      // The NAME, not the bare code, plus the free text behind code 19 — the twin of the same
      // line in renderData.ts.
      movePurposeLine(),
    ].filter(Boolean);
    for (const m of mv) { text(m, M, y, 8.5, font, MUTED); y -= 11; }
    y -= 4;
  }

  // ── Notes / terms (gated by print_terms) + info box ── (commercial renders notes on the left)
  if (!isCommercial && effNotes) {
    if (y < M + 90) newPage();
    text(L.notes, M, y, 8, bold, MUTED); y -= 12;
    for (const nl of wrap(effNotes, font, 8.5, right - M - 130)) { text(nl, M, y, 8.5, font, MUTED); y -= 11; }
    y -= 2;
  }
  if (!isCommercial && inv.order_notes) {
    if (y < M + 80) newPage();
    text(L.orderNotes, M, y, 8, bold, MUTED); y -= 12;
    for (const nl of wrap(String(inv.order_notes), font, 8.5, right - M - 130)) { text(nl, M, y, 8.5, font, MUTED); y -= 11; }
    y -= 2;
  }
  if (!isCommercial) {
    for (const f of (inv._custom_fields ?? []) as SurfaceField[]) {
      if (y < M + 80) newPage();
      for (const nl of wrap(`${f.label}: ${f.value}`, font, 8.5, right - M - 130)) { text(nl, M, y, 8.5, font, MUTED); y -= 11; }
      y -= 2;
    }
  }
  if (inv.info_box) {
    if (y < M + 80) newPage();
    for (const nl of wrap(inv.info_box, font, 8, right - M - 130)) { text(nl, M, y, 8, font, MUTED); y -= 10; }
  }

  // ── The payment that unlocked the document (Law 5155 / provider signature) ──────────
  // Also mandatory: when a card or IRIS payment was completed against a provider signature, the
  // document must carry the Unique Payment Identity — the transaction id — together with the
  // signature used to complete it, FOR EACH AMOUNT PAYABLE SEPARATELY. So every completed
  // signature gets its own line: a receipt settled in two taps has two.
  if (Array.isArray(posPayments) && posPayments.length) {
    // The fiscal footer below is drawn at a FIXED y near the page bottom, so flowing content has
    // to stop above it — guarding against the page margin instead let a signature token print
    // straight over the MARK and the authentication code.
    const footerTop = Math.max(M + 90, 120) + 40;
    if (y < footerTop + 30) newPage();
    text(L.posPayment, M, y, 8, bold, MUTED); y -= 12;
    for (const pmt of posPayments) {
      const parts = [
        `${L.posTxn}: ${pmt.transaction_id ?? '—'}`,
        mydataPaymentLabel(pmt.final_payment_type ?? pmt.payment_type, lang),
        // The amount CHARGED, which is the payment plus any tip — the terminal took both, and
        // an "amount payable" line that quietly omits the tip understates what the customer paid.
        pmt.payment_amount != null
          ? money(Number(pmt.payment_amount) + Number(pmt.tip_amount ?? 0))
          : null,
        pmt.terminal_id ? `${L.posTerminal} ${pmt.terminal_id}` : null,
      ].filter(Boolean).join(' · ');
      text(parts, M, y, 8, font, MUTED); y -= 11;
      // The signature is long and is the point — it is what proves the charge was authorised
      // against THIS document, so it is printed in full rather than abbreviated.
      if (pmt.signature_token) {
        for (const sl of wrap(`${L.posSignature}: ${pmt.signature_token}`, font, 6.5, right - M)) {
          if (y < footerTop) newPage();
          text(sl, M, y, 6.5, font, MUTED); y -= 8;
        }
      }
      y -= 3;
    }
  }

  // ── MARK + auth code + QR (bottom of the last page; QR gated by print_online_code) ──
  if (transmissionFailure) {
    const ty = Math.max(M + 90, 120) + 42;
    text(`Transmission Failure_${transmissionFailure}`, M, ty, 8, bold, MUTED);
  }
  if (inv.fiscal_mark) {
    const qy = Math.max(M + 90, 120);
    text(L.mark, M, qy + 28, 8, bold, MUTED);
    text(String(inv.fiscal_mark), M, qy + 16, 10, bold);
    // The AADE authentication code is issued alongside the MARK and is what verifies the
    // document off-line. Stored on `fiscal_submissions` since day one, printed since never.
    let fy = qy + 4;
    if (authCode) { text(`${L.authCode}: ${authCode}`, M, fy, 8, font, MUTED); fy -= 11; }
    if (inv.fiscal_uid) { text(`${L.uid}: ${inv.fiscal_uid}`, M, fy, 8, font, MUTED); fy -= 11; }
    // WHO CARRIED IT TO AADE. Mandatory under the provider's General Provider Rules: every
    // document issued through their service must display their name and website. It sits with
    // the MARK because it is the same fact — this document exists at AADE, and here is who put
    // it there. Printed only when a provider actually transmitted it (`manual` names nobody).
    if (providerAttribution) {
      text(`${L.transmittedVia}: ${providerAttribution}`, M, fy, 8, font, MUTED);
    }
    if (fiscalQr && inv.print_online_code !== false && !isCommercial) {
      drawQr(page, fiscalQr, right - 90, qy - 10, 86);
      textR(L.verify, right, qy - 22, 7, font, MUTED);
    }
  }

  // ── Footer page numbers ──
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawText(`${L.page} ${i + 1} ${L.of} ${pages.length}`, {
      x: A4.w / 2 - 30, y: 24, size: 7, font, color: MUTED,
    });
  });

  return await pdf.save();
}

// Payment receipt (απόδειξη είσπραξης) — rendered in the SAME "commercial" visual language
// as the delivery-style invoice template (the reference document): logo top-left, title
// top-right, home-badged issuer identity, three icon-headed columns (receipt · bill-to ·
// settlement), a banded line table, bottom-left remarks and a bottom-right totals stack
// ending in the large amount. Only the content differs — money received, not goods sold.
// Document title mirrors the payment method (ΤΡΑΠΕΖΙΚΟ ΕΜΒΑΣΜΑ …).
const PAYMENT_METHOD_TITLE: Record<PaymentMethod, { en: string; el: string }> = {
  bank_transfer: { en: 'BANK TRANSFER', el: 'ΤΡΑΠΕΖΙΚΟ ΕΜΒΑΣΜΑ' },
  cash: { en: 'CASH', el: 'ΜΕΤΡΗΤΑ' },
  card: { en: 'CARD PAYMENT', el: 'ΚΑΡΤΑ' },
  check: { en: 'CHEQUE', el: 'ΕΠΙΤΑΓΗ' },
  iris: { en: 'IRIS', el: 'IRIS' },
  other: { en: 'PAYMENT', el: 'ΛΟΙΠΟΙ ΤΡΟΠΟΙ' },
};

// Width-wrap text (honors explicit line breaks first). Module-level so the receipt
// builder can use it (buildPdf keeps its own local copy).
function wrapText(s: string, f: PDFFont, size: number, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of String(s ?? '').split(/\r?\n/)) {
    if (para.trim() === '') { lines.push(''); continue; }
    const words = para.split(/[ \t]+/).filter(Boolean); let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (f.widthOfTextAtSize(t, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
  }
  return lines.length ? lines : [''];
}

// ── Amount in words (receipt) ── EN + EL, 0..999,999 (plenty for a receipt line). ──
const EN_ONES = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const EN_TENS = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
function enHundreds(n: number): string {
  const p: string[] = [];
  if (n >= 100) { p.push(`${EN_ONES[Math.floor(n / 100)]} hundred`); n %= 100; }
  if (n >= 20) { p.push(EN_TENS[Math.floor(n / 10)] + (n % 10 ? `-${EN_ONES[n % 10]}` : '')); n = 0; }
  if (n > 0) p.push(EN_ONES[n]);
  return p.join(' ');
}
function enInt(n: number): string {
  if (n === 0) return 'zero';
  const p: string[] = [];
  const th = Math.floor(n / 1000); n %= 1000;
  if (th) p.push(`${enHundreds(th)} thousand`);
  if (n) p.push(enHundreds(n));
  return p.join(' ');
}
const EL_ONES = ['μηδέν','ένα','δύο','τρία','τέσσερα','πέντε','έξι','επτά','οκτώ','εννέα','δέκα','έντεκα','δώδεκα','δεκατρία','δεκατέσσερα','δεκαπέντε','δεκαέξι','δεκαεπτά','δεκαοκτώ','δεκαεννέα'];
const EL_TENS = ['','','είκοσι','τριάντα','σαράντα','πενήντα','εξήντα','εβδομήντα','ογδόντα','ενενήντα'];
const EL_HUNDREDS = ['','εκατόν','διακόσια','τριακόσια','τετρακόσια','πεντακόσια','εξακόσια','επτακόσια','οκτακόσια','εννιακόσια'];
function elHundreds(n: number): string {
  const p: string[] = [];
  if (n >= 100) { const h = Math.floor(n / 100); p.push(h === 1 && n === 100 ? 'εκατό' : EL_HUNDREDS[h]); n %= 100; }
  if (n >= 20) { p.push(EL_TENS[Math.floor(n / 10)]); if (n % 10) p.push(EL_ONES[n % 10]); n = 0; }
  else if (n > 0) p.push(EL_ONES[n]);
  return p.join(' ');
}
function elInt(n: number): string {
  if (n === 0) return 'μηδέν';
  const p: string[] = [];
  const th = Math.floor(n / 1000); n %= 1000;
  if (th) p.push(th === 1 ? 'χίλια' : `${elHundreds(th)} χιλιάδες`);
  if (n) p.push(elHundreds(n));
  return p.join(' ');
}
function amountInWords(amount: number, currency: string, lang: Lang): string {
  const abs = Math.abs(amount);
  const whole = Math.floor(abs);
  const cents = Math.round((abs - whole) * 100);
  if (lang === 'el') {
    const cur = currency === 'EUR' ? 'ευρώ' : currency;
    let s = `${elInt(whole)} ${cur}`;
    if (cents) s += ` και ${elInt(cents)} λεπτά`;
    // Greek uppercase drops the tonos accent (ΟΚΤΑΚΟΣΙΑ, not ΟΚΤΑΚΌΣΙΑ).
    return s.normalize('NFD').replace(new RegExp('[\\u0300-\\u036f]', 'g'), '').normalize('NFC').toUpperCase();
  }
  const cur = currency === 'EUR' ? (whole === 1 ? 'euro' : 'euros') : currency;
  let s = `${enInt(whole)} ${cur}`;
  if (cents) s += ` and ${enInt(cents)} cent${cents === 1 ? '' : 's'}`;
  return s;
}

async function buildPaymentReceiptPdf(d: {
  payment: any; allocations: any[]; fs: any; customer: any; lang: Lang; logo?: Uint8Array | null;
  receiptNumber: string; bankAccountName?: string | null; newBalance?: number | null;
  colors: InvoicePdfColors; orderNumber?: string | null; orderNotes?: string | null; tz?: string | null;
}): Promise<Uint8Array> {
  const { payment, allocations, fs, customer, lang, logo, receiptNumber, bankAccountName, newBalance, colors, orderNumber, orderNotes, tz } = d;
  const L = LABELS[lang];
  const currency = payment.currency ?? 'EUR';
  const money = (n: any) => fmtMoney(n, currency, lang);
  // Bare (symbol-less) amounts inside the table + totals stack, exactly like the reference.
  const num = (n: any) => new Intl.NumberFormat(lang === 'el' ? 'el-GR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n ?? 0));
  const fmtDate = (v: any) => (v ? new Date(v).toLocaleDateString(lang === 'el' ? 'el-GR' : 'en-GB', { timeZone: tz || 'Europe/Athens' }) : '');
  const INK = colors.text, MUTED = colors.muted, LINE = colors.line, ACC = colors.accent, HEADBG = colors.tableHeaderBg;

  const pdf = await PDFDocument.create();
  const { regular: font, bold } = await embedOpenSans(pdf);
  let page = pdf.addPage([A4.w, A4.h]);
  const right = A4.w - M;
  let y = A4.h - M;
  const text = (s: any, x: number, yy: number, size: number, f: PDFFont = font, color = INK) =>
    page.drawText(String(s ?? ''), { x, y: yy, size, font: f, color });
  const textR = (s: any, xRight: number, yy: number, size: number, f: PDFFont = font, color = INK) =>
    page.drawText(String(s ?? ''), { x: xRight - f.widthOfTextAtSize(String(s ?? ''), size), y: yy, size, font: f, color });
  const rule = (x1: number, x2: number, yy: number, thickness = 0.4, color = LINE) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness, color });

  // ── Header: logo top-left · document title top-right ──
  const topY = y;
  let leftBottom = topY;
  if (logo) {
    try {
      const img = await (async () => { try { return await pdf.embedPng(logo); } catch { return await pdf.embedJpg(logo); } })();
      const s = Math.min(120 / img.width, 46 / img.height);
      page.drawImage(img, { x: M, y: topY - img.height * s, width: img.width * s, height: img.height * s });
      leftBottom = topY - img.height * s;
    } catch { /* logo optional */ }
  }
  // Title = the payment method (ΤΡΑΠΕΖΙΚΟ ΕΜΒΑΣΜΑ / BANK TRANSFER …), with the receipt
  // kind spelled out underneath so the document still names itself.
  // Hoisted to a local `unknown` first: `payment` is `any`, and a property access on an
  // `any` value cannot be narrowed by a type guard in place.
  const payMethod: unknown = payment.method;
  const title = isPaymentMethod(payMethod) ? PAYMENT_METHOD_TITLE[payMethod][lang] : L.paymentReceipt;
  textR(title, right, topY - 11, 12, bold, ACC);
  textR(L.paymentReceipt, right, topY - 23, 7.5, font, MUTED);

  // ── Issuer identity, home-badged (reference layout) ──
  const iy = Math.min(logo ? leftBottom - 16 : topY - 20, topY - 20);
  drawBadge(page, 'home', M + 9, iy - 9, 9, ACC);
  const rEn = lang === 'en';
  const rBizName = (rEn ? (fs?.business_name_en || fs?.business_name) : fs?.business_name) || '';
  const rBizAddress = rEn ? (fs?.business_address_en || fs?.business_address) : fs?.business_address;
  const rBizCity = rEn ? (fs?.business_city_en || fs?.business_city) : fs?.business_city;
  const rBizTaxOffice = rEn ? (fs?.business_tax_office_en || fs?.business_tax_office) : fs?.business_tax_office;
  text(rBizName, M + 26, iy - 12, 15, bold, INK);
  const issuerLines = [
    [rBizAddress, fs?.business_street_number, fs?.business_postal_code, rBizCity].filter(Boolean).join(', '),
    fs?.business_phone ? `${L.phone} ${fs.business_phone}` : '',
    fs?.business_email || '',
    fs?.business_vat ? `${L.vatNo}: ${fs.business_vat}` : '',
    rBizTaxOffice ? `${L.taxOffice}: ${rBizTaxOffice}` : '',
  ].filter(Boolean) as string[];
  let jy = iy - 26;
  for (const l of issuerLines) {
    for (const wl of wrapText(l, font, 8.5, 300)) { text(wl, M + 26, jy, 8.5, font, MUTED); jy -= 11; }
  }
  y = jy - 10;

  // ── Three icon-headed columns: receipt details · payer/payee · settlement ──
  const colW = (right - M - 20) / 3;
  const colX = [M, M + colW + 10, M + 2 * colW + 20];
  const isOut = payment.direction === 'out';
  const custName = customer ? (customer.name || [customer.first_name, customer.last_name].filter(Boolean).join(' ')) : '—';
  const custCode = customer ? (customer.code || customer.customer_code || customer.customer_number) : null;
  const rawMethod: unknown = payment.method;
  const methodLabel = isPaymentMethod(rawMethod)
    ? PAYMENT_METHOD_LABELS[rawMethod]
    : (rawMethod ? String(rawMethod) : '');

  const receiptLines = [
    `${L.date}: ${fmtDate(payment.paid_at)}`,
    `${L.serial} ${L.paymentReceipt.toLowerCase()}: ${receiptNumber}`,
    orderNumber ? `${L.order}: ${orderNumber}` : '',
    `${L.method}: ${[methodLabel, bankAccountName].filter(Boolean).join(' — ')}`,
    payment.reference ? `${L.reference}: ${payment.reference}` : '',
  ].filter(Boolean) as string[];
  const partyLines = [
    custCode ? `${L.code}: ${custCode}` : '',
    [customer?.street ?? customer?.address, customer?.street_number].filter(Boolean).join(' '),
    [customer?.postal_code, customer?.city].filter(Boolean).join(' '),
    customer?.vat_number ? `${L.vatNo}: ${customer.vat_number}` : '',
    customer?.tax_office ? `${L.taxOffice}: ${customer.tax_office}` : '',
  ].filter(Boolean) as string[];
  const invRefs = [...new Set((allocations ?? []).map((a: any) => a.invoice?.display_number || a.invoice?.internal_number).filter(Boolean))];
  const ordRefs = [...new Set((allocations ?? []).map((a: any) => a.order?.order_number).filter(Boolean))];
  const marks = [...new Set((allocations ?? []).map((a: any) => a.invoice?.fiscal_mark).filter(Boolean))];
  const allocated = (allocations ?? []).reduce((s: number, a: any) => s + Number(a.amount ?? 0), 0);
  const settleLines = [
    invRefs.length ? `${L.invoiceNo}: ${invRefs.join(', ')}` : '',
    ordRefs.length ? `${L.order}: ${ordRefs.join(', ')}` : '',
    (!invRefs.length && !ordRefs.length) ? L.onAccount : '',
    marks.length ? `${L.mark}: ${marks.join(', ')}` : '',
    `${L.allocated}: ${num(allocated)}`,
    Math.abs(Number(payment.amount ?? 0) - allocated) >= 0.01
      ? `${L.unallocated}: ${num(Number(payment.amount ?? 0) - allocated)}${payment.credit_number ? ` (${payment.credit_number})` : ''}` : '',
  ].filter(Boolean) as string[];

  const columns: [BadgeGlyph, string, string, string[]][] = [
    ['order', L.receiptDetails, '', receiptLines],
    ['bill', isOut ? L.paidTo : L.billTo, custName, partyLines],
    ['ship', L.settledDocs, '', settleLines],
  ];
  let colBottom = y;
  for (let i = 0; i < columns.length; i++) {
    const [glyph, header, name, lines] = columns[i];
    const cx = colX[i];
    drawBadge(page, glyph, cx + 8, y - 8, 8, ACC);
    text(header, cx + 22, y - 11, 8, bold, ACC);
    rule(cx + 22, cx + colW, y - 17);
    let cyy = y - 28;
    if (name) { for (const wl of wrapText(name, bold, 9, colW - 4)) { text(wl, cx, cyy, 9, bold, INK); cyy -= 12; } }
    for (const l of lines) {
      for (const wl of wrapText(l, font, 8, colW - 4)) { text(wl, cx, cyy, 8, font, MUTED); cyy -= 10; }
    }
    colBottom = Math.min(colBottom, cyy);
  }
  y = colBottom - 18;

  // ── Settlement table (one row per settled document) ──
  const cDoc = M + 2, cDescr = 130, cMark = 260, cDate = 430, cAmt = right;
  const drawHead = () => {
    page.drawRectangle({ x: M, y: y - 3, width: right - M, height: 15, color: HEADBG });
    text(L.document, cDoc, y, 7.5, bold);
    text(L.itemDescr, cDescr, y, 7.5, bold);
    text(L.mark, cMark, y, 7.5, bold);
    textR(L.date, cDate, y, 7.5, bold);
    textR(L.value, cAmt, y, 7.5, bold);
    y -= 18;
  };
  const newPage = () => { page = pdf.addPage([A4.w, A4.h]); y = A4.h - M; };
  drawHead();

  type Row = { doc: string; descr: string; mark: string; date: string; amount: number };
  const rows: Row[] = (allocations ?? []).map((a: any) => ({
    doc: a.invoice?.display_number || a.invoice?.internal_number || a.supplier_bill?.supplier_bill_number || '—',
    descr: a.invoice ? L.invoiceNo : a.supplier_bill ? L.supplierBill : L.appliedTo,
    mark: a.invoice?.fiscal_mark ?? '',
    date: '',
    amount: Number(a.amount ?? 0),
  }));
  // Money received with nothing (or only partly) allocated still needs a printed line.
  const residual = Math.round((Number(payment.amount ?? 0) - allocated) * 100) / 100;
  if (rows.length === 0 || Math.abs(residual) >= 0.01) {
    rows.push({ doc: '—', descr: L.onAccount, mark: '', date: '', amount: rows.length === 0 ? Number(payment.amount ?? 0) : residual });
  }
  for (const r of rows) {
    const docLines = wrapText(r.doc, font, 8, 92);
    const dLines = wrapText(r.descr, font, 8, 120);
    const mLines = wrapText(r.mark, font, 7.5, 160);
    const rowH = Math.max(13, Math.max(docLines.length, dLines.length, mLines.length, 1) * 10 + 4);
    if (y - rowH < M + 170) { newPage(); drawHead(); }
    let a1 = y; for (const l of docLines) { text(l, cDoc, a1, 8, font, MUTED); a1 -= 10; }
    let a2 = y; for (const l of dLines) { text(l, cDescr, a2, 8); a2 -= 10; }
    let a3 = y; for (const l of mLines) { text(l, cMark, a3, 7.5, font, MUTED); a3 -= 10; }
    textR(r.date, cDate, y, 8, font, MUTED);
    textR(num(r.amount), cAmt, y, 8);
    y -= rowH;
    rule(M, right, y + 4);
  }

  // ── Bottom: remarks (left) · totals stack (right) ──
  if (y < M + 175) newPage();
  y -= 18;
  const totalsX = right - 240;
  const notesW = totalsX - M - 24;

  let ny = y;
  text(L.remarks, M, ny, 9, bold, INK);
  rule(M, M + notesW, ny - 6, 0.6);
  ny -= 20;
  const noteBlocks: [string | null, string][] = [
    [null, payment.notes ? String(payment.notes) : ''],
    [L.orderNotes, orderNotes ? String(orderNotes) : ''],
    [L.inWords, amountInWords(Number(payment.amount), currency, lang)],
  ];
  for (const [head, body] of noteBlocks) {
    if (!body) continue;
    if (head) { text(`${head}:`, M, ny, 8, bold, MUTED); ny -= 11; }
    for (const nl of wrapText(body, font, 8.5, notesW)) { text(nl, M, ny, 8.5, font, MUTED); ny -= 11; }
    ny -= 4;
  }

  let ty = y;
  const totalRow = (k: string, v: string) => {
    text(k, totalsX, ty, 9, font, INK);
    textR(v, right, ty, 9, font, INK);
    rule(totalsX, right, ty - 6);
    ty -= 20;
  };
  totalRow(L.allocated, num(allocated));
  if (Math.abs(residual) >= 0.01) totalRow(L.unallocated, num(residual));
  if (newBalance != null && Number.isFinite(newBalance)) totalRow(L.newBalance, num(newBalance));
  // Large amount, exactly like the reference's "Πληρωτέο Ποσό".
  ty -= 4;
  text(L.amountPaid, totalsX, ty - 12, 10, bold, INK);
  textR(money(payment.amount), right, ty - 18, 22, bold, INK);
  ty -= 34;

  // ── Signature line (received by) ──
  y = Math.min(ny, ty) - 24;
  if (y < M + 40) { newPage(); y = A4.h - M - 40; }
  rule(right - 165, right, y, 0.6);
  textR(L.receivedBy.toUpperCase(), right, y - 11, 7.5, font, MUTED);

  return await pdf.save();
}

// Small line-art glyph inside a circular badge, echoing the reference receipt's section
// icons (home / order / bill-to / ship-to). Drawn from primitives — no icon font needed.
type BadgeGlyph = 'home' | 'order' | 'bill' | 'ship';
function drawBadge(page: PDFPage, glyph: BadgeGlyph, cx: number, cy: number, r: number, color: RGB) {
  page.drawCircle({ x: cx, y: cy, size: r, borderColor: color, borderWidth: 1 });
  const s = r * 0.5; // glyph half-extent
  const line = (x1: number, y1: number, x2: number, y2: number, t = 0.9) =>
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: t, color });
  if (glyph === 'home') {
    line(cx - s, cy, cx, cy + s);                       // left roof
    line(cx, cy + s, cx + s, cy);                       // right roof
    line(cx - s * 0.66, cy, cx - s * 0.66, cy - s);     // left wall
    line(cx + s * 0.66, cy, cx + s * 0.66, cy - s);     // right wall
    line(cx - s * 0.66, cy - s, cx + s * 0.66, cy - s); // floor
  } else if (glyph === 'order') {
    line(cx, cy + s, cx, cy - s * 0.2);                 // stem
    line(cx - s * 0.55, cy - s * 0.15, cx, cy - s * 0.6); // arrowhead left
    line(cx + s * 0.55, cy - s * 0.15, cx, cy - s * 0.6); // arrowhead right
    line(cx - s * 0.85, cy - s * 0.9, cx + s * 0.85, cy - s * 0.9); // tray base
  } else if (glyph === 'bill') {
    page.drawCircle({ x: cx, y: cy + s * 0.45, size: s * 0.4, color }); // head (filled)
    line(cx - s * 0.62, cy - s * 0.15, cx - s * 0.62, cy - s * 0.9);    // left shoulder
    line(cx + s * 0.62, cy - s * 0.15, cx + s * 0.62, cy - s * 0.9);    // right shoulder
    line(cx - s * 0.62, cy - s * 0.15, cx + s * 0.62, cy - s * 0.15);   // shoulders top
  } else {
    // ship: truck (cargo box + cab + two wheels)
    page.drawRectangle({ x: cx - s, y: cy - s * 0.15, width: s * 1.05, height: s * 0.9, borderColor: color, borderWidth: 0.9 });
    page.drawRectangle({ x: cx + s * 0.1, y: cy - s * 0.15, width: s * 0.7, height: s * 0.55, borderColor: color, borderWidth: 0.9 });
    page.drawCircle({ x: cx - s * 0.5, y: cy - s * 0.32, size: s * 0.22, color });
    page.drawCircle({ x: cx + s * 0.5, y: cy - s * 0.32, size: s * 0.22, color });
  }
}

// Draw a QR code (from a URL) as filled squares — no image dependency.
function drawQr(page: PDFPage, data: string, x: number, y: number, size: number) {
  const qr = qrcode(0, 'M');
  qr.addData(data);
  qr.make();
  const count = qr.getModuleCount();
  const cell = size / count;
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        page.drawRectangle({ x: x + c * cell, y: y + size - (r + 1) * cell, width: cell, height: cell, color: rgb(0, 0, 0) });
      }
    }
  }
}
