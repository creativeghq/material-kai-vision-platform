import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';

/** Cover photo of each listing, as a signed link. A listing with no photo is simply absent. */
export function useListingCovers(workspaceId: string | null): Record<string, string> {
  const [covers, setCovers] = useState<Record<string, string>>({});
  useEffect(() => {
    setCovers({});
    if (!workspaceId) return;
    let live = true;
    void (async () => {
      const { data, error } = await supabase
        .from('property_photos')
        .select('property_id, storage_path, is_cover, sort_order')
        .eq('workspace_id', workspaceId)
        .eq('kind', 'photo')
        .order('is_cover', { ascending: false })
        .order('sort_order', { ascending: true });
      if (error || !data?.length) return;
      const first = new Map<string, string>();
      for (const p of data) if (!first.has(p.property_id)) first.set(p.property_id, p.storage_path);
      const { data: signed } = await supabase.storage.from('property-media').createSignedUrls([...first.values()], 3600);
      if (!live || !Array.isArray(signed)) return;
      const byPath = new Map(signed.map((s) => [s.path, s.signedUrl]));
      setCovers(Object.fromEntries([...first].flatMap(([id, path]) => {
        const url = byPath.get(path);
        return url ? [[id, url]] : [];
      })));
    })();
    return () => { live = false; };
  }, [workspaceId]);
  return covers;
}
