/**
 * Campaign Service
 * Helper functions for managing email campaigns
 */

import { supabase } from '@/integrations/supabase/client';
import { emailService } from './emailService';

export interface Campaign {
  id: string;
  name: string;
  description?: string;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'cancelled';
  template_id?: string;
  subject_line?: string;
  scheduled_at?: string;
  sent_at?: string;
  recipient_count: number;
}

export interface CampaignRecipient {
  id: string;
  campaign_id: string;
  email: string;
  user_id?: string;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'bounced' | 'complained';
  sent_at?: string;
  delivered_at?: string;
  opened_at?: string;
  clicked_at?: string;
}

class CampaignService {
  /**
   * Start sending a campaign immediately
   */
  async startCampaign(campaignId: string): Promise<{ recipients: number }> {
    const { data, error } = await supabase.rpc('start_campaign', { p_campaign_id: campaignId });
    if (error) throw new Error(error.message);
    return { recipients: Number((data as { recipients?: number } | null)?.recipients ?? 0) };
  }

  /**
   * Pause a sending campaign
   */
  async pauseCampaign(campaignId: string): Promise<void> {
    const { data, error } = await supabase
      .from('campaigns')
      .update({ status: 'paused' })
      .eq('id', campaignId)
      .eq('status', 'sending')
      .select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('The campaign is not sending, or you cannot change it — refresh and try again.');
  }

  /**
   * Resume a paused campaign
   */
  async resumeCampaign(campaignId: string): Promise<void> {
    const { data, error } = await supabase
      .from('campaigns')
      .update({ status: 'sending' })
      .eq('id', campaignId)
      .eq('status', 'paused')
      .select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('The campaign is not paused, or you cannot change it — refresh and try again.');
  }

  /**
   * Cancel a campaign
   */
  async cancelCampaign(campaignId: string): Promise<void> {
    const { data, error } = await supabase
      .from('campaigns')
      .update({ status: 'cancelled' })
      .eq('id', campaignId)
      .in('status', ['draft', 'scheduled', 'sending', 'paused'])
      .select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('The campaign can no longer be cancelled, or you cannot change it — refresh and try again.');
  }

  /**
   * Get campaign statistics
   */
  async getCampaignStats(campaignId: string) {
    const { data, error } = await supabase.rpc('get_marketing_campaign_stats' as any, { p_campaign_id: campaignId } as any);
    if (error) throw error;
    const r = data as unknown as Record<string, number>;
    const total = r.total ?? 0;
    const sent = r.sent ?? 0;
    const delivered = r.delivered ?? 0;
    const opened = r.opened ?? 0;
    const clicked = r.clicked ?? 0;
    const bounced = r.bounced ?? 0;
    const complained = r.complained ?? 0;
    const failed = r.failed ?? 0;

    return {
      total,
      sent,
      delivered,
      opened,
      clicked,
      bounced,
      complained,
      failed,
      deliveryRate: sent > 0 ? (delivered / sent) * 100 : 0,
      openRate: delivered > 0 ? (opened / delivered) * 100 : 0,
      clickRate: opened > 0 ? (clicked / opened) * 100 : 0,
      bounceRate: sent > 0 ? (bounced / sent) * 100 : 0,
      complaintRate: sent > 0 ? (complained / sent) * 100 : 0,
    };
  }

  /**
   * Send a test email for a campaign
   */
  async sendTestEmail(campaignId: string, testEmail: string): Promise<void> {
    const { data: campaign, error: campaignError } = await supabase
      .from('campaigns')
      .select('id, workspace_id, subject_line, template:email_templates(slug, subject_template, name)')
      .eq('id', campaignId)
      .single();
    if (campaignError) throw campaignError;
    const template = (campaign as any).template as { slug?: string; subject_template?: string | null; name?: string } | null;
    if (!template?.slug) throw new Error('Pick an email template for this campaign before sending a test.');
    await emailService.sendEmail({
      to: testEmail,
      subject: `[TEST] ${campaign.subject_line || template.subject_template || template.name || 'Test Email'}`,
      subjectOverride: `[TEST] ${campaign.subject_line || template.subject_template || template.name || 'Test Email'}`,
      templateSlug: template.slug,
      variables: { userName: 'Test User' },
      emailType: 'transactional',
      workspaceId: campaign.workspace_id ?? undefined,
      requireWorkspaceSender: true,
      tags: { feature: 'email_marketing_test', campaign_id: campaignId },
    });
  }

  /**
   * Remove a recipient from a campaign
   */
  async removeRecipient(recipientId: string): Promise<void> {
    const { error } = await supabase
      .from('campaign_recipients')
      .delete()
      .eq('id', recipientId)
      .eq('status', 'pending'); // Only remove if not sent yet

    if (error) throw error;
  }
}

export const campaignService = new CampaignService();

