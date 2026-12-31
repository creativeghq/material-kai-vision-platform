/**
 * Campaign Service
 * Helper functions for managing email campaigns
 */

import { supabase } from '@/integrations/supabase/client';
import { CampaignActions } from '@/services/campaignActions';
import { emailService } from './emailService';

export interface Campaign {
  id: string;
  name: string;
  description?: string;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'cancelled';
  scheduled_at?: string;
  sent_at?: string;
  recipient_count: number;
  subject_line?: string;
  preview_text?: string;
  from_name?: string;
  from_email?: string;
  reply_to?: string;
  track_opens: boolean;
  track_clicks: boolean;
  template?: { id: string; name: string };
  created_at: string;
}

class CampaignService extends CampaignActions {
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

}

export const campaignService = new CampaignService();

