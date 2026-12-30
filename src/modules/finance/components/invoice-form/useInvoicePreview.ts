import { useMemo } from 'react';
import { formatShipAddress } from '@/modules/finance/components/ShipAddressFields';
import { vatPctForCat } from '@/modules/finance/services/financeService';
import { round2 } from '@/modules/finance/lib/vatMath';
import { mydataDocNumber } from '@/modules/finance/documentNumber';
import {
  DEFAULT_TEMPLATE_ID, resolveColors, getTemplateSpec, buildInvoiceRenderData,
} from '@/modules/finance/invoice-templates';
import { parseDecimalOr } from '@/utils/decimal';
import { toLocalISODate } from '@/utils/datetime';
import { useInvoiceLoad } from '@/modules/finance/components/invoice-form/useInvoiceLoad';
import { useInvoiceLines } from '@/modules/finance/components/invoice-form/useInvoiceLines';
import { useInvoiceTotals } from '@/modules/finance/components/invoice-form/useInvoiceTotals';
import { useInvoiceSave } from '@/modules/finance/components/invoice-form/useInvoiceSave';
import type { InvoiceState } from '@/modules/finance/components/invoice-form/useInvoiceState';

/** The data the live preview draws. */
export function useInvoicePreview(h: InvoiceState & ReturnType<typeof useInvoiceLoad> & ReturnType<typeof useInvoiceLines> & ReturnType<typeof useInvoiceTotals> & ReturnType<typeof useInvoiceSave>) {
  const {
    customer, customerAddr, paidUpfront, cashPct, issuer, previewBanks, documentType, currency, vatRate,
    paymentTermsDays, issueDate, notes, paymentMethodCode, paymentMethodInfo, selfBillSupplierId,
    selfBillSupplierRow, relatedDocument, printTerms, printOnlineCode, infoBox, logoMode, nextNumber,
    docTaxes, lines, hasShipping, fromAddr, toAddr, vehicleNumber, movePurpose, discountOf, lineNetOf,
    refsForTaxType, docTaxAmountOf, totals, chosenKad,
  } = h;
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

  return {
    previewSpec, previewColors, dueDatePreview, previewData, itemCount,
  };
}
