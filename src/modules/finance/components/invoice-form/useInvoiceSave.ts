import { domesticTypeWithForeignCause } from '@/modules/finance/issuableDocTypes';
import { supabase } from '@/integrations/supabase/client';
import { editBuyerToastAction } from '@/modules/finance/components/editBuyerToastAction';
import {
  isCompleteShipAddress, formatShipAddress, type ShipAddress,
} from '@/modules/finance/components/ShipAddressFields';
import { financeService, vatPctForCat, extractNet } from '@/modules/finance/services/financeService';
import { round2 } from '@/modules/finance/lib/vatMath';
import { mydataSalesDocumentType } from '@/modules/finance/utils/salesDocumentKind';
import { exemptionFit } from '@/lib/mydataExemptionCategories';
import { DEFAULT_TEMPLATE_ID, resolveColors } from '@/modules/finance/invoice-templates';
import { fiscalConnectorService } from '@/services/fiscalConnectorService';
import { parseDecimalOr } from '@/utils/decimal';
import { lineIdentityService } from '@/services/lineIdentityService';
import type { LineItem } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { DETAIL_TYPE_DOC_CODES, taxAmountOf } from '@/modules/finance/components/invoice-form/invoiceFormShared';
import { useInvoiceLoad } from '@/modules/finance/components/invoice-form/useInvoiceLoad';
import { useInvoiceLines } from '@/modules/finance/components/invoice-form/useInvoiceLines';
import { useInvoiceTotals } from '@/modules/finance/components/invoice-form/useInvoiceTotals';
import type { InvoiceState } from '@/modules/finance/components/invoice-form/useInvoiceState';

const shipColumns = (prefix: 'ship_from' | 'ship_to', a: ShipAddress | null) => ({
  [`${prefix}_street`]: a?.street.trim() || null, [`${prefix}_number`]: a?.number.trim() || null,
  [`${prefix}_postal`]: a?.postal.trim() || null, [`${prefix}_city`]: a?.city.trim() || null,
});

/** Save, issue and send. */
export function useInvoiceSave(h: InvoiceState & ReturnType<typeof useInvoiceLoad> & ReturnType<typeof useInvoiceLines> & ReturnType<typeof useInvoiceTotals>) {
  const {
    workspaceId, onCreated, editInvoiceId, toast, setTopUpRequest, setBusy, editing, identityLocked,
    setTab, customer, customerAddr, addrUnitId, paidUpfront, cashPct, documentType, currency, vatRate,
    paymentTermsDays, issueDate, notes, categoryId, branchCode, docLanguage, withholdingCode,
    paymentMethodCode, paymentMethodInfo, vatSuspension, selfPricing, selfBillSupplierId, exchangeRate,
    pricesIncludeVat, digitalFee, relatedDocument, printTerms, includeInMyf, excludeFromPnl,
    printOnlineCode, infoBox, logoMode, submitNow, sendEmail, moveStock, chosenSeriesId, expenseType,
    expenseCategory, docTaxes, feesRefs, stampRefs, otherTaxRefs, lines, hasShipping, fromAddr, toAddr,
    transportDate, transportTime, vehicleNumber, responsible, movePurpose, isB2g, b2gContractRef,
    b2gBuyerRef, b2gBuyerReg, b2gBuyerIdentifier, b2gBudgetIdentifier, b2gDueDate, b2gCpv, b2gPoRef,
    discountForAll, discountOf, lineNetOf, lineVatOf, discountExceedsLine, refsForTaxType,
    docTaxAmountOf, lineTaxesUsed, totals, buyerRisk, chosenKad, serviceDoc, exemptionBuyerOf,
    saleRegime, offType, isExpenseDoc, incomeOf, newCustomFields,
  } = h;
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

  return {
    handleSave,
  };
}
