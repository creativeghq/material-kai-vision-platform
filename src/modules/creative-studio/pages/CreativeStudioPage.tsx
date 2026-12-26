import React, { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Clapperboard, ClipboardList, Images, Palette, Sparkles } from 'lucide-react';

import { useWorkspace } from '@/contexts/WorkspaceContext';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { HubEmptyState, HubTabNav, type HubTabItem } from '@/components/core/hub';

import { BrandKitTab } from '../components/BrandKitTab';
import { LibraryTab } from '../components/LibraryTab';
import { AGENT_PLAN_LINK, PlansTab } from '../components/PlansTab';
import { VideoTemplatesTab } from '../components/VideoTemplatesTab';

const TABS: HubTabItem[] = [
  { id: 'plans', label: 'Plans', icon: ClipboardList },
  { id: 'video-templates', label: 'Video Templates', icon: Clapperboard },
  { id: 'library', label: 'Library', icon: Images },
  { id: 'brand-kit', label: 'Brand Kit', icon: Palette },
];
type TabId = 'plans' | 'video-templates' | 'library' | 'brand-kit';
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

  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Sparkles}
        title="Creative Studio"
        subtitle="Campaign plans, what they generated, and the brand every creative is made in."
        actions={<Button asChild size="sm"><Link to={AGENT_PLAN_LINK}><Sparkles className="h-4 w-4" />Plan a campaign</Link></Button>}
      >
        <HubTabNav page items={TABS} activeId={activeTab} onSelect={goToTab} aria-label="Creative Studio sections" />
      </PageHeader>

      <div className="p-3 sm:p-6">
        {!activeWorkspaceId ? (
          <Card><HubEmptyState icon={Sparkles} title="No workspace selected" description="Choose a workspace to see its campaign plans." /></Card>
        ) : (
          <Tabs value={activeTab} onValueChange={goToTab} className="w-full">
            <TabsContent value="plans" className="mt-0"><PlansTab workspaceId={activeWorkspaceId} /></TabsContent>
            <TabsContent value="video-templates" className="mt-0"><VideoTemplatesTab workspaceId={activeWorkspaceId} /></TabsContent>
            <TabsContent value="library" className="mt-0"><LibraryTab workspaceId={activeWorkspaceId} /></TabsContent>
            <TabsContent value="brand-kit" className="mt-0"><BrandKitTab workspaceId={activeWorkspaceId} /></TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
};
