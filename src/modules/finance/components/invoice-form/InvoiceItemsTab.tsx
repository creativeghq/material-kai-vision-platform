import React from 'react';
import { Plus, Trash2, ChevronDown, ChevronRight, Package, Wrench, Percent, Banknote } from 'lucide-react';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormSection } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Badge } from '@/components/core/ui/badge';
import { TabsContent } from '@/components/core/ui/tabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { formatMoney, VAT_CATEGORIES, vatPctForCat } from '@/modules/finance/services/financeService';
import { suggestVatExemption } from '@/modules/finance/utils/vatExemptionRules';
import { LineVatExemption } from '@/modules/finance/components/LineVatExemption';
import { parseDecimalOr } from '@/utils/decimal';
import { LineIdentityPicker } from '@/components/business/lines/LineIdentityPicker';
import { UNIT_LABEL_BY_CODE } from '@/modules/finance/invoice-templates/labels';
import type { LineItem } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import {
  DETAIL_TYPE_DOC_CODES, taxAmountOf, isDerivedCat, taxOptionLabel, PRODUCT_SUGGEST_MIN,
} from '@/modules/finance/components/invoice-form/invoiceFormShared';
import type { InvoiceForm } from '@/modules/finance/components/invoice-form/useInvoiceForm';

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

/** The rows. */
export const InvoiceItemsTab: React.FC<{ h: InvoiceForm }> = ({ h }) => {
  const {
    uid, customerAddr, documentType, currency, vatRate, pricesIncludeVat, setPricesIncludeVat, incCats,
    units, feesRefs, stampRefs, otherTaxRefs, gUnit, setGUnit, gVat, setGVat, gIncType, setGIncType,
    gIncCat, setGIncCat, lines, setLines, prodSearch, setProdSearch, prodResults, setProdResults,
    prodImages, prodOpenRow, setProdOpenRow, update, stockLabel, offerDiscountToAll, addLine, removeLine,
    applyGlobal, changeVariant, pickProduct, pickService, matchedServices, discountOf, lineNetOf,
    discountExceedsLine, exemptionBuyerOf, incomeOf, allowedIncTypes,
  } = h;
  return (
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
                Row Defaults{(gUnit || gVat || gIncType || gIncCat) ? ' •' : ''}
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
          <Button size="sm" variant="outline" onClick={addLine}><Plus className="h-3 w-3 mr-1" /> Add Row</Button>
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
  );
};
