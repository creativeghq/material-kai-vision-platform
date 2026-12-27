import { formatDate } from '@/utils/datetime';
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FilePlus2, Loader2, Wrench } from 'lucide-react';
import { VisitChargeCell, VisitChargeDialog } from '@/components/business/crm/ServiceVisitCharge';
import { HubEmptyState } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination, TABLE_PAGE_SIZE } from '@/components/core/ui/table-pagination';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { serviceVisitBillingService, type UnbilledVisit } from '@/services/serviceVisitBillingService';
import { formatMoney } from '@/utils/decimal';

const partyOf = (v: UnbilledVisit) => v.customer_company_id ?? v.customer_contact_id;

export const UnbilledVisitsCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { canOperateFinance } = usePermissions();
  const [visits, setVisits] = useState<UnbilledVisit[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<string, UnbilledVisit>>(new Map());
  const [editing, setEditing] = useState<UnbilledVisit | null>(null);
  const [billing, setBilling] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await serviceVisitBillingService.listUnbilled(workspaceId, (page - 1) * TABLE_PAGE_SIZE, TABLE_PAGE_SIZE);
      setVisits(res.visits); setTotal(res.total); setError(null);
      if (res.visits.length === 0 && page > 1) setPage(page - 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, page]);
  useEffect(() => { void load(); }, [load]);

  const rows = [...selected.values()];
  const mixed = new Set(rows.map(partyOf)).size > 1;
  const net = rows.reduce((sum, v) => sum + Number(v.charge_net ?? 0), 0);

  const toggle = (v: UnbilledVisit) => setSelected((prev) => {
    const next = new Map(prev);
    if (!next.delete(v.event_id)) next.set(v.event_id, v);
    return next;
  });

  const invoice = async (ids: string[]) => {
    setBilling(true);
    try {
      const id = await serviceVisitBillingService.invoiceVisits(workspaceId, ids);
      toast({ title: 'Draft invoice created', description: 'Check it, then issue it when you are ready.' });
      navigate(`/finance/invoices/${id}`);
    } catch (err) {
      toast({ title: 'Could not invoice', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
      setSelected(new Map());
      await load();
      setBilling(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 gap-3 flex-wrap">
        <CardTitle>Unbilled Service Visits</CardTitle>
        {rows.length > 0 && canOperateFinance && (
          <div className="flex items-center gap-3 text-xs">
            <span className="text-muted-foreground">{rows.length} selected · {formatMoney(net)} net</span>
            <Button size="sm" disabled={billing || mixed} onClick={() => void invoice(rows.map((v) => v.event_id))}>
              {billing ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <FilePlus2 className="h-3.5 w-3.5 mr-1" />} Create invoice
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="p-0">
        {mixed && <p className="px-4 py-1.5 text-xs text-primary">The selected visits belong to several customers. Invoice one customer at a time.</p>}
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <div className="space-y-2 py-8 text-center">
            <p className="text-sm">The service visits could not be read: {error}</p>
            <Button size="sm" variant="outline" onClick={() => { setLoading(true); void load(); }}>Retry</Button>
          </div>
        ) : visits.length === 0 ? (
          <HubEmptyState icon={Wrench} title="No visits waiting for an invoice"
            description="A completed service visit that is not under warranty appears here until it is invoiced or marked as no charge. Visits are logged on the customer, under Warranties."
            action={<Button size="sm" variant="outline" onClick={() => navigate('/crm?tab=companies')}>Open customers</Button>} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8"></TableHead>
                  <TableHead>Done On</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Visit</TableHead>
                  <TableHead className="text-right">Customer Charge</TableHead>
                  <TableHead className="text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visits.map((v) => (
                  <TableRow key={v.event_id}>
                    <TableCell>
                      <Checkbox aria-label={`Select ${v.plan_title} on ${v.asset_name}`} disabled={v.billing_status !== 'unbilled' || billing}
                        checked={selected.has(v.event_id)} onCheckedChange={() => toggle(v)} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{formatDate(v.happened_on)}</TableCell>
                    <TableCell>{v.customer_name ?? '—'}</TableCell>
                    <TableCell>{v.plan_title}<div className="text-xs text-muted-foreground">{v.asset_name}</div></TableCell>
                    <TableCell className="text-right text-xs"><VisitChargeCell visit={v} onEdit={() => setEditing(v)} /></TableCell>
                    <TableCell className="text-right">
                      {v.billing_status === 'unbilled' && canOperateFinance && (
                        <Button size="sm" variant="outline" disabled={billing} onClick={() => void invoice([v.event_id])}>Invoice visit</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination page={page} total={total} onPageChange={setPage} label="visits" />
          </>
        )}
      </CardContent>
      {editing && (
        <VisitChargeDialog key={editing.event_id} visit={editing} onClose={() => setEditing(null)}
          onSaved={() => { setSelected(new Map()); setEditing(null); void load(); }} />
      )}
    </Card>
  );
};
