import React from 'react';
import { InfoHint } from '@/components/core/ui/info-hint';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { TabsContent } from '@/components/core/ui/tabs';
import {
  MYDATA_TAX_TYPE_LABEL, MYDATA_TAX_TYPE_REF_CATEGORY, defaultReducesPayable,
} from '@/modules/finance/mydataTaxPayable';
import { OptionCheck, isDerivedCat, taxOptionLabel } from '@/modules/finance/components/invoice-form/invoiceFormShared';
import type { DocTaxRow } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import type { InvoiceForm } from '@/modules/finance/components/invoice-form/useInvoiceForm';

/** Withholding, other taxes and payment. */
export const InvoiceTaxesTab: React.FC<{ h: InvoiceForm }> = ({ h }) => {
  const {
    uid, identityLocked, setCustomer, currency, withholdingCode, setWithholdingCode, withholdingAmount,
    setWithholdingAmount, paymentMethodCode, setPaymentMethodCode, paymentMethodInfo,
    setPaymentMethodInfo, vatSuspension, setVatSuspension, selfPricing, setSelfPricing,
    selfBillSupplierId, setSelfBillSupplierId, selfBillSuppliers, exchangeRate, setExchangeRate,
    paymentMethods, digitalFee, setDigitalFee, expTypes, expCats, expenseType, setExpenseType,
    expenseCategory, setExpenseCategory, withholdings, docTaxes, setDocTaxes, refsForTaxType,
    docTaxAmountOf, lineTaxesUsed, totals, takesWithholding, isExpenseDoc,
  } = h;
  return (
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
  );
};
