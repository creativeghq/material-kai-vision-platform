import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ShoppingCart,
  Plus,
  Loader2,
  Eye,
  Trash2,
  FileText,
  CheckCircle2,
  FilterX,
  Hourglass,
  Layers,
  ArrowDownUp,
  Settings,
  Inbox,
} from 'lucide-react';
import { QuoteStatusBadge } from '@/lib/quoteStatus';
import { QuoteSettingsPage } from './QuoteSettingsPage';
import { PageHeader } from '@/components/shared/PageHeader';

import { Button } from '@/components/core/ui/button';
import { HubEmptyState, HubMaterialImage, HubSectionTabs } from '@/components/core/hub';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { FilterBar, scopedFilterValue, useFilters } from '@/components/core/filters';
import { useCustomFieldColumns } from '@/components/business/custom-fields/CustomFieldColumns';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { buildQuoteFilters } from '../components/quoteFilters';
import { QUOTES_TAB, QUOTES_FILTER_KEY, quoteUrl } from '../routes';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { CreateQuoteModal } from '../components/CreateQuoteModal';
import type { QuoteCustomer } from '../components/CustomerPicker';
import { RequestsInboxPanel } from '../components/RequestsInboxPanel';
import { QuoteRequestsAdmin } from './QuoteRequestsAdminPage';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { quotesService, QuoteWithItems } from '../services/QuotesService';
import { QuoteRowActions } from '../components/QuoteStatusActions';
import { QuotePipelineDialog } from '../components/QuotePipelineDialog';
import { supabase } from '@/integrations/supabase/client';
import { formatDate } from '@/utils/datetime';
import { DeliveryTrailCell } from '@/components/features/finance/DeliveryTrailCell';
import { fetchDeliveryTrails, type DeliveryTrail } from '@/services/documentDeliveryService';
import { formatMoney } from '@/utils/decimal';
import { QuotePipelineSummaryPanel } from '../components/QuotePipelineSummaryPanel';
import { OpenQuotes, isWaiting, openQuotes, wholeMoney } from '../components/OpenQuotes';
import { costStatusNote, type QuoteEconomics, type QuotePipelineSummary } from '../utils/quoteEconomics';

type QuotesTab = typeof QUOTES_TAB[keyof typeof QUOTES_TAB];

const QUICK_VIEWS = { waiting: ['submitted', 'quoted'], accepted: ['accepted'] } as const;
type QuickView = keyof typeof QUICK_VIEWS | 'all' | 'custom';

const VIEW_TABS = [{
  items: [
    { id: 'waiting', label: 'Waiting', icon: Hourglass },
    { id: 'accepted', label: 'Accepted', icon: CheckCircle2 },
    { id: 'all', label: 'All', icon: Layers },
  ],
}];

function quickView(status: unknown): QuickView {
  const v = Array.isArray(status) ? [...status].sort().join() : '';
  if (!v) return 'all';
  return v === 'quoted,submitted' ? 'waiting' : v === 'accepted' ? 'accepted' : 'custom';
}

/** The quotes list: what waits for a signature, then every quote. */
export const QuotesPage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const canManageNetwork = can('network.manage');
  const { activeWorkspaceId } = useWorkspace();
  const [isWsAdmin, setIsWsAdmin] = useState(false);
  useEffect(() => {
    if (!activeWorkspaceId) { setIsWsAdmin(false); return; }
    let cancelled = false;
    void supabase.rpc('is_workspace_admin', { p_workspace_id: activeWorkspaceId })
      .then(({ data }) => { if (!cancelled) setIsWsAdmin(data === true); });
    return () => { cancelled = true; };
  }, [activeWorkspaceId]);
  const showTabs = canManageNetwork || isWsAdmin;

  // Tab state (?tab=requests deep-links the procurement inbox, merged here from /requests).
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: QuotesTab =
    (canManageNetwork && (requestedTab === QUOTES_TAB.requests || requestedTab === QUOTES_TAB.settings))
    || (isWsAdmin && requestedTab === QUOTES_TAB.customerRequests)
      ? (requestedTab as QuotesTab)
      : QUOTES_TAB.quotes;
  const handleTabChange = (val: string) => {
    const params = new URLSearchParams(searchParams);
    if (val !== QUOTES_TAB.quotes) params.set('tab', val);
    else params.delete('tab');
    setSearchParams(params, { replace: true });
  };

  const [quotes, setQuotes] = useState<QuoteWithItems[]>([]);
  const quoteCf = useCustomFieldColumns('quote', quotes);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [page, setPage] = useState(1);
  const [pipelineQuote, setPipelineQuote] = useState<QuoteWithItems | null>(null);
  // Workspaces the viewer administers — their quotes get the seller's row menu.
  const [operatorWs, setOperatorWs] = useState<Set<string>>(new Set());

  // App Launcher deep-link: /quotes?new=quote opens the Create Quote modal.
  useEffect(() => {
    if (searchParams.get('new') === 'quote') {
      setShowCreateModal(true);
      const params = new URLSearchParams(searchParams);
      params.delete('new');
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadQuotes = useCallback(async () => {
    try {
      setLoading(true);
      setQuotes(await quotesService.getUserQuotes());
    } catch (error) {
      console.error('Error loading quotes:', error);
      toast({
        title: 'Error',
        description: 'Failed to load quotes',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast, activeWorkspaceId]);

  useEffect(() => {
    loadQuotes();
  }, [loadQuotes]);

  useEffect(() => {
    const ids = [...new Set(quotes.map((q) => q.workspace_id).filter((w): w is string => !!w))];
    let cancelled = false;
    void Promise.all(ids.map(async (ws) => {
      const { data } = await supabase.rpc('is_workspace_admin', { p_workspace_id: ws });
      return data === true ? ws : null;
    })).then((rows) => { if (!cancelled) setOperatorWs(new Set(rows.filter((w): w is string => !!w))); });
    return () => { cancelled = true; };
  }, [quotes.map((q) => q.workspace_id).join(',')]);

  const quoteCfGroup = useCustomFieldFilters('quote', quotes).group;
  const filterGroups = useMemo(
    () => [...buildQuoteFilters(quotes), ...(quoteCfGroup ? [quoteCfGroup] : [])], [quotes, quoteCfGroup]);
  // Mirrored into `?qf=` so a filtered list is shareable and, more to the point, addressable:
  // the dashboard's Quotes block links straight to the submitted / accepted slice.
  const { values: filterValues, setValues: setFilterValues, filtered: filteredQuotes, previewCount } =
    useFilters<QuoteWithItems>(quotes, filterGroups, { urlKey: QUOTES_FILTER_KEY });

  // Narrowing the filter or deleting a quote can shrink the list under the current page.
  useEffect(() => { setPage(1); }, [filterValues]);
  useEffect(() => { setPage((p) => clampPage(p, filteredQuotes.length)); }, [filteredQuotes.length]);

  const visibleQuoteIds = useMemo(
    () => paginate(filteredQuotes, page).map((q) => q.id),
    [filteredQuotes, page],
  );
  const open = useMemo(() => openQuotes(quotes), [quotes]);
  const waitingCount = useMemo(() => quotes.filter(isWaiting).length, [quotes]);
  const shownIds = useMemo(() => [...new Set([...open.map((q) => q.id), ...visibleQuoteIds])], [open, visibleQuoteIds]);
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  useEffect(() => {
    if (shownIds.length === 0) { setCovers({}); return; }
    let cancelled = false;
    void (supabase as any).rpc('get_quote_covers', { p_quote_ids: shownIds }).then(({ data, error }: any) => {
      if (error) console.error('[QuotesPage] get_quote_covers failed:', error.message);
      if (!cancelled) setCovers(Object.fromEntries((data ?? []).map((r: any) => [r.quote_id, r.image_url])));
    });
    return () => { cancelled = true; };
  }, [shownIds.join(',')]);
  /** `undefined` while loading, `null` when the read failed. */
  const [summary, setSummary] = useState<QuotePipelineSummary | null | undefined>(undefined);
  useEffect(() => {
    if (!activeWorkspaceId) return;
    let cancelled = false;
    void quotesService.getPipelineSummary(activeWorkspaceId).then((r) => { if (!cancelled) setSummary(r); });
    return () => { cancelled = true; };
  }, [activeWorkspaceId, quotes]);
  const [trails, setTrails] = useState<Record<string, DeliveryTrail>>({});
  useEffect(() => {
    if (shownIds.length === 0) { setTrails({}); return; }
    let cancelled = false;
    void fetchDeliveryTrails('quote', shownIds).then((t) => { if (!cancelled) setTrails(t); });
    return () => { cancelled = true; };
    // Keyed on the ids themselves: a re-render yielding the same set must not re-fetch.
  }, [shownIds.join(',')]);
  const [economics, setEconomics] = useState<Map<string, QuoteEconomics>>(new Map());
  useEffect(() => {
    if (shownIds.length === 0) { setEconomics(new Map()); return; }
    let cancelled = false;
    void quotesService.getQuoteEconomics(shownIds).then((m) => { if (!cancelled) setEconomics(m); });
    return () => { cancelled = true; };
  }, [shownIds.join(','), quotes]);
  const showMoney = economics.size > 0;
  const waiting = summary?.status === 'ok' ? summary.buckets?.open : undefined;
  const headline = activeTab === 'quotes' && waiting && waiting.count > 0
    ? `${wholeMoney(waiting.value, summary?.currency)} is waiting for a signature.`
    : 'My Quotes';

  const handleViewQuote = (quoteId: string) => {
    navigate(quoteUrl(quoteId));
  };

  const handleDeleteQuote = async (quoteId: string) => {
    if (!confirm('Are you sure you want to delete this quote?')) return;

    try {
      await quotesService.deleteQuoteRequest(quoteId);
      toast({
        title: 'Success',
        description: 'Quote deleted successfully',
      });
      loadQuotes();
    } catch (error) {
      console.error('Error deleting quote:', error);
      const errorMessage = error instanceof Error ? error.message : 'Failed to delete quote';
      toast({
        title: 'Error',
        description: errorMessage,
        variant: 'destructive',
      });
    }
  };

  const handleQuoteCreated = (quoteId: string) => {
    loadQuotes();
    navigate(quoteUrl(quoteId));
  };

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={ShoppingCart}
        title={headline}
        actions={
          activeTab === 'quotes' ? (
            <Button onClick={() => setShowCreateModal(true)}>
              <Plus className="h-4 w-4" />
              New quote
            </Button>
          ) : undefined
        }
      />

      <div className="px-4 pb-6 pt-1 sm:px-6">
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          {showTabs && (
            <TabsList className="mb-6 h-auto w-full flex-wrap justify-start p-0">
              <TabsTrigger value="quotes" className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4" /> My Quotes
              </TabsTrigger>
              {isWsAdmin && (
                <TabsTrigger value={QUOTES_TAB.customerRequests} className="flex items-center gap-2">
                  <Inbox className="h-4 w-4" /> Customer Requests
                </TabsTrigger>
              )}
              {canManageNetwork && (
                <TabsTrigger value="requests" className="flex items-center gap-2">
                  <ArrowDownUp className="h-4 w-4" /> Network Requests
                </TabsTrigger>
              )}
              {canManageNetwork && (
                <TabsTrigger value="settings" className="flex items-center gap-2">
                  <Settings className="h-4 w-4" /> Settings
                </TabsTrigger>
              )}
            </TabsList>
          )}

          <TabsContent value="quotes" className="space-y-6 mt-0">
            {loading ? (
              <div className="flex h-64 flex-col items-center justify-center gap-4 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin" />
                Loading quotes...
              </div>
            ) : (
              <>
                <OpenQuotes
                  quotes={open}
                  waitingCount={waitingCount}
                  covers={covers}
                  economics={economics}
                  trails={trails}
                  onOpen={handleViewQuote}
                />
        <section aria-label="Quotes">
          <div className="mb-3.5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <HubSectionTabs
              aria-label="Which quotes to show"
              className="flex-[1_1_300px]"
              groups={VIEW_TABS}
              activeId={quickView(filterValues.status)}
              onSelect={(v) => {
                const next = { ...filterValues };
                delete next.status;
                if (v === 'waiting' || v === 'accepted') next.status = [...QUICK_VIEWS[v]];
                setFilterValues(next);
              }}
            />
            <FilterBar
              groups={filterGroups}
              values={filterValues}
              onChange={setFilterValues}
              previewCount={previewCount}
              title="Filter quotes"
            >{quoteCf.picker}</FilterBar>
          </div>
          <div className="dashboard-card overflow-hidden p-0">
            {filteredQuotes.length === 0 ? (
              quotes.length === 0 ? (
                <HubEmptyState
                  icon={ShoppingCart}
                  title="No quotes yet"
                  description="Create your first quote to get started."
                  action={<Button onClick={() => setShowCreateModal(true)}><Plus className="h-4 w-4" />Create your first quote</Button>}
                />
              ) : (
                <HubEmptyState
                  variant="filtered"
                  icon={FileText}
                  title="No quotes match your filter"
                  action={<Button variant="outline" onClick={() => setFilterValues({})}><FilterX className="h-4 w-4" />Clear filters</Button>}
                />
              )
            ) : (
              <>
              <div className="table-scroll">
              <table className="w-full text-sm">
                <thead className="border-b border-hairline">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold sm:px-5">Quote Name</th>
                    <th className="px-3 py-3 text-left font-semibold">Items</th>
                    <th className="px-3 py-3 text-left font-semibold">Status</th>
                    <th className="px-3 py-3 text-left font-semibold">Expires</th>
                    {showMoney && <th className="px-3 py-3 text-right font-semibold">Margin</th>}
                    {showMoney && <th className="px-3 py-3 text-right font-semibold">Value</th>}
                    <th className="px-3 py-3 text-left font-semibold">Created</th>
                    <th className="px-3 py-3 text-center font-semibold">Sent</th>
                    {quoteCf.columns.map((d) => <th key={d.id} className={`${quoteCf.isNumeric(d) ? 'text-right' : 'text-left'} px-3 py-3 font-semibold`}>{d.label}</th>)}
                    <th className="px-4 py-3 text-right font-semibold sm:px-5">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginate(filteredQuotes, page).map((quote) => (
                    <tr
                      key={quote.id}
                      className="cursor-pointer border-b border-hairline transition-colors last:border-0 hover:bg-surface-hover"
                      // Mouse convenience only: the keyboard path is the button in the first cell.
                      onClick={() => handleViewQuote(quote.id)}
                    >
                      <td className="px-4 py-3 sm:px-5">
                        <div className="flex min-w-[14rem] items-center gap-3">
                        <HubMaterialImage src={covers[quote.id]} className="h-10 w-10 shrink-0 rounded-xs" iconClassName="h-4 w-4" />
                        <span className="min-w-0">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleViewQuote(quote.id); }}
                          className="rounded text-left font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {quote.name || 'Untitled Quote'}
                        </button>
                        {(quote.customer_name || quote.quote_number) && (
                          <span className="block text-muted-foreground">{[quote.customer_name, quote.quote_number].filter(Boolean).join(' · ')}</span>
                        )}
                        </span>
                        </div>
                      </td>
                      <td className="px-3 py-3 tabular-nums">{quote.total_items || quote.items?.length || 0}</td>
                      <td className="px-3 py-3"><QuoteStatusBadge status={quote.status} /></td>
                      <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{formatDate(quote.expires_at)}</td>
                      {showMoney && <QuoteMoneyCells e={economics.get(quote.id)} />}
                      <td className="whitespace-nowrap px-3 py-3 text-muted-foreground">{formatDate(quote.created_at)}</td>
                      <td className="px-3 py-3 text-center"><DeliveryTrailCell trail={trails[quote.id]} /></td>
                      {quoteCf.columns.map((d) => <td key={d.id} className={`px-3 py-3 ${quoteCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}`}>{quoteCf.cell(quote, d)}</td>)}
                      <td className="px-4 py-3 text-right sm:px-5">
                        {quote.workspace_id && operatorWs.has(quote.workspace_id) ? (
                          <div className="flex items-center justify-end">
                            <QuoteRowActions
                              quote={quote}
                              onOpen={() => handleViewQuote(quote.id)}
                              onPipeline={() => setPipelineQuote(quote)}
                              onDelete={() => void handleDeleteQuote(quote.id)}
                              onChanged={loadQuotes}
                            />
                          </div>
                        ) : (
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label="Open quote"
                            onClick={(e) => { e.stopPropagation(); handleViewQuote(quote.id); }}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                            aria-label="Delete quote"
                            onClick={(e) => { e.stopPropagation(); handleDeleteQuote(quote.id); }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <TablePagination page={page} total={filteredQuotes.length} onPageChange={setPage} label="quotes" />
              </>
            )}
          </div>
        </section>
        {activeWorkspaceId && <QuotePipelineSummaryPanel summary={summary} />}
              </>
            )}
          </TabsContent>

          {isWsAdmin && (
            <TabsContent value={QUOTES_TAB.customerRequests} className="mt-0">
              <QuoteRequestsAdmin embedded />
            </TabsContent>
          )}
          {canManageNetwork && (
            <TabsContent value="requests" className="mt-0">
              <RequestsInboxPanel />
            </TabsContent>
          )}
          {canManageNetwork && (
            <TabsContent value="settings" className="mt-0">
              <QuoteSettingsPage embedded />
            </TabsContent>
          )}
        </Tabs>
      </div>

      <QuotePipelineDialog
        quote={pipelineQuote}
        open={pipelineQuote !== null}
        onOpenChange={(o) => { if (!o) setPipelineQuote(null); }}
        onLinked={() => { setPipelineQuote(null); void loadQuotes(); }}
      />

      {/* Create Quote Modal */}
      <CreateQuoteModal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={handleQuoteCreated}
        defaultCustomer={scopedQuoteCustomer(quotes, scopedFilterValue(filterValues, 'customer'))}
      />
    </div>
  );
};

const QuoteMoneyCells: React.FC<{ e: QuoteEconomics | undefined }> = ({ e }) => {
  if (!e) {
    return (<><td className="px-3 py-3 text-right text-muted-foreground">—</td><td className="px-3 py-3 text-right text-muted-foreground">—</td></>);
  }
  const note = costStatusNote(e);
  const negative = e.gross_profit != null && e.gross_profit < 0;
  return (
    <>
      <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap" title={note ?? undefined}>
        {e.margin_pct == null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={negative ? 'text-destructive' : undefined}>
            {e.margin_pct}%{e.cost_status === 'partial' && <span className="text-primary">*</span>}
          </span>
        )}
      </td>
      <td className="px-3 py-3 text-right font-medium tabular-nums whitespace-nowrap">{formatMoney(e.revenue_net, e.currency)}</td>
    </>
  );
};

function scopedQuoteCustomer(quotes: QuoteWithItems[], name: string | undefined): QuoteCustomer | null {
  const row = name ? quotes.find((q) => q.customer_name === name) : undefined;
  if (row?.customer_company_id) return { type: 'company', id: row.customer_company_id, label: name! };
  if (row?.customer_contact_id) return { type: 'contact', id: row.customer_contact_id, label: name! };
  return null;
}

export default QuotesPage;
