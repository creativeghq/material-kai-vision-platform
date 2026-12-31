import React, { useCallback, useEffect, useState } from 'react';
import { Box as BoxIcon, Loader2 } from 'lucide-react';

import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { setAgentEnabled } from '@/services/backgroundAgents';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

interface Overview {
  configured: boolean; agent_id: string; enabled: boolean; daily_limit: number; last_run_at: string | null; min_ready: number | null; started_today: number;
  kinds: Array<{ kind: string; products: number; no_size: number; no_photo: number; ready: number }>;
  to_check: Array<{ product_id: string; name: string; kind: string; photo_url: string | null; reason: string | null }>;
}

const kindLabel = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** The nightly job that turns product photos into 3D models: its switch, how far each kind is, and the photos a person must look at. */
export const ProductModelsPanel: React.FC = () => {
  const { toast } = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc('product_3d_overview');
    if (e) setError(e.message); else { setError(null); setData(d as unknown as Overview); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (key: string, work: () => Promise<void>, failed: string) => {
    setBusy(key);
    try { await work(); await load(); } catch (e) { toast({ title: failed, description: getErrorMessage(e), variant: 'destructive' }); } finally { setBusy(null); }
  };
  const acceptPhoto = (id: string) => run(id, async () => {
    const { data: ok, error: e } = await supabase.rpc('product_3d_use_photo', { p_product_id: id });
    if (e || !ok) throw new Error(e?.message ?? 'The product is no longer waiting.');
    toast({ title: 'It is made in 3D on the next run' });
  }, 'Not saved');

  if (data && !data.configured) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>Your Products in 3D</CardTitle>
            <CardDescription>Every night the photos of new products are checked and turned into 3D models, up to {data?.daily_limit ?? 50} a day. No credits are used.</CardDescription>
          </div>
          {data && (
            <div className="flex items-center gap-2">
              <Switch id="product-3d-on" checked={data.enabled} disabled={!!busy} onCheckedChange={(on) => void run('switch', () => setAgentEnabled(data.agent_id, on), 'The switch was not saved')} />
              <Label htmlFor="product-3d-on">{data.enabled ? 'On' : 'Off'}</Label>
            </div>
          )}
        </div>
        {data && <p className="text-xs text-muted-foreground">{data.started_today} started today{data.last_run_at ? `, last run ${formatDate(data.last_run_at)}` : ''}.</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <p className="text-sm text-destructive">{error}</p>
          : !data ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
          : (
            <>
              {data.to_check.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Needs Your Eye ({data.to_check.length})</h3>
                  <p className="text-xs text-muted-foreground">Add a better photo to the product and it is tried again, or use the photo as it is.</p>
                  {data.to_check.map((r) => (
                    <div key={r.product_id} className="flex items-center gap-3 border-t border-hairline pt-2">
                      {r.photo_url ? <img src={r.photo_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-sm border border-hairline object-cover" /> : <span className="h-12 w-12 shrink-0 rounded-sm bg-surface-sunken" />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">{r.name}</p>
                        <p className="text-xs text-muted-foreground">{kindLabel(r.kind)} · {r.reason ?? 'No reason was given.'}</p>
                      </div>
                      <Button size="sm" variant="outline" className="shrink-0 gap-1.5" disabled={!!busy || !r.photo_url} onClick={() => void acceptPhoto(r.product_id)}>
                        {busy === r.product_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BoxIcon className="h-3.5 w-3.5" />}Use This Photo
                      </Button>
                    </div>
                  ))}
                </section>
              )}
              {data.kinds.length === 0 ? <HubEmptyState variant="empty" title="No furniture or fixtures yet" description="Tiles, paint and flooring need no 3D model. Add a sofa, sink or toilet with a photo and its size, and it is made here." /> : (
                <div className="table-scroll">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-hairline text-left">
                        <th className="px-3 py-2 font-semibold">Kind</th>
                        <th className="px-3 py-2 text-right font-semibold">Products</th>
                        <th className="px-3 py-2 text-right font-semibold">Ready in 3D</th>
                        <th className="px-3 py-2 text-right font-semibold">No Size</th>
                        <th className="px-3 py-2 text-right font-semibold">No Photo</th>
                        <th className="px-3 py-2 font-semibold">Free Models</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.kinds.map((k) => (
                        <tr key={k.kind} className="border-b border-hairline last:border-0">
                          <td className="px-3 py-2">{kindLabel(k.kind)}</td>
                          {[k.products, k.ready, k.no_size, k.no_photo].map((n, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{n}</td>)}
                          <td className="px-3 py-2">{data.min_ready && k.ready >= data.min_ready ? 'Hidden' : 'Still offered'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
      </CardContent>
    </Card>
  );
};
