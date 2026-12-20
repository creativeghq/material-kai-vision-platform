/** Every supplier with an ingested price list, and whether we know our discount on it. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination, paginate } from '@/components/core/ui/table-pagination';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { FactoryPricePanel } from '@/components/features/pricing/FactoryPricePanel';
import { formatDiscounts, priceTermsService, type PriceSupplier } from '@/services/priceTermsService';

const discountText = (s: PriceSupplier) =>
  s.discounts.length === 0 ? '—' : s.discounts.length === 1 ? formatDiscounts(s.discounts[0]) : 'Differs by List';

export const FactoryPriceListsCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const [rows, setRows] = useState<PriceSupplier[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try { setRows(await priceTermsService.suppliers(workspaceId)); } catch { setFailed(true); }
  }, [workspaceId]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!q || r.supplier.toLowerCase().includes(q)) && (!missingOnly || r.missing > 0));
  }, [rows, search, missingOnly]);
  const missing = (rows ?? []).filter((r) => r.missing > 0).length;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 border-b border-hairline px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">Factory Price Lists</CardTitle>
          <p className="text-xs text-muted-foreground">The price lists in the Knowledge Base and the discount we buy at.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input className="h-8 w-56" value={search} placeholder="Search supplier" aria-label="Search supplier"
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          {missing > 0 && (
            <Button size="sm" variant={missingOnly ? 'secondary' : 'outline'} aria-pressed={missingOnly}
              onClick={() => { setMissingOnly((v) => !v); setPage(1); }}>
              {missing} without a discount
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {failed ? (
          <HubEmptyState variant="error" title="The price lists could not be read"
            action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>} />
        ) : !rows ? (
          <div className="flex justify-center py-8"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : shown.length === 0 ? (
          <HubEmptyState variant="filtered" title="No supplier matches"
            action={<Button size="sm" variant="outline" onClick={() => { setSearch(''); setMissingOnly(false); }}>Clear filters</Button>} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Supplier</TableHead>
                  <TableHead className="text-right">Lists</TableHead>
                  <TableHead className="text-right">Prices</TableHead>
                  <TableHead>Newest List</TableHead>
                  <TableHead className="text-right">Our Discount</TableHead>
                  <TableHead><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginate(shown, page).map((r) => (
                  <TableRow key={r.supplier}>
                    <TableCell className="font-medium">
                      {r.supplier} {r.missing > 0 && <Badge variant="warning">Discount Missing</Badge>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.lists}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.prices}</TableCell>
                    <TableCell className="tabular-nums">{r.effective_date ?? '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{discountText(r)}</TableCell>
                    <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setOpen(r.supplier)}>Open</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination page={page} total={shown.length} onPageChange={setPage} label="suppliers" />
          </>
        )}
      </CardContent>
      <Dialog open={!!open} onOpenChange={(v) => { if (!v) setOpen(null); }}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader><DialogTitle>{open}</DialogTitle></DialogHeader>
          {open && <FactoryPricePanel workspaceId={workspaceId} supplier={open} onChanged={() => void load()} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default FactoryPriceListsCard;
