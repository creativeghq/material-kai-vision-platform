import React from 'react';
import { Link } from 'react-router-dom';
import { Copy, Link2Off } from 'lucide-react';
import { HubQueueButton } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/modules/finance/services/financeService';
import type { UnlinkedInboundIssuer } from '@/modules/finance/services/partyBalancesService';
import { formatDate } from '@/utils/datetime';

/** AADE issuers whose VAT matches no single CRM company — their documents are on no party's statement. */
export const UnlinkedInboundIssuersCard: React.FC<{ issuers: UnlinkedInboundIssuer[] }> = ({ issuers }) => {
  const { toast } = useToast();
  if (issuers.length === 0) return null;

  const total = issuers.reduce((s, i) => s + (i.currency === 'EUR' ? i.balance : 0), 0);
  const copyVat = async (vat: string) => {
    try {
      await navigator.clipboard.writeText(vat);
      toast({ title: 'VAT number copied', description: vat });
    } catch {
      toast({ title: 'Copy failed', description: vat, variant: 'destructive' });
    }
  };

  return (
    <HubQueueButton
      icon={Link2Off}
      title="Suppliers Not Linked to a CRM Company"
      label="Not Linked"
      count={issuers.length}
      note={`${formatMoney(Math.abs(total))} on no statement`}
    >
      <p className="mb-4 text-sm text-muted-foreground">
        Their AADE invoices count once a CRM company carries the same VAT number. Add the VAT to the existing company,
        or create the company. The add form checks for duplicates first.
      </p>
      <div className="overflow-hidden rounded-[var(--radius-panel)] border border-hairline bg-card">
        <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="bg-surface-sunken text-xs text-muted-foreground">
              <tr className="border-b border-hairline">
                <th className="px-4 py-3 text-left font-semibold">Issuer</th>
                <th className="px-4 py-3 text-left font-semibold">VAT</th>
                <th className="px-4 py-3 text-right font-semibold">Documents</th>
                <th className="px-4 py-3 text-left font-semibold">Period</th>
                <th className="px-4 py-3 text-right font-semibold">Balance</th>
                <th className="px-4 py-3 text-left font-semibold">Why</th>
                <th className="px-4 py-3"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {issuers.map((i) => (
                <tr key={`${i.issuer_vat}-${i.currency}`} className="border-b border-hairline">
                  <td className="px-4 py-3">{i.issuer_name ?? '—'}</td>
                  <td className="px-4 py-3 font-mono text-xs">
                    <button type="button" onClick={() => { void copyVat(i.issuer_vat); }}
                      className="inline-flex items-center gap-1 hover:underline" title="Copy VAT number">
                      {i.issuer_vat} <Copy className="h-3 w-3" />
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{i.documents}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{formatDate(i.first_date)} – {formatDate(i.last_date)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatMoney(Math.abs(i.balance), i.currency)}</td>
                  <td className="px-4 py-3">
                    {i.matching_companies > 1
                      ? <Badge variant="warning">{i.matching_companies} companies share it</Badge>
                      : <Badge variant="neutral">No company</Badge>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button asChild size="sm" variant="ghost">
                      <Link to={i.matching_companies > 1 ? '/crm?tab=companies' : '/crm?new=company'}>
                        {i.matching_companies > 1 ? 'Review in CRM' : 'Add Company'}
                      </Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </HubQueueButton>
  );
};
