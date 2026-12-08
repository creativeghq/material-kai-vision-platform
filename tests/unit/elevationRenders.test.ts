import { describe, it, expect } from 'vitest';

import type { KitchenLayout } from '@/lib/scene/kitchenComposition';
import { elevationRenderChecks, elevationShot, elevationSignature, kitchenElevations } from '@/lib/scene/kitchenDrawings';
import { latestElevationRenders } from '@/components/features/scenestudio/ElevationRenders';

const layout: KitchenLayout = { modules: [{ type: 'drawers', width_mm: 600 }, { type: 'sink_base', width_mm: 600 }, { type: 'door2', width_mm: 800 }] };
const base = { id: 'b', label: 'Sink Wall', kind: 'kitchen_base', x_mm: 1000, y_mm: 300, rotation_deg: 0, width_mm: 2000, depth_mm: 600, height_mm: 900, elevation_mm: 0, kitchen_layout: layout };
const turned = { ...base, id: 't', label: 'Side Wall', x_mm: 300, y_mm: 1500, rotation_deg: 90, width_mm: 1800 };

const rules = (checks: ReturnType<typeof elevationRenderChecks>) => Object.fromEntries(checks.map((c) => [c.rule, c.ok]));

describe('rendered elevations: a square-on picture per kitchen wall', () => {
  it('stands the camera in front of the run, looking at the wall behind it', () => {
    const [e] = kitchenElevations([base]);
    expect(e.view?.origin).toEqual([0, 0]);
    const shot = elevationShot(e, 2)!;
    expect(shot.target).toEqual([1000, 0]);
    expect(shot.position[0]).toBe(1000);
    expect(shot.position[1]).toBeGreaterThan(1000);
    expect(shot.near_mm).toBeLessThan(shot.position[1] - 600);
    expect(shot.far_mm).toBeGreaterThan(shot.position[1]);
  });

  it('turns with the run', () => {
    const [e] = kitchenElevations([turned]);
    const shot = elevationShot(e, 1.5)!;
    expect(shot.position[0]).toBeLessThan(shot.target[0] - 1000);
    expect(Math.round(shot.position[1])).toBe(Math.round(shot.target[1]));
  });

  it('frames the whole wall at the canvas aspect, so the picture lines up with the drawing', () => {
    const [e] = kitchenElevations([base]);
    for (const aspect of [0.8, 1.5, 3]) {
      const shot = elevationShot(e, aspect)!;
      expect(shot.half_w_mm / shot.half_h_mm).toBeCloseTo(aspect, 5);
      expect(shot.along[0]).toBeLessThanOrEqual(0);
      expect(shot.along[1]).toBeGreaterThanOrEqual(e.width_mm);
      expect(shot.rise[0]).toBeLessThanOrEqual(0);
      expect(shot.rise[1]).toBeGreaterThanOrEqual(e.height_mm);
    }
  });

  it('a render goes stale when the units on its wall change, and only then', () => {
    const [e] = kitchenElevations([base]);
    const sig = elevationSignature(e);
    expect(elevationSignature(kitchenElevations([{ ...base }])[0])).toBe(sig);
    const changed = kitchenElevations([{ ...base, kitchen_layout: { modules: [{ type: 'drawers', width_mm: 800 }, { type: 'sink_base', width_mm: 600 }, { type: 'door2', width_mm: 600 }] } }])[0];
    expect(elevationSignature(changed)).not.toBe(sig);

    expect(rules(elevationRenderChecks(e, { image_url: 'x', sig, ortho: true }))).toEqual({ 'Rendered Square to This Wall': true, 'Render Shows the Current Layout': true });
    expect(rules(elevationRenderChecks(changed, { image_url: 'x', sig, ortho: true }))['Render Shows the Current Layout']).toBe(false);
    expect(Object.values(rules(elevationRenderChecks(e, null)))).toEqual([false, false]);
  });

  it('a sheet takes the newest render of each wall', () => {
    const latest = latestElevationRenders([
      { image_url: 'old', created_at: '2026-12-01T10:00:00Z', camera: { elevation_key: 'k', elevation_sig: 'a', ortho: {} } },
      { image_url: 'new', created_at: '2026-12-02T10:00:00Z', camera: { elevation_key: 'k', elevation_sig: 'b', ortho: {} } },
      { image_url: 'room', created_at: '2026-12-03T10:00:00Z', camera: { position: [0, 1, 0] } },
    ]);
    expect([...latest.keys()]).toEqual(['k']);
    expect(latest.get('k')).toMatchObject({ image_url: 'new', sig: 'b', ortho: true });
  });
});
