import React, { useCallback } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Clapperboard, ClipboardList, Images, Sparkles } from 'lucide-react';

import { useWorkspace } from '@/contexts/WorkspaceContext';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { HubEmptyState, HubTabNav, type HubTabItem } from '@/components/core/hub';
import { DEFAULT_BRAND_URL } from '@/utils/brandPage';

import { LibraryTab } from '../components/LibraryTab';
import { AGENT_PLAN_LINK, PlansTab } from '../components/PlansTab';
import { VideoTemplatesTab } from '../components/VideoTemplatesTab';

const TABS: HubTabItem[] = [
  { id: 'plans', label: 'Plans', icon: ClipboardList },
  { id: 'video-templates', label: 'Video Templates', icon: Clapperboard },
  { id: 'library', label: 'Library', icon: Images },
];
type TabId = 'plans' | 'video-templates' | 'library';
const isTab = (v: string | null): v is TabId => TABS.some((t) => t.id === v);

export const CreativeStudioPage: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: TabId = isTab(tabParam) ? tabParam : 'plans';

  const goToTab = useCallback((tab: string) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      if (tab === 'plans') params.delete('tab'); else params.set('tab', tab);
      return params;
    });
  }, [setSearchParams]);

  if (tabParam === 'brand-kit') return <Navigate to={DEFAULT_BRAND_URL} replace />;

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Sparkles}
        title="Creative Studio"
        subtitle="Campaign plans, video templates, and everything they made, in the brand you pick."
        actions={<Button asChild size="sm"><Link to={AGENT_PLAN_LINK}><Sparkles className="h-4 w-4" />Plan a campaign</Link></Button>}
      >
        <HubTabNav page items={TABS} activeId={activeTab} onSelect={goToTab} aria-label="Creative Studio sections" />
      </PageHeader>

      <div className="p-4 sm:p-6">
        {!activeWorkspaceId ? (
          <Card><HubEmptyState icon={Sparkles} title="No workspace selected" description="Choose a workspace to see its campaign plans." /></Card>
        ) : (
          <Tabs value={activeTab} onValueChange={goToTab} className="w-full">
            <TabsContent value="plans" className="mt-0"><PlansTab workspaceId={activeWorkspaceId} /></TabsContent>
            <TabsContent value="video-templates" className="mt-0"><VideoTemplatesTab workspaceId={activeWorkspaceId} /></TabsContent>
            <TabsContent value="library" className="mt-0"><LibraryTab workspaceId={activeWorkspaceId} /></TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
};
