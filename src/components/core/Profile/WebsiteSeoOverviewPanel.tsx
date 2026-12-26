import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, FileText, Gauge, Globe, Link2, ListChecks, Loader2, RefreshCw, Search, TrendingUp } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { HubMaterialWall } from '@/components/core/hub/HubMaterial';
import { HubSection } from '@/components/core/hub/HubSection';
import { HubStatGrid } from '@/components/core/hub/HubStatTile';
import { FamiliesOverviewCard } from './seo/WebsiteFamiliesPanel';
import { useToast } from '@/hooks/use-toast';
import {
  userWebsitesService,
  type AiVisibility,
  type GscSummary,
  type SeoGscSummary,
  type SeoHealthSummary,
  type SeoOverview,
  type UserWebsite,
} from '@/services/userWebsitesService';
import { timeAgo } from '@/utils/datetime';
import { AiNamedNotice, SearchesThatFindYou, type LeadRead } from './seo/WebsiteOverviewLead';
import { WebsiteMarketControl } from './seo/WebsiteMarketControl';
import { SeoMetricTile } from './seo/SeoMetricTile';
import { DomainRankingKeywordsCard } from './seo/DomainRankingKeywordsCard';
import { WebsiteOpportunitiesCard } from './seo/WebsiteOpportunitiesCard';
import { WebsiteSetupChecklist } from './seo/WebsiteSetupChecklist';
import {
  DOMAIN_METRICS,
  GSC_METRICS,
  HEALTH_METRICS,
  compact,
  statusPresentation,
  type SeoMetric,
} from './seo/seoMetrics';

/** Websites → Overview. */

/** How stale is too stale to present as "current". */
const STALE_DAYS = 14;
function isStale(iso: string | null | undefined, days = STALE_DAYS): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() > days * 86400000;
}

function SectionNote({ tone, children }: { tone: 'warning' | 'info'; children: React.ReactNode }) {
  return (
    <div
      className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm leading-snug ${
        tone === 'warning'
          ? 'bg-[hsl(var(--accent-soft))] text-primary'
          : 'bg-surface-sunken text-muted-foreground'
      }`}
    >
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** Position distribution — the shape of the ranking profile, not just its size. */
function PositionDistribution({ positions }: { positions: SeoOverview['positions'] }) {
  const presentation = statusPresentation(positions.status);
  if (positions.status !== 'ok') {
    return <SectionNote tone={presentation.tone === 'warning' ? 'warning' : 'info'}>{positions.note || presentation.explain}</SectionNote>;
  }
  if (!positions.total) {
    return (
      <p className="text-sm text-muted-foreground">
        The site does not rank in the top 100 for any tracked keyword in this market yet. The first thing that
        changes this number is publishing for queries you can realistically win.
      </p>
    );
  }

  const tones = [
    'bg-primary',
    'bg-primary/80',
    'bg-primary/60',
    'bg-primary/40',
    'bg-[hsl(var(--track-strong))]',
    'bg-[hsl(var(--track))]',
  ];

  return (
    <div className="space-y-3">
      <div className="flex h-[22px] gap-[3px] overflow-hidden rounded-[3px]">
        {positions.buckets.map((b, i) =>
          b.value ? (
            <div
              key={b.key}
              className={tones[i]}
              style={{ width: `${(b.value / positions.total) * 100}%` }}
              title={`${b.label}: ${b.value}`}
            />
          ) : null,
        )}
      </div>
      <div className="grid grid-cols-3 gap-x-4 gap-y-2 sm:grid-cols-6">
        {positions.buckets.map((b, i) => (
          <div key={b.key}>
            <div className="flex items-center gap-1.5">
              <span className={`h-2.5 w-2.5 rounded-[2px] ${tones[i]}`} aria-hidden="true" />
              <span className="text-xs text-muted-foreground">{b.label}</span>
            </div>
            <span className="text-base font-medium tabular-nums text-foreground">{b.value ?? 0}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const pagePath = (url: string) => {
  try { return decodeURI(new URL(url).pathname); } catch { return url; }
};

export const WebsiteSeoOverviewPanel: React.FC<{
  website: UserWebsite;
  /** The dashboard's own Search Console read, so the headline and this section cannot disagree. */
  gscRead: LeadRead<SeoGscSummary>;
  onOpenTab?: (tab: string) => void;
}> = ({ website, gscRead, onOpenTab }) => {
  const { toast } = useToast();
  const [overview, setOverview] = useState<SeoOverview | null>(null);
  const [health, setHealth] = useState<SeoHealthSummary | null>(null);
  const gsc = gscRead.data;
  const [searches, setSearches] = useState<LeadRead<GscSummary>>({ data: null, error: null, loading: true });
  const [ai, setAi] = useState<AiVisibility | null>(null);
  const [loadErrors, setLoadErrors] = useState<Partial<Record<'overview' | 'health' | 'ai', string>>>({});
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Four independent reads. `allSettled`, not `all`: one failing feed must
      // degrade its own section to "unavailable", never blank the whole screen.
      const [o, h, q, a] = await Promise.allSettled([
        userWebsitesService.seoOverview(website.id, 180),
        userWebsitesService.seoHealthSummary(website.id),
        userWebsitesService.gscSummary(website.id, 28),
        userWebsitesService.aiVisibility(website.id, 90),
      ]);
      setOverview(o.status === 'fulfilled' ? o.value : null);
      setHealth(h.status === 'fulfilled' ? h.value : null);
      setAi(a.status === 'fulfilled' ? a.value : null);
      const reason = (r: PromiseSettledResult<unknown>) =>
        r.status === 'rejected' ? String((r.reason as { message?: string } | null)?.message ?? r.reason) : undefined;
      setSearches({ data: q.status === 'fulfilled' ? q.value : null, error: reason(q) ?? null, loading: false });
      setLoadErrors({ overview: reason(o), health: reason(h), ai: reason(a) });
    } finally {
      setLoading(false);
    }
  }, [website.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const runSnapshot = async () => {
    setRunning(true);
    try {
      await userWebsitesService.domainTrackRun(website.id);
      toast({ title: 'Snapshot updated' });
      await load();
    } catch (e: any) {
      toast({ title: 'Snapshot failed', description: e.message, variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  if (loading) {
    return (
      <Card className="dashboard-card">
        <CardContent className="flex items-center justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const failedMetric = (error: string | undefined): SeoMetric | null =>
    error
      ? { value: null, previous: null, delta: null, delta_pct: null, status: 'collector_failed', note: `Could not load: ${error}`, series: [] }
      : null;

  const metric = (key: string): SeoMetric | null =>
    (overview?.metrics?.[key] as SeoMetric | undefined) ?? failedMetric(loadErrors.overview);

  const capturedAt = overview?.website.captured_at ?? null;
  const neverCaptured = !loadErrors.overview && (!overview || overview.website.snapshot_count === 0);
  const stale = isStale(capturedAt);
  const topPages = (searches.data?.top_pages ?? []).filter((r) => r.page && r.clicks > 0).slice(0, 5);

  return (
    <div className="space-y-10">
      <div className={topPages.length ? 'grid gap-8 xl:grid-cols-[minmax(0,2.2fr)_minmax(320px,1fr)]' : ''}>
        {topPages.length > 0 && (
          <HubSection icon={FileText} title="The Pages That Brought Them In" note={`Google clicks, ${searches.data?.days ?? 28} days. The first is the largest`}>
            <HubMaterialWall
              tiles={topPages.map((r) => ({ id: r.page!, title: pagePath(r.page!), value: r.clicks.toLocaleString('en-US') }))}
              onSelect={() => onOpenTab?.('gsc')}
            />
          </HubSection>
        )}
        <AiNamedNotice ai={ai} error={loadErrors.ai} onOpen={onOpenTab && (() => onOpenTab('ai'))} />
      </div>
      <div className="grid items-start gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <WebsiteOpportunitiesCard websiteId={website.id} onOpenTab={onOpenTab} />
        <SearchesThatFindYou read={searches} onOpen={onOpenTab && (() => onOpenTab('gsc'))} />
      </div>
      <WebsiteMarketControl websiteId={website.id} />
      {onOpenTab && <WebsiteSetupChecklist websiteId={website.id} onOpenTab={onOpenTab} />}
      {onOpenTab && <FamiliesOverviewCard websiteId={website.id} onOpen={(v) => onOpenTab(`families/${v}`)} />}
      <HubSection icon={Globe} title="Search Presence" actions={(
          <Button variant="outline" size="sm" onClick={runSnapshot} disabled={running}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {neverCaptured ? 'Take first snapshot' : 'Refresh'}
          </Button>
        )}>
        <p className="-mt-2 mb-4 max-w-[60em] text-sm text-muted-foreground">
          How this domain performs in organic search
              {overview?.website.country_code ? <> in {overview.website.country_code}</> : null}
              {capturedAt ? <> · captured {timeAgo(capturedAt)}</> : null}
        </p>
        <div className="space-y-4">
          {neverCaptured && (
            <SectionNote tone="info">
              No snapshot has been taken for this site yet. Take one to pull ranking keywords, estimated traffic
              and backlinks — or leave it to the weekly tracker.
            </SectionNote>
          )}
          {stale && (
            <SectionNote tone="warning">
              These figures are from {timeAgo(capturedAt)} and may no longer reflect the site. Refresh for a
              current read.
            </SectionNote>
          )}

          <HubStatGrid>
            {DOMAIN_METRICS.map((d) => (
              <SeoMetricTile
                key={d.key}
                descriptor={d}
                metric={metric(d.key)}
                deltaCaption="vs last capture"
              />
            ))}
          </HubStatGrid>
        </div>
      </HubSection>

      {overview && (
        <HubSection icon={TrendingUp} title="Ranking Profile">
        <p className="-mt-2 mb-4 max-w-[60em] text-sm text-muted-foreground">
          {overview.positions.status === 'ok'
                ? <>Where the site's {compact(overview.positions.total)} ranking keywords actually sit. Movement below is week over week.</>
                : <>Where the site's ranking keywords sit, once the source has answered. Movement is week over week.</>}
        </p>
          <div className="space-y-4">
            <PositionDistribution positions={overview.positions} />

            {overview.positions.status === 'ok' && (
              <div className="grid grid-cols-2 gap-3 border-t border-hairline pt-3 sm:grid-cols-4">
                {(
                  [
                    ['Improved', overview.positions.movement.up, 'text-foreground'],
                    ['Declined', overview.positions.movement.down, 'text-[hsl(var(--text-failed))]'],
                    ['New', overview.positions.movement.new, 'text-foreground'],
                    ['Lost', overview.positions.movement.lost, 'text-muted-foreground'],
                  ] as const
                ).map(([label, value, tone]) => (
                  <div key={label}>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className={`text-2xl font-medium tabular-nums ${tone}`}>{value ?? '—'}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </HubSection>
      )}

      <DomainRankingKeywordsCard website={website} />

      <HubSection icon={Search} title="Search Console" actions={(
          onOpenTab && gsc?.connected && (
            <Button variant="outline" size="sm" onClick={() => onOpenTab('gsc')}>
              <Search className="h-4 w-4" />Queries &amp; pages
            </Button>
          )
        )}>
        <p className="-mt-2 mb-4 max-w-[60em] text-sm text-muted-foreground">
          First-party Google data — what you were actually shown and clicked for, over the last{' '}
              {gsc?.window_days ?? 28} days.
        </p>
        <div className="space-y-4">
          {gsc && (gsc.status !== 'ok' || gsc.note) && (
            <SectionNote tone={statusPresentation(gsc.status).tone === 'warning' || gsc.basis === 'query_rows' ? 'warning' : 'info'}>
              {gsc.note || statusPresentation(gsc.status).explain}
            </SectionNote>
          )}
          <HubStatGrid>
            {GSC_METRICS.map((d) => (
              <SeoMetricTile
                key={d.key}
                descriptor={d}
                metric={(gsc?.metrics?.[d.key] as SeoMetric | undefined) ?? failedMetric(gscRead.error ?? undefined)}
                deltaCaption="vs previous period"
              />
            ))}
          </HubStatGrid>
        </div>
      </HubSection>

      <HubSection icon={Link2} title="AI Assistants" actions={(
          onOpenTab && (
            <Button variant="outline" size="sm" onClick={() => onOpenTab('ai')}>
              <ArrowRight className="h-4 w-4" />Full report
            </Button>
          )
        )}>
        <p className="-mt-2 mb-4 max-w-[60em] text-sm text-muted-foreground">
          Whether AI assistants name you when someone asks about what you sell — measured by probing them
              directly, over the last {ai?.window_days ?? 90} days.
        </p>
        <div className="space-y-4">
          {!ai && loadErrors.ai && (
            <SectionNote tone="warning">
              The AI visibility report could not be loaded, so these figures are unknown: {loadErrors.ai}
            </SectionNote>
          )}
          {ai && ai.status !== 'ok' && (
            <SectionNote tone={statusPresentation(ai.status).tone === 'warning' ? 'warning' : 'info'}>
              {ai.note || statusPresentation(ai.status).explain}
            </SectionNote>
          )}
          {ai && ai.status === 'ok' && isStale(ai.totals.last_run_at, 21) && (
            <SectionNote tone="warning">
              The last AI probe ran {timeAgo(ai.totals.last_run_at)}. These figures describe that moment, not
              today.
            </SectionNote>
          )}
          {ai && (
            <HubStatGrid>
              <SeoMetricTile
                descriptor={{
                  key: 'sov',
                  label: 'Share of voice',
                  format: 'percent',
                  upIsGood: true,
                  help: 'Share of AI answers that named you, counted against probes that ANSWERED — never against probes that failed, which would report a broken model as zero visibility.',
                }}
                metric={{
                  value: ai.totals.share_of_voice,
                  previous: null,
                  delta: null,
                  delta_pct: null,
                  status: ai.totals.answered > 0 ? 'ok' : ai.status,
                  note: ai.note,
                  series: ai.trend.filter((t) => t.v != null).map((t) => ({ date: t.date, v: t.v as number })),
                }}
              />
              <SeoMetricTile
                descriptor={{
                  key: 'answered',
                  label: 'Answered Probes',
                  format: 'count',
                  upIsGood: true,
                  help: 'Probes that returned a usable answer. The gap between this and probes sent is failed calls, not absent visibility.',
                }}
                metric={{
                  value: ai.totals.answered,
                  previous: null,
                  delta: null,
                  delta_pct: null,
                  status: ai.totals.probes > 0 ? 'ok' : 'not_collected',
                  note: null,
                  series: [],
                }}
              />
              <SeoMetricTile
                descriptor={{
                  key: 'avg_position',
                  label: 'Avg. Mention Rank',
                  format: 'position',
                  upIsGood: false,
                  help: 'Where you appear in the assistant\'s list when it does name you. Lower is better.',
                }}
                metric={{
                  value: ai.totals.avg_position,
                  previous: null,
                  delta: null,
                  delta_pct: null,
                  status: ai.totals.avg_position != null ? 'ok' : ai.status,
                  note: null,
                  series: [],
                }}
              />
              <SeoMetricTile
                descriptor={{
                  key: 'subjects',
                  label: 'Subjects Tracked',
                  format: 'count',
                  upIsGood: true,
                  help: 'Brands and products being probed for this workspace.',
                }}
                metric={{
                  value: ai.subjects_tracked,
                  previous: null,
                  delta: null,
                  delta_pct: null,
                  status: ai.subjects_tracked > 0 ? 'ok' : 'not_collected',
                  note: null,
                  series: [],
                }}
              />
            </HubStatGrid>
          )}
        </div>
      </HubSection>

      <HubSection icon={Gauge} title="Technical Health" actions={(
          onOpenTab && (
            <Button variant="outline" size="sm" onClick={() => onOpenTab('health/homepage')}>
              <ListChecks className="h-4 w-4" />Issues
            </Button>
          )
        )}>
        <p className="-mt-2 mb-4 max-w-[60em] text-sm text-muted-foreground">
          Lighthouse audit of the homepage
              {health?.audited_at ? <> · {timeAgo(health.audited_at)}</> : null}
              {health?.issue_count ? <> · {health.issue_count} open issues</> : null}
        </p>
        <div className="space-y-4">
          {health && health.status !== 'ok' && (
            <SectionNote tone={statusPresentation(health.status).tone === 'warning' ? 'warning' : 'info'}>
              {health.note || statusPresentation(health.status).explain}
            </SectionNote>
          )}
          <HubStatGrid>
            {HEALTH_METRICS.map((d) => (
              <SeoMetricTile
                key={d.key}
                descriptor={d}
                metric={(health?.scores?.[d.key] as SeoMetric | undefined) ?? failedMetric(loadErrors.health)}
                deltaCaption="vs last audit"
              />
            ))}
          </HubStatGrid>
        </div>
      </HubSection>
    </div>
  );
};

export default WebsiteSeoOverviewPanel;
