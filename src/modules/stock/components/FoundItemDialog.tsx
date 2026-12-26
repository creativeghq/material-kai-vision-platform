import React, { useEffect, useRef, useState } from 'react';
import { Loader2, PackagePlus, Plus, Search, X } from 'lucide-react';
import { AddDealerProductDialog } from '@/components/business/marketplace/AddDealerProductDialog';
import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';

export interface FoundProduct { id: string; name: string; sku: string | null; unit: string }

const SELECT = 'id, name, external_sku, metadata, properties';
const toProduct = (r: any): FoundProduct => ({
  id: r.id, name: r.name, sku: r.external_sku ?? null,
  unit: (r.metadata?.unit || r.properties?.unit || 'pcs') as string,
});

/** Something on the shelf that the count sheet does not have. */
export const FoundItemDialog: React.FC<{
  open: boolean; onOpenChange: (v: boolean) => void; workspaceId: string;
  onPick: (p: FoundProduct) => Promise<void>;
}> = ({ open, onOpenChange, workspaceId, onPick }) => {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FoundProduct[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => { if (!open) { setQuery(''); setResults(null); } }, [open]);

  useEffect(() => {
    // Commas and brackets would end the PostgREST filter early.
    const q = query.trim().replace(/[,()%]/g, ' ').trim();
    const mine = ++seq.current;
    if (!open || q.length < 2) { setResults(null); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabase.from('products').select(SELECT)
        .eq('workspace_id', workspaceId)
        .or('supply_mode.is.null,supply_mode.neq.reference_only')
        .or(`name.ilike.%${q}%,external_sku.ilike.%${q}%`)
        .order('name').limit(10);
      if (mine !== seq.current) return;
      if (error) { toast({ title: 'Search failed', description: error.message, variant: 'destructive' }); return; }
      setResults((data ?? []).map(toProduct));
    }, 250);
    return () => clearTimeout(t);
  }, [query, open, workspaceId, toast]);

  const pick = async (p: FoundProduct) => {
    setBusy(true);
    try { await onPick(p); onOpenChange(false); }
    catch (err: any) { toast({ title: 'Could not add it to the sheet', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const onCreated = async (productId: string) => {
    const { data, error } = await supabase.from('products').select(SELECT).eq('id', productId).single();
    if (error) { toast({ title: 'Created, but it could not be loaded', description: error.message, variant: 'destructive' }); return; }
    await pick(toProduct(data));
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a Found Item</DialogTitle>
            <DialogDescription>Only for something on the shelf that is not on the sheet. It joins at zero, and stock changes when the count is posted.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" autoFocus aria-label="Search products" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Product name or SKU" />
          </div>
          <ul className="max-h-64 divide-y divide-hairline overflow-y-auto">
            {(results ?? []).map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">{p.name}{p.sku && <span className="block font-mono text-xs text-muted-foreground">{p.sku}</span>}</span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => pick(p)}><Plus className="h-4 w-4" />Add</Button>
              </li>
            ))}
          </ul>
          {results?.length === 0 && <p className="text-sm text-muted-foreground">No product matches. Create it if it is new to the platform.</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}><X className="h-4 w-4" />Close</Button>
            <Button variant="outline" disabled={busy} onClick={() => setNewOpen(true)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />}New product
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AddDealerProductDialog open={newOpen} onOpenChange={setNewOpen} onCreated={onCreated} />
    </>
  );
};
