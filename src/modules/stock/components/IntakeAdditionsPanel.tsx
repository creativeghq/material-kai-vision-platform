/**
 * What intake actually created, and how to take it back (#406).
 *
 * Approve flips the line to `added` and every pending list filters `pending`, so the line vanishes
 * and nothing anywhere shows what was made. Bulk-approve five hundred lines and the only evidence
 * is in three tables nobody renders.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, AlertTriangle, PackagePlus, Undo2, Sparkles, ChevronDown } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { warehouseService } from '@/services/warehouseService';
import {
  ADDITION_MODE_LABEL, additionCanBeUndone, UNDO_KEEPS_THE_PRODUCT,
  type IntakeAddition,
} from '@/modules/stock/intakeApprovalRules';

export const IntakeAdditionsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<IntakeAddition[]>([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draining, setDraining] = useState(false);
  const [limit, setLimit] = useState(50);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const res = await warehouseService.intakeRecentAdditions(workspaceId, limit);
      setRows(res.rows); setNote(res.note); setFailed(false);
    } catch {
      setRows([]); setFailed(true);
    } finally { setLoading(false); }
  }, [workspaceId, limit]);

  useEffect(() => { void load(); }, [load]);

  /* #406 -- approve never crawls. This is the drain, and it says what it could not do as
     plainly as what it did. */
  const enrich = async () => {
    setDraining(true);
    try {
      const res = await warehouseService.runIntakeEnrichment(workspaceId, 10);
      toast({
        title: res.claimed === 0
          ? 'Nothing queued for enrichment'
          : `${res.enriched} enriched, ${res.no_source} had nowhere to look`,
        description: res.reason ?? `${res.low_confidence} page(s) were not confidently about the `
          + `product and ${res.failed} could not be read. ${res.note}`,
      });
      await load();
    } catch (err) {
      toast({
        title: 'Could not run the enrichment',
        description: (err as Error)?.message,
        variant: 'destructive',
      });
    } finally { setDraining(false); }
  };

  const undo = async (a: IntakeAddition) => {
    if (!window.confirm(`Undo the approval of “${a.name}”?\n\n${UNDO_KEEPS_THE_PRODUCT}`)) return;
    setBusy(a.pending_item_id);
    try {
      const res = await warehouseService.undoIntakeApproval(a.pending_item_id);
      toast({
        title: res.stock_reversed ? `Reversed ${res.quantity_reversed}` : 'Line queued again',
        description: res.note,
      });
      await load();
    } catch (err: unknown) {
      toast({
        title: 'Could not undo',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally { setBusy(null); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PackagePlus className="h-5 w-5 text-primary" /> Added from intake
        </CardTitle>
        <CardDescription>
          Line → product → shelf → movement, for what has been approved. {note}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-2 text-xs">
        <Button size="sm" variant="outline" className="h-8" disabled={draining} onClick={enrich}>
          {draining ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Run enrichment
        </Button>

        {loading && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading what intake created…
          </p>
        )}

        {!loading && failed && (
          <p className="flex items-start gap-2 text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            This could not be read just now. That is not a statement that nothing was added.
          </p>
        )}

        {!loading && !failed && rows.length === 0 && (
          <HubEmptyState
            title="Nothing approved yet"
            description="Queued supplier lines become products here. Until one is approved there is nothing to show — and nothing has been added to stock."
          />
        )}

        {!loading && !failed && rows.length > 0 && (
          <div className="table-scroll relative">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Line</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Mode</TableHead>
                  <TableHead className="text-right">Moved</TableHead>
                  <TableHead className="text-right">On Hand</TableHead>
                  <TableHead>Document</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((a) => (
                  <TableRow key={a.pending_item_id}>
                    <TableCell>
                      <span className="font-medium">{a.name}</span>
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {a.quantity} {a.unit ?? ''} · {a.unit_cost ?? '—'}
                      </span>
                    </TableCell>
                    <TableCell>{a.product_name ?? '—'}</TableCell>
                    <TableCell>
                      <Badge variant={a.added_to_stock ? 'success' : 'neutral'}>
                        {ADDITION_MODE_LABEL[a.mode]}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{a.movement_qty ?? '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{a.qty_on_hand ?? '—'}</TableCell>
                    <TableCell className="tabular-nums">
                      {a.document_issue_date ? formatDate(a.document_issue_date) : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      {additionCanBeUndone(a) && (
                        <Button
                          size="sm" variant="ghost" className="h-7 px-2"
                          disabled={busy === a.pending_item_id}
                          onClick={() => undo(a)}
                        >
                          <Undo2 className="h-4 w-4" /> Undo
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {!loading && !failed && rows.length > 0 && (
          <p className="text-xs text-muted-foreground">{UNDO_KEEPS_THE_PRODUCT}</p>
        )}
        {!loading && !failed && rows.length >= limit && (
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Showing the {rows.length} most recent additions{limit >= 500 ? ' — the most this list reads' : ''}.</span>
            {limit < 500 && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setLimit((l) => Math.min(500, l + 100))}><ChevronDown className="h-4 w-4" />Show more</Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
