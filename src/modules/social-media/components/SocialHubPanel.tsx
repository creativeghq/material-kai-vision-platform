/** Channels, in one place — Profile → Social Accounts. */
import React, { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Share2, BarChart3, Settings, FileText, Send, MessageCircle, Users, Building2, Phone, ClipboardList, CalendarRange,
  Telescope, UserSearch, FlaskConical,
} from 'lucide-react';
import { HubTabNav, type HubTabItem } from '@/components/core/hub/HubTabNav';
import { useEntitlements } from '@/hooks/useEntitlements';
import { usePermissions } from '@/hooks/usePermissions';
import { SocialAccountsTab } from './SocialAccountsTab';
import { SocialAnalyticsPanel } from './SocialAnalyticsPanel';
import { WorkspaceSocialAccounts } from './WorkspaceSocialAccounts';
import { SocialPostMixPanel } from './SocialPostMixPanel';
import { SocialResearchPanel } from '@/modules/social-research/components/SocialResearchPanel';
import { TrackedCreatorsPanel } from '@/modules/social-research/components/TrackedCreatorsPanel';
import { SocialExperimentsPanel } from '@/modules/social-research/components/SocialExperimentsPanel';
import { MessagingChannelsTab } from '@/modules/messaging/components/MessagingChannelsTab';
import { PhoneNumbersTab } from '@/modules/messaging/components/PhoneNumbersTab';
import { MessagingTemplatesTab } from '@/modules/messaging/components/MessagingTemplatesTab';
import { WhatsAppFormsTab } from '@/modules/messaging/components/WhatsAppFormsTab';
import { MessagingCampaignsTab } from '@/modules/messaging/components/MessagingCampaignsTab';
import { MessagingLogsTab } from '@/modules/messaging/components/MessagingLogsTab';
import { MessagingAnalyticsTab } from '@/modules/messaging/components/MessagingAnalyticsTab';
import { MessagingOptoutsTab } from '@/modules/messaging/components/MessagingOptoutsTab';

type SectionId =
  | 'accounts' | 'workspace-accounts' | 'analytics' | 'post-mix'
  | 'research' | 'creators' | 'ab-tests'
  | 'whatsapp' | 'wa-numbers' | 'wa-templates' | 'wa-forms' | 'wa-campaigns' | 'wa-logs' | 'wa-analytics'
  | 'wa-optouts';

const DEFAULT_SECTION: SectionId = 'accounts';

/**
 * `whatsapp` is the WhatsApp group's landing id so an external link can say `?section=whatsapp`
 * without knowing the rail's internal section names.
 */
const SECTIONS: Record<SectionId, React.ComponentType> = {
  'accounts': SocialAccountsTab,
  'workspace-accounts': WorkspaceSocialAccounts,
  'analytics': SocialAnalyticsPanel,
  'post-mix': SocialPostMixPanel,
  'research': SocialResearchPanel,
  'creators': TrackedCreatorsPanel,
  'ab-tests': SocialExperimentsPanel,
  'whatsapp': MessagingChannelsTab,
  'wa-numbers': PhoneNumbersTab,
  'wa-templates': MessagingTemplatesTab,
  'wa-forms': WhatsAppFormsTab,
  'wa-campaigns': MessagingCampaignsTab,
  'wa-logs': MessagingLogsTab,
  'wa-analytics': MessagingAnalyticsTab,
  'wa-optouts': MessagingOptoutsTab,
};

export const SocialHubPanel: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const { isModuleAvailable, loading: entLoading } = useEntitlements();
  const { isWorkspaceManager, can, loading: permLoading } = usePermissions();

  const hasMessaging = isModuleAvailable('messaging');
  const hasResearch = isModuleAvailable('social-research') && can('marketing.seo');
  const raw = params.get('section') as SectionId | null;

  const tabs = useMemo<HubTabItem[]>(() => {
    const out: HubTabItem[] = [
      { id: 'accounts', label: 'My Accounts', icon: Share2 },
      // The workspace-wide roster is the same read /social-media/accounts does, and it carries the
      // same workspace-admin gate the route does — an ordinary member seeing every colleague's
      // connected handles is a disclosure, not a convenience.
      ...(isWorkspaceManager ? [{ id: 'workspace-accounts', label: 'Workspace Accounts', icon: Building2 }] : []),
      { id: 'analytics', label: 'Post Analytics', icon: BarChart3 },
      ...(isWorkspaceManager ? [{ id: 'post-mix', label: 'Post Mix', icon: CalendarRange }] : []),
    ];
    if (hasResearch) {
      out.push(
        { id: 'research', label: 'Research', icon: Telescope },
        { id: 'creators', label: 'Creators', icon: UserSearch },
        { id: 'ab-tests', label: 'A/B Tests', icon: FlaskConical },
      );
    }
    if (hasMessaging && isWorkspaceManager) {
      out.push(
        { id: 'whatsapp', label: 'WhatsApp Channel', icon: Settings },
        // First in the order a workspace without WhatsApp actually needs: get a number,
        // then everything else. It used to be the one step the product did not offer.
        { id: 'wa-numbers', label: 'Get a number', icon: Phone },
        { id: 'wa-templates', label: 'WhatsApp Templates', icon: FileText },
        { id: 'wa-forms', label: 'WhatsApp Forms', icon: ClipboardList },
        { id: 'wa-campaigns', label: 'WhatsApp Campaigns', icon: Send },
        { id: 'wa-logs', label: 'Message Log', icon: MessageCircle },
        { id: 'wa-analytics', label: 'WhatsApp Analytics', icon: BarChart3 },
        { id: 'wa-optouts', label: 'Opt-outs', icon: Users },
      );
    }
    return out;
  }, [hasMessaging, hasResearch, isWorkspaceManager]);

  // Only ids the strip actually offers are reachable. A stale/hand-typed `?section=` — or a
  // WhatsApp link followed by someone without the module — falls back rather than rendering a
  // pane the person is not entitled to see.
  const offered = useMemo(() => new Set(tabs.map(t => t.id)), [tabs]);
  const active: SectionId = raw && offered.has(raw) ? raw : DEFAULT_SECTION;

  // Not while the gates load: every WhatsApp id is unoffered until then, and `replace` would destroy the link.
  useEffect(() => {
    if (!entLoading && !permLoading && raw && raw !== active) {
      const next = new URLSearchParams(params);
      next.set('section', active);
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, active, entLoading, permLoading]);

  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('section', id);
    setParams(next, { replace: true });
  };

  const Section = SECTIONS[active];

  return (
    <div className="space-y-6">
      <HubTabNav items={tabs} activeId={active} onSelect={select} aria-label="Channel sections" />
      <div className="min-w-0">
        <Section />
      </div>
    </div>
  );
};

export default SocialHubPanel;
