import React, { useState, useEffect, useCallback } from 'react';
import { Activity, BarChart3, CreditCard, DollarSign, Globe, Mail, RefreshCw, Send, TrendingUp, Wallet, MessageCircle, Inbox } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { supabase } from '@/integrations/supabase/client';
import { mivaaApi } from '@/services/mivaaApiClient';
import { formatNumber } from '@/utils/decimal';

import { ChannelsBillingDetail } from '../OperationsDashboard/ChannelsBillingDetail';
import { ChannelsCostPanel } from '../OperationsDashboard/ChannelsCostPanel';
import { EXT_SERVICE_LABELS } from '../OperationsDashboard/constants';
import { InboxAIPanel } from '../OperationsDashboard/InboxAIPanel';
import { ACTIVE_EMAIL_PROVIDER } from '@/modules/email/emailProviders';
import type { ExternalServiceUsageData, ResendEmailStats } from '../OperationsDashboard/types';
import { HqTabbedPage } from './HqTabbedPage';
import { HubFigures, HubEmptyState } from '@/components/core/hub';
import { getErrorMessage } from '@/utils/errorText';

const PERIODS = [
  { value: '1h', label: '1h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
] as const;
type Period = (typeof PERIODS)[number]['value'];

const SERVICE_KEYS = [
  'whatsapp-service', 'whatsapp-template',
  'apollo-enrich', 'apollo-people-match',
  'hunter-email-finder', 'hunter-domain-search',
  'zerobounce-validate', 'firecrawl-scrape',
  'zernio-publish', 'social-caption',
  'gemini-nano-banana-3', 'xai-aurora', 'flux-dev',
];

const USAGE_ROW_CAP = 1000;

interface ServicePrice {
  model_key: string;
  model_name: string;
  provider: string;
  unit_label: string | null;
  cost_per_unit: number | null;
  markup_multiplier: number | null;
  credits: number | null;
  billing_mode: string | null;
}

const billingLabel = (p: ServicePrice): string => {
  if (p.billing_mode === 'flat_credits') return p.credits != null ? `${p.credits} credits` : 'Flat credits';
  if (p.billing_mode === 'passthrough') return 'Passthrough';
  return p.markup_multiplier != null ? `×${p.markup_multiplier} markup` : '—';
};

const ServicesBillingPage: React.FC = () => {
  const [extServiceData, setExtServiceData] = useState<ExternalServiceUsageData | null>(null);
  const [extServicePeriod, setExtServicePeriod] = useState<Period>('7d');
  const [emailPeriod, setEmailPeriod] = useState<Period>('7d');
  const [extServiceLoading, setExtServiceLoading] = useState(false);
  const [extServiceError, setExtServiceError] = useState<string | null>(null);
  const [svcAllTimeTotals, setSvcAllTimeTotals] = useState<Record<string, { operations: number; cost_usd: number }>>({});
  const [svcUsageCapped, setSvcUsageCapped] = useState(false);
  const [servicePrices, setServicePrices] = useState<ServicePrice[] | null>(null);
  const [servicePricesError, setServicePricesError] = useState<string | null>(null);
  const [resendEmailStats, setResendEmailStats] = useState<ResendEmailStats | null>(null);
  const [resendEmailLoading, setResendEmailLoading] = useState(false);
  const [resendEmailError, setResendEmailError] = useState<string | null>(null);

  const fetchExtServiceUsage = useCallback(async (period: string) => {
    try {
      setExtServiceLoading(true);
      const response = await mivaaApi.request<ExternalServiceUsageData>(
        `/api/v1/ai-metrics/external-service-usage?time_period=${period}`,
      );
      if (!response.success || !response.data) throw new Error(response.error || 'No data returned');
      setExtServiceData(response.data);
      setExtServiceError(null);
    } catch (err) {
      console.error('Failed to fetch external service usage:', err);
      setExtServiceData(null);
      setExtServiceError(getErrorMessage(err));
    } finally {
      setExtServiceLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExtServiceUsage(extServicePeriod);
  }, [extServicePeriod, fetchExtServiceUsage]);

  // Fetch Resend email stats from email_logs
  const fetchResendEmailStats = useCallback(async (period: string) => {
    try {
      setResendEmailLoading(true);
      const hours = period === '1h' ? 1 : period === '24h' ? 24 : period === '7d' ? 24 * 7 : 24 * 30;
      const { data, error } = await supabase.rpc('admin_email_delivery_summary' as never, { p_hours: hours } as never);
      if (error) throw error;
      if (!data) throw new Error('No data returned');
      const d = data as unknown as {
        total: number; pending: number; delivered: number; bounced: number; complained: number;
        failed: number; opened: number; delivery_rate: number | null; bounce_rate: number | null; open_rate: number | null;
      };
      setResendEmailStats({
        total: d.total,
        pending: d.pending,
        delivered: d.delivered,
        bounced: d.bounced,
        complained: d.complained,
        failed: d.failed,
        opened: d.opened,
        deliveryRate: d.delivery_rate,
        bounceRate: d.bounce_rate,
        openRate: d.open_rate,
      });
      setResendEmailError(null);
    } catch (err) {
      console.error('Failed to fetch Resend email stats:', err);
      setResendEmailStats(null);
      setResendEmailError(err instanceof Error ? err.message : (err as { message?: string })?.message ?? 'Unknown error');
    } finally {
      setResendEmailLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchResendEmailStats(emailPeriod);
  }, [emailPeriod, fetchResendEmailStats]);

  // Fetch all-time totals per external service from ai_usage_logs
  useEffect(() => {
    supabase
      .from('ai_model_pricing')
      .select('model_key, model_name, provider, unit_label, cost_per_unit, markup_multiplier, credits, billing_mode')
      .in('model_key', SERVICE_KEYS)
      .order('provider')
      .then(({ data, error }) => {
        if (error) { setServicePricesError(error.message); return; }
        setServicePrices((data ?? []) as ServicePrice[]);
      });
  }, []);

  useEffect(() => {
    supabase
      .from('ai_usage_logs')
      .select('model_name, billed_cost_usd')
      .in('model_name', SERVICE_KEYS)
      .order('created_at', { ascending: false })
      .limit(USAGE_ROW_CAP)
      .then(({ data }) => {
        if (!data) return;
        setSvcUsageCapped(data.length >= USAGE_ROW_CAP);
        const totals: Record<string, { operations: number; cost_usd: number }> = {};
        data.forEach((row: any) => {
          const key = row.model_name;
          if (!totals[key]) totals[key] = { operations: 0, cost_usd: 0 };
          totals[key].operations += 1;
          totals[key].cost_usd += Number(row.billed_cost_usd) || 0;
        });
        setSvcAllTimeTotals(totals);
      });
  }, []);

  return (
    <HqTabbedPage
      icon={Wallet}
      title="Services & Billing"
      subtitle="What each channel and third-party service costs, what we bill for it, and how email is delivering."
      tabs={[
        { id: 'channels', label: 'Channels', icon: MessageCircle, render: () => (<>
      <ChannelsCostPanel />
      <ChannelsBillingDetail />
        </>) },
        { id: 'inbox-ai', label: 'Inbox AI', icon: Inbox, render: () => <InboxAIPanel /> },
        { id: 'services', label: 'API Services', icon: Globe, render: () => (<>
      <p className="text-sm text-muted-foreground">
        Usage and cost of the external APIs: {ACTIVE_EMAIL_PROVIDER.label} (email), Apollo, Hunter.io, ZeroBounce, Firecrawl and Zernio (WhatsApp and social). For AI model costs see AI Configurations.
      </p>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Globe className="h-4 w-4" />
            Configured API Services
          </CardTitle>
          <CardDescription>
            Per-unit cost and billing rule from <code>ai_model_pricing</code>; totals from <code>ai_usage_logs</code>
            {svcUsageCapped ? `, based on the latest ${formatNumber(USAGE_ROW_CAP)} usage rows` : ''}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="font-semibold">Service</TableHead>
                <TableHead className="font-semibold">Provider</TableHead>
                <TableHead className="font-semibold">Unit</TableHead>
                <TableHead className="text-right font-semibold">Cost / Unit</TableHead>
                <TableHead className="text-right font-semibold">Billing</TableHead>
                <TableHead className="text-right font-semibold">Total Ops</TableHead>
                <TableHead className="text-right font-semibold">Total Spend</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {servicePricesError ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-sm text-destructive">
                    Could not read service pricing: {servicePricesError}
                  </TableCell>
                </TableRow>
              ) : !servicePrices ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-sm text-muted-foreground">Loading pricing…</TableCell>
                </TableRow>
              ) : servicePrices.map((svc) => {
                const allTime = svcAllTimeTotals[svc.model_key];
                return (
                  <TableRow key={svc.model_key}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <Globe className="h-4 w-4 text-muted-foreground" />
                        {svc.model_name}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-xs text-muted-foreground capitalize">{svc.provider}</span>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{svc.unit_label ? `per ${svc.unit_label}` : '—'}</TableCell>
                    <TableCell className="text-right font-mono text-sm text-muted-foreground">
                      {svc.cost_per_unit != null && Number(svc.cost_per_unit) > 0 ? `$${Number(svc.cost_per_unit).toFixed(4)}` : '—'}
                    </TableCell>
                    <TableCell className="text-right text-sm">{billingLabel(svc)}</TableCell>
                    <TableCell className="text-right font-mono text-sm tabular-nums">
                      {allTime ? formatNumber(allTime.operations) : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm font-semibold tabular-nums">
                      {allTime ? (
                        <span className={allTime.cost_usd > 0 ? 'text-foreground' : 'text-muted-foreground'}>
                          ${allTime.cost_usd.toFixed(4)}
                        </span>
                      ) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {servicePrices && servicePrices.length < SERVICE_KEYS.length && (
            <p className="mt-3 text-xs text-muted-foreground">
              No <code>ai_model_pricing</code> row for:{' '}
              {SERVICE_KEYS.filter((k) => !servicePrices.some((p) => p.model_key === k)).join(', ')}.
            </p>
          )}
        </CardContent>
      </Card>

        </>) },
        { id: 'email', label: 'Email Delivery', icon: Mail, render: () => (<>
      <div className="flex justify-end">
        <HubSegmented options={PERIODS} value={emailPeriod} onChange={setEmailPeriod} aria-label="Email window" />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-4 w-4" />
            Email Delivery — {ACTIVE_EMAIL_PROVIDER.label}
          </CardTitle>
          <CardDescription>
            Live delivery metrics from <code>email_logs</code> for the selected window.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {resendEmailLoading ? (
            <div className="flex items-center justify-center h-24 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              Loading email stats...
            </div>
          ) : resendEmailError ? (
            <div className="flex flex-col items-center justify-center h-24 text-destructive">
              <p className="text-sm">Email stats could not be loaded — delivery figures are unknown. {resendEmailError}</p>
            </div>
          ) : resendEmailStats && resendEmailStats.total > 0 ? (
            <HubFigures
              figures={[
                { label: 'Total Sent', icon: Send, value: formatNumber(resendEmailStats.total), note: 'Emails in period' },
                {
                  label: 'Delivery Rate',
                  value: resendEmailStats.deliveryRate != null ? `${resendEmailStats.deliveryRate.toFixed(1)}%` : '—',
                  note: `${formatNumber(resendEmailStats.delivered)} delivered · ${formatNumber(resendEmailStats.pending)} awaiting · ${formatNumber(resendEmailStats.failed)} failed`,
                },
                {
                  label: 'Bounce Rate',
                  value: resendEmailStats.bounceRate != null ? `${resendEmailStats.bounceRate.toFixed(1)}%` : '—',
                  note: `${formatNumber(resendEmailStats.bounced)} bounced`,
                  tone: (resendEmailStats.bounceRate ?? 0) > 5 ? 'bad' : 'default',
                },
                {
                  label: 'Open Rate',
                  value: resendEmailStats.openRate != null ? `${resendEmailStats.openRate.toFixed(1)}%` : '—',
                  note: `${formatNumber(resendEmailStats.opened)} of ${formatNumber(resendEmailStats.delivered)} delivered opened (only where open tracking reported back)`,
                },
              ]}
            />
          ) : (
            <HubEmptyState title="No emails sent in this period" />
          )}
        </CardContent>
      </Card>

        </>) },
        { id: 'usage', label: 'Live Usage', icon: Activity, render: () => (<>
      <div className="flex items-center justify-end gap-2">
        <HubSegmented options={PERIODS} value={extServicePeriod} onChange={setExtServicePeriod} aria-label="Usage window" />
        <Button variant="ghost" size="sm" aria-label="Refresh usage" onClick={() => fetchExtServiceUsage(extServicePeriod)} disabled={extServiceLoading}>
          <RefreshCw className={`h-4 w-4 ${extServiceLoading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {extServiceLoading && !extServiceData ? (
        <div className="flex items-center justify-center h-40 text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin mr-2" />
          Loading usage data...
        </div>
      ) : extServiceError ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center h-40 text-destructive">
            <p className="font-medium">Usage could not be loaded</p>
            <p className="text-sm mt-1">The MIVAA usage endpoint failed ({extServiceError}) — usage in this period is unknown, not zero.</p>
          </CardContent>
        </Card>
      ) : !extServiceData?.summary || extServiceData.summary.total_operations === 0 ? (
        <HubEmptyState title="No usage in this period" description="It appears once a B2B, messaging or scraping tool runs." />
      ) : (
        <>
          {/* Summary Cards */}
          <HubFigures
            figures={[
              { label: 'Total Cost', icon: DollarSign, value: `$${extServiceData.summary.total_cost_usd.toFixed(4)}`, note: 'Billed to platform' },
              {
                label: 'Total Operations',
                icon: Activity,
                value: formatNumber(extServiceData.summary.total_operations),
                note: `Across ${extServiceData.by_service.length} services`,
              },
              {
                label: 'Most Used',
                icon: TrendingUp,
                value: extServiceData.by_service[0]
                  ? (EXT_SERVICE_LABELS[extServiceData.by_service[0].service] || extServiceData.by_service[0].service)
                  : '—',
                note: `${extServiceData.by_service[0]?.operations || 0} ops`,
              },
              {
                label: 'Avg Cost / Op',
                icon: CreditCard,
                value: extServiceData.summary.total_operations > 0
                  ? `$${(extServiceData.summary.total_cost_usd / extServiceData.summary.total_operations).toFixed(5)}`
                  : '—',
                note: 'Across all services',
              },
            ]}
          />

          {/* Charts Row */}
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <DollarSign className="h-4 w-4" />
                  Cost Breakdown by Service
                </CardTitle>
                <CardDescription>Distribution of spend per service in this period</CardDescription>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={Math.max(160, extServiceData.by_service.length * 32)}>
                  <BarChart
                    layout="vertical"
                    margin={{ top: 0, right: 20, left: 10, bottom: 0 }}
                    data={extServiceData.by_service.map((s) => ({ ...s, label: EXT_SERVICE_LABELS[s.service] || s.service }))}
                  >
                    <CartesianGrid horizontal={false} stroke="hsl(var(--hairline))" />
                    <XAxis type="number" fontSize={12} tickFormatter={(v: number) => `$${v}`} />
                    <YAxis type="category" dataKey="label" width={150} fontSize={12} />
                    <Tooltip formatter={(value: number) => [`$${value.toFixed(5)}`, 'Cost (USD)']} />
                    <Bar dataKey="cost_usd" fill="hsl(var(--chart-1))" radius={[0, 4, 4, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4" />
                  Daily Usage Timeline
                </CardTitle>
                <CardDescription>Credits and operations per day</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {([['credits', 'Credits'], ['operations', 'Operations']] as const).map(([key, label]) => (
                    <div key={key}>
                      <p className="mb-1 text-xs text-muted-foreground">{label}</p>
                      <ResponsiveContainer width="100%" height={125}>
                        <BarChart data={extServiceData.timeline}>
                          <CartesianGrid vertical={false} stroke="hsl(var(--hairline))" />
                          <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(5)} fontSize={12} />
                          <YAxis fontSize={12} />
                          <Tooltip
                            formatter={(value: number) => [key === 'credits' ? `${value.toFixed(2)} cr` : value, label]}
                            labelFormatter={(date: string) => `Date: ${date}`}
                          />
                          <Bar dataKey={key} fill="hsl(var(--chart-1))" radius={[4, 4, 0, 0]} maxBarSize={24} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Per-Service Table */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Globe className="h-4 w-4" />
                Per-Service Breakdown
              </CardTitle>
              <CardDescription>Detailed usage and cost per external service in the selected period</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="font-semibold">Service</TableHead>
                    <TableHead className="text-right font-semibold">Operations</TableHead>
                    <TableHead className="text-right font-semibold">Cost (USD)</TableHead>
                    <TableHead className="text-right font-semibold">Avg Cost / Op</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {extServiceData.by_service.map((svc) => (
                    <TableRow key={svc.service}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          <Globe className="h-4 w-4 text-muted-foreground" />
                          <span>{EXT_SERVICE_LABELS[svc.service] || svc.service}</span>
                          <Badge variant="outline" className="text-xs">{svc.service}</Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {formatNumber(svc.operations)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm font-semibold">
                        ${svc.cost_usd.toFixed(5)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-muted-foreground">
                        ${svc.operations > 0 ? (svc.cost_usd / svc.operations).toFixed(5) : '0.00000'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
        </>) },
      ]}
    />
  );
};

export default ServicesBillingPage;
