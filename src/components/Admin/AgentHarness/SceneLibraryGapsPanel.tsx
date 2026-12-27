import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatDate } from '@/utils/datetime';

interface GapRow {
  kind: string; asked: number; nothing_like_it: number; no_fit: number; off_style: number; in_library: number; examples: string[] | null; last_asked: string;
}

const kindLabel = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Pieces of 3D rooms the free model library had nothing good for. Counted by `scene_library_gaps`; this only formats. */
export const SceneLibraryGapsPanel: React.FC<{ days: number }> = ({ days }) => {
  const [rows, setRows] = useState<GapRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setRows(null); setError(null);
    const { data, error: e } = await supabase.rpc('scene_library_gaps', { p_days: days });
    if (e) setError(e.message); else setRows((data ?? []) as GapRow[]);
  }, [days]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>3D Library Gaps</CardTitle>
        <CardDescription>Pieces in 3D rooms where the free library had no good model in the last {days} days, most asked first. This is the list to add models from.</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? <p className="text-sm text-destructive">{error}</p>
          : !rows ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
          : rows.length === 0 ? <HubEmptyState variant="empty" title="No gaps in this period" description="Every piece looked up in a 3D room found a model that fits, or none was looked up." />
          : (
            <div className="table-scroll">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-hairline text-left">
                    <th className="px-3 py-2 font-semibold">Piece</th>
                    <th className="px-3 py-2 text-right font-semibold">Asked</th>
                    <th className="px-3 py-2 text-right font-semibold">Nothing Close</th>
                    <th className="px-3 py-2 text-right font-semibold">Wrong Size</th>
                    <th className="px-3 py-2 text-right font-semibold">Wrong Style</th>
                    <th className="px-3 py-2 text-right font-semibold">In Library</th>
                    <th className="px-3 py-2 font-semibold">Latest Requests</th>
                    <th className="px-3 py-2 font-semibold">Last Asked</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.kind} className="border-b border-hairline align-top last:border-0">
                      <td className="px-3 py-2">{kindLabel(r.kind)}</td>
                      {[r.asked, r.nothing_like_it, r.no_fit, r.off_style, r.in_library].map((n, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{n}</td>)}
                      <td className="min-w-[260px] px-3 py-2 text-muted-foreground">{(r.examples ?? []).map((x, i) => <div key={i}>{x}</div>)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{formatDate(r.last_asked)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </CardContent>
    </Card>
  );
};
