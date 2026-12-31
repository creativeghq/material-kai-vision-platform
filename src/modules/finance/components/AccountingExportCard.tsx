/**
 * Accounting export bridge (γέφυρα λογιστικής). Pick a period, download the sales /
 * purchases journals + a myDATA-classification summary as CSV for the accountant to import.
 * Reads RLS-scoped finance tables directly; works for the invited `accountant` persona.
 */
import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Loader2, Download, FileSpreadsheet } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  accountingExportService, journalToCsv, toCsv, downloadCsv,
} from '@/modules/finance/services/accountingExportService';
import { PeriodFields, usePeriodRange } from '@/modules/finance/components/PeriodFields';

export const AccountingExportCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const periodRange = usePeriodRange('last_month');
  const [busy, setBusy] = useState<string | null>(null);

  const { range } = periodRange;
  const tag = `${range.from}_${range.to}`;

  const run = async (which: 'sales' | 'purchases' | 'summary') => {
    setBusy(which);
    try {
      if (which === 'sales') {
        const rows = await accountingExportService.salesJournal(workspaceId, range.from, range.to);
        if (!rows.length) { toast({ title: 'No sales documents in this period' }); return; }
        downloadCsv(`sales-journal_${tag}.csv`, journalToCsv(rows));
        toast({ title: 'Sales journal exported', description: `${rows.length} documents` });
      } else if (which === 'purchases') {
        const rows = await accountingExportService.purchasesJournal(workspaceId, range.from, range.to);
        if (!rows.length) { toast({ title: 'No purchase documents in this period' }); return; }
        downloadCsv(`purchases-journal_${tag}.csv`, journalToCsv(rows));
        toast({ title: 'Purchases journal exported', description: `${rows.length} documents` });
      } else {
        const [sales, purchases] = await Promise.all([
          accountingExportService.salesJournal(workspaceId, range.from, range.to),
          accountingExportService.purchasesJournal(workspaceId, range.from, range.to),
        ]);
        const summary = accountingExportService.summarize(sales, purchases);
        if (!summary.length) { toast({ title: 'No documents in this period' }); return; }
        // Currency is a column, not a footnote: the summary is grouped by it, so a two-currency
        // period exports two rows per rate rather than one figure nobody can reconcile.
        const csv = toCsv(['Section', 'VAT rate', 'Currency', 'Net', 'VAT', 'Documents'],
          summary.map((s) => [s.section, s.rate, s.currency, s.net.toFixed(2), s.vat.toFixed(2), s.docs]));
        downloadCsv(`mydata-vat-summary_${tag}.csv`, csv);
        toast({ title: 'VAT summary exported' });
      }
    } catch (err: any) {
      toast({ title: 'Export failed', description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileSpreadsheet className="h-4 w-4" /> Accounting Export</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Download the period&apos;s sales &amp; purchases journals and a myDATA VAT summary as CSV (UTF-8, opens in Excel).
          Hand these to your accountant or import them into your accounting software.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <PeriodFields value={periodRange} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('sales')}>
            {busy === 'sales' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />} Sales Journal
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('purchases')}>
            {busy === 'purchases' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />} Purchases Journal
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('summary')}>
            {busy === 'summary' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />} VAT Summary
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Period: {range.from} → {range.to}</p>
      </CardContent>
    </Card>
  );
};
