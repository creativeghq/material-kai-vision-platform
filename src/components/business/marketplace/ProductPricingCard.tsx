/** How this product is sold: through the platform or for reference, and the catalogue discount shown on it. */
import React, { useId, useEffect, useState } from 'react';
import { Loader2, Save, Tag } from 'lucide-react';
import { Label } from '@/components/core/ui/label';
import { Input } from '@/components/core/ui/input';
import { Button } from '@/components/core/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';

type SupplyMode = 'platform_sold' | 'reference_only';

export const ProductPricingCard: React.FC<{ productId: string }> = ({ productId }) => {
  const uid = useId();
  const { toast } = useToast();
  const { activeWorkspace, activeWorkspaceId } = useWorkspace();
  const { canSupplyProducts } = usePermissions();

  const [eligible, setEligible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [discountPct, setDiscountPct] = useState('');
  const [supplyMode, setSupplyMode] = useState<SupplyMode>('platform_sold');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data: prod } = await supabase.from('products')
        .select('workspace_id, supply_mode').eq('id', productId).maybeSingle();
      // Price-owner = root operator, or the workspace that owns this product.
      const isPriceOwner = !!activeWorkspace?.isRoot || prod?.workspace_id === activeWorkspaceId;
      if (cancelled) return;
      if (!isPriceOwner || !activeWorkspaceId) { setEligible(false); setLoading(false); return; }
      const { data: price, error } = await supabase.from('product_prices').select('discount_percent')
        .eq('product_id', productId).eq('workspace_id', activeWorkspaceId).is('variant_key', null).maybeSingle();
      if (cancelled) return;
      setDiscountPct(price?.discount_percent != null ? String(price.discount_percent) : '');
      setSupplyMode((prod?.supply_mode as SupplyMode | null) || 'platform_sold');
      setEligible(!error);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [productId, activeWorkspaceId, activeWorkspace?.isRoot]);

  const save = async () => {
    if (!activeWorkspaceId) return;
    setSaving(true);
    try {
      // Only the discount is named, so the price, unit and currency on the row stay as they are.
      const { error: priceErr } = await supabase.from('product_prices').upsert({
        workspace_id: activeWorkspaceId,
        product_id: productId,
        variant_key: null,
        discount_percent: discountPct ? Number(discountPct) : null,
      }, { onConflict: 'workspace_id,product_id,variant_key' });
      if (priceErr) throw priceErr;
      const { error: modeErr } = await supabase.from('products').update({ supply_mode: supplyMode }).eq('id', productId);
      if (modeErr) throw modeErr;
      toast({ title: 'Selling settings saved' });
    } catch (err) {
      toast({ title: 'Save failed', description: (err as Error)?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  if (!canSupplyProducts || loading || !eligible) return null;

  return (
    <div className="rounded-md border border-hairline p-3 space-y-2">
      <div className="text-xs font-medium flex items-center gap-1">
        <Tag className="h-3.5 w-3.5 text-primary" /> Selling Settings
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${uid}-supply-mode`} className="text-xs">Supply Mode</Label>
          <Select value={supplyMode} onValueChange={(v) => setSupplyMode(v as SupplyMode)}>
            <SelectTrigger id={`${uid}-supply-mode`} className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="platform_sold">Platform-Sold (Invoiced Through the Platform)</SelectItem>
              <SelectItem value="reference_only">Reference Only (Shown, Sold off the Platform)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-discount-pct`} className="text-xs">Catalogue Discount %</Label>
          <Input id={`${uid}-discount-pct`} className="h-8 text-xs" type="number" step="0.5" min="0" max="100" value={discountPct}
            onChange={(e) => setDiscountPct(e.target.value)} placeholder="0" />
          <p className="text-xs text-muted-foreground">Kept on the catalogue price only. Quotes use the customer’s own discount.</p>
        </div>
      </div>
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Save className="h-3 w-3 mr-1" />} Save settings
        </Button>
      </div>
    </div>
  );
};
