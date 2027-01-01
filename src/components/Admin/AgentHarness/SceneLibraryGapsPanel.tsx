import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Save, Trash2 } from 'lucide-react';

import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { formatDate } from '@/utils/datetime';

interface GapRow {
  kind: string; asked: number; nothing_like_it: number; no_fit: number; off_style: number; in_library: number; examples: string[] | null; last_asked: string;
}

const kindLabel = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const OWN_FIRST = 'scene_library_own_first';

const OwnFirstSetting: React.FC = () => {
  const { toast } = useToast();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void supabase.from('system_settings').select('setting_value').eq('setting_key', OWN_FIRST).maybeSingle()
      .then(({ data, error }) => { if (error) toast({ title: 'The setting could not be read', description: error.message, variant: 'destructive' }); else setValue(String((data?.setting_value as { min_ready?: number } | null)?.min_ready ?? '')); });
  }, [toast]);
  const n = Number(value);
  const valid = Number.isInteger(n) && n >= 1 && n <= 1000;
  const save = async () => {
    setSaving(true);
    const { data, error } = await supabase.from('system_settings').update({ setting_value: { min_ready: n } }).eq('setting_key', OWN_FIRST).select('id');
    setSaving(false);
    toast(error || !data?.length ? { title: 'Not saved', description: error?.message ?? 'The setting was not found.', variant: 'destructive' } : { title: `Free models step back at ${n} own products` });
  };
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor="own-first">Own Products Needed Per Kind</Label>
        <Input id="own-first" type="number" min={1} max={1000} className="w-32" value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <Button variant="outline" className="gap-1.5" disabled={!valid || saving} onClick={() => void save()}><Save className="h-4 w-4" />Save</Button>
      <p className="text-xs text-muted-foreground">Once a business has this many of a kind ready in 3D, its rooms stop offering free ones, unless none of its own fits.</p>
    </div>
  );
};

interface MadeRow { id: string; label: string; kinds: string[]; width_mm: number; depth_mm: number; height_mm: number; preview_url: string | null; created_at: string }

const MadePieces: React.FC = () => {
  const { toast } = useToast();
  const [rows, setRows] = useState<MadeRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void supabase.rpc('scene_library_made_pending' as never).then(({ data, error: e }) => { if (e) setError(e.message); else setRows((data ?? []) as unknown as MadeRow[]); });
  }, []);
  const review = async (r: MadeRow, keep: boolean) => {
    setBusy(r.id);
    const { data, error: e } = await supabase.rpc('scene_library_made_review' as never, { p_id: r.id, p_keep: keep } as never);
    setBusy(null);
    if (e || !data) { toast({ title: 'Not saved', description: e?.message ?? 'Someone else already decided on this piece.', variant: 'destructive' }); return; }
    setRows((list) => list.filter((x) => x.id !== r.id));
    toast({ title: keep ? `${r.label} is in the library for every workspace` : `${r.label} was left out` });
  };
  if (error) return <p className="mb-4 text-sm text-destructive">{error}</p>;
  if (!rows.length) return null;
  return (
    <div className="mb-4 space-y-2">
      <p className="text-sm">{rows.length} {rows.length === 1 ? 'piece' : 'pieces'} made from a description. Added ones are offered in every workspace; the room each was made in keeps its own copy either way.</p>
      <ul className="divide-y divide-hairline border-y border-hairline">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            {r.preview_url && <img src={r.preview_url} alt="" loading="lazy" className="h-20 w-20 rounded-sm object-cover" />}
            <span className="min-w-[160px] flex-1">
              <span className="block font-medium">{r.label}</span>
              <span className="text-muted-foreground">{r.kinds.map(kindLabel).join(', ')} · {[r.width_mm, r.depth_mm, r.height_mm].map((v) => Math.round(v / 10)).join(' × ')} cm · {formatDate(r.created_at)}</span>
            </span>
            <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => void review(r, true)}><Check className="h-4 w-4" />Add to Library</Button>
            <Button size="sm" variant="ghost" className="gap-1.5" disabled={!!busy} onClick={() => void review(r, false)}><Trash2 className="h-4 w-4" />Leave Out</Button>
          </li>
        ))}
      </ul>
    </div>
  );
};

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
        <OwnFirstSetting />
        <MadePieces />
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
