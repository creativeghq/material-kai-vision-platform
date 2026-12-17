import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ShoppingCart,
  Plus,
  Loader2,
  Eye,
  Trash2,
  FileText,
  Clock,
  CheckCircle,
  ArrowDownUp,
  Settings,
  Inbox,
} from 'lucide-react';
import { QuoteStatusWord } from '@/lib/quoteStatus';
import { QuoteSettingsPage } from './QuoteSettingsPage';
import { PageHeader } from '@/components/shared/PageHeader';

import { Button } from '@/components/core/ui/button';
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
import { costStatusNote, type QuoteEconomics } from '../utils/quoteEconomics';

type QuotesTab = typeof QUOTES_TAB[keyof typeof QUOTES_TAB];

/**
 * Main Quotes Page - Customer facing
 * Table-based design matching admin/quote-requests with stats cards
 */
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

  // State
  const [quotes, setQuotes] = useState<QuoteWithItems[]>([]);
  const quoteCf = useCustomFieldColumns('quote', quotes);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof quotesService.getStatusCounts>> | null>(null);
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

  // Load quotes
  const loadQuotes = useCallback(async () => {
    try {
      setLoading(true);
      const [data, c] = await Promise.all([
        quotesService.getUserQuotes(),
        activeWorkspaceId ? quotesService.getStatusCounts(activeWorkspaceId).catch(() => null) : Promise.resolve(null),
      ]);
      setQuotes(data);
      setCounts(c);
    } catch (error) {
      setCounts(null);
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

  // Delivery trail for the VISIBLE page only — one round trip per page, not per row.
  const visibleQuoteIds = useMemo(
    () => paginate(filteredQuotes, page).map((q) => q.id),
    [filteredQuotes, page],
  );
  const [trails, setTrails] = useState<Record<string, DeliveryTrail>>({});
  useEffect(() => {
    if (visibleQuoteIds.length === 0) { setTrails({}); return; }
    let cancelled = false;
    void fetchDeliveryTrails('quote', visibleQuoteIds).then((t) => { if (!cancelled) setTrails(t); });
    return () => { cancelled = true; };
    // Keyed on the ids themselves: a re-render yielding the same set must not re-fetch.
  }, [visibleQuoteIds.join(',')]);
  const [economics, setEconomics] = useState<Map<string, QuoteEconomics>>(new Map());
  useEffect(() => {
    if (visibleQuoteIds.length === 0) { setEconomics(new Map()); return; }
    let cancelled = false;
    void quotesService.getQuoteEconomics(visibleQuoteIds).then((m) => { if (!cancelled) setEconomics(m); });
    return () => { cancelled = true; };
  }, [visibleQuoteIds.join(','), quotes]);
  const showMoney = economics.size > 0;


  // Handle quote click - navigate to detail page
  const handleViewQuote = (quoteId: string) => {
    navigate(quoteUrl(quoteId));
  };

  // Handle delete quote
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

  // Handle quote created - navigate to detail page
  const handleQuoteCreated = (quoteId: string) => {
    loadQuotes();
    navigate(quoteUrl(quoteId));
  };

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={ShoppingCart}
        title="My Quotes"
        subtitle="Create and manage your material quotes"
        actions={
          activeTab === 'quotes' ? (
            <Button onClick={() => setShowCreateModal(true)} variant="outline" size="sm">
              <Plus className="h-4 w-4 mr-2" />
              New quote
            </Button>
          ) : undefined
        }
      />

      {/* Main Content */}
      <div className="page-container pt-6 pb-6">
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          {showTabs && (
            <TabsList className="w-full h-auto flex-wrap justify-start gap-2 p-2 mb-6">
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
              <div className="flex items-center justify-center h-64">
                <div className="text-center">
                  <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4" />
                  <p>Loading quotes...</p>
                </div>
              </div>
            ) : (
              <>
        {activeWorkspaceId && <QuotePipelineSummaryPanel workspaceId={activeWorkspaceId} refreshKey={quotes} />}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center flex-shrink-0 w-10 h-10 rounded-xl bg-primary/10">
                <ShoppingCart className="h-5 w-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Total Quotes</p>
                <p className="text-lg font-semibold">{counts ? counts.total : '—'}</p>
              </div>
            </div>
          </div>
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center flex-shrink-0 w-10 h-10 rounded-xl bg-primary/10">
                <Clock className="h-5 w-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Pending</p>
                <p className="text-lg font-semibold">{counts ? counts.open : '—'}</p>
              </div>
            </div>
          </div>
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center flex-shrink-0 w-10 h-10 rounded-xl bg-primary/10">
                <CheckCircle className="h-5 w-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Accepted</p>
                <p className="text-lg font-semibold">{counts ? counts.accepted : '—'}</p>
              </div>
            </div>
          </div>
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center flex-shrink-0 w-10 h-10 rounded-xl bg-primary/10">
                <FileText className="h-5 w-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Drafts</p>
                <p className="text-lg font-semibold">{counts ? counts.draft : '—'}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Quotes Table */}
        <div className="dashboard-card rounded-2xl border-0 shadow-sm p-3 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Quote Requests
            </h3>
            <FilterBar
              groups={filterGroups}
              values={filterValues}
              onChange={setFilterValues}
              previewCount={previewCount}
              title="Filter quotes"
            >{quoteCf.picker}</FilterBar>
          </div>
          <div className="overflow-hidden -mx-3 sm:-mx-6 -mb-6 mt-2">
            {filteredQuotes.length === 0 ? (
              <div className="px-6 pb-6 text-center py-12 text-muted-foreground">
                {quotes.length === 0 ? (
                  <div>
                    <ShoppingCart className="h-10 w-10 mx-auto mb-3 text-muted-foreground/40" />
                    <p className="text-sm mb-4">No quotes yet. Create your first quote to get started.</p>
                    <Button onClick={() => setShowCreateModal(true)}>
                      <Plus className="h-4 w-4 mr-2" />
                      Create your first quote
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm">No quotes match your filter</p>
                )}
              </div>
            ) : (
              <>
              <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/50 border-b border-border/50">
                  <tr className="text-xs font-semibold text-muted-foreground">
                    <th className="text-left px-6 py-2.5 font-medium">Quote Name</th>
                    <th className="text-left px-3 py-2.5 font-medium">Status</th>
                    <th className="text-left px-3 py-2.5 font-medium">Items</th>
                    {showMoney && <th className="text-right px-3 py-2.5 font-medium">Value</th>}
                    {showMoney && <th className="text-right px-3 py-2.5 font-medium">Margin</th>}
                    <th className="text-left px-3 py-2.5 font-medium">Created</th>
                    <th className="text-left px-3 py-2.5 font-medium">Expires</th>
                    <th className="text-center px-3 py-2.5 font-medium">Sent</th>
                    {quoteCf.columns.map((d) => <th key={d.id} className={`${quoteCf.isNumeric(d) ? 'text-right' : 'text-left'} px-3 py-2.5 font-medium`}>{d.label}</th>)}
                    <th className="text-right px-6 py-2.5 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginate(filteredQuotes, page).map((quote) => (
                    <tr
                      key={quote.id}
                      className="border-b border-border/30 hover:bg-muted/30 transition-colors cursor-pointer"
                      // Row onClick is a MOUSE CONVENIENCE only — the keyboard/AT path is the button on the
                      // primary cell. A <tr> cannot be made focusable correctly: tabIndex + role="button" on a
                      // row is invalid ARIA and yields a focus stop with no name.
                      onClick={() => handleViewQuote(quote.id)}
                    >
                      <td className="px-6 py-2.5 font-medium">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleViewQuote(quote.id); }}
                          className="text-left hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {quote.name || 'Untitled Quote'}
                        </button>
                      </td>
                      <td className="px-3 py-2.5"><QuoteStatusWord status={quote.status} /></td>
                      <td className="px-3 py-2.5 tabular-nums">{quote.total_items || quote.items?.length || 0}</td>
                      {showMoney && <QuoteMoneyCells e={economics.get(quote.id)} />}
                      <td className="px-3 py-2.5 text-muted-foreground">{formatDate(quote.created_at)}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{formatDate(quote.expires_at)}</td>
                      <td className="px-3 py-2.5 text-center"><DeliveryTrailCell trail={trails[quote.id]} /></td>
                      {quoteCf.columns.map((d) => <td key={d.id} className={`px-3 py-2.5 ${quoteCf.isNumeric(d) ? 'text-right tabular-nums' : 'max-w-[16rem]'}`}>{quoteCf.cell(quote, d)}</td>)}
                      <td className="px-6 py-2.5 text-right">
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
                            className="h-7 w-7"
                            aria-label="Open quote"
                            onClick={(e) => { e.stopPropagation(); handleViewQuote(quote.id); }}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                            aria-label="Delete quote"
                            onClick={(e) => { e.stopPropagation(); handleDeleteQuote(quote.id); }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
        </div>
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
    return (<><td className="px-3 py-2.5 text-right text-muted-foreground">—</td><td className="px-3 py-2.5 text-right text-muted-foreground">—</td></>);
  }
  const note = costStatusNote(e);
  const negative = e.gross_profit != null && e.gross_profit < 0;
  return (
    <>
      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{formatMoney(e.revenue_net, e.currency)}</td>
      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap" title={note ?? undefined}>
        {e.margin_pct == null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={negative ? 'text-destructive' : undefined}>
            {e.margin_pct}%{e.cost_status === 'partial' && <span className="text-amber-800 dark:text-amber-300">*</span>}
          </span>
        )}
      </td>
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
