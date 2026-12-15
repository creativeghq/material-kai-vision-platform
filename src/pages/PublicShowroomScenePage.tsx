import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';

interface ShowroomVariant { id: string; product_id: string; product_name: string; bucket: string; path: string }
interface ShowroomZone { id: string; label: string; hotspot_x: number; hotspot_y: number; variants: ShowroomVariant[] }
interface ShowroomScene {
  id: string; name: string; category: string | null;
  base: { bucket: string; path: string };
  zones: ShowroomZone[];
}

type RpcCall = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

const publicUrl = (bucket: string, path: string) => supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;

/** /showroom/:sceneId: a published scene; each swatch shows its pre-rendered variant. */
export default function PublicShowroomScenePage() {
  const { sceneId } = useParams<{ sceneId: string }>();
  const [scene, setScene] = useState<ShowroomScene | null | undefined>(undefined);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [front, setFront] = useState<{ a: string; b: string; showA: boolean }>({ a: '', b: '', showA: true });

  useEffect(() => {
    if (!sceneId) return;
    (supabase.rpc as unknown as RpcCall)('get_public_showroom_scene', { p_scene_id: sceneId }).then(({ data, error }) => {
      const s = error ? null : (data as ShowroomScene | null);
      setScene(s);
      if (s) {
        const url = publicUrl(s.base.bucket, s.base.path);
        setFront({ a: url, b: url, showA: true });
        setZoneId(s.zones[0]?.id ?? null);
      }
    });
  }, [sceneId]);

  const zone = useMemo(() => scene?.zones.find((z) => z.id === zoneId) ?? null, [scene, zoneId]);

  const show = (url: string) =>
    setFront((f) => (f.showA ? { a: f.a, b: url, showA: false } : { a: url, b: f.b, showA: true }));

  const pick = (v: ShowroomVariant | null) => {
    if (!scene) return;
    setVariantId(v?.id ?? null);
    show(v ? publicUrl(v.bucket, v.path) : publicUrl(scene.base.bucket, scene.base.path));
  };

  if (scene === undefined) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  }
  if (scene === null) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">This scene is not available.</div>;
  }

  return (
    <div className="mx-auto grid min-h-screen max-w-6xl content-start items-start gap-6 p-4 lg:grid-cols-[1fr_320px] lg:p-8">
      <div className="relative overflow-hidden rounded-sm border border-hairline bg-card">
        <img src={front.a} alt={scene.name} className={cn('block w-full transition-opacity duration-500', front.showA ? 'opacity-100' : 'opacity-0')} />
        <img src={front.b} alt="" aria-hidden className={cn('absolute inset-0 w-full transition-opacity duration-500', front.showA ? 'opacity-0' : 'opacity-100')} />
        {scene.zones.map((z) => (
          <button
            key={z.id}
            type="button"
            aria-label={z.label}
            onClick={() => { setZoneId(z.id); pick(null); }}
            style={{ left: `${z.hotspot_x}%`, top: `${z.hotspot_y}%` }}
            className={cn('absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary shadow-overlay', z.id === zoneId && 'ring-2 ring-primary/40')}
          />
        ))}
      </div>

      <aside className="space-y-5">
        <div>
          <h1 className="font-sans text-xl font-semibold">{scene.name}</h1>
          {scene.category && <p className="text-sm text-muted-foreground">{scene.category}</p>}
        </div>
        {scene.zones.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {scene.zones.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => { setZoneId(z.id); pick(null); }}
                className={cn('rounded-sm border px-3 py-1 text-xs', z.id === zoneId ? 'border-primary bg-primary/10' : 'border-hairline')}
              >
                {z.label}
              </button>
            ))}
          </div>
        )}
        {zone && (
          <section>
            <h2 className="mb-2 font-sans text-sm font-semibold">{zone.label}</h2>
            {zone.variants.length === 0 ? (
              <p className="text-sm text-muted-foreground">No finishes have been rendered for this area yet.</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {zone.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => pick(v)}
                    className={cn('overflow-hidden rounded-sm border text-left', v.id === variantId ? 'border-primary' : 'border-hairline')}
                  >
                    <img src={publicUrl(v.bucket, v.path)} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                    <span className="block truncate px-1.5 py-1 text-[11px]">{v.product_name}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}
