/** What we pay, what we sell for and the margin, for the whole product or one size of it. */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { Input } from '@/components/core/ui/input';
import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { supabase } from '@/integrations/supabase/client';
import { LineIdentityPicker } from '@/components/business/lines/LineIdentityPicker';
import { variantKey, formatVariantKey } from '@/services/lineIdentityRules';
import { marketplacePricingService, type WorkspacePrice } from '@/services/marketplacePricingService';
import { productPricingService, type PriceDraft } from '@/services/productPricingService';
import { parseDecimal, formatMoney } from '@/utils/decimal';

interface Props {
  productId: string;
  /** A price chosen in the supplier list or the lookup drawer. Nothing is saved until Save. */
  draft?: PriceDraft | null;
}

const asText = (n: number | null | undefined) => (n != null ? String(n) : '');

export const ProductPricePanel: React.FC<Props> = ({ productId, draft }) => {
  const uid = useId();
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [price, setPrice] = useState<WorkspacePrice | null>(null);
  const [attrs, setAttrs] = useState<Record<string, string>>({});
  const [cost, setCost] = useState('');
  const [retail, setRetail] = useState('');
  const [unit, setUnit] = useState('');
  const [loaded, setLoaded] = useState({ cost: '', retail: '' });
  const [sized, setSized] = useState<Array<{ key: string; list_price: number | null }>>([]);
  const [filled, setFilled] = useState<PriceDraft | null>(null);
  const pending = useRef<PriceDraft | null>(null);
  const vkey = variantKey(attrs);

  useEffect(() => {
    if (!draft) return;
    pending.current = draft;
    setAttrs(draft.variant);
  }, [draft]);

  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!activeWorkspaceId) { setLoading(false); return; }
    setLoading(true);
    try {
      const [p, rows] = await Promise.all([
        marketplacePricingService.getProductPrice(activeWorkspaceId, productId, { variantKey: vkey }),
        supabase.from('product_prices').select('variant_key, list_price')
          .eq('workspace_id', activeWorkspaceId).eq('product_id', productId),
      ]);
      if (rows.error) throw rows.error;
      if (!isCurrent()) return;
      const now = { cost: asText(p?.cost_basis), retail: asText(p?.retail) };
      setPrice(p);
      setLoaded(now);
      setSized((rows.data ?? []).filter((r) => !!r.variant_key)
        .map((r) => ({ key: r.variant_key as string, list_price: r.list_price })));
      const d = pending.current && variantKey(pending.current.variant) === vkey ? pending.current : null;
      setFilled(d);
      setCost(d?.cost != null ? String(d.cost) : now.cost);
      setRetail(d?.retail != null ? String(d.retail) : now.retail);
      setUnit(d?.unit ?? p?.price_unit ?? '');
    } catch (e) {
      if (isCurrent()) toast({ title: 'Failed to load pricing', description: (e as Error)?.message, variant: 'destructive' });
    } finally { if (isCurrent()) setLoading(false); }
  }, [activeWorkspaceId, productId, vkey, toast]);

  useEffect(() => {
    let live = true;
    void load(() => live);
    return () => { live = false; };
  }, [load, draft]);

  const cur = filled?.currency ?? price?.currency ?? 'EUR';
  const costNum = parseDecimal(cost);
  const retailNum = parseDecimal(retail);
  const ownsCost = price?.owner_workspace_id === activeWorkspaceId;
  const margin = retailNum != null && costNum != null ? Math.round((retailNum - costNum) * 100) / 100 : null;
  const marginPct = margin != null && costNum ? Math.round((margin / costNum) * 1000) / 10 : null;
  const noMargin = margin != null && margin <= 0;

  const save = async () => {
    if (!activeWorkspaceId) return;
    if ((cost.trim() && costNum == null) || (retail.trim() && retailNum == null)) {
      toast({ title: 'Enter prices as numbers', variant: 'destructive' });
      return;
    }
    if (filled && price && (price.cost_basis != null || price.retail != null) && filled.currency !== price.currency) {
      toast({
        title: 'Different currency', variant: 'destructive',
        description: `This product is priced in ${price.currency} and the list is in ${filled.currency}. Convert the price first.`,
      });
      return;
    }
    setSaving(true);
    try {
      await productPricingService.savePrice({
        workspaceId: activeWorkspaceId, productId, variantKey: vkey,
        cost: ownsCost && cost !== loaded.cost ? costNum : undefined,
        retail: retail !== loaded.retail ? retailNum : undefined,
        unit: unit.trim() || null, currency: cur,
        docId: filled?.docId, source: filled?.source,
      });
      pending.current = null;
      toast({ title: 'Price saved', description: vkey ? `For ${formatVariantKey(vkey)}` : undefined });
      await load(() => true);
    } catch (e) {
      toast({ title: 'Save failed', description: (e as Error)?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <div className="rounded-md border border-hairline bg-card p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Price for</span>
        <span className="font-medium">{vkey ? formatVariantKey(vkey) : 'the whole product'}</span>
        <LineIdentityPicker productId={productId} value={attrs}
          onChange={(next) => { pending.current = null; setAttrs(next.selected_attributes); }} />
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </div>

      {filled && (
        <p role="status" className="rounded-sm border border-primary/40 bg-primary/5 px-2.5 py-1.5 text-xs">
          Filled in from {filled.source}. Check it and press Save price.
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor={`${uid}-cost`} className="text-xs">Our Cost</Label>
          <Input id={`${uid}-cost`} className="h-8 text-sm tabular-nums" inputMode="decimal" value={cost}
            disabled={!ownsCost} onChange={(e) => setCost(e.target.value)} placeholder="Not set" />
          <p className="text-xs text-muted-foreground">{ownsCost ? 'What we pay, before VAT' : 'Comes from the supplier of this product'}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-retail`} className="text-xs">Retail Price</Label>
          <Input id={`${uid}-retail`} className="h-8 text-sm tabular-nums" inputMode="decimal" value={retail}
            onChange={(e) => setRetail(e.target.value)} placeholder="From markup" />
          <p className="text-xs text-muted-foreground">
            {retail.trim() && (retail !== loaded.retail || price?.retail_source === 'list_price') ? 'Fixed price' : 'From your markup rules'}
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-unit`} className="text-xs">Unit</Label>
          <Input id={`${uid}-unit`} className="h-8 text-sm" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="m², piece…" />
        </div>
        <div className="space-y-1">
          <div className="text-xs font-medium">Margin</div>
          <div className={`h-8 text-base font-semibold tabular-nums ${noMargin ? 'text-destructive' : ''}`}>
            {formatMoney(margin, cur)}{marginPct != null && <span className="ml-1.5 text-xs font-normal">{marginPct}%</span>}
          </div>
          {noMargin && <p className="text-xs text-destructive">Retail is not above our cost.</p>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {sized.map((s) => (
          <span key={s.key} className="rounded-sm bg-surface-sunken px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
            {formatVariantKey(s.key)}{s.list_price != null ? ` · ${formatMoney(s.list_price, cur)}` : ''}
          </span>
        ))}
        <Button size="sm" onClick={save} disabled={saving || loading} className="ml-auto">
          {saving ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1" />} Save price
        </Button>
      </div>
    </div>
  );
};

export default ProductPricePanel;
