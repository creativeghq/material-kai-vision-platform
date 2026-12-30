import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { mydataExemptionLabel } from '@/lib/mydataExemptionCategories';
import { financeService, formatMoney, type InvoiceItem, type InvoiceLineCost, type InvoiceWithItems } from '@/modules/finance/services/financeService';
import { vatPctForCat } from '@/modules/finance/vatVocabulary';
import { formatNumber, parseDecimal } from '@/utils/decimal';

interface Props {
  invoice: InvoiceWithItems;
  canEditCost: boolean;
  onCostSaved: (itemId: string, cost: InvoiceLineCost) => void;
  /** The totals block under the lines. */
  children: React.ReactNode;
}

const CostCell: React.FC<{ item: InvoiceItem; currency: string; canEdit: boolean; onSaved: Props['onCostSaved'] }> = ({ item, currency, canEdit, onSaved }) => {
  const { toast } = useToast();
  const saved = item.unit_cost_snapshot == null ? '' : String(item.unit_cost_snapshot);
  const [value, setValue] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(saved), [saved]);
  if (!canEdit) return <>{item.unit_cost_snapshot == null ? '—' : formatMoney(item.unit_cost_snapshot, currency)}</>;

  const save = async () => {
    const text = value.trim();
    if (text === saved || busy) return;
    const cost = text === '' ? null : parseDecimal(text);
    if (text !== '' && (cost == null || cost < 0)) {
      toast({ title: 'Enter the cost as a number', description: 'For example 12.50. Leave it empty if you do not know it.', variant: 'destructive' });
      setValue(saved);
      return;
    }
    setBusy(true);
    try {
      onSaved(item.id, await financeService.setInvoiceLineCost(item.id, cost));
    } catch (err) {
      setValue(saved);
      toast({ title: 'The cost was not saved', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally { setBusy(false); }
  };
  return (
    <Input
      aria-label={`Your cost per unit: ${item.description ?? 'line'}`} className="ml-auto h-8 w-24 text-right tabular-nums" type="text" inputMode="decimal"
      placeholder="Add cost" value={value} disabled={busy} onChange={(e) => setValue(e.target.value)} onBlur={() => void save()}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setValue(saved); }}
    />
  );
};

/** The invoice's lines with the columns of the invoice form, plus our own cost and profit. */
export const InvoiceLinesCard: React.FC<Props> = ({ invoice, canEditCost, onCostSaved, children }) => {
  const cur = invoice.currency;
  const detailsOf = (it: InvoiceItem) => {
    const amount = (label: string, n: number | null | undefined) => (Number(n) ? `${label} ${formatMoney(Number(n), cur)}` : null);
    return [
      it.sku ? `SKU ${it.sku}` : null,
      [it.selected_size, it.selected_color].filter(Boolean).join(' · ') || null,
      it.vat_exemption_category != null ? `0% VAT reason ${it.vat_exemption_category}: ${mydataExemptionLabel(it.vat_exemption_category) ?? ''}` : null,
      [it.income_classification_type, it.income_classification_category].filter(Boolean).join(' · ') || null,
      amount('Fees', it.fees_amount), amount('Stamp duty', it.stamp_duty_amount), amount('Other taxes', it.other_taxes_amount),
      amount('Withholding', it.withheld_amount), amount('Deductions', it.deductions_amount),
      it.line_comments || null,
    ].filter((d): d is string => !!d);
  };
  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3">
        <CardTitle>Items / Services</CardTitle>
        <CardDescription>Your Cost and Margin are only for you. They are never printed or sent to myDATA.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="bg-surface-sunken text-xs font-semibold text-muted-foreground">
              <tr className="border-b border-hairline">
                <th className="px-4 py-2 text-left">Description</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-left">Unit</th>
                <th className="px-3 py-2 text-right">Price / Unit</th>
                <th className="px-3 py-2 text-right">Line Discount</th>
                <th className="px-3 py-2 text-right">VAT</th>
                <th className="px-3 py-2 text-right">Net</th>
                <th className="px-3 py-2 text-right">Total incl. VAT</th>
                <th className="px-3 py-2 text-right">Your Cost / Unit</th>
                <th className="px-4 py-2 text-right">Margin</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items.length === 0 && (
                <tr><td colSpan={10} className="px-4 py-6 text-center text-muted-foreground">No line items.</td></tr>
              )}
              {invoice.items.map((it) => {
                const net = Number(it.net_value ?? it.line_total);
                const margin = it.line_margin;
                return (
                  <tr key={it.id} className="border-b border-hairline align-top">
                    <td className="min-w-56 px-4 py-3">
                      {it.description ?? '(no description)'}
                      {detailsOf(it).map((d) => <span key={d} className="block text-xs text-muted-foreground">{d}</span>)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(it.quantity)}</td>
                    <td className="px-3 py-3">{it.unit || '—'}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatMoney(it.unit_price, cur)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{Number(it.discounted_price) ? `− ${formatMoney(Number(it.discounted_price), cur)}` : '—'}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{vatPctForCat(it.vat_category, Number(invoice.vat_rate ?? 0))}%</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatMoney(net, cur)}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">{formatMoney(net + Number(it.vat_amount ?? 0), cur)}</td>
                    <td className="px-3 py-2 text-right tabular-nums"><CostCell item={it} currency={cur} canEdit={canEditCost} onSaved={onCostSaved} /></td>
                    <td className={`px-4 py-3 text-right font-medium tabular-nums ${margin != null && margin < 0 ? 'text-destructive' : ''}`}>
                      {margin == null ? '—' : formatMoney(margin, cur)}
                      {margin != null && net > 0 && <span className="block text-xs font-normal text-muted-foreground">{((margin / net) * 100).toFixed(1)}%</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {children}
      </CardContent>
    </Card>
  );
};
