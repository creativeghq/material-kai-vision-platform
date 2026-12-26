/** What has been bought, sold and spent ON this building. */
import React, { useEffect, useState } from 'react';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { Link } from 'react-router-dom';
import { Building2, Receipt, ShoppingCart } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
// The canonical formatter, not the finance re-export: `formatMoney` pins en-IE on purpose, and
// this is the file guarded by moneyFormattingSingleSource.test.ts.
import { formatMoney } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';
import { StateBadge } from './StateBadge';
import { supabase } from '@/integrations/supabase/client';

/** One currency's worth of a derived total. Never summed across currencies — the RPC groups. */
interface MoneyByCurrency { currency: string; amount: number }

interface CommercialLinks {
  orders: Array<{
    id: string; order_number: string | null; order_type: 'sales' | 'purchase'; status: string;
    total: number; currency: string; created_at: string; party_name: string | null;
  }>;
  bills: Array<{
    id: string; number: string | null; status: string; total: number; currency: string;
    issued_at: string | null; supplier_name: string | null;
    /** Set when this bill invoices one of the purchase orders above — so it is not counted twice. */
    invoices_order_id: string | null;
  }>;
  sold: MoneyByCurrency[];
  ordered: MoneyByCurrency[];
  billed: MoneyByCurrency[];
}

const EMPTY: CommercialLinks = { orders: [], bills: [], sold: [], ordered: [], billed: [] };

export const PropertyCommercialCard: React.FC<{ propertyId: string }> = ({ propertyId }) => {
  const [links, setLinks] = useState<CommercialLinks>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!propertyId) { setLinks(EMPTY); return; }
      // Best-effort: this is a summary beside the listing itself, and a failure to load it must
      // not take the workbench down with it.
      const { data } = await (supabase as any).rpc('get_property_commercial_links', { p_property_id: propertyId });
      if (cancelled) return;
      const d = (data ?? {}) as Partial<CommercialLinks>;
      setLinks({
        orders: d.orders ?? [], bills: d.bills ?? [],
        sold: d.sold ?? [], ordered: d.ordered ?? [], billed: d.billed ?? [],
      });
    })().catch(() => { if (!cancelled) setLinks(EMPTY); });
    return () => { cancelled = true; };
  }, [propertyId]);

  if (links.orders.length === 0 && links.bills.length === 0) return null;

  const sales = links.orders.filter((o) => o.order_type === 'sales');
  const purchases = links.orders.filter((o) => o.order_type === 'purchase');

  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3">
        <CardTitle className="flex items-center gap-2.5">
          <Building2 className="h-5 w-5 text-[hsl(var(--accent-text))]" />Bought &amp; sold for this property
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {links.sold.map((m) => <Tile key={`s:${m.currency}`} label="Sold" m={m} />)}
          {links.ordered.map((m) => <Tile key={`o:${m.currency}`} label="Ordered" m={m} />)}
          {links.billed.map((m) => <Tile key={`b:${m.currency}`} label="Billed" m={m} />)}
        </div>
        {links.ordered.length > 0 && links.billed.length > 0 && (
          <p className="pt-1 text-sm text-muted-foreground">
            Ordered and billed are shown separately and must not be added — a supplier bill that
            invoices one of the purchase orders below is the same money, and says so on its row.
          </p>
        )}
      </CardHeader>
      <CardContent className="p-0">
        {sales.length > 0 && <GroupRow icon={<ShoppingCart className="h-4 w-4" />} text="Sold" />}
        {sales.map((o) => <OrderRow key={o.id} o={o} />)}

        {purchases.length > 0 && <GroupRow icon={<ShoppingCart className="h-4 w-4" />} text="Purchased for it" />}
        {purchases.map((o) => <OrderRow key={o.id} o={o} />)}

        {links.bills.length > 0 && <GroupRow icon={<Receipt className="h-4 w-4" />} text="Costs booked to it" />}
        {links.bills.map((b) => (
          <div key={b.id} className="flex items-center justify-between border-b border-hairline px-5 py-3 text-base">
            <span className="min-w-0 truncate">
              <span className="font-medium">{[b.supplier_name, b.number].filter(Boolean).join(' · ') || 'Expense'}</span>
              {b.issued_at && <span className="text-muted-foreground"> · {formatDate(b.issued_at)}</span>}
              <StateBadge className="ml-2" value={b.status} />
              {b.invoices_order_id && (
                <span className="ml-2 text-sm text-muted-foreground">already on a purchase order above</span>
              )}
            </span>
            <span className="tabular-nums">{formatMoney(Number(b.total), b.currency)}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};

const OrderRow: React.FC<{ o: CommercialLinks['orders'][number] }> = ({ o }) => (
  <div className="flex items-center justify-between border-b border-hairline px-5 py-3 text-base">
    <span className="min-w-0 truncate">
      <Link to={`${FINANCE_BASE}/orders/${o.id}`} className="font-medium text-primary hover:underline">{o.order_number ?? 'Open Order'}</Link>
      {o.party_name && <span className="text-muted-foreground"> · {o.party_name}</span>}
      <StateBadge className="ml-2" value={o.status} />
    </span>
    <span className="tabular-nums">{formatMoney(Number(o.total), o.currency)}</span>
  </div>
);

const Tile: React.FC<{ label: string; m: MoneyByCurrency }> = ({ label, m }) => (
  <div className="rounded-xs bg-surface-sunken px-3.5 py-2">
    <div className="text-sm text-muted-foreground">{label}</div>
    <div className="text-lg font-medium tabular-nums">
      {formatMoney(Number(m.amount), m.currency)}
    </div>
  </div>
);

const GroupRow: React.FC<{ icon: React.ReactNode; text: string }> = ({ icon, text }) => (
  <div className="flex items-center gap-1.5 border-b border-hairline bg-surface-sunken px-5 py-2 text-sm font-medium text-muted-foreground">
    {icon}{text}
  </div>
);
