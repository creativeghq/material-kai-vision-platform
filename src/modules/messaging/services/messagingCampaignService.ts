/**
 * Messaging Campaign Service
 * Helper functions for managing WhatsApp campaigns via Zernio
 */

import { supabase } from '@/integrations/supabase/client';
import { CampaignActions } from '@/services/campaignActions';
import type { MessagingChannelType } from './types';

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

class MessagingCampaignService extends CampaignActions {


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
