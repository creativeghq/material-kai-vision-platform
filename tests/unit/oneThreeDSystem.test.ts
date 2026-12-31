/** Room Planner was folded into the 3D room (#656): one 3D system, and what it did lives on there. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import { blankComments } from '../helpers/stripComments';
import { boxRoom } from '../../src/lib/scene/sceneGeometry';

const ROOT = process.cwd();
const read = (p: string) => blankComments(readFileSync(join(ROOT, p), 'utf8'));

describe('there is one 3D room, not two', () => {
  it('the Room Planner code is gone and its URL redirects to the 3D rooms', () => {
    for (const p of ['src/components/features/roomplanner', 'src/services/roomPlannerService.ts', 'src/pages/RoomPlannerPage.tsx']) {
      expect(existsSync(join(ROOT, p)), p).toBe(false);
    }
    expect(read('src/App.tsx')).toMatch(/path="\/room-planner" element=\{<Navigate to="\/agent-hub\?capability=interior&quickstart=generation:My%203D%20Rooms"/);
  });

  it('the public embed draws the merchant products in the 3D canvas, with their own models', () => {
    const page = read('src/pages/EmbedPlannerPage.tsx');
    expect(page).toContain("import('@/components/features/scenestudio/SceneCanvas')");
    expect(page).toMatch(/model_url/);
    expect(page).toMatch(/assumed 60 × 60 cm/);
    const api = read('supabase/functions/products-3d-api/index.ts');
    expect(api.slice(api.indexOf("if (action === 'list')"), api.indexOf("if (action === 'product')"))).toContain('model_url:');
  });
});

describe('what Room Planner did, the 3D room does', () => {
  it('a placed product draws its own 3D model and takes its measured size, in the editor and in the shared walkthrough', () => {
    expect(read('src/services/sceneStudioService.ts')).toContain("rpc('product_scene_fit'");
    expect(read('src/components/features/scenestudio/editor/useObjectModels.ts')).toMatch(/products\[o\.product_id\]\?\.modelUrl/);
    expect(read('supabase/functions/_shared/scene-walkthrough.ts')).toMatch(/productModel\.get\(o\.product_id\)/);
  });

  it('quantities and prices for the quote come from SQL, never from the client', () => {
    const svc = read('src/services/sceneStudioService.ts');
    expect(svc).toContain("rpc('scene_material_quantities'");
    expect(svc).toContain("rpc('add_scene_to_quote'");
    const panel = read('src/components/features/scenestudio/SceneQuote.tsx');
    expect(panel).not.toMatch(/area_m2\s*\*|waste_pct\s*\/\s*100|\*\s*\(1 \+/);
  });

  it('the agent can measure, quote and place, all on manage_scenes', () => {
    const tool = read('supabase/functions/_shared/tools/scene-studio-tools.ts');
    for (const a of ["'materials'", "'add_to_quote'", "'place_product'"]) expect(tool).toContain(a);
    expect(read('supabase/functions/_shared/tools/graph-tools.ts')).not.toContain('room-planner');
  });

  it('a product with no model is offered Make 3D at its real price, and nothing is generated unasked', () => {
    const tool = read('supabase/functions/_shared/tools/scene-studio-tools.ts');
    const place = tool.slice(tool.indexOf("if (action === 'place_product')"), tool.indexOf("if (action === 'price_line')"));
    expect(place).toContain('make3dCredits(sb)');
    expect(place).toMatch(/Only if the person says yes, run open with object/);
    expect(place).not.toMatch(/functions\.invoke\(|object-3d/);
    expect(tool).not.toMatch(/Make 3D \(10 credits\)/);
    expect(tool).toMatch(/from\('ai_model_pricing'\)\.select\('credits'\)\.eq\('model_key', 'object-3d'\)/);
  });

  it('a redesign request never opens a 3D room or records a walkthrough unasked', () => {
    const tool = read('supabase/functions/_shared/tools/scene-studio-tools.ts');
    const rule = tool.indexOf('ONLY ON REQUEST: create from a photo or render only when the person asks');
    expect(rule).toBeGreaterThan(-1);
    expect(rule).toBeLessThan(tool.indexOf("'create: reads image_url"));
    expect(tool).toContain('walkthrough_video: only when the person asks for a video');
  });

  it('an unmeasured product is placed at an assumed size, and the assumption is said', () => {
    const tool = read('supabase/functions/_shared/tools/scene-studio-tools.ts');
    expect(tool).toMatch(/size_source: known \? 'manual' : 'estimated'/);
    expect(tool).toContain('ASSUMED 60 × 60 cm');
  });
});

describe('the embed room', () => {
  it('is a closed box of four walls at the stated size', () => {
    const { rooms, walls } = boxRoom(5, 4, 2.7);
    expect(rooms[0].outline).toEqual([[0, 0], [5000, 0], [5000, 4000], [0, 4000]]);
    expect(rooms[0].height_mm).toBe(2700);
    expect(walls).toHaveLength(4);
    walls.forEach((w, i) => {
      const next = walls[(i + 1) % 4];
      expect([w.x2_mm, w.y2_mm]).toEqual([next.x1_mm, next.y1_mm]);
    });
  });
});
