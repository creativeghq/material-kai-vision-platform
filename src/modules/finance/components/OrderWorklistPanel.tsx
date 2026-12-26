/**
 * The order book as a work queue, not a filter.
 *
 * Quotes had one; orders had status and payment filters and nothing that derived "confirmed,
 * uninvoiced and eleven days old". The state, the action and the severity all come from
 * `get_order_worklist` — this file formats them and never decides one.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlarmClock, AlertTriangle, ChevronDown, ChevronUp, EyeOff, ShoppingCart, Undo2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/core/ui/card';
import { HubIconTile, HubListRow, HubSection } from '@/components/core/hub';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';

interface WorklistRow {
  order_id: string;
  order_number: string | null;
  customer_name: string | null;
  total: number | null;
  currency: string | null;
  age_days: number;
  state: string;
  next_action: string | null;
  detail: string | null;
  severity: string;
  invoice_id: string | null;
}

interface DismissedRow {
  order_id: string;
  order_number: string | null;
  customer_name: string | null;
  total: number | null;
  currency: string | null;
  dismissed_at: string;
  reason: string | null;
}

/** An unrecognised severity falls through to neutral — never to "fine". */
const TONE: Record<string, 'error' | 'warning' | 'neutral'> = {
  attention: 'error', watch: 'warning', none: 'neutral',
};

export const OrderWorklistPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  // The RPCs gate on is_workspace_finance_manager (owner/admin). isAccountant was the wrong
  // twin: it offered Hide to sales and warehouse, who get refused, and hid it from nobody else.
  const { isWorkspaceManager } = usePermissions();
  const readOnly = !isWorkspaceManager;
  const [rows, setRows] = useState<WorklistRow[] | null>(null);
  const [hidden, setHidden] = useState<DismissedRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setError(null);
    const [list, gone] = await Promise.all([
      supabase.rpc('get_order_worklist', { p_workspace_id: workspaceId, p_limit: 100 }),
      (supabase as any).rpc('get_order_worklist_dismissed', { p_workspace_id: workspaceId }),
    ]);
    if (list.error) { setError(list.error.message); setRows([]); return; }
    setRows((list.data ?? []) as WorklistRow[]);
    // get_order_worklist already filters these out, so a failed read here makes them vanish from
    // BOTH lists. Say so rather than showing a shorter queue.
    if (gone?.error) { setError(gone.error.message); setHidden([]); return; }
    setHidden((gone?.data ?? []) as DismissedRow[]);
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const dismiss = async (row: WorklistRow) => {
    setBusy(row.order_id);
    try {
      const { error: err } = await (supabase as any).rpc('dismiss_order_from_worklist', {
        p_order_id: row.order_id, p_reason: null,
      });
      if (err) throw err;
      toast({
        title: `${row.order_number ?? 'Order'} hidden from this list`,
        description: 'The order itself is untouched. Restore it from "hidden" below.',
      });
      await load();
    } catch (e) {
      toast({ title: 'Could not hide it', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const restore = async (row: DismissedRow) => {
    setBusy(row.order_id);
    try {
      const { error: err } = await (supabase as any).rpc('restore_order_to_worklist', { p_order_id: row.order_id });
      if (err) throw err;
      await load();
    } catch (e) {
      toast({ title: 'Could not restore it', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  if (rows === null) return null;

  // A read that failed is UNKNOWN, not an empty work list. Saying nothing here would read as
  // "nothing to do", which is the one thing this panel exists to stop.
  if (error) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
          <AlertTriangle className="h-4 w-4 text-primary" />
          Could not read the order work list: {error}
        </CardContent>
      </Card>
    );
  }

  // "No work" and "work you told me to stop showing" must not render identically.
  if (rows.length === 0 && hidden.length === 0) return null;

  const attention = rows.filter((r) => r.severity === 'attention');
  const shown = open ? rows : rows.slice(0, 5);

  const orderUrl = (id: string) => `${FINANCE_BASE}/orders/${id}`;

  return (
    <HubSection
      icon={AlarmClock}
      title="Needs Action"
      note={attention.length > 0 ? `${rows.length} waiting, ${attention.length} urgent` : `${rows.length} waiting`}
      actions={hidden.length > 0 && (
        <Button variant="ghost" size="sm" aria-expanded={showHidden} onClick={() => setShowHidden((v) => !v)}>
          <EyeOff className="h-4 w-4" />{showHidden ? 'Close hidden' : `${hidden.length} hidden`}
        </Button>
      )}
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is waiting, apart from what you have hidden.</p>
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-panel)] border border-hairline bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>What to Do</TableHead>
                <TableHead className="hidden md:table-cell">Customer</TableHead>
                <TableHead className="hidden lg:table-cell">Order</TableHead>
                <TableHead className="hidden sm:table-cell">Waiting</TableHead>
                <TableHead className="text-right">Value</TableHead>
                {!readOnly && <TableHead className="w-12"><span className="sr-only">Hide</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.order_id} className="cursor-pointer" onClick={() => navigate(orderUrl(r.order_id))}>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-3.5">
                      <HubIconTile icon={r.severity === 'attention' ? AlertTriangle : ShoppingCart} tone={r.severity === 'attention' ? 'attention' : 'neutral'} />
                      <div className="min-w-0">
                        <Link to={orderUrl(r.order_id)} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-primary hover:underline">
                          {r.next_action ?? 'Open the order'}
                        </Link>
                        <p className="text-sm text-muted-foreground">
                          <span className="md:hidden">{r.customer_name ?? '—'} · </span>{r.detail ?? '—'}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{r.customer_name ?? '—'}</TableCell>
                  <TableCell className="hidden whitespace-nowrap lg:table-cell">{r.order_number ?? '—'}</TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">
                    <Badge variant={TONE[r.severity] ?? 'neutral'}>{r.age_days} {r.age_days === 1 ? 'day' : 'days'}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{formatMoney(r.total, r.currency || 'EUR')}</TableCell>
                  {!readOnly && (
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy === r.order_id}
                        title="Hide from this list. The order itself is untouched."
                        aria-label={`Hide ${r.order_number ?? 'this order'} from Needs Action`}
                        onClick={(e) => { e.stopPropagation(); void dismiss(r); }}
                      >
                        <EyeOff className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.length > 5 && (
            <div className="border-t border-hairline px-4 py-2">
              <Button variant="ghost" size="sm" onClick={() => setOpen((v) => !v)}>
                {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}{open ? 'Show fewer' : `Show all ${rows.length}`}
              </Button>
            </div>
          )}
        </div>
      )}

      {showHidden && hidden.length > 0 && (
        <div className="mt-5">
          <p className="text-sm text-muted-foreground">Hidden from this list. The orders themselves are untouched.</p>
          {hidden.map((h) => (
            <HubListRow
              key={h.order_id}
              icon={EyeOff}
              title={<Link to={orderUrl(h.order_id)} className="hover:text-primary hover:underline">{h.customer_name ?? h.order_number ?? '—'}</Link>}
              detail={`${h.order_number ?? '—'} · hidden ${formatDate(h.dismissed_at)}`}
              end={(
                <span className="flex items-center gap-3">
                  <span className="tabular-nums">{formatMoney(h.total, h.currency || 'EUR')}</span>
                  {!readOnly && (
                    <Button variant="outline" size="sm" disabled={busy === h.order_id} onClick={() => void restore(h)}>
                      <Undo2 className="h-4 w-4" />Restore
                    </Button>
                  )}
                </span>
              )}
            />
          ))}
        </div>
      )}
    </HubSection>
  );
};

export default OrderWorklistPanel;
