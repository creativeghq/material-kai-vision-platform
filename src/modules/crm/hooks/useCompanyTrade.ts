import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import { ordersService } from '@/modules/finance/services/ordersService';
import { toLocalISODate } from '@/utils/datetime';

export interface CompanyOpenOrder {
  id: string;
  number: string | null;
  what: string | null;
  currency: string;
  total: number;
  settled: number;
  outstanding: number;
  expectedPaymentOn: string | null;
  imageUrl: string | null;
}

export interface CompanyTrade {
  /** Null when the orders could not be read. */
  openOrders: number | null;
  biggest: CompanyOpenOrder | null;
  /** Latest settled invoices that carried a due date, oldest first. Null when unreadable. */
  payments: Array<{ id: string; onTime: boolean }> | null;
}

async function coverOf(orderId: string, quoteId: string | null): Promise<{ what: string | null; imageUrl: string | null }> {
  const { data: lines } = await supabase
    .from('order_items').select('product_id, description').eq('order_id', orderId)
    .order('line_total', { ascending: false }).limit(5);
  const productId = lines?.find((l) => l.product_id)?.product_id;
  let imageUrl: string | null = null;
  if (productId) {
    const { data } = await (supabase as any).rpc('product_cover_image_url', { p_product_id: productId });
    imageUrl = (data as string | null) ?? null;
  }
  if (!imageUrl && quoteId) {
    const { data } = await (supabase as any).rpc('get_quote_covers', { p_quote_ids: [quoteId] });
    imageUrl = (data as Array<{ image_url: string | null }> | null)?.[0]?.image_url ?? null;
  }
  return { what: lines?.[0]?.description ?? null, imageUrl };
}

async function readOrders(companyId: string): Promise<Pick<CompanyTrade, 'openOrders' | 'biggest'>> {
  const { data, error, count } = await supabase
    .from('orders')
    .select('id, order_number, currency, expected_payment_date, source_quote_id', { count: 'exact' })
    .eq('customer_company_id', companyId).eq('order_type', 'sales')
    .in('status', ['confirmed', 'partially_fulfilled'])
    .order('total', { ascending: false }).limit(1);
  if (error) return { openOrders: null, biggest: null };
  const top = data?.[0];
  if (!top) return { openOrders: 0, biggest: null };
  const [balances, cover] = await Promise.all([ordersService.orderBalances([top.id]), coverOf(top.id, top.source_quote_id)]);
  const b = balances.get(top.id);
  return {
    openOrders: count ?? null,
    biggest: b ? {
      id: top.id, number: top.order_number, currency: top.currency, expectedPaymentOn: top.expected_payment_date,
      total: b.total, settled: b.settled, outstanding: b.outstanding, ...cover,
    } : null,
  };
}

async function readPayments(companyId: string): Promise<CompanyTrade['payments']> {
  const { data, error } = await supabase
    .from('invoices').select('id, due_at, paid_at')
    .eq('customer_company_id', companyId).eq('status', 'paid')
    .not('due_at', 'is', null).not('paid_at', 'is', null)
    .order('paid_at', { ascending: false }).limit(12);
  if (error) return null;
  return (data ?? []).map((i) => ({
    id: i.id, onTime: toLocalISODate(new Date(i.paid_at!)) <= toLocalISODate(new Date(i.due_at!)),
  })).reverse();
}

/** What this customer has on order with us and how they pay. Null until both reads finish. */
export function useCompanyTrade(companyId: string | null): CompanyTrade | null {
  const [trade, setTrade] = useState<CompanyTrade | null>(null);
  useEffect(() => {
    setTrade(null);
    if (!companyId) return;
    let alive = true;
    void Promise.all([
      readOrders(companyId).catch(() => ({ openOrders: null, biggest: null })),
      readPayments(companyId).catch(() => null),
    ]).then(([orders, payments]) => { if (alive) setTrade({ ...orders, payments }); });
    return () => { alive = false; };
  }, [companyId]);
  return trade;
}

/** The sentence under the company name. Says only what was read. */
export function tradeSentence(t: CompanyTrade | null): string | null {
  if (!t) return null;
  const orders = t.openOrders === null ? null
    : t.openOrders === 0 ? 'No order in progress'
      : t.openOrders === 1 ? 'One order in progress' : `${t.openOrders} orders in progress`;
  const n = t.payments?.length ?? 0;
  const onTime = t.payments?.filter((p) => p.onTime).length ?? 0;
  const pays = n === 0 ? null : onTime === n ? 'always on time with payments' : `${onTime} of the last ${n} invoices paid on time`;
  const s = [orders, pays].filter(Boolean).join(', ');
  return s ? `${s[0].toUpperCase()}${s.slice(1)}.` : null;
}
