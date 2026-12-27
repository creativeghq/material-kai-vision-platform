import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { quoteUrl } from '@/modules/quotes/routes';

/* Data for the dashboard's operational blocks. */

/** Status vocabularies, taken from the live CHECK constraints — not guessed.
 *  orders_status_check: draft | confirmed | partially_fulfilled | fulfilled | cancelled
 *  quotes valid_status: draft | submitted | quoted | accepted | rejected | expired */
export const ORDER_BUCKETS = ['draft', 'confirmed', 'partially_fulfilled', 'fulfilled'] as const;
export const QUOTE_BUCKETS = ['draft', 'submitted', 'quoted', 'accepted'] as const;

export interface PipelineCounts {
  /** null for a bucket whose query FAILED — never 0 (#385 FN-1). */
  orders: Record<string, number | null>;
  quotes: Record<string, number | null>;
  /** Orders still owed to a customer — confirmed + partially fulfilled. Null if any
   *  contributing bucket failed. */
  ordersOpen: number | null;
  /** Quotes still in play — anything before accepted/rejected/expired. */
  quotesActive: number | null;
}

export interface CrmCounts {
  /** null when the query FAILED — never 0 (#385 FN-1). */
  total: number | null;
  customers: number | null;
  suppliers: number | null;
}

const EMPTY_PIPELINE: PipelineCounts = {
  orders: Object.fromEntries(ORDER_BUCKETS.map((b) => [b, 0])),
  quotes: Object.fromEntries(QUOTE_BUCKETS.map((b) => [b, 0])),
  ordersOpen: 0,
  quotesActive: 0,
};

const FAILED_PIPELINE: PipelineCounts = {
  orders: Object.fromEntries(ORDER_BUCKETS.map((b) => [b, null])),
  quotes: Object.fromEntries(QUOTE_BUCKETS.map((b) => [b, null])),
  ordersOpen: null,
  quotesActive: null,
};

// Pre-resolution state, not a failure state — `loading` distinguishes them.
const EMPTY_CRM: CrmCounts = { total: 0, customers: 0, suppliers: 0 };

interface DashboardCounts {
  orders: Record<string, number>;
  quotes: Record<string, number>;
  companies: { total: number; customers: number; suppliers: number };
}

/** The pipeline and CRM counts in one read; both hooks ask at once and share the request. */
async function readCounts(workspaceId: string): Promise<DashboardCounts> {
  const { data, error } = await supabase.rpc('get_dashboard_counts', { p_workspace_id: workspaceId });
  if (error || !data) throw new Error(error?.message ?? 'No counts returned');
  return data as unknown as DashboardCounts;
}

/** Sum of the buckets that resolved, or null if ANY of them failed.
 *
 *  Null-propagating on purpose. A total assembled from three successful counts and one
 *  failure is a smaller number presented with the same confidence as a real one — which
 *  is the same defect as the 0, just harder to notice because it is not round. */
function sumOrNull(values: (number | null)[]): number | null {
  return values.some((v) => v == null) ? null : values.reduce((a, b) => a + (b ?? 0), 0);
}

export function usePipelineCounts() {
  const { activeWorkspaceId, loading: workspaceLoading } = useWorkspace();
  const [counts, setCounts] = useState<PipelineCounts>(EMPTY_PIPELINE);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!activeWorkspaceId) {
      // Hold the skeleton while the workspace is still resolving; only settle to
      // empty once we KNOW there is no workspace.
      if (!workspaceLoading) setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    (async () => {
      const got = await readCounts(activeWorkspaceId);
      if (!alive) return;
      const orders: Record<string, number | null> = Object.fromEntries(ORDER_BUCKETS.map((b) => [b, got.orders[b] ?? 0]));
      const quotes: Record<string, number | null> = Object.fromEntries(QUOTE_BUCKETS.map((b) => [b, got.quotes[b] ?? 0]));

      setCounts({
        orders,
        quotes,
        ordersOpen: sumOrNull([orders.confirmed, orders.partially_fulfilled]),
        quotesActive: sumOrNull([quotes.draft, quotes.submitted, quotes.quoted]),
      });
      setLoading(false);
    })().catch((e) => {
      console.error('[dashboard] counts failed:', e);
      if (!alive) return;
      setCounts(FAILED_PIPELINE);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [activeWorkspaceId, workspaceLoading]);

  return { counts, loading };
}

export function useCrmCounts() {
  const { activeWorkspaceId, loading: workspaceLoading } = useWorkspace();
  const [counts, setCounts] = useState<CrmCounts>(EMPTY_CRM);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!activeWorkspaceId) {
      if (!workspaceLoading) setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    (async () => {
      const { companies } = await readCounts(activeWorkspaceId);
      if (!alive) return;
      setCounts(companies);
      setLoading(false);
    })().catch(() => {
      if (!alive) return;
      setCounts({ total: null, customers: null, suppliers: null });
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [activeWorkspaceId, workspaceLoading]);

  return { counts, loading };
}

/** Projects planning, in progress or on hold. Null while loading and when the read failed. */
export function useActiveProjectCount(): number | null {
  const { activeWorkspaceId } = useWorkspace();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!activeWorkspaceId) return;
    let alive = true;
    supabase
      .from('projects')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', activeWorkspaceId)
      .in('status', ['planning', 'in_progress', 'on_hold'])
      .then(({ count: n, error }) => { if (alive) setCount(error ? null : (n ?? 0)); });
    return () => { alive = false; };
  }, [activeWorkspaceId]);
  return count;
}

export type ActivityKind = 'order' | 'quote' | 'company';

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  title: string;
  detail: string;
  at: string;
  to: string;
}

/** A single merged feed of what moved lately across orders, quotes and CRM.
 *  Each source is capped at ROWS_PER_SOURCE and the merged list is trimmed to
 *  FEED_SIZE — both stated, so this is a deliberate "most recent" window rather
 *  than a silent truncation of everything. */
const ROWS_PER_SOURCE = 6;
const FEED_SIZE = 7;

export function useRecentActivity() {
  const { activeWorkspaceId, loading: workspaceLoading } = useWorkspace();
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!activeWorkspaceId) {
      if (!workspaceLoading) setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    (async () => {
      const [ordersRes, quotesRes, companiesRes] = await Promise.all([
        supabase
          .from('orders')
          .select('id, order_number, status, order_type, updated_at, created_at')
          .eq('workspace_id', activeWorkspaceId)
          .order('updated_at', { ascending: false })
          .limit(ROWS_PER_SOURCE),
        supabase
          .from('quotes')
          .select('id, quote_number, name, status, updated_at, created_at')
          .eq('workspace_id', activeWorkspaceId)
          .order('updated_at', { ascending: false })
          .limit(ROWS_PER_SOURCE),
        supabase
          .from('crm_companies')
          .select('id, name, is_customer, is_supplier, created_at')
          .eq('workspace_id', activeWorkspaceId)
          .order('created_at', { ascending: false })
          .limit(ROWS_PER_SOURCE),
      ]);
      if (!alive) return;

      const merged: ActivityItem[] = [];

      for (const o of (ordersRes.data ?? []) as any[]) {
        merged.push({
          id: `order-${o.id}`,
          kind: 'order',
          title: o.order_number ? `Order ${o.order_number}` : 'Order',
          detail: `${o.order_type === 'purchase' ? 'Purchase' : 'Sales'} · ${String(o.status ?? '').replace(/_/g, ' ')}`,
          at: o.updated_at ?? o.created_at,
          to: `/finance/orders/${o.id}`,
        });
      }
      for (const q of (quotesRes.data ?? []) as any[]) {
        merged.push({
          id: `quote-${q.id}`,
          kind: 'quote',
          title: q.quote_number ? `Quote ${q.quote_number}` : (q.name || 'Quote'),
          detail: String(q.status ?? '').replace(/_/g, ' '),
          at: q.updated_at ?? q.created_at,
          // THE quote, not the list. Every other kind in this feed opens the record it names
          // (`/finance/orders/:id`, `/crm/companies/:id`); a quote row dropped the reader on the
          // full list to find it again — and `quoteUrl` is the address QuotesPage itself
          // navigates to on a row click, so there is one answer to "where does a quote live".
          to: quoteUrl(q.id),
        });
      }
      for (const c of (companiesRes.data ?? []) as any[]) {
        merged.push({
          id: `company-${c.id}`,
          kind: 'company',
          title: c.name || 'Company',
          detail: c.is_supplier ? (c.is_customer ? 'Customer · Supplier' : 'Supplier') : 'Customer',
          at: c.created_at,
          to: `/crm/companies/${c.id}`,
        });
      }

      merged.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
      setItems(merged.slice(0, FEED_SIZE));
      setLoading(false);
    })().catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [activeWorkspaceId, workspaceLoading]);

  return { items, loading };
}
