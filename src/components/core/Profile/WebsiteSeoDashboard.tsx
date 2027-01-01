import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { timeAgo } from '@/utils/datetime';
import { AlertTriangle, BookOpen, ExternalLink, FileText, Globe, Loader2, MousePointerClick, RefreshCw, Search, ShieldCheck, Users } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { WebsiteGscPanel } from '@/components/core/Profile/WebsiteGscPanel';
import { WebsiteLlmsTxtPanel } from '@/components/core/Profile/WebsiteLlmsTxtPanel';
import { WebsiteHealthPanel } from '@/components/core/Profile/WebsiteHealthPanel';
import { WebsiteDomainIntelPanel } from '@/components/core/Profile/WebsiteDomainIntelPanel';
import { WebsiteSeoOverviewPanel } from '@/components/core/Profile/WebsiteSeoOverviewPanel';
import { TopicPlanCard } from '@/components/core/Profile/seo/TopicPlanCard';
import { WebsiteAiVisibilityPanel } from '@/components/core/Profile/WebsiteAiVisibilityPanel';
import { PresencePlanCard } from '@/components/core/Profile/seo/PresencePlanCard';
import { WebsiteMarketControl } from '@/components/core/Profile/seo/WebsiteMarketControl';
import { WebsiteSchedulesPanel } from '@/components/core/Profile/seo/WebsiteSchedulesPanel';
import { WebsiteIndexNowPanel } from '@/components/core/Profile/seo/WebsiteIndexNowPanel';
import { CompetitorGapPanel } from '@/components/core/Profile/seo/CompetitorGapPanel';
import { InternalLinksPanel } from '@/components/core/Profile/seo/InternalLinksPanel';
import { LinkProspectsPanel } from '@/components/core/Profile/seo/LinkProspectsPanel';
import { MapGridPanel } from '@/components/core/Profile/seo/MapGridPanel';
import { WebsiteCompetitorsPanel } from '@/components/core/Profile/WebsiteCompetitorsPanel';
import { WebsiteRankTrackerPanel } from '@/components/core/Profile/WebsiteRankTrackerPanel';
import { WebsiteSerpFeaturesPanel } from '@/components/core/Profile/WebsiteSerpFeaturesPanel';
import { WebsiteReportsPanel } from '@/components/core/Profile/WebsiteReportsPanel';
import { WebsiteCrawlPanel } from '@/components/core/Profile/WebsiteCrawlPanel';
import { WebsitePagesPanel } from '@/components/core/Profile/seo/WebsitePagesPanel';
import { WebsitePositionPanel, WebsitePageIndexingPanel } from '@/components/core/Profile/seo/WebsitePositionPanel';
import { WebsiteFamiliesPanel } from '@/components/core/Profile/seo/WebsiteFamiliesPanel';
import { WebsiteFamilyRulesPanel } from '@/components/core/Profile/seo/WebsiteFamilyRulesPanel';
import { PageCheckCard } from '@/components/core/Profile/seo/PageCheckCard';
import { WebsiteAnalyticsPanel } from '@/components/core/Profile/WebsiteAnalyticsPanel';
import { WebsiteAnalyticsPagesPanel } from '@/components/core/Profile/WebsiteAnalyticsPagesPanel';
import { WebsiteAnalyticsGeoPanel } from '@/components/core/Profile/WebsiteAnalyticsGeoPanel';
import { WebsiteAnalyticsTechPanel } from '@/components/core/Profile/WebsiteAnalyticsTechPanel';
import { WebsiteAnalyticsCommercePanel } from '@/components/core/Profile/WebsiteAnalyticsCommercePanel';
import { WebsiteAnalyticsFunnelPanel } from '@/components/core/Profile/WebsiteAnalyticsFunnelPanel';
import { WebsiteAnalyticsRetentionPanel } from '@/components/core/Profile/WebsiteAnalyticsRetentionPanel';
import { WebsiteArticlesPanel } from '@/components/core/Profile/WebsiteArticlesPanel';
import { WebsiteKeywordResearchPanel } from '@/components/core/Profile/WebsiteKeywordResearchPanel';
import { WebsiteToolkitRunsPanel } from '@/components/core/Profile/WebsiteToolkitRunsPanel';
import { WebsiteDomainAuditsPanel } from '@/components/core/Profile/WebsiteDomainAuditsPanel';
import { WebsiteCannibalisationPanel } from '@/components/core/Profile/WebsiteCannibalisationPanel';
import { WebsiteBrandProfilePanel } from '@/components/core/Profile/WebsiteBrandProfilePanel';
import { HubSectionTabs, HubTabNav, type HubFigure } from '@/components/core/hub';
import { SeoMetricLead, seoMetricFigure, type SeoFigureSource } from '@/components/core/Profile/seo/SeoMetricLead';
import { websiteHeadline, type LeadRead } from '@/components/core/Profile/seo/WebsiteOverviewLead';
import { metricDescriptor, type SeoMetric } from '@/components/core/Profile/seo/seoMetrics';
import { resolveSeoTarget, activeSeoTabId, seoSectionTabs, seoSectionViews, type AiCitationsView, type SeoSectionId } from '@/components/core/Profile/seo/sections';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  userWebsitesService,
  describeCrawlResult,
  type GaSummary,
  type SeoGscSummary,
  type UserWebsite,
  type WebsiteSeoOverview,
} from '@/services/userWebsitesService';

const SEO_TABS = seoSectionTabs();

/** One window for the headline, its two figures and the Search Console section. */
const LEAD_DAYS = 28;

const leadSource = (key: 'sessions' | 'clicks', label: string, icon: SeoFigureSource['icon'], metric: SeoMetric | undefined, error: string | null): SeoFigureSource => ({
  descriptor: { ...metricDescriptor(key), label },
  icon,
  metric: error
    ? { value: null, previous: null, delta: null, delta_pct: null, status: 'collector_failed', note: `Could not load: ${error}`, series: [] }
    : metric,
});

const settled = <T,>(r: PromiseSettledResult<T | null>): LeadRead<T> => (r.status === 'fulfilled'
  ? { data: r.value, error: null, loading: false }
  : { data: null, error: r.reason instanceof Error ? r.reason.message : String((r.reason as { message?: string })?.message ?? r.reason), loading: false });

export const WebsiteSeoDashboard: React.FC<{ website: UserWebsite }> = ({ website }) => {
  const { toast } = useToast();

  // The open pane is `?section=`, the site is `?website=` (WebsitesTab writes it). In `useState`
  // neither had an address: a reload dropped you at the site list and no pane could be linked to.
  const [params, setParams] = useSearchParams();
  const rawSection = params.get('section');
  const rawView = params.get('view');
  const { section: tab, view } = resolveSeoTarget(rawSection, rawView);

  const writeTarget = (section: SeoSectionId, nextView: string | null) => {
    const next = new URLSearchParams(params);
    next.set('section', section);
    if (nextView) next.set('view', nextView); else next.delete('view');
    setParams(next, { replace: true });
  };

  // Normalise only when `?section=` was SET — its absence is the default, not a stale bookmark.
  useEffect(() => {
    if (rawSection && (rawSection !== tab || (rawView ?? null) !== view)) writeTarget(tab, view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawSection, rawView, tab, view]);

  /** A section id, a legacy id, or `section/view`. */
  const setTab = (id: string) => {
    const target = resolveSeoTarget(id);
    writeTarget(target.section, target.view);
  };
  const viewStrip = (section: SeoSectionId) => (
    <HubTabNav
      items={seoSectionViews(section).map((v) => ({ id: v.value, label: v.label }))}
      activeId={view ?? undefined}
      onSelect={(id) => writeTarget(section, id)}
      aria-label="Views"
    />
  );
  const [overview, setOverview] = useState<WebsiteSeoOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [recrawling, setRecrawling] = useState(false);
  const [ga, setGa] = useState<LeadRead<GaSummary>>({ data: null, error: null, loading: true });
  const [gsc, setGsc] = useState<LeadRead<SeoGscSummary>>({ data: null, error: null, loading: true });

  useEffect(() => {
    let live = true;
    setGa({ data: null, error: null, loading: true });
    setGsc({ data: null, error: null, loading: true });
    void Promise.allSettled([
      userWebsitesService.gaSummary(website.id, LEAD_DAYS),
      userWebsitesService.seoGscSummary(website.id, LEAD_DAYS),
    ]).then(([a, g]) => { if (live) { setGa(settled(a)); setGsc(settled(g)); } });
    return () => { live = false; };
  }, [website.id]);

  // Only the counters. Every pane below loads its own rows, so opening Geography no longer fetches
  // articles, research, runs and domains to render none of them.
  const loadOverview = async () => {
    setLoading(true);
    try {
      setOverview(await userWebsitesService.overview(website.id));
    } catch (e: any) {
      toast({ title: 'Failed to load the dashboard', description: e.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [website.id]);


  const handleRecrawl = async () => {
    setRecrawling(true);
    try {
      const result = await userWebsitesService.crawl(website.id);
      toast({ title: 'Crawl complete', description: describeCrawlResult(result) });
      void loadOverview();
    } catch (e: any) {
      toast({ title: 'Crawl failed', description: e.message, variant: 'destructive' });
    } finally {
      setRecrawling(false);
    }
  };

  const domainLabel = website.display_name || website.url.replace(/^https?:\/\//, '');
  const headline = tab === 'overview' ? websiteHeadline(ga.data, gsc.data) : null;
  const visits = leadSource('sessions', `Visits, ${LEAD_DAYS} Days`, Users, ga.data?.metrics?.sessions as SeoMetric | undefined, ga.error);
  const clicks = leadSource('clicks', `Google Clicks, ${LEAD_DAYS} Days`, MousePointerClick, gsc.data?.metrics?.clicks as SeoMetric | undefined, gsc.error);
  const headerFigure = (s: SeoFigureSource, busy: boolean): HubFigure => {
    const { label, help, icon, value, tone } = seoMetricFigure(s);
    return { label, help, icon, value: busy ? '…' : value, tone: busy ? undefined : tone };
  };
  const count = (n: number | undefined) => (loading || n == null ? '—' : n);

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Globe}
        title={headline ?? domainLabel}
        subtitle={`${headline ? `${domainLabel}, last ${LEAD_DAYS} days · ` : ''}${website.page_count} pages indexed · Last crawl: ${timeAgo(website.last_crawled_at)}`}
        breadcrumbs={[
          { label: 'My Profile', to: '/profile' },
          { label: 'Websites', to: '/profile?tab=websites' },
          { label: domainLabel },
        ]}
        figures={tab === 'overview' ? undefined : [headerFigure(visits, ga.loading), headerFigure(clicks, gsc.loading)]}
        actions={(
          <>
            <Button variant="outline" size="sm" asChild>
              <a href={website.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="w-4 h-4" /> Visit
              </a>
            </Button>
            <Button variant="outline" size="sm" onClick={handleRecrawl} disabled={recrawling}>
              {recrawling ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Recrawl
            </Button>
          </>
        )}
      />

      <div className="space-y-6 p-4 sm:p-6">
      <HubSectionTabs groups={SEO_TABS} activeId={activeSeoTabId({ section: tab, view })} onSelect={setTab} aria-label="Website sections" />
      {website.last_crawl_error && (
        <div className="flex items-start gap-2.5 rounded-xl bg-[hsl(var(--error-bg))] p-4 text-sm">
          <AlertTriangle className="w-3.5 h-3.5 text-[hsl(var(--error))] mt-0.5 flex-shrink-0" />
          <span className="break-all">{website.last_crawl_error}</span>
        </div>
      )}

      {tab !== 'overview' && <WebsiteMarketControl websiteId={website.id} />}

        <div className="min-w-0">

        {/* `get_website_seo_overview` decides the number AND whether it can be trusted, so a tile
            says "the backlink source failed" rather than quietly not rendering. See seoMetrics.ts. */}
        {tab === 'overview' && (<div className="space-y-10">
          {ga.loading || gsc.loading ? <div className="h-28 animate-pulse rounded-[var(--radius-panel)] bg-card" /> : (
            <SeoMetricLead
              leadKey="sessions"
              metrics={[visits, clicks]}
              deltaCaption="vs previous period"
              extra={[
                { label: 'Articles', icon: FileText, help: 'SEO articles created for this website, in any status from draft to published.', value: count(overview?.articles.total), onClick: () => setTab('articles') },
                { label: 'Keyword Research', icon: Search, help: 'Keyword research runs saved for this website, all time.', value: count(overview?.keyword_research.total), onClick: () => setTab('keywords/research') },
                { label: 'Toolkit Runs', icon: BookOpen, help: 'SEO toolkit research runs saved for this website, starred or not, all time.', value: count(overview?.toolkit_runs.total), onClick: () => setTab('reports/runs') },
                { label: 'Domain Audits', icon: ShieldCheck, help: 'Domains tracked for authority audits on this website, active or paused.', value: count(overview?.tracked_domains.total), onClick: () => setTab('authority/history') },
              ]}
            />
          )}
          <WebsiteSeoOverviewPanel website={website} gscRead={gsc} onOpenTab={setTab} />
        </div>)}

        {tab === 'brand' && <WebsiteBrandProfilePanel websiteId={website.id} />}

        {tab === 'ai' && (<div className="space-y-6">
          {viewStrip('ai')}
          <WebsiteAiVisibilityPanel website={website} view={(view ?? 'overview') as AiCitationsView} onOpenView={(v) => writeTarget('ai', v)} />
          {view === 'beyond' && <PresencePlanCard websiteId={website.id} />}
        </div>)}

        {tab === 'families' && (<div className="space-y-6">
          {viewStrip('families')}
          {view === 'rules'
            ? <WebsiteFamilyRulesPanel websiteId={website.id} onSaved={() => writeTarget('families', 'report')} />
            : <WebsiteFamiliesPanel websiteId={website.id} onOpenRules={() => writeTarget('families', 'rules')} />}
        </div>)}

        {tab === 'gsc' && (<div className="space-y-6">
          {viewStrip('gsc')}
          {view === 'cannibalisation' ? <WebsiteCannibalisationPanel website={website} />
            : view === 'positions' ? <WebsitePositionPanel websiteId={website.id} />
            : view === 'indexing' ? <WebsitePageIndexingPanel websiteId={website.id} />
            : <WebsiteGscPanel website={website} />}
        </div>)}

        {/* Tracked = the keywords the operator CHOSE. Every other view here is discovery. */}
        {tab === 'keywords' && (<div className="space-y-6">
          {viewStrip('keywords')}
          {view === 'serp' && <WebsiteSerpFeaturesPanel website={website} onOpenRanks={() => setTab('keywords/tracked')} />}
          {view === 'research' && <WebsiteKeywordResearchPanel website={website} />}
          {view === 'tracked' && <WebsiteRankTrackerPanel website={website} />}
          {view === 'maps' && <MapGridPanel websiteId={website.id} />}
        </div>)}

        {tab === 'analytics' && (<div className="space-y-6">
          {view === 'overview' && <WebsiteAnalyticsPanel website={website} />}
          {view === 'pages' && <WebsiteAnalyticsPagesPanel website={website} />}
          {view === 'geo' && <WebsiteAnalyticsGeoPanel website={website} />}
          {view === 'tech' && <WebsiteAnalyticsTechPanel website={website} />}
          {view === 'commerce' && <WebsiteAnalyticsCommercePanel website={website} />}
          {view === 'funnel' && <WebsiteAnalyticsFunnelPanel website={website} />}
          {view === 'retention' && <WebsiteAnalyticsRetentionPanel website={website} />}
        </div>)}

        {tab === 'authority' && (<div className="space-y-6">
          {viewStrip('authority')}
          {view === 'history' ? <WebsiteDomainAuditsPanel website={website} />
            : view === 'prospects' ? <LinkProspectsPanel websiteId={website.id} />
            : <WebsiteDomainIntelPanel website={website} />}
        </div>)}

        {tab === 'competitors' && (<div className="space-y-6">
          {viewStrip('competitors')}
          {view === 'gap' ? <CompetitorGapPanel websiteId={website.id} /> : <WebsiteCompetitorsPanel website={website} />}
        </div>)}

        {tab === 'articles' && (<div className="space-y-6">
          <WebsiteArticlesPanel website={website} />
          <TopicPlanCard websiteId={website.id} onOpenResearch={() => setTab('keywords/research')} />
        </div>)}

        {tab === 'health' && (<div className="space-y-6">
          <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Site Health</h2>
          {view === 'crawl' && <WebsiteCrawlPanel website={website} />}
          {view === 'pages' && <><PageCheckCard websiteId={website.id} /><WebsitePagesPanel website={website} /></>}
          {view === 'links' && <InternalLinksPanel websiteId={website.id} />}
          {view === 'homepage' && <WebsiteHealthPanel website={website} />}
          {view === 'llms' && <WebsiteLlmsTxtPanel website={website} />}
          {view === 'indexnow' && <WebsiteIndexNowPanel website={website} />}
        </div>)}

        {/* Reports are the same derivations, frozen per build so an old report keeps its own period. */}
        {tab === 'reports' && (<div className="space-y-6">
          {view === 'runs' ? <WebsiteToolkitRunsPanel website={website} />
            : view === 'schedules' ? <WebsiteSchedulesPanel website={website} />
            : <WebsiteReportsPanel website={website} />}
        </div>)}
        </div>
      </div>
    </div>
  );
};

export default WebsiteSeoDashboard;
