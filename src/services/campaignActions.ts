import { supabase } from '@/integrations/supabase/client';

export class CampaignActions {
  async startCampaign(campaignId: string): Promise<{ recipients: number }> {
    const { data, error } = await supabase.rpc('start_campaign', { p_campaign_id: campaignId });
    if (error) throw new Error(error.message);
    return { recipients: Number((data as { recipients?: number } | null)?.recipients ?? 0) };
  }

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
}
