import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hasCreds, serviceClient, anonClient, createUser, createWorkspace, addMember, teardown, runId, type TestUser } from './_harness';

const suite = hasCreds ? describe : describe.skip;
const VARIANT_KEYS = ['bucket', 'color', 'id', 'in_store', 'path', 'price', 'product_id', 'product_name', 'swatch_url'];

suite('showroom scenes · one workspace, one public page', () => {
  const rid = runId();
  let svc: SupabaseClient;
  let owner: TestUser, stranger: TestUser;
  let ws = '', other = '', scene = '', zone = '', product = '';

  const insert = async (table: string, row: Record<string, unknown>) => {
    const { data, error } = await svc.from(table).insert(row).select('id').single();
    if (error) throw new Error(`seed ${table}: ${error.message}`);
    return data.id as string;
  };
  const publicScene = async () => {
    const { data, error } = await anonClient().rpc('get_public_showroom_scene', { p_scene_id: scene });
    expect(error).toBeNull();
    return data as { zones: Array<{ variants: Array<Record<string, unknown>> }> } | null;
  };

  beforeAll(async () => {
    svc = serviceClient();
    owner = await createUser(svc, 'srown', rid);
    stranger = await createUser(svc, 'srstr', rid);
    ws = await createWorkspace(svc, 'sr', rid, owner.id);
    other = await createWorkspace(svc, 'sr2', rid, stranger.id);
    await addMember(svc, ws, owner.id, 'owner');
    await addMember(svc, other, stranger.id, 'owner');
    product = await insert('products', { workspace_id: ws, name: `Finish ${rid}`, cost: 12.34, markup_percent: 55 });
    scene = await insert('showroom_scenes', { workspace_id: ws, name: `Scene ${rid}`, storage_object_path: `test/${rid}.jpg` });
    zone = await insert('showroom_scene_zones', { scene_id: scene, workspace_id: ws, label: 'Wall', mask_object_path: `test/${rid}.png`, hotspot_x: 50, hotspot_y: 50 });
    const row = { scene_id: scene, zone_id: zone, workspace_id: ws, product_id: product };
    await insert('showroom_scene_variants', { ...row, color: 'oak', cache_status: 'ok', render_bucket: 'generation-images', render_object_path: `test/${rid}-1.jpg` });
    await insert('showroom_scene_variants', { ...row, color: 'grey' });
  }, 150_000);

  afterAll(async () => {
    await teardown(svc, { wsIds: [ws, other], userIds: [owner?.id, stranger?.id] });
  });

  it('another company reads and changes none of it, while the owner reads all of it', async () => {
    for (const [table, id] of [['showroom_scenes', scene], ['showroom_scene_zones', zone]] as const) {
      expect((await owner.client.from(table).select('id').eq('id', id)).data).toHaveLength(1);
      expect((await stranger.client.from(table).select('id').eq('id', id)).data).toEqual([]);
    }
    expect((await owner.client.from('showroom_scene_variants').select('id').eq('scene_id', scene)).data).toHaveLength(2);
    expect((await stranger.client.from('showroom_scene_variants').select('id').eq('scene_id', scene)).data).toEqual([]);
    expect((await stranger.client.from('showroom_scenes').update({ status: 'published' }).eq('id', scene).select('id')).data ?? []).toEqual([]);
  });

  it('a draft is invisible; published, it shows only finished finishes and no cost fact', async () => {
    expect(await publicScene()).toBeNull();
    expect((await svc.from('showroom_scenes').update({ status: 'published' }).eq('id', scene)).error).toBeNull();
    const shown = await publicScene();
    expect(shown!.zones[0].variants).toHaveLength(1);
    expect(shown!.zones[0].variants[0].color).toBe('oak');
    expect(Object.keys(shown!.zones[0].variants[0]).sort()).toEqual(VARIANT_KEYS);
    expect(JSON.stringify(shown)).not.toMatch(/cost|markup|supplier|margin|12\.34/i);
  });

  it('one product takes several colours in an area, and each colour once', async () => {
    const { error } = await svc.from('showroom_scene_variants').insert({ scene_id: scene, zone_id: zone, workspace_id: ws, product_id: product, color: 'oak' });
    expect(error?.code).toBe('23505');
  });
});
