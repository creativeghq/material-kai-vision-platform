/**
 * Campaign Details Modal
 * View and manage campaign details, recipients, and statistics
 */

import React, { useState, useEffect } from 'react';
import { X, Users, BarChart3, Trash2, Play, Pause, Mail, Send } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { HubFigures } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { campaignService, type Campaign } from '../services/campaignService';
import { RecipientsTab } from './RecipientsTab';
import { format } from 'date-fns';
import { getErrorMessage } from '@/utils/errorText';
import { humanizeLabel } from '@/utils/humanize';

interface CampaignDetailsModalProps {
  campaign: Campaign;
  onClose: () => void;
  onUpdate: () => void;
}

interface CampaignStats {
  totalRecipients: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
}

const statusColors = {
  draft: 'bg-muted-foreground',
  scheduled: 'bg-muted-foreground',
  sending: 'bg-[hsl(var(--accent-text))]',
  sent: 'bg-foreground',
  paused: 'bg-[hsl(var(--accent-text))]',
  cancelled: 'bg-destructive',
};

export const CampaignDetailsModal: React.FC<CampaignDetailsModalProps> = ({
  campaign,
  onClose,
  onUpdate,
}) => {
  const [stats, setStats] = useState<CampaignStats>({
    totalRecipients: 0,
    sent: 0,
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    complained: 0,
    deliveryRate: 0,
    openRate: 0,
    clickRate: 0,
  });
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [showTestDialog, setShowTestDialog] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    loadCampaignStats();
  }, [campaign.id]);

  const loadCampaignStats = async () => {
    try {
      setLoading(true);

      const { data, error } = await supabase.rpc('get_marketing_campaign_stats' as any, { p_campaign_id: campaign.id } as any);
      if (error) throw error;

      const r = data as unknown as Record<string, number>;
      const totalRecipients = r.total ?? 0;
      const sent = r.sent ?? 0;
      const delivered = r.delivered ?? 0;
      const opened = r.opened ?? 0;
      const clicked = r.clicked ?? 0;
      const bounced = r.bounced ?? 0;
      const complained = r.complained ?? 0;

      const deliveryRate = sent > 0 ? (delivered / sent) * 100 : 0;
      const openRate = delivered > 0 ? (opened / delivered) * 100 : 0;
      const clickRate = opened > 0 ? (clicked / opened) * 100 : 0;

      setStats({
        totalRecipients,
        sent,
        delivered,
        opened,
        clicked,
        bounced,
        complained,
        deliveryRate,
        openRate,
        clickRate,
      });
    } catch (error) {
      console.error('Error loading campaign stats:', error);
      toast({
        title: 'Could not load campaign statistics',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  /** Runs one campaign action and says what happened, with the service's own reason when it refuses. */
  const runAction = async (action: () => Promise<unknown>, done: string, failure: string): Promise<boolean> => {
    try {
      setActionLoading(true);
      await action();
      toast({ title: done });
      return true;
    } catch (error) {
      console.error(`[CampaignDetailsModal] ${failure}:`, error);
      toast({ title: failure, description: getErrorMessage(error), variant: 'destructive' });
      return false;
    } finally {
      setActionLoading(false);
    }
  };

  const changeStatus = async (action: () => Promise<unknown>, done: string, failure: string) => {
    if (await runAction(action, done, failure)) onUpdate();
  };

  const handleStartCampaign = () => changeStatus(() => campaignService.startCampaign(campaign.id), 'Campaign started', 'Could not start the campaign');
  const handlePauseCampaign = () => changeStatus(() => campaignService.pauseCampaign(campaign.id), 'Campaign paused', 'Could not pause the campaign');
  const handleResumeCampaign = () => changeStatus(() => campaignService.resumeCampaign(campaign.id), 'Campaign resumed', 'Could not resume the campaign');

  const handleCancelCampaign = async () => {
    if (!confirm('Are you sure you want to cancel this campaign? This action cannot be undone.')) return;
    await changeStatus(() => campaignService.cancelCampaign(campaign.id), 'Campaign cancelled', 'Could not cancel the campaign');
  };

  const handleSendTest = async () => {
    if (!testEmail.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Please enter a test email address',
        variant: 'destructive',
      });
      return;
    }

    const sent = await runAction(() => campaignService.sendTestEmail(campaign.id, testEmail), `Test email sent to ${testEmail}`, 'Could not send the test email');
    if (!sent) return;
    setShowTestDialog(false);
    setTestEmail('');
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span>{campaign.name}</span>
              <Badge className={statusColors[campaign.status]}>
                {humanizeLabel(campaign.status)}
              </Badge>
            </div>
            <Button aria-label="Close" variant="ghost" size="sm" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </DialogTitle>
        </DialogHeader>

        {/* Campaign Actions */}
        <div className="flex items-center gap-2 pb-4 border-b">
          {campaign.status === 'draft' && (
            <>
              <Button onClick={handleStartCampaign} disabled={actionLoading}>
                <Play className="h-4 w-4 mr-2" />
                Start Campaign
              </Button>
              <Button variant="outline" onClick={() => setShowTestDialog(true)} disabled={actionLoading}>
                <Mail className="h-4 w-4 mr-2" />
                Send Test
              </Button>
            </>
          )}

          {campaign.status === 'sending' && (
            <Button variant="outline" onClick={handlePauseCampaign} disabled={actionLoading}>
              <Pause className="h-4 w-4 mr-2" />
              Pause
            </Button>
          )}

          {campaign.status === 'paused' && (
            <Button onClick={handleResumeCampaign} disabled={actionLoading}>
              <Play className="h-4 w-4 mr-2" />
              Resume
            </Button>
          )}

          {['draft', 'scheduled', 'sending', 'paused'].includes(campaign.status) && (
            <Button variant="destructive" onClick={handleCancelCampaign} disabled={actionLoading}>
              <Trash2 className="h-4 w-4 mr-2" />
              Cancel Campaign
            </Button>
          )}
        </div>

        {/* Test Email Dialog */}
        {showTestDialog && (
          <div className="p-4 border rounded-lg bg-muted/50 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-medium">Send Test Email</h4>
              <Button aria-label="Close" variant="ghost" size="sm" onClick={() => setShowTestDialog(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="space-y-2">
              <Label htmlFor="test_email">Test Email Address</Label>
              <div className="flex gap-2">
                <Input
                  id="test_email"
                  type="email"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="test@example.com"
                />
                <Button onClick={handleSendTest} disabled={actionLoading}>
                  <Send />Send
                </Button>
              </div>
            </div>
          </div>
        )}

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 p-2">
            <TabsTrigger value="overview">
              <BarChart3 className="h-4 w-4 mr-2" />
              Overview
            </TabsTrigger>
            <TabsTrigger value="recipients">
              <Users className="h-4 w-4 mr-2" />
              Recipients ({campaign.recipient_count})
            </TabsTrigger>
          </TabsList>

          {/* Overview Tab */}
          <TabsContent value="overview" className="space-y-4">
            {/* Campaign Info */}
            <div className="p-4 rounded-lg border bg-card">
              <h4 className="font-medium mb-3">Campaign Information</h4>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-muted-foreground">Subject Line</p>
                  <p className="font-medium">{campaign.subject_line || 'Not set'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Template</p>
                  <p className="font-medium">{campaign.template?.name || 'No template'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Created</p>
                  <p className="font-medium">{format(new Date(campaign.created_at), 'MMM d, yyyy HH:mm')}</p>
                </div>
                {campaign.scheduled_at && (
                  <div>
                    <p className="text-muted-foreground">Scheduled</p>
                    <p className="font-medium">{format(new Date(campaign.scheduled_at), 'MMM d, yyyy HH:mm')}</p>
                  </div>
                )}
                {campaign.sent_at && (
                  <div>
                    <p className="text-muted-foreground">Sent</p>
                    <p className="font-medium">{format(new Date(campaign.sent_at), 'MMM d, yyyy HH:mm')}</p>
                  </div>
                )}
              </div>
              {campaign.description && (
                <div className="mt-4">
                  <p className="text-muted-foreground text-sm">Description</p>
                  <p className="text-sm">{campaign.description}</p>
                </div>
              )}
            </div>

            {/* Statistics */}
            {!loading && stats.totalRecipients > 0 && (
              <HubFigures
                figures={[
                  { label: 'Total Recipients', value: stats.totalRecipients },
                  { label: 'Sent', value: stats.sent },
                  { label: 'Delivered', value: stats.delivered, note: `${stats.deliveryRate.toFixed(1)}%` },
                  { label: 'Opened', value: stats.opened, note: `${stats.openRate.toFixed(1)}%` },
                  { label: 'Clicked', value: stats.clicked, note: `${stats.clickRate.toFixed(1)}%` },
                  { label: 'Bounced', value: stats.bounced },
                ]}
              />
            )}
          </TabsContent>

          {/* Recipients Tab */}
          <TabsContent value="recipients">
            <RecipientsTab campaignId={campaign.id} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};

export default CampaignDetailsModal;

