import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loader2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';
import { formatMoney } from '@/utils/decimal';
import { paintedMask } from '@/lib/scene/sceneCompositing';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { finishName } from '@/modules/showroom-scenes/finishes';
import { NoneYet } from '@/components/core/hub/NoneYet';

interface ShowroomPrice { amount: number; currency: string | null; unit: string | null }
interface ShowroomVariant { id: string; product_id: string; product_name: string; color: string | null; swatch_url: string | null; in_store: boolean; bucket: string; path: string; price: ShowroomPrice | null }
interface ShowroomZone {
  id: string; label: string; hotspot_x: number; hotspot_y: number;
  mask: { bucket: string; path: string };
  variants: ShowroomVariant[];
}
interface ShowroomScene {
  id: string; name: string; category: string | null;
  base: { bucket: string; path: string };
  store_slug: string | null;
  zones: ShowroomZone[];
}

type RpcCall = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

const publicUrl = (bucket: string, path: string) => supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;

const imageCache = new Map<string, Promise<HTMLImageElement>>();
const loadImage = (url: string) => {
  let hit = imageCache.get(url);
  if (!hit) {
    hit = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image failed'));
      img.src = url;
    });
    imageCache.set(url, hit);
  }
  return hit;
};

const nameOf = (v: ShowroomVariant) => finishName(v.product_name, v.color);

const UNIT_LABEL: Record<string, string> = { m2: 'm²', m: 'm', pcs: 'piece', piece: 'piece' };

const formatPrice = (p: ShowroomPrice | null) => {
  if (!p) return 'Price on request';
  const amount = formatMoney(p.amount, p.currency || 'EUR');
  return p.unit ? `${amount} / ${UNIT_LABEL[p.unit] ?? p.unit}` : amount;
};

/** Layers each picked render over the base photo through its zone mask (painted = show the render). */
async function compose(scene: ShowroomScene, picks: { zone: ShowroomZone; variant: ShowroomVariant }[]) {
  const base = await loadImage(publicUrl(scene.base.bucket, scene.base.path));
  const w = base.naturalWidth;
  const h = base.naturalHeight;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.drawImage(base, 0, 0, w, h);
  for (const { zone, variant } of picks) {
    const [render, mask] = await Promise.all([
      loadImage(publicUrl(variant.bucket, variant.path)),
      loadImage(publicUrl(zone.mask.bucket, zone.mask.path)),
    ]);
    const layer = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const lctx = layer.getContext('2d');
    if (!lctx) throw new Error('no canvas');
    lctx.drawImage(render, 0, 0, w, h);
    lctx.globalCompositeOperation = 'destination-in';
    lctx.filter = 'blur(4px)';
    lctx.drawImage(paintedMask(mask).canvas, 0, 0, w, h);
    ctx.drawImage(layer, 0, 0);
  }
  return out.toDataURL('image/jpeg', 0.92);
}

/** /showroom/:sceneId: a published scene; each swatch shows its pre-rendered variant, one pick per area. */
export default function PublicShowroomScenePage() {
  const { sceneId } = useParams<{ sceneId: string }>();
  const [scene, setScene] = useState<ShowroomScene | null | undefined>(undefined);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [front, setFront] = useState<{ a: string; b: string; showA: boolean }>({ a: '', b: '', showA: true });
  const [enquiring, setEnquiring] = useState(false);
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const seq = useRef(0);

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

  const chosen = useMemo(() => {
    if (!scene) return [];
    return scene.zones.flatMap((z) => {
      const variant = z.variants.find((v) => v.id === picks[z.id]);
      return variant ? [{ zone: z, variant }] : [];
    });
  }, [scene, picks]);

  const show = useCallback((url: string) => {
    setFront((f) => (f.showA ? { a: f.a, b: url, showA: false } : { a: url, b: f.b, showA: true }));
  }, []);

  useEffect(() => {
    if (!scene) return;
    const mine = ++seq.current;
    if (chosen.length === 0) { show(publicUrl(scene.base.bucket, scene.base.path)); return; }
    const last = chosen[chosen.length - 1].variant;
    compose(scene, chosen)
      .catch(() => publicUrl(last.bucket, last.path))
      .then((url) => { if (mine === seq.current) show(url); });
  }, [scene, chosen, show]);

  const pick = (z: ShowroomZone, v: ShowroomVariant) =>
    setPicks((p) => {
      const next = { ...p };
      if (next[z.id] === v.id) delete next[z.id]; else next[z.id] = v.id;
      return next;
    });

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!scene) return;
    const f = new FormData(e.currentTarget);
    if (f.get('website')) { setSent(true); return; }
    const lines = chosen.map((c) => `${c.zone.label}: ${nameOf(c.variant)}`).join('\n');
    const note = String(f.get('message') ?? '').trim();
    setSending(true);
    setFormError(null);
    const { error } = await (supabase.rpc as unknown as RpcCall)('submit_showroom_enquiry', {
      p_scene_id: scene.id,
      p_product_id: chosen[0]?.variant.product_id ?? null,
      p_name: String(f.get('name') ?? ''),
      p_email: String(f.get('email') ?? ''),
      p_phone: String(f.get('phone') ?? ''),
      p_message: [lines, note].filter(Boolean).join('\n\n'),
    });
    setSending(false);
    if (error) setFormError('We could not send your enquiry. Please check your details and try again.');
    else setSent(true);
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
            onClick={() => setZoneId(z.id)}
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
                onClick={() => setZoneId(z.id)}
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
              <p className="text-sm text-muted-foreground"><NoneYet>No finishes have been rendered for this area yet.</NoneYet></p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {zone.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={v.id === picks[zone.id]}
                    onClick={() => pick(zone, v)}
                    className={cn('overflow-hidden rounded-sm border text-left', v.id === picks[zone.id] ? 'border-primary' : 'border-hairline')}
                  >
                    <img src={v.swatch_url ?? publicUrl(v.bucket, v.path)} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                    <span className="block truncate px-1.5 pt-1 text-xs" title={nameOf(v)}>{nameOf(v)}</span>
                    <span className="block truncate px-1.5 pb-1 text-xs text-muted-foreground tabular-nums">{formatPrice(v.price)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {chosen.length > 0 && (
          <section className="space-y-2 border-t border-hairline pt-4">
            <h2 className="font-sans text-sm font-semibold">Your Selection</h2>
            <ul className="space-y-1 text-sm">
              {chosen.map((c) => (
                <li key={c.zone.id} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">
                    {c.zone.label}: {scene.store_slug && c.variant.in_store
                      ? <Link className="underline underline-offset-2" to={`/store/${scene.store_slug}?product=${c.variant.product_id}`}>{nameOf(c.variant)}</Link>
                      : nameOf(c.variant)}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{formatPrice(c.variant.price)}</span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => { setEnquiring(true); setSent(false); }}>Enquire</Button>
              <Button size="sm" variant="outline" onClick={() => setPicks({})}>Reset</Button>
            </div>
          </section>
        )}

        {enquiring && (
          <section className="border-t border-hairline pt-4">
            {sent ? (
              <p className="text-sm">Thank you. We have your enquiry and will be in touch.</p>
            ) : (
              <form onSubmit={submit} className="space-y-3">
                <h2 className="font-sans text-sm font-semibold">Send an Enquiry</h2>
                <div className="space-y-1"><Label htmlFor="sr-name">Name</Label><Input id="sr-name" name="name" required maxLength={120} /></div>
                <div className="space-y-1"><Label htmlFor="sr-email">Email</Label><Input id="sr-email" name="email" type="email" required maxLength={254} /></div>
                <div className="space-y-1"><Label htmlFor="sr-phone">Phone (optional)</Label><Input id="sr-phone" name="phone" maxLength={40} /></div>
                <div className="space-y-1"><Label htmlFor="sr-message">Message (optional)</Label><Textarea id="sr-message" name="message" rows={3} maxLength={1500} /></div>
                <input name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
                {formError && <p className="text-xs text-destructive">{formError}</p>}
                <div className="flex gap-2">
                  <Button type="submit" size="sm" disabled={sending}>{sending ? 'Sending…' : 'Send Enquiry'}</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setEnquiring(false)}><X />Cancel</Button>
                </div>
              </form>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}
