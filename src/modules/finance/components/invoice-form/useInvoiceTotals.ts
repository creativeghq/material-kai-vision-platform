import { useCallback, useEffect, useMemo, useRef } from 'react';
import { isServiceDocType } from '@/modules/finance/issuableDocTypes';
import { supabase } from '@/integrations/supabase/client';
import { invoicingSetupService } from '@/services/invoicingSetupService';
import { vatPctForCat, extractNet } from '@/modules/finance/services/financeService';
import { round2, lineVat, lineDiscountAmount } from '@/modules/finance/lib/vatMath';
import {
  buyerIsConsumer as isConsumerBuyer, supplyKindOf, mydataSalesDocumentType, documentTakesWithholding,
  saleRegimeIsZeroRated, mydataSaleRegimeExemption,
} from '@/modules/finance/utils/salesDocumentKind';
import { buyerPlace, saleRegimeForCountry } from '@/lib/vatCountries';
import type { ExemptionBuyer } from '@/lib/mydataExemptionCategories';
import { vatCatRequiresExemption } from '@/modules/finance/vatVocabulary';
import { normalizeVat } from '@/services/crm/vatNormalize';
import { parseDecimalOr } from '@/utils/decimal';
import { mydataTaxPayableDelta } from '@/modules/finance/mydataTaxPayable';
import {
  MYDATA_INFORMATIONAL_INCOME_TYPES, mydataIncomeClassificationType,
  mydataIncomeClassificationCategory, mydataIncomeTypeAllowed,
} from '@/services/fiscal/fiscalVocabulary';
import { useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import type { LineItem, TaxRef, DocTaxRow } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { taxAmountOf } from '@/modules/finance/components/invoice-form/invoiceFormShared';
import { useInvoiceLoad } from '@/modules/finance/components/invoice-form/useInvoiceLoad';
import { useInvoiceLines } from '@/modules/finance/components/invoice-form/useInvoiceLines';
import type { InvoiceState } from '@/modules/finance/components/invoice-form/useInvoiceState';

/** Totals, taxes, the document type and what blocks issuing. */
export function useInvoiceTotals(h: InvoiceState & ReturnType<typeof useInvoiceLoad> & ReturnType<typeof useInvoiceLines>) {
  const {
    workspaceId, open, initialCustomFields, editInvoiceId, toast, editing, customer, customerAddr,
    setCustomerAddr, addrUnitId, riskRules, buyerOutstanding, paidUpfront, cashPct, issuer, documentType,
    setDocumentType, docTypePinned, activityCode, currency, vatRate, withholdingCode, setWithholdingCode,
    withholdingAmount, setWithholdingAmount, pricesIncludeVat, digitalFee, submitNow, setDocTypes,
    offDocTypes, setOffDocTypes, incTypes, withholdings, docTaxes, feesRefs, stampRefs, otherTaxRefs,
    docDefaults, setGIncType, setGIncCat, lines, setLines,
  } = h;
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

  return {
    discountOf, lineNetOf, lineVatOf, discountExceedsLine, refsForTaxType, docTaxAmountOf, lineTaxesUsed,
    totals, addressGap, buyerRisk, buyerIsConsumer, kadOptions, chosenKad, serviceDoc, supplyKind,
    exemptionBuyerOf, saleRegime, proposedDocType, zeroRated, offType, turnOnType, takesWithholding,
    isExpenseDoc, applyDocDefault, incomeOf, allowedIncTypes, newCustomFields,
  };
}
