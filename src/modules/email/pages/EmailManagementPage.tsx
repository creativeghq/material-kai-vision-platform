/**
 * Email Management Component
 * Admin dashboard for managing emails, domains, templates, and analytics
 */

import React, { useState, useEffect } from 'react';
import { useUrlTab } from '@/hooks/useUrlTab';
import { Mail, Database, BarChart3, Settings, TestTube, Zap, Megaphone, Loader2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Button } from '@/components/core/ui/button';
import { emailService } from '../services/emailService';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { EmailDomainsTab } from '../components/EmailDomainsTab';
import { EmailLogsTab } from '../components/EmailLogsTab';
import { EmailAnalyticsTab } from '../components/EmailAnalyticsTab';
import { EmailTemplatesTab } from '../components/EmailTemplatesTab';
import { EmailActionsTab } from '../components/EmailActionsTab';
import { CampaignsTab } from '../components/CampaignsTab';
import { TestEmailDialog } from '../components/TestEmailDialog';
import { EmailSettingsModal } from '../components/EmailSettingsModal';
import { formatNumber } from '@/utils/decimal';
import { toLocalISODate, todayLocalISO } from '@/utils/datetime';

const EMAIL_TABS = ['analytics', 'logs', 'domains', 'templates', 'actions', 'campaigns'] as const;

export const EmailManagement: React.FC = () => {
  const [activeTab, setActiveTab] = useUrlTab(EMAIL_TABS, 'analytics');
  const [analytics, setAnalytics] = useState({
    totalSent: 0,
    totalDelivered: 0,
    totalBounced: 0,
    totalComplained: 0,
    totalOpened: 0,
    totalClicked: 0,
    deliveryRate: 0,
    bounceRate: 0,
    complaintRate: 0,
    openRate: 0,
    clickRate: 0,
  });
  const [loading, setLoading] = useState(true);
  const [showTestDialog, setShowTestDialog] = useState(false);
  const [showSettingsDialog, setShowSettingsDialog] = useState(false);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);

      const fromDate = new Date();
      fromDate.setDate(fromDate.getDate() - 30);

      const analyticsData = await emailService.getAnalytics({
        start: toLocalISODate(fromDate),
        end: todayLocalISO(),
      });

      setAnalytics((prev) => ({ ...prev, ...analyticsData }));
    } catch (error) {
      console.error('Error loading email data:', error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen">
      <GlobalAdminHeader
        icon={Mail}
        title="Email Management"
        description={loading
          ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading analytics…</span>
          : 'Manage email domains, templates, and monitor delivery analytics'}
        figures={activeTab === 'analytics' ? undefined : [
          { label: 'Total Sent', value: formatNumber(analytics.totalSent), note: 'Last 30 days' },
          { label: 'Delivery Rate', value: `${analytics.deliveryRate.toFixed(1)}%`, note: `${formatNumber(analytics.totalDelivered)} delivered` },
          { label: 'Bounce Rate', value: `${analytics.bounceRate.toFixed(1)}%`, note: `${formatNumber(analytics.totalBounced)} bounced`, tone: analytics.bounceRate > 5 ? 'bad' : 'default' },
          { label: 'Open Rate', value: `${analytics.openRate.toFixed(1)}%`, note: `${formatNumber(analytics.totalOpened)} opens` },
        ]}
        actions={
          <>
            <Button variant="outline" onClick={() => setShowSettingsDialog(true)}><Settings className="h-4 w-4" />Email settings</Button>
            <Button onClick={() => setShowTestDialog(true)}><TestTube className="h-4 w-4" />Send test email</Button>
          </>
        }
      />

      <div className="p-4 sm:p-6">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
            <TabsTrigger value="analytics">
              <BarChart3 className="h-4 w-4 mr-2" />
              Analytics
            </TabsTrigger>
            <TabsTrigger value="logs">
              <Mail className="h-4 w-4 mr-2" />
              Email Logs
            </TabsTrigger>
            <TabsTrigger value="domains">
              <Database className="h-4 w-4 mr-2" />
              Domains
            </TabsTrigger>
            <TabsTrigger value="templates">
              <Settings className="h-4 w-4 mr-2" />
              Templates
            </TabsTrigger>
            <TabsTrigger value="actions">
              <Zap className="h-4 w-4 mr-2" />
              Actions
            </TabsTrigger>
            <TabsTrigger value="campaigns">
              <Megaphone className="h-4 w-4 mr-2" />
              Campaigns
            </TabsTrigger>
          </TabsList>

          <TabsContent value="analytics" className="space-y-4">
            <EmailAnalyticsTab />
          </TabsContent>

          <TabsContent value="logs" className="space-y-4">
            <EmailLogsTab />
          </TabsContent>

          <TabsContent value="domains" className="space-y-4">
            <EmailDomainsTab onDomainVerified={loadData} />
          </TabsContent>

          <TabsContent value="templates" className="space-y-4">
            <EmailTemplatesTab />
          </TabsContent>

          <TabsContent value="actions" className="space-y-4">
            <EmailActionsTab />
          </TabsContent>

          <TabsContent value="campaigns" className="space-y-4">
            <CampaignsTab />
          </TabsContent>
        </Tabs>

        {/* Dialogs */}
        <TestEmailDialog open={showTestDialog} onOpenChange={setShowTestDialog} />
        <EmailSettingsModal open={showSettingsDialog} onOpenChange={setShowSettingsDialog} />
      </div>
    </div>
  );
};

export default EmailManagement;

