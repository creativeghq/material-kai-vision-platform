import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, QrCode, RefreshCw, Truck } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { GroupQrDialog, type GroupQr } from '@/modules/finance/components/GroupQrDialog';
import { deliveryNotesService } from '@/modules/finance/services/deliveryNotesService';
import { deliveryNoteUrl, financeTabUrl, FINANCE_TAB } from '@/modules/finance/routes';
import { movementScanService } from '../services/movementScanService';
import { vanRuns, type VanRun } from '../movementScanRules';

export const VanRunsCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [runs, setRuns] = useState<VanRun[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [qr, setQr] = useState<GroupQr | null>(null);

  const load = useCallback(async () => {
    try { setRuns(vanRuns((await movementScanService.loadIndex(workspaceId)).own)); }
    catch (e) { setRuns([]); toast({ title: 'Could not load the van runs', description: (e as Error).message, variant: 'destructive' }); }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  const group = async (r: VanRun) => {
    setBusy(r.key);
    try {
      const g = await deliveryNotesService.groupQr(r.movements.map((m) => m.id));
      setQr({
        url: g.group_qr_url, count: g.count, expiresAt: g.expires_at,
        title: [r.vehicle, r.date ? formatDate(r.date) : null].filter(Boolean).join(' · ') || undefined,
        notes: r.movements.map((m) => [m.label, m.counterparty, m.ship_to].filter(Boolean).join(' · ')),
      });
    } catch (e) {
      toast({ title: 'Group QR not created', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2"><Truck className="h-5 w-5 text-primary" /> Van Runs</CardTitle>
          <CardDescription>Issued delivery notes by day and vehicle. The driver scans one group QR to load or deliver them all.</CardDescription>
        </div>
        <Button size="icon" variant="ghost" aria-label="Reload" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
      </CardHeader>
      <CardContent className="p-0">
        {runs === null ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : runs.length === 0 ? (
          <HubEmptyState
            icon={Truck} title="No van is waiting"
            description="A delivery note appears here once it is issued and sent to myDATA. Create one from an order."
            action={<Button size="sm" variant="outline" asChild><Link to={financeTabUrl(FINANCE_TAB.deliveryNotes)}><Truck className="h-4 w-4" />Open delivery notes</Link></Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Transport Date</TableHead>
                <TableHead>Vehicle</TableHead>
                <TableHead>Delivery Notes</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.key}>
                  <TableCell>{r.date ? formatDate(r.date) : '—'}</TableCell>
                  <TableCell>{r.vehicle ?? <Badge variant="warning">No Plate</Badge>}</TableCell>
                  <TableCell className="text-xs">
                    {r.movements.map((m) => (
                      <div key={m.id}>
                        <Link className="hover:underline" to={deliveryNoteUrl(m.id)}>{m.label ?? '—'}</Link>
                        <span className="text-muted-foreground"> {m.counterparty ?? ''}</span>
                      </div>
                    ))}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm" variant="outline" disabled={!!busy || r.movements.length < 2} onClick={() => void group(r)}
                      title={r.movements.length < 2 ? 'One note needs no group: the driver scans its own QR' : undefined}
                    >
                      {busy === r.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}Group QR
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <GroupQrDialog qr={qr} onClose={() => setQr(null)} />
    </Card>
  );
};
