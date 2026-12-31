import { supabase } from '@/integrations/supabase/client';
import type { LabKey } from '@/lib/labs/labSpec';

/** The public article that carries a lab, or null while none is published. */
export async function fetchLabPath(key: LabKey): Promise<string | null> {
  const { data, error } = await supabase
    .from('kb_docs')
    .select('slug')
    .eq('metadata->lab->>key', key)
    .eq('status', 'published')
    .eq('visibility', 'public')
    .order('published_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.slug ? `/knowledge-base/${data.slug}` : null;
}
