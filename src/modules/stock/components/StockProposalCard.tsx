import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PackagePlus } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { inboundMovementService } from '../services/inboundMovementService';
import type { StockProposal, StockProposalLine } from '../inboundReceiptRules';

const STATE_LABEL: Record<StockProposalLine['state'], string> = {
  ready: 'Ready', not_prepared: 'Not Prepared', in_stock: 'In Stock', nothing: 'Nothing Arrived',
};

export const StockProposalCard: React.FC<{ docId: string; label: string; onClose: () => void }> = ({ docId, label, onClose }) => {
  const { toast } = useToast();
  const [proposal, setProposal] = useState<StockProposal | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const p = await inboundMovementService.stockProposal(docId);
      setProposal(p);
      setPicked(new Set(p.lines.filter((l) => l.state === 'ready' && l.matched_name && l.pending_id).map((l) => l.pending_id!)));
      setFailed(null);
    } catch (e) { setFailed((e as Error).message); }
  }, [docId]);
  useEffect(() => { void load(); }, [load]);

  const receive = async () => {
    setBusy(true);
    try {
      const r = await inboundMovementService.receiveProposed([...picked]);
      toast({
        title: `${r.approved} line${r.approved === 1 ? '' : 's'} added to stock`,
        description: r.errors.map((x) => x.error).join(' · ') || undefined,
        variant: r.failed ? 'destructive' : undefined,
      });
      await load();
    } catch (e) {
      toast({ title: 'Not added to stock', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const ready = proposal?.lines.filter((l) => l.state === 'ready') ?? [];
  const unprepared = proposal?.lines.filter((l) => l.state === 'not_prepared') ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><PackagePlus className="h-5 w-5 text-primary" /> Put It in Stock</CardTitle>
        <CardDescription>{label}. The quantities are what was counted in good condition.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {failed && <p className="text-sm text-destructive">{failed}</p>}
        {!proposal && !failed && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
        {proposal?.lines.map((l) => (
          <label key={l.line_number} className="flex items-start gap-3 rounded-sm border border-hairline p-4 text-sm">
            {l.state === 'ready' && proposal.can_receive && (
              <Checkbox
                className="mt-0.5" checked={picked.has(l.pending_id!)}
                onCheckedChange={(v) => setPicked((s) => {
                  const n = new Set(s);
                  if (v === true) n.add(l.pending_id!); else n.delete(l.pending_id!);
                  return n;
                })}
              />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{l.description ?? `Line ${l.line_number}`}</span>
              <span className="block text-xs text-muted-foreground">
                {l.state === 'ready' ? (l.matched_name ? `Goes to ${l.matched_name}` : 'Creates a new product') : null}
                {l.counted != null && l.counted !== l.billed ? `${l.state === 'ready' ? ' · ' : ''}billed ${l.billed}, counted ${l.counted}` : ''}
              </span>
            </span>
            <span className="text-right">
              <span className="block tabular-nums">{l.state === 'in_stock' ? '—' : l.to_receive}</span>
              {l.state !== 'ready' && <Badge variant={l.state === 'in_stock' ? 'success' : 'neutral'}>{STATE_LABEL[l.state]}</Badge>}
            </span>
          </label>
        ))}
        {unprepared.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {countOf(unprepared.length, 'line has', 'lines have')} no product proposal. Receive them from the supplier document in Finance → Expenses.
          </p>
        )}
        {proposal && !proposal.can_receive && (
          <p className="text-xs text-muted-foreground">Adding stock needs the warehouse, admin or owner role.</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-12" disabled={busy} onClick={onClose}>{ready.length ? 'Later' : 'Done'}</Button>
          {proposal?.can_receive && ready.length > 0 && (
            <Button className="h-12" disabled={busy || picked.size === 0} onClick={() => void receive()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Add {picked.size} to Stock
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
