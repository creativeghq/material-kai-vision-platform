import { useState, useEffect } from 'react';
import { TrendingUp, Search, Package, Users, RefreshCw, Download, Calendar, Zap, Database, Clock, AlertCircle, BookOpen, LayoutDashboard, Gauge } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { formatNumber } from '@/utils/decimal';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { HubFigures } from '@/components/core/hub';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { getErrorMessage } from '@/utils/errorText';

export const SEARCH_TIME_RANGES = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
] as const;
export type SearchTimeRange = (typeof SEARCH_TIME_RANGES)[number]['value'];

export const SEARCH_ANALYTICS_TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'performance', label: 'Performance', icon: Gauge },
  { id: 'cache', label: 'Cache Effectiveness', icon: Database },
  { id: 'kb', label: 'Knowledge Base', icon: BookOpen },
] as const;
export type SearchAnalyticsTab = (typeof SEARCH_ANALYTICS_TABS)[number]['id'];

/** `get_search_stats` RETURNS TABLE, so PostgREST hands back an ARRAY of lowercase-keyed rows. */
interface SearchStatsRow {
  totalsearches: number;
  uniqueusers: number;
  avgsearchesperuser: number | null;
  topsearchstrategy: string | null;
  savedsearchrate: number | null;
  moodboardconversionrate: number | null;
}

interface PerformanceStats {
  total_searches: number;
  cache_hits: number;
  cache_hit_rate: number;
  zero_result_count: number;
  zero_result_rate: number;
  product_name_searches: number;
  avg_total_ms: number;
  p50_total_ms: number;
  p95_total_ms: number;
  p99_total_ms: number;
  avg_query_understanding_ms: number;
  avg_embedding_generation_ms: number;
  avg_vector_search_ms: number;
  avg_fulltext_search_ms: number;
  avg_scoring_ms: number;
  avg_enhancement_ms: number;
}

interface SlowestQuery {
  query_text: string;
  total_ms: number;
  query_understanding_ms: number | null;
  embedding_generation_ms: number | null;
  vector_search_ms: number | null;
  fulltext_search_ms: number | null;
  scoring_ms: number | null;
  enhancement_ms: number | null;
  result_count: number;
  cache_hit: boolean;
  timestamp: string;
}

interface ZeroResultQuery {
  query_text: string;
  occurrences: number;
  unique_users: number;
  last_seen: string;
}

interface CacheStats {
  total_cached_queries: number;
  total_cache_hits: number;
  avg_hits_per_entry: number;
  oldest_entry: string | null;
  newest_entry: string | null;
  avg_parse_latency_saved_ms: number;
  estimated_total_ms_saved: number;
}

interface CachedQuery {
  query_text: string;
  hit_count: number;
  parse_latency_ms: number;
  total_ms_saved: number;
  is_product_name: boolean;
  model_used: string;
  last_hit_at: string;
  created_at: string;
}

interface PopularSearch {
  query_text: string;
  search_count: number;
  unique_users: number;
  avg_results: number;
  last_searched: string;
}

interface AnalyticsStats {
  totalSearches: number;
  uniqueUsers: number;
  // NULL when there are no identified users to divide by — not 0. A rate with an empty
  // denominator is undefined, and rendering it as 0.0 asserts a measurement nobody made.
  avgSearchesPerUser: number | null;
  topSearchStrategy: string;
  // NULL means NOT TRACKED. `saved_search` and `added_to_moodboard` were columns of
  // `search_analytics`, dropped 2026-09-05 (it never had a producer); nothing records either signal. Showing 0.0% here
  // would be indistinguishable from "measured, and nobody does it". (#310 item 4)
  savedSearchRate: number | null;
  moodboardConversionRate: number | null;
}

/**
 * Shape of the `kb_search_analytics` RPC (jsonb), derived from agent_tool_call_logs and the
 * per-document counters on kb_docs. Rates are NULL when nothing was answered in the window.
 * `top_docs_lifetime` is lifetime, not windowed: agent_mention_count has no timestamp.
 */
interface KbSearchAnalytics {
  window_days: number;
  totals: {
    searches: number;
    answered: number;
    failed: number;
    zero_result: number;
    zero_result_rate: number | null;
    avg_duration_ms: number | null;
    workspaces: number;
    users: number;
    section_reads: number;
    grounding_searches: number;
    grounding_zero_result: number;
  };
  by_workspace: {
    workspace_id: string | null;
    workspace_name: string | null;
    searches: number;
    zero_result: number;
    users: number;
    last_at: string;
  }[];
  top_queries: { query: string; searches: number; zero_result: number; answered: number; workspaces: number; last_at: string }[];
  zero_result_queries: { query: string; searches: number; workspaces: number; last_at: string }[];
  by_day: { day: string; searches: number; zero_result: number }[];
  top_docs_lifetime: { id: string; title: string; agent_mentions: number; views: number; status: string }[];
  docs_published: number;
  docs_never_surfaced: number;
}

/** Renders a percentage, or an explicit "not tracked" dash when the metric has no producer. */
const Rate = ({ value }: { value: number | null }) =>
  value == null
    ? <span className="text-muted-foreground" title="No producer writes this metric yet">—</span>
    : <>{value.toFixed(1)}%</>;

export const SearchAnalyticsDashboard = ({ tab, timeRange }: { tab: SearchAnalyticsTab; timeRange: SearchTimeRange }) => {
  const [popularSearches, setPopularSearches] = useState<PopularSearch[]>([]);
  const [stats, setStats] = useState<AnalyticsStats | null>(null);
  const [perfStats, setPerfStats] = useState<PerformanceStats | null>(null);
  const [slowestQueries, setSlowestQueries] = useState<SlowestQuery[]>([]);
  const [zeroResults, setZeroResults] = useState<ZeroResultQuery[]>([]);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [topCached, setTopCached] = useState<CachedQuery[]>([]);
  const [kbStats, setKbStats] = useState<KbSearchAnalytics | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Each failed read is NAMED on the page; a swallowed error rendered as an empty panel.
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const { toast } = useToast();

  const loadAnalytics = async () => {
    const errors: string[] = [];
    const note = (what: string, e: { message: string } | null) => { if (e) errors.push(`${what}: ${e.message}`); };
    try {
      setLoading(true);

      const interval = timeRange === '7d' ? '7 days' : timeRange === '30d' ? '30 days' : '90 days';
      const { data: searches, error: searchError } = await supabase.rpc('get_popular_searches' as never, {
        time_interval: interval,
        max_results: 20,
      } as never);

      if (searchError) throw searchError;
      setPopularSearches((searches as PopularSearch[] | null) || []);

      const { data: statsData, error: statsError } = await supabase.rpc('get_search_stats', {
        time_interval: interval,
      });

      note('Totals', statsError);
      const row = (Array.isArray(statsData) ? statsData[0] : statsData) as SearchStatsRow | undefined;
      setStats(row ? {
        totalSearches: Number(row.totalsearches ?? 0),
        uniqueUsers: Number(row.uniqueusers ?? 0),
        avgSearchesPerUser: row.avgsearchesperuser == null ? null : Number(row.avgsearchesperuser),
        topSearchStrategy: row.topsearchstrategy ?? '—',
        savedSearchRate: row.savedsearchrate == null ? null : Number(row.savedsearchrate),
        moodboardConversionRate: row.moodboardconversionrate == null ? null : Number(row.moodboardconversionrate),
      } : null);

      // Load per-stage performance stats
      const { data: perfData, error: perfError } = await supabase.rpc('get_search_performance_stats', {
        time_interval: interval,
      });
      note('Performance', perfError);
      if (!perfError && perfData) {
        setPerfStats(perfData as unknown as PerformanceStats);
      }

      // Load slowest queries
      const { data: slowData, error: slowError } = await supabase.rpc('get_slowest_queries', {
        time_interval: interval,
        max_results: 20,
      });
      note('Slowest queries', slowError);
      if (!slowError && slowData) {
        setSlowestQueries(slowData);
      }

      // Load zero-result queries
      const { data: zeroData, error: zeroError } = await supabase.rpc('get_zero_result_queries', {
        time_interval: interval,
        max_results: 30,
      });
      note('Zero-result queries', zeroError);
      if (!zeroError && zeroData) {
        setZeroResults(zeroData);
      }

      // Knowledge-base usage, derived from agent_tool_call_logs by an operator-only RPC.
      // A refused or failed read is shown as the reason on the tab, never as an empty panel.
      const kbDays = timeRange === '7d' ? 7 : timeRange === '30d' ? 30 : 90;
      const { data: kbData, error: kbErr } = await supabase.rpc('kb_search_analytics', { p_days: kbDays });
      if (kbErr) {
        setKbError(kbErr.message);
        setKbStats(null);
      } else {
        setKbError(null);
        setKbStats((kbData as unknown as KbSearchAnalytics | null) ?? null);
      }

      // Load cache stats
      const { data: cacheData, error: cacheError } = await supabase.rpc('get_query_cache_stats');
      note('Cache', cacheError);
      if (!cacheError && cacheData) {
        setCacheStats(cacheData as unknown as CacheStats);
      }

      // Load top cached queries
      const { data: topCachedData, error: topCachedError } = await supabase.rpc('get_top_cached_queries', {
        max_results: 20,
      });
      note('Top cached queries', topCachedError);
      if (!topCachedError && topCachedData) {
        setTopCached(topCachedData);
      }
    } catch (error) {
      console.error('Error loading analytics:', error);
      toast({
        title: 'Could not load search analytics',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoadErrors(errors);
      setLoading(false);
    }
  };

  const exportToCSV = (data: any[], filename: string) => {
    const csv = [
      Object.keys(data[0]).join(','),
      ...data.map((row) => Object.values(row).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename}-${todayLocalISO()}.csv`;
    a.click();
  };

  useEffect(() => {
    loadAnalytics();
  }, [timeRange]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {loadErrors.length > 0 && (
        <div role="alert" className="rounded-sm border border-hairline bg-card p-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-destructive"><AlertCircle className="h-4 w-4" /> Some figures could not be read</p>
          <ul className="mt-1 list-disc pl-6 text-xs text-muted-foreground">{loadErrors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      <Tabs value={tab} className="w-full">

      <TabsContent value="overview" className="space-y-6">
      {/* Stats Overview - Compact Design */}
      {stats && (
        <HubFigures
          figures={[
            {
              label: 'Total Searches',
              icon: Search,
              value: formatNumber(stats.totalSearches),
              note: stats.avgSearchesPerUser == null ? 'Per-user rate needs identified searchers' : `${stats.avgSearchesPerUser.toFixed(1)} per user`,
            },
            stats.totalSearches > 0 && stats.uniqueUsers === 0
              ? { label: 'Unique Users', icon: Users, value: '—', tone: 'muted', note: 'Searcher identity is not recorded' }
              : { label: 'Unique Users', icon: Users, value: formatNumber(stats.uniqueUsers), note: 'Active searchers' },
            { label: 'Save Rate', icon: TrendingUp, value: <Rate value={stats.savedSearchRate} />, note: stats.savedSearchRate == null ? 'Not tracked yet' : 'Searches saved' },
            { label: 'Moodboard Rate', icon: Package, value: <Rate value={stats.moodboardConversionRate} />, note: stats.moodboardConversionRate == null ? 'Not tracked yet' : 'Added to moodboards' },
          ]}
        />
      )}

      {/* Popular Searches */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4" />
                Popular Search Queries
              </CardTitle>
              <CardDescription>Most frequently searched terms by users in the selected period</CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportToCSV(popularSearches, 'popular-searches')}
            >
              <Download className="h-4 w-4 mr-2" />
              Export
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {popularSearches.slice(0, 15).map((search, index) => (
              <div
                key={index}
                className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent/50 transition-colors"
              >
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="font-mono">
                      #{index + 1}
                    </Badge>
                    <span className="font-medium">{search.query_text}</span>
                  </div>
                  <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Search className="h-3 w-3" />
                      {search.search_count} searches
                    </span>
                    <span className="flex items-center gap-1">
                      <Users className="h-3 w-3" />
                      {search.unique_users} users
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      </TabsContent>

      {/* ─────────────────── PERFORMANCE TAB ─────────────────── */}
      <TabsContent value="performance" className="space-y-6">
        {/* Stage Timing Breakdown */}
        {perfStats && (
          <>
            <HubFigures
              figures={[
                { label: 'Avg Total', icon: Clock, value: `${perfStats.avg_total_ms}ms`, note: `p50 ${perfStats.p50_total_ms?.toFixed(0)}ms / p95 ${perfStats.p95_total_ms?.toFixed(0)}ms` },
                { label: 'Cache Hit Rate', icon: Database, value: `${perfStats.cache_hit_rate?.toFixed(1) || 0}%`, note: `${formatNumber(perfStats.cache_hits)} of ${formatNumber(perfStats.total_searches)}` },
                { label: 'Zero-Result Rate', icon: AlertCircle, value: `${perfStats.zero_result_rate?.toFixed(1) || 0}%`, note: `${formatNumber(perfStats.zero_result_count)} empty` },
                {
                  label: 'Product-Name Searches',
                  icon: Search,
                  value: formatNumber(perfStats.product_name_searches ?? 0),
                  note: `${perfStats.total_searches > 0 ? ((perfStats.product_name_searches / perfStats.total_searches) * 100).toFixed(1) : 0}% of total`,
                },
              ]}
            />

            {/* Per-Stage Average Timings */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  Per-Stage Average Timings
                </CardTitle>
                <CardDescription>
                  Where time is spent on a typical search request — find the bottleneck
                </CardDescription>
              </CardHeader>
              <CardContent>
                {(() => {
                  const stages = [
                    { name: 'Query Understanding (LLM)', value: perfStats.avg_query_understanding_ms || 0, color: 'bg-[hsl(var(--accent-text))]' },
                    { name: 'Embedding Generation', value: perfStats.avg_embedding_generation_ms || 0, color: 'bg-[hsl(var(--accent-text))]' },
                    { name: 'Vector + Fulltext Search', value: perfStats.avg_vector_search_ms || 0, color: 'bg-[hsl(var(--accent-text))]' },
                    { name: 'Fulltext Search', value: perfStats.avg_fulltext_search_ms || 0, color: 'bg-[hsl(var(--accent-text))]' },
                    { name: 'Scoring', value: perfStats.avg_scoring_ms || 0, color: 'bg-[hsl(var(--accent-text))]' },
                    { name: 'Enhancement (related products/images)', value: perfStats.avg_enhancement_ms || 0, color: 'bg-[hsl(var(--accent-text))]' },
                  ].filter((s) => s.value > 0);
                  const max = Math.max(...stages.map((s) => s.value), 1);

                  return (
                    <div className="space-y-3">
                      {stages.map((stage, i) => (
                        <div key={i}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-sm font-medium">{stage.name}</span>
                            <span className="text-sm tabular-nums text-muted-foreground">
                              {stage.value}ms
                            </span>
                          </div>
                          <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                            <div
                              className={`h-full ${stage.color}`}
                              style={{ width: `${(stage.value / max) * 100}%` }}
                            />
                          </div>
                        </div>
                      ))}
                      {stages.length === 0 && (
                        <p className="text-sm text-muted-foreground text-center py-6">
                          No stage timing data yet. Run some searches to populate.
                        </p>
                      )}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </>
        )}

        {/* Slowest Queries */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-4 w-4" />
              Slowest Queries
            </CardTitle>
            <CardDescription>
              Top 20 slowest searches with stage breakdown — investigate these first
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {slowestQueries.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">
                  <NoneYet>No slow queries recorded yet.</NoneYet>
                </p>
              )}
              {slowestQueries.map((q, i) => (
                <div key={i} className="border rounded-lg p-3 hover:bg-accent/30">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge variant="outline" className="font-mono shrink-0">#{i + 1}</Badge>
                      <span className="font-medium truncate">{q.query_text}</span>
                      {q.cache_hit && (
                        <Badge variant="secondary" className="shrink-0">Cached</Badge>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold tabular-nums">{q.total_ms}ms</div>
                      <div className="text-xs text-muted-foreground">{q.result_count} results</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                    {q.query_understanding_ms != null && (
                      <span>QU: {q.query_understanding_ms}ms</span>
                    )}
                    {q.vector_search_ms != null && <span>Search: {q.vector_search_ms}ms</span>}
                    {q.enhancement_ms != null && <span>Enhance: {q.enhancement_ms}ms</span>}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Zero-Result Queries */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4" />
              Zero-Result Queries
            </CardTitle>
            <CardDescription>
              What users searched for but didn't find — gaps in your catalog
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {zeroResults.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">
                  No zero-result queries in this period. Catalog coverage is good.
                </p>
              )}
              {zeroResults.map((q, i) => (
                <div key={i} className="flex items-center justify-between p-2 border rounded hover:bg-accent/30">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant="outline" className="font-mono shrink-0">#{i + 1}</Badge>
                    <span className="font-medium truncate">{q.query_text}</span>
                  </div>
                  <div className="flex items-center gap-3 text-sm shrink-0">
                    <Badge variant="destructive">{q.occurrences}x</Badge>
                    <span className="text-muted-foreground">{q.unique_users} users</span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      {/* ─────────────────── CACHE EFFECTIVENESS TAB ─────────────────── */}
      <TabsContent value="cache" className="space-y-6">
        {cacheStats && (
          <HubFigures
            figures={[
              { label: 'Cached Queries', icon: Database, value: formatNumber(cacheStats.total_cached_queries ?? 0), note: 'Unique entries' },
              { label: 'Total Cache Hits', icon: Zap, value: formatNumber(cacheStats.total_cache_hits ?? 0), note: `${cacheStats.avg_hits_per_entry?.toFixed(1) || 0} avg per entry` },
              { label: 'Time Saved', icon: Clock, value: `${((cacheStats.estimated_total_ms_saved || 0) / 1000).toFixed(1)}s`, note: `~${cacheStats.avg_parse_latency_saved_ms || 0}ms per hit` },
              {
                label: 'Cache Age',
                icon: Calendar,
                value: `${cacheStats.oldest_entry ? Math.round((Date.now() - new Date(cacheStats.oldest_entry).getTime()) / (1000 * 60 * 60 * 24)) : 0}d`,
                note: 'Since oldest entry',
              },
            ]}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4" />
              Top Cached Queries
            </CardTitle>
            <CardDescription>
              Most-hit cache entries — these queries skip the LLM parser entirely
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {topCached.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">
                  No cached queries yet. Run some searches to populate the cache.
                </p>
              )}
              {topCached.map((q, i) => (
                <div key={i} className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent/30">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Badge variant="outline" className="font-mono shrink-0">#{i + 1}</Badge>
                    <span className="font-medium truncate">{q.query_text}</span>
                    {q.is_product_name && (
                      <span className="shrink-0 text-xs text-muted-foreground">product-name</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-sm shrink-0">
                    <Badge>{q.hit_count} hits</Badge>
                    <span className="text-muted-foreground tabular-nums">
                      {(q.total_ms_saved / 1000).toFixed(1)}s saved
                    </span>
                    <span className="text-xs text-muted-foreground">{q.model_used}</span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      {/* ─────────────────── KNOWLEDGE BASE TAB ─────────────────── */}
      <TabsContent value="kb" className="space-y-6">
        {kbError && (
          <div className="dashboard-card">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-destructive" />
              <p className="text-sm">Knowledge-base usage could not be read: {kbError}</p>
            </div>
          </div>
        )}
        {kbStats && (
          <>
            <HubFigures
              figures={[
                { label: 'Agent KB Searches', icon: Search, value: formatNumber(kbStats.totals.searches), note: `${kbStats.totals.section_reads} section reads · ${kbStats.totals.failed} failed calls` },
                {
                  label: 'Zero-Result Rate',
                  icon: AlertCircle,
                  value: kbStats.totals.zero_result_rate == null ? '—' : `${(kbStats.totals.zero_result_rate * 100).toFixed(1)}%`,
                  note: kbStats.totals.zero_result_rate == null
                    ? 'Nothing was answered in this window'
                    : `${kbStats.totals.zero_result} of ${kbStats.totals.answered} answered searches found nothing`,
                },
                {
                  label: 'Avg Search Time',
                  icon: Clock,
                  value: kbStats.totals.avg_duration_ms == null ? '—' : `${(kbStats.totals.avg_duration_ms / 1000).toFixed(1)}s`,
                  note: kbStats.totals.avg_duration_ms == null ? 'Nothing was answered in this window' : 'Retrieval plus rerank, per call',
                },
                {
                  label: 'Workspaces / Users',
                  icon: Users,
                  value: `${kbStats.totals.workspaces} / ${kbStats.totals.users}`,
                  note: `${kbStats.totals.grounding_searches} automatic grounding searches, ${kbStats.totals.grounding_zero_result} empty`,
                },
              ]}
            />

            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="h-4 w-4" />
                      Top Knowledge-Base Questions
                    </CardTitle>
                    <CardDescription>
                      What people asked the agent that reached the knowledge base, across every workspace
                    </CardDescription>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={kbStats.top_queries.length === 0}
                    onClick={() => exportToCSV(kbStats.top_queries, 'kb-top-questions')}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {kbStats.top_queries.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      The agent has not searched the knowledge base in this window.
                    </p>
                  )}
                  {kbStats.top_queries.map((q, i) => (
                    <div key={i} className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent/30">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Badge variant="outline" className="font-mono shrink-0">#{i + 1}</Badge>
                        <span className="font-medium truncate">{q.query}</span>
                      </div>
                      <div className="flex items-center gap-3 text-sm shrink-0">
                        <span className="text-muted-foreground tabular-nums">{q.searches} searches</span>
                        {q.zero_result > 0 && (
                          <Badge variant="warning">{q.zero_result} empty</Badge>
                        )}
                        <span className="text-xs text-muted-foreground tabular-nums">{q.workspaces} ws</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4" />
                  Questions the Knowledge Base Answered With Nothing
                </CardTitle>
                <CardDescription>
                  Every attempt returned zero sections: either the content is missing or retrieval cannot reach it. Both are findings.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {kbStats.zero_result_queries.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Every answered question in this window found at least one section.
                    </p>
                  )}
                  {kbStats.zero_result_queries.map((q, i) => (
                    <div key={i} className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent/30">
                      <span className="font-medium truncate min-w-0 flex-1">{q.query}</span>
                      <div className="flex items-center gap-3 text-sm shrink-0">
                        <span className="text-muted-foreground tabular-nums">{q.searches}x</span>
                        <span className="text-xs text-muted-foreground">{formatDate(q.last_at)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4" />
                  Most Surfaced Documents
                </CardTitle>
                <CardDescription>
                  Lifetime counts: agent_mention_count has no timestamp, so this does not follow the time range.
                  {' '}{kbStats.docs_never_surfaced} of {kbStats.docs_published} published documents have never been surfaced by the agent.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {kbStats.top_docs_lifetime.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      The agent has not surfaced a knowledge-base document so far.
                    </p>
                  )}
                  {kbStats.top_docs_lifetime.map((d, i) => (
                    <div key={d.id} className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent/30">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Badge variant="outline" className="font-mono shrink-0">#{i + 1}</Badge>
                        <span className="font-medium truncate">{d.title}</span>
                        {d.status !== 'published' && (
                          <Badge variant="neutral" className="shrink-0">{d.status}</Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-sm shrink-0 tabular-nums">
                        <span className="text-muted-foreground">{d.agent_mentions} agent mentions</span>
                        <span className="text-xs text-muted-foreground">{d.views} views</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-4 w-4" />
                  By Workspace
                </CardTitle>
                <CardDescription>Which workspaces reach the knowledge base through the agent</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {kbStats.by_workspace.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      The agent has not searched the knowledge base in this window.
                    </p>
                  )}
                  {kbStats.by_workspace.map((w) => (
                    <div key={w.workspace_id ?? 'none'} className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent/30">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{w.workspace_name ?? w.workspace_id ?? 'unattributed'}</div>
                        <div className="text-xs text-muted-foreground">
                          {w.users} {w.users === 1 ? 'user' : 'users'} · last {formatDate(w.last_at)}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-sm shrink-0 tabular-nums">
                        <span>{w.searches} searches</span>
                        {w.zero_result > 0 && <Badge variant="warning">{w.zero_result} empty</Badge>}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </TabsContent>
      </Tabs>
    </div>
  );
};

