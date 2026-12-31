import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart3, Binoculars, ClipboardCheck, Clock, FilePen, KeyRound, LayoutDashboard, Megaphone, Search, Settings, Share2, Target, Video } from 'lucide-react';

import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card } from '@/components/core/ui/card';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { HubSectionTabs, type HubSectionGroup } from '@/components/core/hub';

import { ActivityTab } from '../components/ActivityTab';
import { AdsTab } from '../components/AdsTab';
import { AllNetworksTab } from '../components/AllNetworksTab';
import { AuditTab } from '../components/AuditTab';
import { DraftsTab } from '../components/DraftsTab';
import { KeywordsTab } from '../components/KeywordsTab';
import { GoogleAdsOverviewTab } from '../components/OverviewTab';
import { CompetitorsTab } from '../components/CompetitorsTab';
import { ResultsTab } from '../components/ResultsTab';
import { SearchTermsTab } from '../components/SearchTermsTab';
import { SettingsTab } from '../components/SettingsTab';
import { SocialNetworkTab } from '../components/SocialNetworkTab';
import { LoadError, LoadingBlock, NETWORK_LABEL, NETWORK_TEXT, type GoogleAdsTabContext, type GoogleAdsTabId } from '../components/shared';
import { errorSentence, googleAdsService, type GoogleAdsStatus } from '../services/googleAdsService';
import { socialAdsService, type SocialAdsStatus } from '../services/socialAdsService';

const ADS_SECTIONS: HubSectionGroup[] = [
  { items: [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }] },
  { items: [{ id: 'results', label: 'Results', icon: Target }] },
  {
    label: 'Google', icon: Search, items: [
      { id: 'google', label: 'Performance', icon: BarChart3 },
      { id: 'drafts', label: 'Drafts', icon: FilePen },
      { id: 'search-terms', label: 'Search Terms', icon: Search },
      { id: 'keywords', label: 'Keywords', icon: KeyRound },
      { id: 'ads', label: 'Ads', icon: Megaphone },
      { id: 'audit', label: 'Audit', icon: ClipboardCheck },
    ],
  },
  { items: [{ id: 'meta', label: NETWORK_LABEL.meta, icon: Share2 }] },
  { items: [{ id: 'tiktok', label: NETWORK_LABEL.tiktok, icon: Video }] },
  { items: [{ id: 'competitors', label: 'Competitor Ads', icon: Binoculars }] },
  { items: [{ id: 'activity', label: 'Activity', icon: Clock }] },
  { items: [{ id: 'settings', label: 'Settings', icon: Settings }] },
];

const isTab = (v: string | null): v is GoogleAdsTabId => ADS_SECTIONS.some((g) => g.items.some((t) => t.id === v));

const OAUTH_RESULT: Record<string, { title: string; description?: string; failed?: boolean }> = {
  connected: { title: 'Google connected', description: 'Choose the advertiser account to work in, if it is not chosen yet.' },
  denied: { title: 'Google sign-in was cancelled', description: 'Access was not granted, so nothing is connected.', failed: true },
  failed: { title: 'Google sign-in failed', description: 'Google did not complete the sign-in. Try connecting again.', failed: true },
  invalid_state: { title: 'The sign-in link expired', description: 'Start the connection again from this page as a workspace owner or admin.', failed: true },
  no_refresh_token: {
    title: 'Google did not grant lasting access',
    description: 'Remove this app under your Google account security settings, then connect again.',
    failed: true,
  },
  scope_missing: { title: 'Google Ads access was not ticked', description: 'Connect again and allow access to Google Ads on the consent screen.', failed: true },
  save_failed: { title: 'The connection could not be saved', description: 'Google accepted the sign-in but storing it failed. Try connecting again.', failed: true },
};

export const GoogleAdsPage: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: GoogleAdsTabId = isTab(tabParam) ? tabParam : 'overview';
  const [status, setStatus] = useState<GoogleAdsStatus | null>(null);
  const [social, setSocial] = useState<SocialAdsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const goToTab = useCallback((tab: string, view?: string) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      if (tab === 'overview') params.delete('tab'); else params.set('tab', tab);
      if (view) params.set('view', view); else params.delete('view');
      return params;
    });
  }, [setSearchParams]);

  const loadStatus = useCallback(async (quiet = false) => {
    if (!activeWorkspaceId) { setStatus(null); setSocial(null); setLoading(false); return; }
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [google, meta] = await Promise.all([googleAdsService.status(activeWorkspaceId), socialAdsService.status(activeWorkspaceId)]);
      setStatus(google);
      setSocial(meta);
    } catch (e) {
      setError(errorSentence(e));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => { void loadStatus(); }, [loadStatus]);

  const oauthResult = searchParams.get('gads');
  useEffect(() => {
    if (!oauthResult) return;
    const known = OAUTH_RESULT[oauthResult] ?? OAUTH_RESULT.failed;
    toast({ title: known.title, description: known.description, variant: known.failed ? 'destructive' : undefined });
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      params.delete('gads');
      return params;
    }, { replace: true });
  }, [oauthResult, toast, setSearchParams]);

  const view = searchParams.get('view');
  const back = searchParams.get('connected');
  const linking = back === 'metaads' || (!back && view === 'meta') ? 'meta' as const : back === 'tiktokads' || (!back && view === 'tiktok') ? 'tiktok' as const : null;
  const linkedAccount = back && linking ? searchParams.get('accountId') : null;
  const linkError = linking ? searchParams.get('error_message') ?? searchParams.get('error') : null;
  useEffect(() => {
    if (!activeWorkspaceId || !linking || (!linkedAccount && !linkError)) return;
    const { app } = NETWORK_TEXT[linking];
    setSearchParams({ tab: 'settings', view: linking }, { replace: true });
    if (linkError) {
      toast({ title: `${app} was not connected`, description: linkError, variant: 'destructive' });
      return;
    }
    if (!linkedAccount) return;
    socialAdsService.completeConnect(activeWorkspaceId, linking, linkedAccount)
      .then(() => { toast({ title: `${app} connected`, description: 'Now choose the ad account.' }); void loadStatus(true); })
      .catch((e: unknown) => toast({ title: 'The connection could not be saved', description: errorSentence(e), variant: 'destructive' }));
  }, [activeWorkspaceId, linking, linkedAccount, linkError, setSearchParams, toast, loadStatus]);

  const refreshStatus = useCallback(() => { void loadStatus(true); }, [loadStatus]);

  const ctx: GoogleAdsTabContext | null = activeWorkspaceId && status
    ? { workspaceId: activeWorkspaceId, connection: status.connection, canManage: status.can_manage, goToTab }
    : null;

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Megaphone}
        title="Ads"
        subtitle="Google, Facebook, Instagram and TikTok ads from your own accounts, under one daily spending limit."
      >
        <HubSectionTabs groups={ADS_SECTIONS} activeId={activeTab} onSelect={goToTab} aria-label="Ads sections" />
      </PageHeader>

      <div className="p-4 sm:p-6">
        {loading ? (
          <LoadingBlock text="Loading ads" />
        ) : error || !ctx || !status || !social ? (
          <Card>
            <LoadError
              what="the ads page"
              message={error ?? 'No workspace is selected.'}
              onRetry={() => { void loadStatus(); }}
            />
          </Card>
        ) : (
          <Tabs value={activeTab} onValueChange={goToTab} className="w-full">
            <TabsContent value="overview" className="mt-0"><AllNetworksTab ctx={ctx} social={social} /></TabsContent>
            <TabsContent value="google" className="mt-0"><GoogleAdsOverviewTab ctx={ctx} /></TabsContent>
            <TabsContent value="results" className="mt-0"><ResultsTab ctx={ctx} /></TabsContent>
            <TabsContent value="meta" className="mt-0"><SocialNetworkTab key="meta" ctx={ctx} social={social} network="meta" /></TabsContent>
            <TabsContent value="tiktok" className="mt-0"><SocialNetworkTab key="tiktok" ctx={ctx} social={social} network="tiktok" /></TabsContent>
            <TabsContent value="competitors" className="mt-0"><CompetitorsTab ctx={ctx} /></TabsContent>
            <TabsContent value="drafts" className="mt-0"><DraftsTab ctx={ctx} /></TabsContent>
            <TabsContent value="search-terms" className="mt-0"><SearchTermsTab ctx={ctx} /></TabsContent>
            <TabsContent value="keywords" className="mt-0"><KeywordsTab ctx={ctx} /></TabsContent>
            <TabsContent value="ads" className="mt-0"><AdsTab ctx={ctx} /></TabsContent>
            <TabsContent value="audit" className="mt-0"><AuditTab ctx={ctx} /></TabsContent>
            <TabsContent value="activity" className="mt-0"><ActivityTab ctx={ctx} /></TabsContent>
            <TabsContent value="settings" className="mt-0">
              <SettingsTab workspaceId={ctx.workspaceId} status={status} social={social} onChanged={refreshStatus} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
};
