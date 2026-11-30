import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, RefreshCw, Route, ScanLine } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { movementStatusLabel } from '@/modules/finance/services/deliveryLifecycleService';
import { MovementLifecycleDialog } from '@/modules/finance/components/MovementLifecycleDialog';
import { deliveryNoteUrl } from '@/modules/finance/routes';
import { movementScanService } from '../services/movementScanService';
import { movementNeedsAttention, nextStepLabel, type OwnMovementEntry } from '../movementScanRules';

/** Our movements that are not finished with AADE: where each is, and what AADE will accept next. */
export const MovementsInTransitCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<OwnMovementEntry[] | null>(null);
  const [open, setOpen] = useState<OwnMovementEntry | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    try {
      const index = await movementScanService.loadIndex(workspaceId);
      setRows(index.own.filter((e) => movementNeedsAttention(e.lifecycle)));
    } catch (e) {
      setRows([]);
      toast({ title: 'Could not load movements', description: (e as Error).message, variant: 'destructive' });
    }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2"><Route className="h-4 w-4" /> Movements in Transit</CardTitle>
          <CardDescription>Our delivery notes of the last 60 days that are not closed with AADE.</CardDescription>
        </div>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" asChild><Link to="/warehouse/scan"><ScanLine className="mr-1 h-4 w-4" />Scan</Link></Button>
          <Button size="icon" variant="ghost" aria-label="Reload" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {rows === null ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={Route}
            title="Nothing in transit"
            description="Every movement of the last 60 days is closed and filed, or none has been issued."
            action={<Button size="sm" variant="outline" asChild><Link to="/warehouse/scan">Open the scanner</Link></Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Note</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Transport Date</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Next Step</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.id}>
                  <TableCell><Link className="hover:underline" to={deliveryNoteUrl(m.id)}>{m.label ?? '—'}</Link></TableCell>
                  <TableCell>{m.counterparty ?? '—'}</TableCell>
                  <TableCell>{formatDate(m.transport_date)}</TableCell>
                  <TableCell>
                    <Badge variant="neutral">{movementStatusLabel(m.lifecycle.status_code)}</Badge>
                    {m.lifecycle.events_pending_transmission > 0 && (
                      <Badge variant="warning" className="ml-1">{m.lifecycle.events_pending_transmission} Not Filed</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{nextStepLabel(m.lifecycle)}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => setOpen(m)}>Lifecycle</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {open && (
        <MovementLifecycleDialog
          deliveryNoteId={open.id}
          deliveryNoteNumber={open.label}
          onClose={() => { setOpen(null); void load(); }}
        />
      )}
    </Card>
  );
};
