import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Undo2 } from 'lucide-react';
import { HubPanel } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { FINANCE_BASE } from '@/modules/finance/routes';

interface ReturnLine {
  item_id: string; description: string | null; sku: string | null; unit: string | null;
  shipped: number; returned: number; returnable: number; in_stock_item: boolean;
}
interface Returnable {
  returnable: boolean; reason: string; status_code: number; invoice_id: string | null; returned_any: boolean; lines: ReturnLine[];
}

/** Goods AADE recorded as not delivered come back into stock here; the invoice that billed them is flagged. */
export const ReturnToStockPanel: React.FC<{ deliveryNoteId: string; canReturn: boolean }> = ({ deliveryNoteId, canReturn }) => {
  const { toast } = useToast();
  const [state, setState] = useState<Returnable | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const token = useRef<string>(crypto.randomUUID());

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('delivery_note_returnable' as never, { p_note: deliveryNoteId } as never);
    if (!error) setState(data as unknown as Returnable);
  }, [deliveryNoteId]);
  useEffect(() => { void load(); }, [load]);

  if (!state || (!state.returnable && !state.returned_any)) return null;

  const submit = async () => {
    const lines = Object.entries(qty).map(([item_id, q]) => ({ item_id, quantity: Number(q) })).filter((l) => l.quantity > 0);
    if (!lines.length) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('return_undelivered_to_stock' as never, {
        p_note: deliveryNoteId, p_lines: lines, p_client_token: token.current,
      } as never);
      if (error) throw error;
      token.current = crypto.randomUUID();
      setQty({});
      toast({ title: 'Back in stock', description: 'The returned quantities were added to the warehouse.' });
      await load();
    } catch (e) {
      toast({ title: 'Not returned', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <HubPanel title="Goods Coming Back">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">{state.reason}</p>
        {state.returned_any && state.invoice_id && (
          <p className="rounded-sm border border-hairline bg-surface-sunken p-2">
            Goods came back on this note, and its invoice billed them. Prepare a credit note from the{' '}
            <Link className="underline" to={`${FINANCE_BASE}/invoices/${state.invoice_id}`}>invoice</Link> for what was returned;
            nothing is credited on its own.
          </p>
        )}
        <div className="space-y-1">
          {state.lines.map((l) => (
            <div key={l.item_id} className="grid grid-cols-[1fr_auto_6rem] items-center gap-2">
              <span className="truncate" title={l.description ?? ''}>
                {l.description ?? l.sku ?? 'Line'}
                <span className="block text-xs text-muted-foreground">
                  Shipped {l.shipped}{l.unit ? ` ${l.unit}` : ''} · back {l.returned}{!l.in_stock_item ? ' · not a stock item' : ''}
                </span>
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">up to {l.returnable}</span>
              {state.returnable && canReturn && l.returnable > 0 ? (
                <Input
                  aria-label={`Returned, ${l.description ?? 'line'}`} type="number" inputMode="decimal" min={0} max={l.returnable}
                  className="h-8" value={qty[l.item_id] ?? ''}
                  onChange={(e) => setQty((q) => ({ ...q, [l.item_id]: e.target.value }))}
                />
              ) : <span />}
            </div>
          ))}
        </div>
        {state.returnable && canReturn && (
          <Button size="sm" variant="outline" disabled={busy || !Object.values(qty).some((q) => Number(q) > 0)} onClick={() => void submit()}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Undo2 className="mr-1.5 h-4 w-4" />}Bring back into stock
          </Button>
        )}
      </div>
    </HubPanel>
  );
};
