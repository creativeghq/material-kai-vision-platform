import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BarChart3, Filter, Info, Loader2, Timer, TrendingUp, Users, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  ComposedChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { PageHeader } from '@/components/shared/PageHeader';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  HubCellEmpty,
  HubDataTable,
  HubEmptyState,
  HubLead,
  useHubTable,
  type HubColumn,
  type HubTableField,
  HubSubViews,
} from '@/components/core/hub';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { formatMoney } from '@/utils/decimal';
import {
  dealsService,
  getDealForecast,
  getDealOutcomesByMonth,
  getDealOwnerStats,
  getDealStageFunnel,
  getDealVelocity,
  type DealForecastRow,
  type DealFunnelRow,
  type DealOutcomeRow,
  type DealOwnerStatRow,
  type DealType,
  type DealVelocityRow,
} from '@/services/dealsService';

/** PIPELINE ANALYTICS — what the board cannot tell you by looking at it. */

/** Chart colours come from the theme tokens, so the page is legible in all four theme combinations. */
const CHART = {
  primary: 'hsl(var(--primary))',
  success: 'hsl(var(--success))',
  error: 'hsl(var(--error))',
  muted: 'hsl(var(--muted-foreground))',
  grid: 'hsl(var(--hairline))',
};

/** Below this, an average is an anecdote. See the honesty rules above. */
const MIN_VELOCITY_SAMPLE = 3;

const tooltipStyle = {
  backgroundColor: 'hsl(var(--popover))',
  border: '1px solid hsl(var(--hairline))',
  borderRadius: '8px',
  fontSize: '12px',
  color: 'hsl(var(--popover-foreground))',
} as const;

type PipelineQuery = 'funnel' | 'velocity' | 'outcomes' | 'owners' | 'forecast';

const OWNER_FIELDS: HubTableField<DealOwnerStatRow>[] = [
  { id: 'owner', sortValue: (r) => r.owner_name },
  { id: 'open', sortValue: (r) => r.open_count },
  { id: 'openValue', sortValue: (r) => Number(r.open_value) },
  { id: 'won', sortValue: (r) => r.won_count },
  { id: 'wonValue', sortValue: (r) => Number(r.won_value) },
  { id: 'lost', sortValue: (r) => r.lost_count },
  { id: 'winRate', sortValue: (r) => r.win_rate_pct },
];

export default function PipelineAnalyticsPage() {
  const navigate = useNavigate();
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const ws = activeWorkspaceId ?? '';

  const [types, setTypes] = useState<DealType[] | null>(null);
  const [typesFailed, setTypesFailed] = useState(false);
  const [typeId, setTypeId] = useState<string | null>(searchParams.get('type'));
  const [months, setMonths] = useState(12);

  const [funnel, setFunnel] = useState<DealFunnelRow[]>([]);
  const [velocity, setVelocity] = useState<DealVelocityRow[]>([]);
  const [outcomes, setOutcomes] = useState<DealOutcomeRow[]>([]);
  const [owners, setOwners] = useState<DealOwnerStatRow[]>([]);
  const [forecast, setForecast] = useState<DealForecastRow[]>([]);
  const [failed, setFailed] = useState<Set<PipelineQuery>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!ws) return;
    let cancelled = false;
    setTypesFailed(false);
    void dealsService.listTypes(ws).then(async (all) => {
      const counts = await dealsService.openCountsByType(ws, all);
      if (cancelled) return;
      setTypes(all);
      if (!all.length) setLoading(false);
      setTypeId((prev) => (prev && all.some((t) => t.id === prev) ? prev : dealsService.startingType(all, counts)));
    }).catch(() => { if (!cancelled) { setTypes([]); setTypesFailed(true); setLoading(false); } });
    return () => { cancelled = true; };
  }, [ws]);

  const load = useCallback(async () => {
    if (!ws || !typeId) return;
    setLoading(true);
    const bad = new Set<PipelineQuery>();
    const guard = <T,>(key: PipelineQuery, p: Promise<T[]>) => p.catch((err) => {
      console.error(`[PipelineAnalytics] ${key} failed:`, err);
      bad.add(key);
      return [] as T[];
    });
    const [fn, ve, ou, ow, fc] = await Promise.all([
      guard('funnel', getDealStageFunnel(ws, typeId)),
      guard('velocity', getDealVelocity(ws, typeId)),
      guard('outcomes', getDealOutcomesByMonth(ws, typeId, months)),
      guard('owners', getDealOwnerStats(ws, typeId)),
      guard('forecast', getDealForecast(ws, typeId)),
    ]);
    setFunnel(fn);
    setVelocity(ve);
    setOutcomes(ou);
    setOwners(ow);
    setForecast(fc);
    setFailed(bad);
    setLoading(false);
  }, [ws, typeId, months]);

  useEffect(() => { void load(); }, [load]);

  const pickType = (next: string) => {
    setTypeId(next);
    const p = new URLSearchParams(searchParams);
    p.set('type', next);
    setSearchParams(p, { replace: true });
  };

  const currencies = useMemo(
    () => [...new Set([...forecast.map((f) => f.currency), ...outcomes.map((o) => o.currency)])].sort(),
    [forecast, outcomes],
  );
  const [currency, setCurrency] = useState<string | null>(null);
  const activeCurrency = currency ?? forecast[0]?.currency ?? currencies[0] ?? 'EUR';

  const monthly = useMemo(
    () => outcomes
      .filter((o) => o.currency === activeCurrency)
      .map((o) => ({
        month: new Date(o.month).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }),
        won: Number(o.won_count),
        lost: Number(o.lost_count),
        created: Number(o.created_count),
        wonValue: Number(o.won_value),
      })),
    [outcomes, activeCurrency],
  );

  const funnelChart = useMemo(
    () => funnel
      .filter((r) => !r.is_lost)
      .map((r) => ({ label: r.label, reached: Number(r.reached), conversion: r.conversion_pct })),
    [funnel],
  );

  const velocityChart = useMemo(
    () => velocity
      .filter((v) => Number(v.sample_size) >= MIN_VELOCITY_SAMPLE && v.avg_days != null)
      .map((v) => ({ label: v.label, days: Number(v.avg_days), n: Number(v.sample_size) })),
    [velocity],
  );

  const thinVelocity = velocity.filter((v) => Number(v.sample_size) > 0 && Number(v.sample_size) < MIN_VELOCITY_SAMPLE);

  const fc = forecast.find((f) => f.currency === activeCurrency) ?? null;
  const forecastFailed = failed.has('forecast');
  const outcomesFailed = failed.has('outcomes');
  const totalWon = monthly.reduce((t, m) => t + m.won, 0);
  const totalLost = monthly.reduce((t, m) => t + m.lost, 0);
  const winRate = totalWon + totalLost > 0 ? Math.round((100 * totalWon) / (totalWon + totalLost)) : null;

  const ownerColumns: HubColumn<DealOwnerStatRow>[] = [
    {
      id: 'owner', header: 'Owner', sortable: true,
      cell: (r) => <span className="block max-w-[16rem] truncate" title={r.owner_name}>{r.owner_name}</span>,
    },
    { id: 'open', header: 'Open', align: 'right', sortable: true, hideBelow: 'md', cell: (r) => r.open_count },
    {
      id: 'openValue',
      header: 'Open value',
      align: 'right',
      sortable: true,
      cell: (r) => formatMoney(Number(r.open_value), r.currency, { decimals: 0 }),
    },
    { id: 'won', header: 'Won', align: 'right', sortable: true, hideBelow: 'md', cell: (r) => r.won_count },
    {
      id: 'wonValue',
      header: 'Won Value',
      align: 'right',
      sortable: true,
      cell: (r) => formatMoney(Number(r.won_value), r.currency, { decimals: 0 }),
    },
    { id: 'lost', header: 'Lost', align: 'right', sortable: true, hideBelow: 'sm', cell: (r) => r.lost_count },
    {
      id: 'winRate',
      header: 'Win Rate',
      align: 'right',
      sortable: true,
      cell: (r) => (r.win_rate_pct == null ? <HubCellEmpty /> : `${r.win_rate_pct}%`),
    },
  ];
  const ownerTable = useHubTable(owners, OWNER_FIELDS);

  if (wsLoading || types === null) {
    return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <div>
      <PageHeader
        icon={BarChart3}
        title="Pipeline Analytics"
        subtitle="Conversion, velocity and outcomes — derived from the deals themselves"
        breadcrumbs={[{ label: 'CRM', to: '/crm' }, { label: 'Pipeline Analytics' }]}
        actions={
          <>
            {types.length > 1 && (
              <Select value={typeId ?? undefined} onValueChange={pickType}>
                <SelectTrigger className="h-9 w-[180px] text-xs"><SelectValue placeholder="Deal Type" /></SelectTrigger>
                <SelectContent>
                  {types.map((t) => <SelectItem key={t.id} value={t.id} className="text-xs">{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Select value={String(months)} onValueChange={(v) => setMonths(Number(v))}>
              <SelectTrigger className="h-9 w-[160px] text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="3" className="text-xs">Last 3 Months</SelectItem>
                <SelectItem value="6" className="text-xs">Last 6 Months</SelectItem>
                <SelectItem value="12" className="text-xs">Last 12 Months</SelectItem>
                <SelectItem value="24" className="text-xs">Last 24 Months</SelectItem>
              </SelectContent>
            </Select>
            {currencies.length > 1 && (
              <Select value={activeCurrency} onValueChange={setCurrency}>
                <SelectTrigger className="h-9 w-[100px] text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {currencies.map((c) => <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Button size="sm" variant="outline" onClick={() => navigate('/crm?tab=pipeline')}>
              <ArrowLeft />Back to board
            </Button>
          </>
        }
      />

      <div className="space-y-6 p-4 sm:p-6">
        {loading && (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        )}

        {!loading && failed.size > 0 && (
          <Card>
            <CardContent className="py-4 text-sm text-primary">
              Some figures could not be loaded ({[...failed].join(', ')}). They show as — and are unknown, not zero.{' '}
              <Button size="sm" variant="outline" className="ml-2" onClick={() => void load()}><RefreshCw />Retry</Button>
            </CardContent>
          </Card>
        )}

        {!loading && typesFailed && (
          <Card>
            <HubEmptyState
              icon={Filter}
              variant="error"
              title="Pipelines could not be loaded"
              description="Reload the page to try again. Nothing here means zero deals."
            />
          </Card>
        )}

        {!loading && !typesFailed && funnel.length === 0 && !failed.has('funnel') && (
          <Card>
            <HubEmptyState
              icon={Filter}
              title="Nothing to analyse yet"
              description="Once this pipeline has deals in it, conversion, cycle time and win rate appear here."
              action={<Button size="sm" onClick={() => navigate('/crm?tab=pipeline')}><ArrowRight />Open the board</Button>}
            />
          </Card>
        )}

        {!loading && (funnel.length > 0 || failed.has('funnel')) && (
          <>
            <HubLead
              lead={{
                label: 'Open Pipeline',
                value: fc ? formatMoney(Number(fc.open_value), activeCurrency, { decimals: 0, maxDecimals: 0 }) : '—',
                note: forecastFailed ? 'Could not load' : `${fc?.open_count ?? 0} open ${fc?.open_count === 1 ? 'deal' : 'deals'}`,
                help: 'Total value of the deals in this pipeline that are still open, in the selected currency, before any probability weighting. Deals in other currencies are never added in.',
              }}
              figures={[
                {
                  label: 'Weighted Pipeline',
                  value: fc ? formatMoney(Number(fc.weighted_value), activeCurrency, { decimals: 0 }) : '—',
                  note: forecastFailed ? 'Could not load' : fc ? undefined : `No open deals in ${activeCurrency}`,
                  help: "Open value × each deal's probability, in the selected currency only. A deal with no probability set falls back to how far along its stage is. A dash means no open deal in this currency, or the figure could not be loaded.",
                },
                {
                  label: `Won, Last ${months} Months`,
                  value: outcomesFailed ? '—' : formatMoney(monthly.reduce((t, m) => t + m.wonValue, 0), activeCurrency, { decimals: 0 }),
                  note: outcomesFailed ? 'Could not load' : `${totalWon} ${totalWon === 1 ? 'deal' : 'deals'}`,
                  help: `Value of the deals in this pipeline marked won over the last ${months} months, in the selected currency.`,
                },
                {
                  label: `Win Rate, Last ${months} Months`,
                  value: outcomesFailed || winRate == null ? '—' : `${winRate}%`,
                  note: outcomesFailed ? 'Could not load' : winRate == null ? 'Nothing closed yet' : `${totalWon} won, ${totalLost} lost`,
                  help: `Won ÷ closed, for deals closed in the last ${months} months in the selected currency. Open deals are excluded — counting them as losses makes a healthy pipeline look like a failing one. The By Owner table below is all-time.`,
                },
              ]}
            />

            <HubSubViews
              aria-label="Pipeline analytics views"
              views={[
                { id: 'funnel', label: 'Funnel', icon: Filter, content: (
            <section>
              <SectionHeader
                title="Stage Funnel"
                subtitle="How many deals ever reached each stage, and the share that went on to the next one."
              />
              <div className="grid gap-3 lg:grid-cols-5">
                <Card className="lg:col-span-3">
                  <CardHeader>
                    <CardTitle>Deals Reaching Each Stage</CardTitle>
                    <CardDescription>
                      Derived from stage order — a deal sitting in stage 4 must have passed 1–3, so
                      this is correct from the first deal rather than only after history accrues.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={260}>
                      <BarChart data={funnelChart} layout="vertical" margin={{ left: 8, right: 16 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} horizontal={false} />
                        <XAxis type="number" stroke={CHART.muted} fontSize={11} allowDecimals={false} />
                        <YAxis type="category" dataKey="label" stroke={CHART.muted} fontSize={11} width={120} />
                        <RTooltip contentStyle={tooltipStyle} formatter={(v: number) => [v, 'deals']} />
                        <Bar dataKey="reached" fill={CHART.primary} radius={[0, 3, 3, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>

                <Card className="lg:col-span-2">
                  <CardHeader>
                    <CardTitle>Conversion &amp; leakage</CardTitle>
                    <CardDescription>Where deals stop moving.</CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="divide-y divide-hairline">
                      {funnel.filter((r) => !r.is_lost).map((r) => (
                        <div key={r.stage_key} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                          <div className="min-w-0">
                            <p className="truncate font-semibold">{r.label}</p>
                            <p className="text-xs text-muted-foreground">
                              {r.current_open} open
                              {r.lost_here > 0 && <> · {r.lost_here} lost here</>}
                            </p>
                          </div>
                          <span className="shrink-0 tabular-nums text-sm font-semibold">
                            {/* Null on the last stage: there is nothing to convert TO, and printing
                                0% there reads as total failure rather than end-of-funnel. */}
                            {r.conversion_pct == null ? '—' : `${r.conversion_pct}%`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </section>
                ) },
                { id: 'outcomes', label: 'Outcomes', icon: TrendingUp, content: (
            <section>
              <SectionHeader
                title="Outcomes Over Time"
                subtitle={`Created, won and lost per month, in ${activeCurrency}.`}
              />
              <Card>
                <CardContent>
                  {outcomesFailed ? (
                    <p className="py-6 text-center text-sm text-primary">Outcomes could not be loaded.</p>
                  ) : monthly.length === 0 ? (
                    <HubEmptyState
                      icon={TrendingUp}
                      variant="filtered"
                      title="No closed deals in this window"
                      description="Widen the period, or close a deal and it will appear here."
                    />
                  ) : (
                    <ResponsiveContainer width="100%" height={280}>
                      <ComposedChart data={monthly} margin={{ left: 8, right: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                        <XAxis dataKey="month" stroke={CHART.muted} fontSize={11} />
                        <YAxis yAxisId="count" stroke={CHART.muted} fontSize={11} allowDecimals={false} />
                        <YAxis yAxisId="value" orientation="right" stroke={CHART.muted} fontSize={11} />
                        <RTooltip
                          contentStyle={tooltipStyle}
                          formatter={(value: number, name: string) =>
                            name === 'Won Value'
                              ? [formatMoney(value, activeCurrency, { decimals: 0 }), name]
                              : [value, name]
                          }
                        />
                        <Legend formatter={(v) => <span className="text-foreground">{v}</span>} wrapperStyle={{ fontSize: 11 }} />
                        <Bar yAxisId="count" dataKey="created" name="Created" fill={CHART.muted} radius={[3, 3, 0, 0]} />
                        <Bar yAxisId="count" dataKey="won" name="Won" fill={CHART.success} radius={[3, 3, 0, 0]} />
                        <Bar yAxisId="count" dataKey="lost" name="Lost" fill={CHART.error} radius={[3, 3, 0, 0]} />
                        <Line yAxisId="value" type="monotone" dataKey="wonValue" name="Won Value" stroke={CHART.primary} strokeWidth={2} dot={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>
            </section>
                ) },
                { id: 'velocity', label: 'Velocity', icon: Timer, content: (
            <section>
              <SectionHeader
                title="Time in Stage"
                subtitle="Average days a deal spends in each stage before moving on."
              />
              <Card>
                <CardContent>
                  {failed.has('velocity') ? (
                    <p className="py-6 text-center text-sm text-primary">Stage timing could not be loaded.</p>
                  ) : velocityChart.length === 0 ? (
                    <HubEmptyState
                      icon={Info}
                      title="Not enough movement recorded yet"
                      description={`Stage timing is measured from observed moves, so it needs at least ${MIN_VELOCITY_SAMPLE} completed transitions per stage. Deals that existed before history was switched on are excluded — how long they sat in earlier stages is not knowable, and guessing it would put an invented number here.`}
                    />
                  ) : (
                    <>
                      <ResponsiveContainer width="100%" height={240}>
                        <BarChart data={velocityChart} margin={{ left: 8, right: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                          <XAxis dataKey="label" stroke={CHART.muted} fontSize={11} />
                          <YAxis stroke={CHART.muted} fontSize={11} />
                          <RTooltip
                            contentStyle={tooltipStyle}
                            formatter={(v: number, _n, p) => [`${v} days (${(p?.payload as { n: number })?.n} deals)`, 'Average']}
                          />
                          <Bar dataKey="days" radius={[3, 3, 0, 0]}>
                            {velocityChart.map((d) => (
                              <Cell key={d.label} fill={CHART.primary} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                      {thinVelocity.length > 0 && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Not shown, too few observations to average:{' '}
                          {thinVelocity.map((v) => `${v.label} (${v.sample_size})`).join(', ')}.
                        </p>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </section>
                ) },
                { id: 'owners', label: 'Owners', icon: Users, content: (
            <section>
              <SectionHeader title="By Owner" subtitle="All-time, every currency on its own row: who is carrying what, and how much of it closes." />
              {failed.has('owners') ? (
                <Card><CardContent className="py-6 text-center text-sm text-primary">Owner figures could not be loaded.</CardContent></Card>
              ) : (
              <HubDataTable
                rows={ownerTable.rows}
                columns={ownerColumns}
                sort={ownerTable.sort}
                onSortChange={ownerTable.setSort}
                rowId={(r) => `${r.owner_user_id ?? 'none'}-${r.currency}`}
                empty={
                  <HubEmptyState
                    icon={Filter}
                    title="No owner data yet"
                    description="Deals show up here once they have an owner."
                  />
                }
              />
              )}
            </section>
                ) },
              ]}
            />
          </>
        )}
      </div>
    </div>
  );
}
