import { useEffect, useState } from 'react';

import type { PaintScope } from '@/components/features/scenestudio/SceneCanvas';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import { DEFAULT_SPLASH, surfaceKey, targetKey, type SurfaceTarget } from '@/lib/scene/sceneSurfaces';
import { sceneStudioService, type SceneProduct } from '@/services/sceneStudioService';

export function usePaint(sceneId: string, { data, surfaces, setSurfaces, remember, forget, fail, toast, keepProduct, load }: SceneDocument) {
  const [surfaceCats, setSurfaceCats] = useState<string[] | 'failed' | null>(null);
  useEffect(() => {
    let live = true;
    void sceneStudioService.slotCategories().then((c) => { if (live) setSurfaceCats(c.surface ?? []); }).catch(() => { if (live) setSurfaceCats('failed'); });
    return () => { live = false; };
  }, []);
  const [paintProduct, setPaintProduct] = useState<SceneProduct | null>(null);
  const [paintOption, setPaintOption] = useState<string | null>(null);
  const [makingTexture, setMakingTexture] = useState(false);
  const [paintScope, setPaintScope] = useState<PaintScope>('wall');
  const [erasing, setErasing] = useState(false);
  const [splashTopCm, setSplashTopCm] = useState(String(DEFAULT_SPLASH.toMm / 10));
  const pickProduct = (p: SceneProduct | null) => { setPaintProduct(p); setPaintOption(null); if (p) setErasing(false); };

  const makeTexture = async (p: SceneProduct, hex?: string | null) => {
    if (!data) return;
    setMakingTexture(true);
    try {
      const res = await sceneStudioService.makeTexture(data.scene.workspace_id, p.id, hex);
      const next = hex
        ? { ...p, colourTextures: { ...p.colourTextures, [hex]: { url: res.albedo_url, coversM: (res.covers_mm ?? 1000) / 1000 } } }
        : { ...p, albedoUrl: res.albedo_url };
      keepProduct(next);
      setPaintProduct((cur) => (cur?.id === p.id ? next : cur));
      toast({
        title: `${p.name} has a clean texture`,
        description: res.charged ? `${res.credits_used ?? 0} credits used. Every room that uses this product now shows it.` : 'It already had one. No credits used.',
      });
    } catch (e) { fail('The texture could not be made', e); } finally { setMakingTexture(false); }
  };

  const paint = async (target: SurfaceTarget) => {
    const key = targetKey(target);
    if (erasing) {
      const gone = surfaces.filter((s) => surfaceKey(s) === key || (target.surface === 'walls' && s.room_id === target.roomId && s.surface === 'wall'));
      if (!gone.length) return;
      remember();
      try {
        await sceneStudioService.clearSurfaces(gone.map((s) => s.id));
        setSurfaces((list) => list.filter((s) => !gone.includes(s)));
      } catch (e) { forget(); fail('The finish could not be removed', e); }
      return;
    }
    if (!paintProduct) return;
    remember();
    try {
      const saved = await sceneStudioService.setSurface(sceneId, target, {
        product_id: paintProduct.id, colour_hex: paintOption,
      });
      const replaced = surfaces.filter((s) => target.surface === 'walls' && s.room_id === target.roomId && s.surface === 'wall');
      if (replaced.length) await sceneStudioService.clearSurfaces(replaced.map((s) => s.id));
      keepProduct(paintProduct);
      setSurfaces((list) => [...list.filter((s) => surfaceKey(s) !== key && !replaced.includes(s)), saved]);
    } catch (e) { forget(); fail('The surface could not be painted', e); void load(); }
  };

  return {
    surfaceCats, paintProduct, pickProduct, paintOption, setPaintOption, makingTexture, makeTexture, paintScope, setPaintScope, erasing, setErasing, splashTopCm, setSplashTopCm, paint,
    splashBand: { fromMm: DEFAULT_SPLASH.fromMm, toMm: Math.max(DEFAULT_SPLASH.fromMm + 100, Math.min(3000, Number(splashTopCm || 0) * 10 || DEFAULT_SPLASH.toMm)) },
  };
}

export type Paint = ReturnType<typeof usePaint>;
