import React, { useEffect, useState } from 'react';
import { Loader2, Search, Package, PackagePlus } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useQuotaErrorHandler } from '@/hooks/useQuotaErrorHandler';
import { supabase } from '@/integrations/supabase/client';
import { warehouseService } from '@/services/warehouseService';

export const LineStockDialog: React.FC<{
  workspaceId: string;
  label: string;
  unitCode: string | null;
  unitCost: number | null;
  currentProductId: string | null;
  currentProductName: string | null;
  updateWarehouse: boolean;
  supplierCompanyId: string | null;
  onClose: () => void;
  onApply: (patch: { productId?: string | null; updateWarehouse?: boolean }, note: string) => void;
}> = ({ workspaceId, label, unitCode, unitCost, currentProductId, currentProductName, updateWarehouse, supplierCompanyId, onClose, onApply }) => {
  const { toast } = useToast();
  const handleQuota = useQuotaErrorHandler();
  const [term, setTerm] = useState(label);
  const [opts, setOpts] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = term.trim();
    if (t.length < 2) { setOpts([]); return; }
    const h = setTimeout(async () => {
      // Workspace-scoped, like the new-order line search — RLS alone should never be the only
      // thing standing between this box and another tenant's catalog.
      const { data } = await supabase.from('products').select('id, name')
        .eq('workspace_id', workspaceId).ilike('name', `%${t}%`).limit(8);
      setOpts((data ?? []) as Array<{ id: string; name: string }>);
    }, 200);
    return () => clearTimeout(h);
  }, [term, workspaceId]);

  const createAndLink = async () => {
    const name = term.trim() || label;
    setBusy(true);
    try {
      // The line already knows the unit and what we paid — carrying them over means the new
      // product arrives costed and measured instead of as a bare name someone has to finish.
      const productId = await warehouseService.createProduct({
        workspaceId, name, itemType: 'good',
        unit: unitCode || null,
        cost: unitCost != null && unitCost > 0 ? unitCost : null,
      });
      if (supplierCompanyId) {
        // The success message below says "and linked" — so this write has to have happened.
        // supabase-js resolves on an RLS denial instead of throwing, so discarding the result
        // let the product be created with no supplier while the toast claimed otherwise (#347).
        const { error: linkErr } = await supabase.from('products')
          .update({ supplier_company_id: supplierCompanyId })
          .eq('id', productId).is('supplier_company_id', null);
        if (linkErr) throw linkErr;
      }
      onApply({ productId, updateWarehouse: true }, `“${name}” added to the catalog and linked.`);
    } catch (err: any) {
      if (!handleQuota(err)) {
        toast({ title: 'Could not create the product', description: err?.message, variant: 'destructive' });
      }
      setBusy(false);
    }
  };

  const exactMatch = opts.some((o) => o.name.trim().toLowerCase() === term.trim().toLowerCase());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Stock for “{label}”</DialogTitle>
          <DialogDescription>
            The warehouse counts quantities against a catalog product, so a typed-in line has nothing to add to.
            Tell it which product this is — or that it isn’t stock at all.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {currentProductId && (
            <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-2 text-sm">
              <span className="inline-flex items-center gap-2 min-w-0">
                <Package className="h-4 w-4 shrink-0" />
                <span className="truncate">{currentProductName ?? 'Linked to catalog'}</span>
              </span>
              <Button size="sm" variant="ghost" disabled={busy}
                onClick={() => onApply({ productId: null }, 'Line unlinked from the catalog.')}>Unlink</Button>
            </div>
          )}
          <div className="relative">
            <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-7" placeholder="Search the catalog…" value={term} disabled={busy}
              onChange={(e) => setTerm(e.target.value)} />
          </div>
          {opts.length > 0 && (
            <div className="rounded-md border border-hairline divide-y divide-hairline">
              {opts.map((o) => (
                <button key={o.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" disabled={busy}
                  onClick={() => onApply({ productId: o.id, updateWarehouse: true }, `Linked to “${o.name}”.`)}>{o.name}</button>
              ))}
            </div>
          )}
          {term.trim().length >= 2 && !exactMatch && (
            <Button variant="outline" className="w-full justify-start" disabled={busy} onClick={() => void createAndLink()}>
              {busy ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> : <PackagePlus className="h-3.5 w-3.5 mr-2" />}
              Create “{term.trim()}” as a new product
            </Button>
          )}
          <div className="rounded-md border border-hairline p-3 space-y-1.5">
            <p className="text-xs font-medium">Not stock at all?</p>
            <p className="text-xs text-muted-foreground">
              Hire, labour, transport, a one-off charge — nothing enters the warehouse. Receiving will mark the line
              delivered and leave stock untouched.
            </p>
            {updateWarehouse ? (
              <Button size="sm" variant="outline" disabled={busy}
                onClick={() => onApply({ updateWarehouse: false, productId: null }, 'Line marked off-warehouse — it will never be stocked.')}>
                It’s a service — don’t stock it
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={busy}
                onClick={() => onApply({ updateWarehouse: true }, 'Line put back on the warehouse — link a product to stock it.')}>
                Put it back on the warehouse
              </Button>
            )}
          </div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
