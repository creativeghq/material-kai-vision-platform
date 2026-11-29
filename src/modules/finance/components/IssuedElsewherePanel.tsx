import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, RefreshCw, UserPlus } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { AddPartyModal } from '@/modules/crm/components/AddPartyModal';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import {
  mydataBookService, type IssuedElsewhereDoc, type IssuedElsewhereState,
} from '@/modules/finance/services/mydataBookService';

const STATE: Record<IssuedElsewhereState, { label: string; variant: 'success' | 'warning' | 'neutral' }> = {
  ready: { label: 'Ready', variant: 'success' },
  needs_customer: { label: 'Needs Customer', variant: 'warning' },
  needs_credited_invoice: { label: 'Needs Credited Invoice', variant: 'warning' },
  needs_refresh: { label: 'Lines Not Read', variant: 'neutral' },
  foreign_currency: { label: 'Foreign Currency', variant: 'neutral' },
  unsupported: { label: 'Not Importable', variant: 'neutral' },
};

interface CustomerGap { vat: string; name: string | null; country: string; docs: number; net: number }

export const IssuedElsewherePanel: React.FC<{ workspaceId: string; onImported: () => void }> = ({ workspaceId, onImported }) => {
  const { toast } = useToast();
  const [docs, setDocs] = useState<IssuedElsewhereDoc[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<'import' | 'refresh' | null>(null);
  const [addFor, setAddFor] = useState<CustomerGap | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    mydataBookService.getIssuedElsewhere(workspaceId).then(setDocs).catch(() => setFailed(true));
  }, [workspaceId]);

  useEffect(() => { setDocs(null); load(); }, [load]);

  const count = (s: IssuedElsewhereState) => (docs ?? []).filter((d) => d.state === s).length;
  const ready = count('ready');
  const unread = (docs ?? []).filter((d) => d.state === 'needs_refresh');

  const customerGaps = useMemo<CustomerGap[]>(() => {
    const byVat = new Map<string, CustomerGap>();
    for (const d of docs ?? []) {
      if (d.state !== 'needs_customer' || !d.counterpart_vat) continue;
      const g = byVat.get(d.counterpart_vat) ?? {
        vat: d.counterpart_vat, name: d.counterpart_name, country: 'EL', docs: 0, net: 0,
      };
      g.docs += 1;
      g.net += d.net;
      g.name = g.name ?? d.counterpart_name;
      byVat.set(d.counterpart_vat, g);
    }
    return [...byVat.values()].sort((a, b) => b.net - a.net);
  }, [docs]);

  const runImport = async () => {
    setBusy('import');
    try {
      const r = await mydataBookService.importIssuedElsewhere(workspaceId);
      toast({
        title: `Imported ${r.invoices} invoice(s) and ${r.credit_notes} credit note(s)`,
        description: r.skipped.length
          ? `${r.skipped.length} not imported: ${r.skipped.map((s) => `${s.mark} (${s.reason})`).join('; ')}`
          : 'Recorded with their MARK. Nothing was sent to AADE or to any customer.',
        variant: r.skipped.length ? 'destructive' : undefined,
      });
      load();
      onImported();
    } catch (e) {
      toast({ title: 'Import failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const readLines = async () => {
    const dates = unread.map((d) => d.issue_date).sort();
    if (!dates.length) return;
    setBusy('refresh');
    try {
      const r = await mydataBookService.refresh({ dateFrom: dates[0], dateTo: dates[dates.length - 1] });
      const err = r.workspaces?.find((w) => w.workspaceId === workspaceId)?.error;
      if (err) toast({ title: 'AADE could not be read', description: err, variant: 'destructive' });
      load();
    } catch (e) {
      toast({ title: 'AADE could not be read', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  if (failed) {
    return <p className="px-4 py-3 text-sm text-amber-800 dark:text-amber-300">The documents issued elsewhere could not be loaded. It is unknown, not none.</p>;
  }
  if (docs === null) {
    return <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }
  if (docs.length === 0) {
    return (
      <HubEmptyState
        icon={CheckCircle2}
        title="Every document AADE holds is in the ledger"
        description="No invoice, receipt or credit note filed under your ΑΦΜ is missing from the platform."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {docs.length} document(s) filed with AADE are not in the ledger: {ready} ready
          {count('needs_customer') > 0 && `, ${count('needs_customer')} need a customer`}
          {count('needs_credited_invoice') > 0 && `, ${count('needs_credited_invoice')} need the invoice they credit`}
          {unread.length > 0 && `, ${unread.length} need their lines read`}.
          Imports arrive open: their payments are not in the platform until you record or reconcile them.
        </p>
        <div className="flex flex-wrap gap-2">
          {unread.length > 0 && (
            <Button size="sm" variant="outline" onClick={readLines} disabled={busy !== null}>
              {busy === 'refresh' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Read lines from AADE
            </Button>
          )}
          <Button size="sm" onClick={runImport} disabled={busy !== null || ready === 0}>
            {busy === 'import' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1 h-3.5 w-3.5" />}
            Import {ready} ready
          </Button>
        </div>
      </div>

      {customerGaps.length > 0 && (
        <div className="rounded-sm border border-hairline">
          <div className="bg-surface-sunken px-3 py-2 text-xs font-semibold">Customers Not in the CRM</div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VAT Number</TableHead>
                <TableHead>Name on AADE</TableHead>
                <TableHead className="text-right">Documents</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {customerGaps.map((g) => (
                <TableRow key={g.vat}>
                  <TableCell className="tabular-nums">{g.vat}</TableCell>
                  <TableCell className="font-sans">{g.name ?? '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{g.docs}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(g.net, 'EUR')}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => setAddFor(g)}>
                      <UserPlus className="mr-1 h-3.5 w-3.5" /> Add customer
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="max-h-[40vh] overflow-y-auto rounded-sm border border-hairline">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Document</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="text-right">Net</TableHead>
              <TableHead className="text-right">Gross</TableHead>
              <TableHead>State</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {docs.map((d) => {
              const s = STATE[d.state] ?? { label: 'Unknown', variant: 'neutral' as const };
              const sign = d.kind === 'credit_note' ? -1 : 1;
              return (
                <TableRow key={d.mark}>
                  <TableCell className="whitespace-nowrap tabular-nums">{d.issue_date}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="text-muted-foreground">{d.doc_type}</span> {d.doc_number ?? d.mark}
                  </TableCell>
                  <TableCell className="font-sans">
                    {d.party_name ?? d.counterpart_name ?? (d.doc_type.startsWith('11.') ? 'Retail customer' : d.counterpart_vat ?? '—')}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(sign * d.net, 'EUR')}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(sign * d.gross, 'EUR')}</TableCell>
                  <TableCell><Badge variant={s.variant}>{s.label}</Badge></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <AddPartyModal
        open={addFor !== null}
        onOpenChange={(o) => { if (!o) setAddFor(null); }}
        relationship="client"
        initialIdentity={addFor ? { vatNumber: addFor.vat, name: addFor.name ?? '', countryCode: addFor.country } : undefined}
      />
    </div>
  );
};
