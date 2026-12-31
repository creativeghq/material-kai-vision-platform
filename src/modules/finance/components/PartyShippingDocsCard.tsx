/** Delivery notes exchanged with a supplier, shown beside the invoices they align with. */
import React, { useEffect, useState } from 'react';
import { humanizeLabel } from '@/utils/humanize';
import { Link } from 'react-router-dom';
import { Truck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { deliveryNotesService, deliveryNoteRelation, type DeliveryNote } from '@/modules/finance/services/deliveryNotesService';
import { formatDate } from '@/utils/datetime';

export const PartyShippingDocsCard: React.FC<{ workspaceId: string; companyId: string }> = ({ workspaceId, companyId }) => {
  const [rows, setRows] = useState<DeliveryNote[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    deliveryNotesService.list(workspaceId)
      .then((all) => { if (live) setRows(all.filter((d) => d.customer_company_id === companyId && d.status !== 'void')); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [workspaceId, companyId]);

  return (
    <Card>
      <CardHeader className="space-y-0">
        <CardTitle className="flex items-center gap-2"><Truck className="h-4 w-4" /> Shipping Documents</CardTitle>
        <p className="mt-0.5 text-xs text-muted-foreground">Delivery notes for goods received from or returned to this supplier, with the invoice each one belongs to.</p>
      </CardHeader>
      <CardContent className="p-0">
        {failed ? (
          <p className="p-6 text-center text-sm text-muted-foreground">The shipping documents could not be loaded — this is unknown, not zero.</p>
        ) : rows === null ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground"><NoneYet>No delivery notes for this supplier yet.</NoneYet></p>
        ) : (
          <div className="table-scroll">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Number</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => {
                  const rel = deliveryNoteRelation(d);
                  return (
                    <TableRow key={d.id}>
                      <TableCell>{formatDate(d.issued_at ?? d.created_at)}</TableCell>
                      <TableCell>
                        <Link className="underline-offset-2 hover:underline" to={`/finance/delivery-notes/${d.id}`}>
                          {d.delivery_note_number ?? 'Draft'}
                        </Link>
                      </TableCell>
                      <TableCell>{d.return_of_inbound_document_id ? 'Return to Supplier' : d.kind === 'receipt' ? 'Goods Received' : 'Dispatch'}</TableCell>
                      <TableCell>{rel ? (rel.to ? <Link className="underline-offset-2 hover:underline" to={rel.to}>{rel.label}</Link> : rel.label) : '—'}</TableCell>
                      <TableCell><Badge variant="neutral">{humanizeLabel(d.status)}</Badge></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
