import { countOf } from '@/utils/countOf';
import React, { useState } from 'react';
import { Loader2, Sparkles, Undo2, X } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { warehouseService } from '@/services/warehouseService';
import {
  ADDITION_MODE_LABEL, additionCanBeUndone, UNDO_KEEPS_THE_PRODUCT, type IntakeAddition,
} from '@/modules/stock/intakeApprovalRules';
import { getErrorMessage } from '@/utils/errorText';

/** Approving a line never crawls. This is the drain, and it says what it could not do too. */
export const RunEnrichmentButton: React.FC<{ workspaceId: string; onDone: () => void }> = ({ workspaceId, onDone }) => {
  const { toast } = useToast();
  const [draining, setDraining] = useState(false);

  const enrich = async () => {
    setDraining(true);
    try {
      const res = await warehouseService.runIntakeEnrichment(workspaceId, 10);
      toast({
        title: res.claimed === 0 ? 'Nothing queued for enrichment' : `${res.enriched} enriched, ${res.no_source} had nowhere to look`,
        description: res.reason ?? `${countOf(res.low_confidence, 'page was', 'pages were')} not confidently about the `
          + `product and ${res.failed} could not be read. ${res.note}`,
      });
      onDone();
    } catch (err) {
      toast({ title: 'Could not run the enrichment', description: (err as Error)?.message, variant: 'destructive' });
    } finally { setDraining(false); }
  };

  return (
    <Button size="sm" variant="outline" disabled={draining} onClick={enrich}
      title="Fill in details of products that came from supplier invoices">
      {draining ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
      Run enrichment
    </Button>
  );
};

/** The supplier invoice lines behind one stock item, and the way to take an approval back. */
export const IntakeLinesDialog: React.FC<{
  name: string; rows: IntakeAddition[] | null; onClose: () => void; onUndone: () => void;
}> = ({ name, rows, onClose, onUndone }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const undo = async (a: IntakeAddition) => {
    if (!window.confirm(`Undo the approval of “${a.name}”?\n\n${UNDO_KEEPS_THE_PRODUCT}`)) return;
    setBusy(a.pending_item_id);
    try {
      const res = await warehouseService.undoIntakeApproval(a.pending_item_id);
      toast({ title: res.stock_reversed ? `Reversed ${res.quantity_reversed}` : 'Line queued again', description: res.note });
      onUndone();
    } catch (err: unknown) {
      toast({ title: 'Could not undo', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  return (
    <Dialog open={!!rows} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>The supplier invoice lines that were approved into this item. {UNDO_KEEPS_THE_PRODUCT}</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[60vh] divide-y divide-hairline overflow-y-auto">
          {(rows ?? []).map((a) => (
            <li key={a.pending_item_id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{a.name}</p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {a.quantity ?? '—'} {a.unit ?? ''} at {a.unit_cost ?? '—'} · invoice of {a.document_issue_date ? formatDate(a.document_issue_date) : '—'}
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">Moved {a.movement_qty ?? '—'} · on hand now {a.qty_on_hand ?? '—'}</p>
              </div>
              <Badge variant={a.added_to_stock ? 'success' : 'neutral'}>{ADDITION_MODE_LABEL[a.mode]}</Badge>
              {additionCanBeUndone(a) && (
                <Button size="sm" variant="outline" disabled={busy === a.pending_item_id} onClick={() => undo(a)}>
                  {busy === a.pending_item_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Undo
                </Button>
              )}
            </li>
          ))}
        </ul>
        <DialogFooter><Button variant="outline" onClick={onClose}><X className="h-4 w-4" />Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
