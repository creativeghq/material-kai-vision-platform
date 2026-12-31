import { supabase } from '@/integrations/supabase/client';
import type { QuoteActivityKind, QuoteActivity, FollowUpRow } from './types/planning';

export const quoteActivitiesMethods = {
  async listQuoteActivities(quoteId: string): Promise<QuoteActivity[]> {
    const { data, error } = await supabase
      .from('quote_activities')
      .select('*')
      .eq('quote_id', quoteId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as QuoteActivity[];
  },

  async createQuoteActivity(input: {
    quoteId: string;
    kind: QuoteActivityKind;
    body?: string;
    scheduledFor?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<QuoteActivity> {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('quote_activities')
      .insert({
        quote_id: input.quoteId,
        user_id: user?.id ?? null,
        kind: input.kind,
        body: input.body ?? null,
        scheduled_for: input.scheduledFor ?? null,
        metadata: input.metadata ?? {},
      })
      .select()
      .single();
    if (error) throw error;
    return data as QuoteActivity;
  },

  async completeQuoteActivity(activityId: string): Promise<void> {
    const { error } = await supabase
      .from('quote_activities')
      .update({ completed_at: new Date().toISOString() })
      .eq('id', activityId);
    if (error) throw error;
  },

  async getFollowUpQueue(workspaceId?: string): Promise<FollowUpRow[]> {
    let q = supabase.from('vw_quote_followup_queue').select('*').order('days_since_activity', { ascending: false });
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as FollowUpRow[];
  },
};
