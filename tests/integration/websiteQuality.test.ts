import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createUser, createWorkspace, addMember, hasCreds, runId, serviceClient, teardown, type TestUser } from './_harness';

const suite = hasCreds ? describe : describe.skip;
const NOBODY = '00000000-0000-4000-8000-000000000000';

suite('website quality · a workspace owner who is not the operator is refused everywhere (#722)', () => {
  const rid = runId();
  let svc: SupabaseClient;
  let owner: TestUser;
  let ws = '';

  beforeAll(async () => {
    svc = serviceClient();
    owner = await createUser(svc, 'wqown', rid);
    ws = await createWorkspace(svc, 'wq', rid, owner.id);
    await addMember(svc, ws, owner.id, 'owner');
  }, 150_000);
  afterAll(async () => { await teardown(svc, { wsIds: [ws], userIds: [owner?.id] }); });

  it.each([
    ['website_quality_overview', {}],
    ['website_quality_factory', { p_id: NOBODY }],
    ['website_quality_runs', {}],
    ['update_website_quality_factory', { p_id: NOBODY, p_patch: {} }],
    ['set_website_quality_company', { p_id: NOBODY, p_company: null }],
    ['website_quality_start', { p_run: NOBODY }],
    ['website_quality_ingest', { p_report: {} }],
    ['website_quality_updates', {}],
    ['website_quality_needs', {}],
    ['website_quality_answer', { p_id: NOBODY, p_answer: 'accept' }],
    ['website_quality_agents', {}],
    ['set_website_quality_agent', { p_type: 'website-facts', p_enabled: true, p_weekly_limit_usd: 1000 }],
    ['website_quality_store_update', { p: {} }],
    ['website_quality_digest', {}],
    ['website_quality_reported', { p_product_type: 'tiles', p_agent: 'arrivals' }],
  ])('%s', async (fn, args) => {
    const { error } = await owner.client.rpc(fn, args);
    expect(error?.code).toBe('42501');
  });

  it.each(['website_quality_factories', 'website_quality_scores', 'website_quality_cases', 'website_quality_findings', 'website_quality_updates', 'website_quality_needs'])('table %s', async (table) => {
    const { error } = await owner.client.from(table).select('*').limit(1);
    expect(error?.code).toBe('42501');
  });
});
