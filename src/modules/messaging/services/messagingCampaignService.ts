/**
 * Messaging Campaign Service
 * Helper functions for managing WhatsApp campaigns via Zernio
 */

import { supabase } from '@/integrations/supabase/client';
import type { MessagingCampaignStats, MessagingChannelType } from './types';

export interface MessagingCampaign {
  id: string;
  name: string;
  description?: string;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'cancelled';
  channel_type: MessagingChannelType;
  messaging_template_id?: string;
  messaging_channel_id?: string;
  scheduled_at?: string;
  sent_at?: string;
  recipient_count: number;
  created_at: string;
}

class MessagingCampaignService {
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
  async getCampaignStats(campaignId: string): Promise<MessagingCampaignStats> {
    const { data: recipients, error } = await supabase
      .from('messaging_campaign_recipients')
      .select('status, delivered_at, read_at, failed_at')
      .eq('campaign_id', campaignId);

    if (error) throw error;

    const total = recipients?.length || 0;
    const pending = recipients?.filter(r => r.status === 'pending').length || 0;
    const sent = recipients?.filter(r => ['sent', 'delivered', 'read'].includes(r.status)).length || 0;
    const delivered = recipients?.filter(r => ['delivered', 'read'].includes(r.status)).length || 0;
    const read = recipients?.filter(r => r.status === 'read').length || 0;
    const failed = recipients?.filter(r => r.status === 'failed').length || 0;
    const optedOut = recipients?.filter(r => r.status === 'opted_out').length || 0;

    // Get cost from message logs
    const { data: logs } = await supabase
      .from('messaging_logs')
      .select('cost')
      .eq('campaign_id', campaignId);

    const totalCost = logs?.reduce((sum, log) => sum + (log.cost || 0), 0) || 0;

    return {
      total,
      pending,
      sent,
      delivered,
      read,
      failed,
      optedOut,
      deliveryRate: sent > 0 ? (delivered / sent) * 100 : 0,
      readRate: delivered > 0 ? (read / delivered) * 100 : 0,
      totalCost,
    };
  }

  /**
   * Remove a recipient from a campaign
   */
  async removeRecipient(recipientId: string): Promise<void> {
    // Get campaign ID before deleting
    const { data: recipient } = await supabase
      .from('messaging_campaign_recipients')
      .select('campaign_id')
      .eq('id', recipientId)
      .maybeSingle();

    const { error } = await supabase
      .from('messaging_campaign_recipients')
      .delete()
      .eq('id', recipientId)
      .eq('status', 'pending');

    if (error) throw error;

    // Update recipient count
    if (recipient?.campaign_id) {
      await this.updateRecipientCount(recipient.campaign_id);
    }
  }

  /**
   * Update recipient count on campaign
   */
  private async updateRecipientCount(campaignId: string): Promise<void> {
    const { count } = await supabase
      .from('messaging_campaign_recipients')
      .select('*', { count: 'exact', head: true })
      .eq('campaign_id', campaignId);

    // supabase-js resolves on an RLS denial rather than throwing, so an unbound write
    // is silent (#389). A stale recipient_count is the silent-zero shape: the campaign
    // reports an audience it will not actually send to.
    const { error } = await supabase
      .from('campaigns')
      .update({ recipient_count: count || 0 })
      .eq('id', campaignId);
    if (error) throw error;
  }



  /**
   * Create a new messaging campaign
   */
  async createCampaign(campaign: {
    name: string;
    description?: string;
    channel_type: MessagingChannelType;
    messaging_template_id?: string;
    messaging_channel_id?: string;
    scheduled_at?: string;
  }): Promise<MessagingCampaign> {
    const { data, error } = await supabase
      .from('campaigns')
      .insert({
        ...campaign,
        status: 'draft',
        recipient_count: 0,
      })
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * Get messaging campaigns
   */
  async getCampaigns(channelType?: MessagingChannelType, workspaceId?: string | null): Promise<MessagingCampaign[]> {
    let query = supabase
      .from('campaigns')
      .select('*')
      .eq('channel_type', 'whatsapp')
      .order('created_at', { ascending: false });
    if (workspaceId) query = query.eq('workspace_id', workspaceId);

    if (channelType) {
      query = query.eq('channel_type', channelType);
    }

    const { data, error } = await query;

    if (error) throw error;
    return data || [];
  }
}

export const messagingCampaignService = new MessagingCampaignService();
