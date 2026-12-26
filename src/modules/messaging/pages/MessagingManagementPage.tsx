/**
 * Messaging Management
 * Main dashboard for managing WhatsApp messaging via Zernio (Meta Cloud API).
 * @see https://docs.zernio.com
 */

import React, { useState, useEffect } from 'react';
import { useUrlTab } from '@/hooks/useUrlTab';
import { MessageCircle, Send, FileText, BarChart3, Settings, Users, TestTube, Loader2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Button } from '@/components/core/ui/button';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { MessagingChannelsTab } from '../components/MessagingChannelsTab';
import { MessagingTemplatesTab } from '../components/MessagingTemplatesTab';
import { MessagingLogsTab } from '../components/MessagingLogsTab';
import { MessagingAnalyticsTab } from '../components/MessagingAnalyticsTab';
import { MessagingCampaignsTab } from '../components/MessagingCampaignsTab';
import { MessagingOptoutsTab } from '../components/MessagingOptoutsTab';
import { messagingService } from '../services';
import { useToast } from '@/hooks/use-toast';
import { formatNumber } from '@/utils/decimal';

const MESSAGING_TABS = ['channels', 'templates', 'campaigns', 'logs', 'analytics', 'optouts'] as const;

export const MessagingManagement: React.FC = () => {
  const [activeTab, setActiveTab] = useUrlTab(MESSAGING_TABS, 'channels');
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<Record<'totalSent' | 'totalDelivered' | 'totalRead' | 'totalFailed' | 'deliveryRate' | 'readRate', number | null>>({
    totalSent: null,
    totalDelivered: null,
    totalRead: null,
    totalFailed: null,
    deliveryRate: null,
    readRate: null,
  });
  const [channelCounts, setChannelCounts] = useState<{ whatsapp: number } | null>({ whatsapp: 0 });
  const { toast } = useToast();

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);

      // Load analytics and channels in parallel
      const [analyticsData, channels] = await Promise.all([
        messagingService.getAnalytics().catch(() => null),
        messagingService.getChannels().catch(() => null),
      ]);

      setAnalytics({
        totalSent: analyticsData?.totalSent ?? null,
        totalDelivered: analyticsData?.totalDelivered ?? null,
        totalRead: analyticsData?.totalRead ?? null,
        totalFailed: analyticsData?.totalFailed ?? null,
        deliveryRate: analyticsData?.deliveryRate ?? null,
        readRate: analyticsData?.readRate ?? null,
      });

      if (channels === null) { setChannelCounts(null); return; }
      const counts = { whatsapp: 0 };
      channels.forEach((ch: any) => {
        if (ch.channel_type in counts) {
          counts[ch.channel_type as keyof typeof counts]++;
        }
      });
      setChannelCounts(counts);
    } catch (error) {
      console.error('Error loading messaging data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleTestMessage = () => {
    toast({
      title: 'Test Message',
      description: 'Go to the Campaigns tab to send a test message.',
    });
    setActiveTab('campaigns');
  };

  return (
    <div className="min-h-screen">
      <GlobalAdminHeader
        icon={MessageCircle}
        title="Messaging Management"
        description={loading
          ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading messaging data…</span>
          : 'Manage WhatsApp campaigns, replies, and Push Notifications'}
        figures={[
          { label: 'Total Sent', value: analytics.totalSent == null ? '—' : formatNumber(analytics.totalSent) },
          { label: 'Delivery Rate', value: analytics.deliveryRate == null ? '—' : `${analytics.deliveryRate.toFixed(1)}%` },
          { label: 'Read Rate', value: analytics.readRate == null ? '—' : `${analytics.readRate.toFixed(1)}%` },
          { label: 'Active Channels', value: channelCounts ? channelCounts.whatsapp : '—' },
        ]}
        actions={<Button onClick={handleTestMessage}><TestTube className="h-4 w-4" />Send test message</Button>}
      />

      <div className="p-4 sm:p-6">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
            <TabsTrigger value="channels">
              <Settings className="h-4 w-4 mr-2" />
              Channels
            </TabsTrigger>
            <TabsTrigger value="templates">
              <FileText className="h-4 w-4 mr-2" />
              Templates
            </TabsTrigger>
            <TabsTrigger value="campaigns">
              <Send className="h-4 w-4 mr-2" />
              Campaigns
            </TabsTrigger>
            <TabsTrigger value="logs">
              <MessageCircle className="h-4 w-4 mr-2" />
              Message Logs
            </TabsTrigger>
            <TabsTrigger value="analytics">
              <BarChart3 className="h-4 w-4 mr-2" />
              Analytics
            </TabsTrigger>
            <TabsTrigger value="optouts">
              <Users className="h-4 w-4 mr-2" />
              Opt-Outs
            </TabsTrigger>
          </TabsList>

          <TabsContent value="channels" className="space-y-4">
            <MessagingChannelsTab />
          </TabsContent>

          <TabsContent value="templates" className="space-y-4">
            <MessagingTemplatesTab />
          </TabsContent>

          <TabsContent value="campaigns" className="space-y-4">
            <MessagingCampaignsTab />
          </TabsContent>

          <TabsContent value="logs" className="space-y-4">
            <MessagingLogsTab />
          </TabsContent>

          <TabsContent value="analytics" className="space-y-4">
            <MessagingAnalyticsTab />
          </TabsContent>

          <TabsContent value="optouts" className="space-y-4">
            <MessagingOptoutsTab />
          </TabsContent>

        </Tabs>
      </div>
    </div>
  );
};

export default MessagingManagement;
