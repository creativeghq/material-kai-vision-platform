import { supabase } from '@/integrations/supabase/client';

export interface KbHit { doc_id: string; title: string; category_name: string | null; passage: string }

export const quickFill = {
  async search(workspaceId: string, query: string, signal: AbortSignal): Promise<KbHit[]> {
    const { data, error } = await supabase.rpc('kb_quick_search', { p_workspace_id: workspaceId, p_query: query, p_limit: 12 }).abortSignal(signal);
    if (error) throw new Error(error.message);
    return (data ?? []) as KbHit[];
  },

  async document(workspaceId: string, id: string): Promise<{ title: string; body: string }> {
    const { data, error } = await supabase.from('kb_docs').select('title, content, content_markdown')
      .eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('That document is no longer there.');
    return { title: data.title, body: data.content_markdown || data.content || '' };
  },
};
