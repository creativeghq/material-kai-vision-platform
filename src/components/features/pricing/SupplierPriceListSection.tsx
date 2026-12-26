/** The supplier price-list rows that apply to this product. Picking one fills the price card above. */
import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, Sparkles, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { productPricingService, type PriceDraft, type SupplierPriceRow, type SupplierPrices } from '@/services/productPricingService';
import { formatMoney } from '@/utils/decimal';

interface Props {
  productId: string;
  onUse: (draft: PriceDraft) => void;
  onAskAi: () => void;
}

const MATCH: Record<SupplierPriceRow['match'], { label: string; variant: 'success' | 'neutral' }> = {
  code: { label: 'Product Code', variant: 'success' },
  name: { label: 'Product Name', variant: 'success' },
  size: { label: 'Any Series, This Size', variant: 'neutral' },
};

const EMPTY: Record<Exclude<SupplierPrices['status'], 'ok'>, (factory: string | null) => [string, string]> = {
  no_factory: () => ['No factory on this product', 'Set the factory first. Its price lists are then matched here.'],
  no_price_list: (f) => [`No price list from ${f}`, 'Add one in the Knowledge Base, or type the price above.'],
  no_match: (f) => ['Not in the price lists', `We have price lists from ${f}, but none names this product, its code or its size.`],
};

const docLabel = (r: SupplierPriceRow) =>
  [...new Set((r.doc_title ?? 'price list').replace(/^pricing-/, '').split('-'))].join(' ');

export const SupplierPriceListSection: React.FC<Props> = ({ productId, onUse, onAskAi }) => {
  const [data, setData] = useState<SupplierPrices | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    setFailed(false); setData(null); setShowAll(false);
    try {
      const next = await productPricingService.supplierPrices(productId);
      if (isCurrent()) setData(next);
    } catch { if (isCurrent()) setFailed(true); }
  }, [productId]);
  useEffect(() => {
    let live = true;
    void load(() => live);
    return () => { live = false; };
  }, [load]);

  const askAi = (
    <Button size="sm" variant="outline" onClick={onAskAi}>
      <Sparkles className="h-3.5 w-3.5 mr-1" /> Find with AI
    </Button>
  );

  const rows = data?.rows ?? [];
  const named = rows.some((r) => r.match !== 'size' && r.grade === 'standard');
  const main = rows.filter((r) => r.grade === 'standard' && (!named || r.match !== 'size'));
  const shown = showAll || main.length === 0 ? rows : main;

  const use = (r: SupplierPriceRow) => onUse({
    cost: r.net_cost, retail: r.list_price, unit: r.unit, currency: r.currency,
    variant: r.variant ?? {}, docId: r.doc_id, source: `${r.supplier}, ${docLabel(r)}`,
  });

  return (
    <section className="rounded-md border border-hairline bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <div>
          <h4 className="text-sm font-semibold">Supplier Price List</h4>
          <p className="text-xs text-muted-foreground">
            Prices before VAT. Net cost already has your agreed discount taken off.
          </p>
        </div>
        {data?.status === 'ok' && askAi}
      </div>

      {failed ? (
        <HubEmptyState variant="error" title="The price lists could not be read"
          action={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try again</Button>} />
      ) : !data ? (
        <div className="flex justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
      ) : data.status !== 'ok' ? (
        <HubEmptyState icon={FileText} title={EMPTY[data.status](data.factory)[0]}
          description={EMPTY[data.status](data.factory)[1]} action={askAi} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Price List Item</TableHead>
                <TableHead>Matched By</TableHead>
                <TableHead className="text-right">List Price</TableHead>
                <TableHead className="text-right">Discount</TableHead>
                <TableHead className="text-right">Net Cost</TableHead>
                <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.row_id}>
                  <TableCell className="min-w-[14rem]">
                    <div className="text-xs font-medium">{r.item_text}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.price_label, docLabel(r), r.effective_date].filter(Boolean).join(' · ')}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant={MATCH[r.match].variant}>{MATCH[r.match].label}</Badge>
                      {!r.size_ok && r.sizes.length > 0 && <Badge variant="warning">Other Size</Badge>}
                      {r.grade !== 'standard' && <Badge variant="warning">Second Quality</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.list_price != null ? formatMoney(r.list_price, r.currency) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.discounts.length ? r.discounts.map((d) => `${d}%`).join(' + ') : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <div className="font-semibold">{r.net_cost != null ? formatMoney(r.net_cost, r.currency) : '—'}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.net_cost == null ? 'no discount on file' : r.unit ? `per ${r.unit}` : 'unit not stated'}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    {/* A row for a size this product does not have (a step, a skirting) has no line to price. */}
                    <Button size="sm" variant="outline" disabled={!r.size_ok && r.sizes.length > 0}
                      title={!r.size_ok && r.sizes.length > 0 ? 'This product does not list that size' : undefined}
                      onClick={() => use(r)}>Use this price</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {main.length > 0 && main.length < rows.length && (
            <div className="border-t border-hairline px-3 py-2">
              <Button size="sm" variant="ghost" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show the best matches only' : `Show ${rows.length - main.length} less certain or second-quality prices`}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
};

export default SupplierPriceListSection;
