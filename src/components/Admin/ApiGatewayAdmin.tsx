import React, { useId, useState, useEffect } from 'react';
import {
  Plus,
  Key,
  Activity,
  Copy,
  Settings,
  Loader2,
  Trash2,
  RefreshCw,
  KeyRound,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Badge } from '@/components/core/ui/badge';
import { Label } from '@/components/core/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/core/ui/table';
import { TablePagination, paginate, TABLE_PAGE_SIZE } from '@/components/core/ui/table-pagination';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/core/ui/sheet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import {
  apiGatewayService,
  type ApiKey,
} from '@/services/apiGateway/apiGatewayService';
import { supabase } from '@/integrations/supabase/client';
import { statusTone } from '@/utils/statusTone';

import { PageHeader } from '@/components/shared/PageHeader';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/core/errors/utils';
import { cn } from '@/lib/utils';
import {
  HubEmptyState,
  HubFilterSelect,
  HubResetFilters,
  HubSortButton,
  HubToolbar,
  HUB_FILTER_ALL,
  useHubTable,
  type HubSort,
  type HubTableField,
} from '@/components/core/hub';

type ApiUsageSummary = {
  since: string;
  oldest_row_at: string | null;
  total: number;
  successful: number;
  rate_limited: number;
  server_errors: number;
  timed: number;
  avg_response_ms: number | null;
  top_endpoints: Array<{ path: string; count: number }>;
};

const RECENT_LOG_LIMIT = 500;

const ANALYTICS_PERIODS = [
  { hours: 24, label: 'Last 24 Hours' },
  { hours: 24 * 7, label: 'Last 7 Days' },
  { hours: 24 * 15, label: 'Last 15 Days' },
];

interface ApiGatewayAdminProps {
  /** When embedded as a tab (e.g. in AI Configurations), hide the page header. */
  embedded?: boolean;
}

type ApiLogRow = {
  request_path: string;
  request_method: string;
  response_status: number | null;
  response_time_ms: number | null;
  created_at: string | null;
  ip_address: string | null;
};

const statusClass = (status: number | null) =>
  status == null ? '' : status === 429 ? '429' : `${Math.floor(status / 100)}xx`;

const LOG_FIELDS: HubTableField<ApiLogRow>[] = [
  { id: 'path', sortValue: (l) => l.request_path, searchText: (l) => `${l.request_path} ${l.ip_address ?? ''}` },
  { id: 'method', sortValue: (l) => l.request_method, filterValue: (l) => l.request_method, filterLabel: 'Method' },
  {
    id: 'status',
    sortValue: (l) => l.response_status,
    filterValue: (l) => statusClass(l.response_status),
    filterLabel: 'Status',
    filterOptionLabel: (v) => (v === '429' ? '429 rate limited' : v),
  },
  { id: 'response', sortValue: (l) => l.response_time_ms },
  { id: 'ip', sortValue: (l) => l.ip_address },
  { id: 'time', sortValue: (l) => l.created_at },
];

const SortHead: React.FC<{
  id: string;
  sort?: HubSort;
  onSort: (id: string) => void;
  align?: 'left' | 'right';
  className?: string;
  children: React.ReactNode;
}> = ({ id, sort, onSort, align, className, children }) => {
  const active = sort?.columnId === id ? sort.direction : undefined;
  return (
    <TableHead
      className={cn(align === 'right' && 'text-right', className)}
      aria-sort={active ? (active === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <HubSortButton active={active} align={align} onClick={() => onSort(id)}>
        {children}
      </HubSortButton>
    </TableHead>
  );
};

export const ApiGatewayAdmin: React.FC<ApiGatewayAdminProps> = ({ embedded = false }) => {
  const uid = useId();
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [, setSelectedApiKey] = useState<ApiKey | null>(null);

  // API Key generation
  const [showGenerateForm, setShowGenerateForm] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyUserId, setNewKeyUserId] = useState('');
  const [generatingKey, setGeneratingKey] = useState(false);
  // The plaintext key, held ONLY for the render that follows its creation (#390). It is
  // not stored anywhere and cannot be fetched again — this is the single moment it
  // exists outside the caller's clipboard.
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);

  // Analytics
  const [analyticsHours, setAnalyticsHours] = useState(24);
  const [usageSummary, setUsageSummary] = useState<ApiUsageSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [recentLogs, setRecentLogs] = useState<ApiLogRow[]>([]);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [recentLogsPage, setRecentLogsPage] = useState(1);
  const logTable = useHubTable(recentLogs, LOG_FIELDS);
  const { search: logSearch, filters: logFilters } = logTable;
  useEffect(() => {
    setRecentLogsPage(1);
  }, [logSearch, logFilters]);

  // Users for key generation
  const [users, setUsers] = useState<Array<{ id: string; full_name: string | null; email: string | null }>>([]);

  useEffect(() => {
    loadData();
    loadUsers();
  }, []);

  useEffect(() => {
    void loadAnalytics(analyticsHours);
  }, [analyticsHours]);

  const loadData = async () => {
    try {
      setLoading(true);
      const apiKeysData = await apiGatewayService.getAllApiKeys();
      setApiKeys(apiKeysData);
    } catch (error) {
      console.error('Error loading API Gateway data:', error);
      toast.error('Failed to load API Gateway data');
    } finally {
      setLoading(false);
    }
  };

  const loadAnalytics = async (hours: number = analyticsHours) => {
    setAnalyticsLoading(true);
    const [summaryRes, logsRes] = await Promise.allSettled([
      supabase.rpc('admin_api_usage_summary' as never, { p_hours: hours } as never),
      apiGatewayService.getApiUsageLogs({ limit: RECENT_LOG_LIMIT }),
    ]);
    if (summaryRes.status === 'fulfilled' && !summaryRes.value.error && summaryRes.value.data) {
      setUsageSummary(summaryRes.value.data as unknown as ApiUsageSummary);
      setSummaryError(null);
    } else {
      setUsageSummary(null);
      setSummaryError(summaryRes.status === 'rejected'
        ? getErrorMessage(summaryRes.reason)
        : summaryRes.value.error?.message ?? 'No data returned');
    }
    if (logsRes.status === 'fulfilled') {
      setRecentLogs(logsRes.value);
      setLogsError(null);
    } else {
      setRecentLogs([]);
      setLogsError(getErrorMessage(logsRes.reason));
    }
    setRecentLogsPage(1);
    setAnalyticsLoading(false);
  };

  const userName = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u?.full_name || u?.email || `${id.slice(0, 8)}…`;
  };

  const loadUsers = async () => {
    try {
      const { data } = await supabase
        .from('user_profiles')
        .select('user_id, full_name, email')
        .order('full_name', { ascending: true })
        .limit(200);
      if (data) {
        setUsers(data.map((u: { user_id: string; full_name: string | null; email: string | null }) => ({
          id: u.user_id,
          full_name: u.full_name,
          email: u.email,
        })));
      }
    } catch (err) {
      console.error('Failed to load users:', err);
    }
  };

  const handleGenerateKey = async () => {
    if (!newKeyName.trim() || !newKeyUserId) return;
    setGeneratingKey(true);
    try {
      const key = await apiGatewayService.generateApiKey(newKeyUserId, newKeyName.trim());
      setApiKeys((prev) => [key, ...prev]);
      setNewKeyName('');
      setNewKeyUserId('');
      setShowGenerateForm(false);
      // This toast's promise used to be aspirational — the list returned the plaintext
      // on every read, so the key was shown in full every time. It is true now (#390).
      setNewlyCreatedKey((key as { plaintextOnce?: string }).plaintextOnce ?? null);
      toast.success('API key generated. Copy it now — it won\'t be shown in full again.');
    } catch (err) {
      toast.error(`Failed to generate API key: ${getErrorMessage(err)}`);
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      await apiGatewayService.revokeApiKey(id);
      setApiKeys((prev) => prev.map((k) => k.id === id ? { ...k, is_active: false } : k));
      toast.success('API key revoked');
    } catch (err) {
      toast.error(`Failed to revoke key: ${getErrorMessage(err)}`);
    }
  };


  if (loading) {
    return (
      <div className={embedded ? '' : 'min-h-screen'}>
        <div className="flex items-center justify-center h-64">
          <div className="text-center">
            <Activity className="h-8 w-8 animate-spin mx-auto mb-4" />
            <p>Loading API Gateway...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? '' : 'min-h-screen'}>
      {!embedded && (
        <PageHeader icon={KeyRound} title="API Gateway" subtitle="API keys and API usage." />
      )}

      <div className={embedded ? 'space-y-6' : 'p-3 sm:p-6 space-y-6'}>
        <Tabs defaultValue="api-keys" className="space-y-4">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
            <TabsTrigger value="api-keys" className="flex items-center gap-2">
              <Key className="h-4 w-4" />
              API Keys
            </TabsTrigger>
            <TabsTrigger value="analytics" className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              Analytics
            </TabsTrigger>
          </TabsList>

          {/* API Keys Tab */}
          <TabsContent value="api-keys" className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>API Keys</CardTitle>
                    <CardDescription>Generate and manage API keys for external access</CardDescription>
                  </div>
                  <Button size="sm" onClick={() => setShowGenerateForm((v) => !v)}>
                    <Plus className="h-4 w-4 mr-1.5" />Generate key
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {newlyCreatedKey && (
                  <div className="p-4 border border-hairline rounded-sm bg-surface-sunken space-y-2">
                    <p className="text-sm font-semibold">
                      Copy this key now — it cannot be shown again
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-sm font-mono break-all">{newlyCreatedKey}</code>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          navigator.clipboard.writeText(newlyCreatedKey);
                          toast.success('Copied');
                        }}
                      >
                        <Copy className="h-4 w-4 mr-1" /> Copy
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setNewlyCreatedKey(null)}>
                        Done
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Only a hash is stored. If it is lost, revoke this key and issue another.
                    </p>
                  </div>
                )}

                {showGenerateForm && (
                  <div className="p-4 border rounded-lg bg-muted/30 space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label htmlFor={`${uid}-new-key-name`}>Key Name</Label>
                        <Input id={`${uid}-new-key-name`}
                          value={newKeyName}
                          onChange={(e) => setNewKeyName(e.target.value)}
                          placeholder="e.g. Production, Testing, Partner…"
                          autoFocus
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`${uid}-new-key-user-id`}>User</Label>
                        <Select value={newKeyUserId} onValueChange={setNewKeyUserId}>
                          <SelectTrigger id={`${uid}-new-key-user-id`}>
                            <SelectValue placeholder="Select user…" />
                          </SelectTrigger>
                          <SelectContent>
                            {users.map((u) => (
                              <SelectItem key={u.id} value={u.id}>
                                {u.full_name || u.email || 'Unnamed user'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="flex gap-2 justify-end">
                      <Button size="sm" variant="ghost" onClick={() => { setShowGenerateForm(false); setNewKeyName(''); setNewKeyUserId(''); }}>
                        Cancel
                      </Button>
                      <Button size="sm" onClick={handleGenerateKey} disabled={!newKeyName.trim() || !newKeyUserId || generatingKey}>
                        {generatingKey ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
                        Generate Key
                      </Button>
                    </div>
                  </div>
                )}

                {apiKeys.length === 0 ? (
                  <div className="text-center py-8">
                    <Key className="mx-auto h-12 w-12 text-muted-foreground" />
                    <h3 className="mt-4 text-lg font-semibold">No API Keys</h3>
                    <p className="text-muted-foreground">Click "Generate Key" to create your first API key.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {apiKeys.map((key, fieldIdx) => (
                      <div key={key.id} className={`flex items-center justify-between p-4 border rounded-lg ${key.is_active ? '' : 'opacity-60 bg-muted/30'}`}>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <h4 className="font-medium text-sm">{key.key_name}</h4>
                            <span className={`text-xs capitalize ${statusTone(key.is_active ? 'active' : 'revoked')}`}>
                              {key.is_active ? 'Active' : 'Revoked'}
                            </span>
                            {key.rate_limit_override && (
                              <Badge variant="outline" className="text-xs">{key.rate_limit_override} req/min</Badge>
                            )}
                          </div>
                          {/* The key itself is no longer readable — it is hashed (#390). `key_prefix`
                              is what a human identifies a key by; the reveal and copy
                              buttons went with the value they served, because a key that
                              can be re-read on demand is a plaintext key with extra
                              steps. The full value is shown once, at creation. */}
                          <p className="text-sm font-mono text-muted-foreground">
                            {key.is_active
                              ? `${key.key_prefix ?? 'kai_'}${'•'.repeat(24)}`
                              : '— revoked —'}
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">
                            Created {formatDate(key.created_at)}
                            {key.last_used_at && ` · Last used ${formatDate(key.last_used_at)}`}
                            {key.expires_at && ` · Expires ${formatDate(key.expires_at)}`}
                            {key.user_id && ` · User: ${userName(key.user_id)}`}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 ml-3 shrink-0">
                          <Sheet>
                            <SheetTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setSelectedApiKey(key)}>
                                <Settings className="h-4 w-4" />
                              </Button>
                            </SheetTrigger>
                            <SheetContent>
                              <SheetHeader>
                                <SheetTitle>Key Settings</SheetTitle>
                                <SheetDescription>Configure {key.key_name}</SheetDescription>
                              </SheetHeader>
                              <div className="mt-6 space-y-4">
                                <div className="space-y-2">
                                  <Label htmlFor={`${uid}-rate-limit-override-${fieldIdx}`}>Rate Limit Override</Label>
                                  <Input id={`${uid}-rate-limit-override-${fieldIdx}`} type="number" placeholder="Custom rate limit (req/min)" defaultValue={key.rate_limit_override || ''} />
                                  <p className="text-xs text-muted-foreground">Leave empty for default limits</p>
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor={`${uid}-expiration-date-${fieldIdx}`}>Expiration Date</Label>
                                  <Input id={`${uid}-expiration-date-${fieldIdx}`} type="datetime-local" defaultValue={key.expires_at ? new Date(key.expires_at).toISOString().slice(0, 16) : ''} />
                                </div>
                                <div className="flex gap-2">
                                  <Button className="flex-1">Update</Button>
                                  <Button variant="outline" className="flex-1">Reset</Button>
                                </div>
                              </div>
                            </SheetContent>
                          </Sheet>
                          {key.is_active && (
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => handleRevokeKey(key.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Analytics Tab */}
          <TabsContent value="analytics" className="space-y-4">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select value={String(analyticsHours)} onValueChange={(v) => setAnalyticsHours(Number(v))}>
                <SelectTrigger className="w-40" aria-label="Period">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ANALYTICS_PERIODS.map((p) => (
                    <SelectItem key={p.hours} value={String(p.hours)}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" onClick={() => void loadAnalytics()} disabled={analyticsLoading}>
                <RefreshCw className={`h-4 w-4 mr-1.5 ${analyticsLoading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>

            {summaryError && (
              <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                Usage totals could not be loaded — the figures below are unknown, not zero. {summaryError}
              </div>
            )}
            {usageSummary && usageSummary.oldest_row_at && new Date(usageSummary.oldest_row_at) > new Date(usageSummary.since) && (
              <p className="text-xs text-muted-foreground">
                Request logs are kept 15 days; the oldest retained row is from {formatDate(usageSummary.oldest_row_at, { withTime: true })}, so this period is partial.
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="font-medium">Total API Calls</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{usageSummary ? formatNumber(usageSummary.total) : '—'}</div>
                  <p className="text-xs text-muted-foreground">
                    {usageSummary ? `${formatNumber(usageSummary.successful)} successful · ${formatNumber(usageSummary.server_errors)} 5xx` : 'Unknown'}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="font-medium">Active API Keys</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{apiKeys.filter((k) => k.is_active).length}</div>
                  <p className="text-xs text-muted-foreground">{apiKeys.length} total</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="font-medium">Rate Limit Hits</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{usageSummary ? formatNumber(usageSummary.rate_limited) : '—'}</div>
                  <p className="text-xs text-muted-foreground">429 responses</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="font-medium">Avg Response Time</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{usageSummary?.avg_response_ms != null ? `${Math.round(usageSummary.avg_response_ms)}ms` : '—'}</div>
                  <p className="text-xs text-muted-foreground">
                    {usageSummary ? `Across ${formatNumber(usageSummary.timed)} timed requests` : 'Unknown'}
                  </p>
                </CardContent>
              </Card>
            </div>

            {usageSummary && usageSummary.top_endpoints.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Top Endpoints</CardTitle>
                  <CardDescription>Most called API endpoints in the selected period</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Endpoint</TableHead>
                        <TableHead className="text-right">Calls</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {usageSummary.top_endpoints.map((ep) => (
                        <TableRow key={ep.path}>
                          <TableCell className="font-mono text-sm break-all">{ep.path}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatNumber(ep.count)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Recent API Activity</CardTitle>
                <CardDescription>The latest {RECENT_LOG_LIMIT} API requests (internal + external), whatever the period</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {logsError ? (
                  <div className="px-6 py-8 text-center text-sm text-destructive">Recent requests could not be loaded. {logsError}</div>
                ) : recentLogs.length > 0 ? (
                  <>
                  <HubToolbar
                    search={logTable.search}
                    onSearchChange={logTable.setSearch}
                    searchPlaceholder="Search endpoint or IP"
                    filters={
                      <>
                        <HubFilterSelect
                          label="Method"
                          value={logTable.filters.method ?? HUB_FILTER_ALL}
                          options={logTable.filterOptions.method}
                          onChange={(v) => logTable.setFilter('method', v)}
                        />
                        <HubFilterSelect
                          label="Status"
                          value={logTable.filters.status ?? HUB_FILTER_ALL}
                          options={logTable.filterOptions.status}
                          onChange={(v) => logTable.setFilter('status', v)}
                        />
                        <HubResetFilters count={logTable.activeFilterCount} onReset={logTable.reset} />
                      </>
                    }
                  />
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <SortHead id="path" sort={logTable.sort} onSort={logTable.toggleSort}>Endpoint</SortHead>
                        <SortHead id="method" sort={logTable.sort} onSort={logTable.toggleSort} className="hidden sm:table-cell">Method</SortHead>
                        <SortHead id="status" sort={logTable.sort} onSort={logTable.toggleSort}>Status</SortHead>
                        <SortHead id="response" sort={logTable.sort} onSort={logTable.toggleSort} align="right" className="hidden md:table-cell">Response</SortHead>
                        <SortHead id="ip" sort={logTable.sort} onSort={logTable.toggleSort} className="hidden lg:table-cell">IP</SortHead>
                        <SortHead id="time" sort={logTable.sort} onSort={logTable.toggleSort}>Time</SortHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logTable.rows.length === 0 && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={6} className="p-0">
                            <HubEmptyState
                              variant="filtered"
                              title="No requests match these filters"
                              action={
                                <Button variant="outline" size="sm" onClick={logTable.reset}>
                                  Clear filters
                                </Button>
                              }
                            />
                          </TableCell>
                        </TableRow>
                      )}
                      {paginate(logTable.rows, recentLogsPage).map((log, i) => (
                        // Absolute index — a per-page index collides across pages.
                        <TableRow key={(recentLogsPage - 1) * TABLE_PAGE_SIZE + i}>
                          <TableCell className="font-mono text-xs">
                            <span className="block max-w-[20rem] truncate" title={log.request_path}>{log.request_path}</span>
                          </TableCell>
                          <TableCell className="hidden sm:table-cell"><span className="text-xs font-mono text-muted-foreground">{log.request_method}</span></TableCell>
                          <TableCell>
                            <span className={`text-xs font-mono ${
                              (log.response_status ?? 0) >= 200 && (log.response_status ?? 0) < 300 ? 'text-emerald-600 dark:text-emerald-400'
                                : log.response_status === 429 ? 'text-amber-600 dark:text-amber-400'
                                : (log.response_status ?? 0) >= 400 ? 'text-red-500 dark:text-red-400'
                                : 'text-muted-foreground'
                            }`}>{log.response_status ?? '—'}</span>
                          </TableCell>
                          <TableCell className="hidden text-right text-xs tabular-nums text-muted-foreground md:table-cell">{log.response_time_ms != null ? `${log.response_time_ms}ms` : '—'}</TableCell>
                          <TableCell className="hidden text-xs text-muted-foreground font-mono lg:table-cell">{log.ip_address || '—'}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{log.created_at ? formatDate(log.created_at, { withTime: true }) : '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <TablePagination
                    page={recentLogsPage}
                    total={logTable.rows.length}
                    onPageChange={setRecentLogsPage}
                    label="requests"
                  />
                  </>
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Activity className="mx-auto h-8 w-8 mb-2" />
                    <p>No API activity recorded yet</p>
                    <p className="text-xs mt-1">Internal and external API calls will appear here once logged</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
};
