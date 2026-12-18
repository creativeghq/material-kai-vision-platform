import { supabase } from '@/integrations/supabase/client';
import { foldText } from '@/utils/quickFillText';

export interface MessageTemplate {
  id: string;
  name: string;
  body: string;
  shared: boolean;
  use_count: number;
  created_by: string;
  updated_at: string;
}

export interface MessageTemplateInput { id?: string; name: string; body: string; shared: boolean }

export const MESSAGE_TEMPLATE_FIELDS = ['{first_name}', '{name}', '{email}'] as const;

/** Workspace-private texts in their own table, never knowledge base documents: the public KB cannot reach them. */
export const messageTemplates = {
  async list(workspaceId: string): Promise<MessageTemplate[]> {
    const { data, error } = await supabase.from('inbox_snippets')
      .select('id, name, body, shared, use_count, created_by, updated_at')
      .eq('workspace_id', workspaceId)
      .order('use_count', { ascending: false }).order('name').limit(500);
    if (error) throw new Error(error.message);
    return (data ?? []) as MessageTemplate[];
  },

  async save(workspaceId: string, t: MessageTemplateInput): Promise<void> {
    const fields = { name: t.name.trim(), body: t.body, shared: t.shared };
    if (!t.id) {
      const { error } = await supabase.from('inbox_snippets').insert({ ...fields, workspace_id: workspaceId });
      if (error) throw new Error(error.message);
      return;
    }
    const { data, error } = await supabase.from('inbox_snippets')
      .update({ ...fields, updated_at: new Date().toISOString() }).eq('id', t.id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Only the person who made a template can change it.');
  },

  async remove(id: string): Promise<void> {
    const { data, error } = await supabase.from('inbox_snippets').delete().eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Only the person who made a template can delete it.');
  },

  async countUse(id: string): Promise<void> {
    const { error } = await supabase.rpc('inbox_snippet_used', { p_id: id });
    if (error) console.warn('[templates] use not counted', error.message);
  },
};

export function filterTemplates<T extends { name: string; body: string }>(rows: T[], query: string): T[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((t) => words.every((w) => foldText(`${t.name} ${t.body}`).includes(w))) : rows;
}
