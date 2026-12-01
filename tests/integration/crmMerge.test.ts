import { describe, expect, it } from 'vitest';

import { anonClient, hasCreds, serviceClient } from './_harness';

const suite = hasCreds ? describe : describe.skip;
const id = '00000000-0000-0000-0000-000000000000';
const other = '00000000-0000-0000-0000-000000000001';

suite('CRM merge · closed to callers without a CRM seat', () => {
  it('anonymous callers cannot merge or list duplicates', async () => {
    const anon = anonClient();
    const merge = await anon.rpc('merge_crm_records' as never, { p_record_type: 'contact', p_survivor_id: id, p_merged_id: other } as never);
    expect(merge.error).not.toBeNull();
    const dupes = await anon.rpc('crm_duplicate_candidates' as never, { p_workspace_id: id, p_record_type: 'contact' } as never);
    expect(dupes.error).not.toBeNull();
    const log = await anon.from('crm_merges' as never).select('id').limit(1);
    expect(log.error ?? (log.data as unknown[]).length === 0).toBeTruthy();
  });

  it('a call with no signed-in user is refused', async () => {
    const svc = serviceClient();
    const noUser = await svc.rpc('merge_crm_records' as never, { p_record_type: 'company', p_survivor_id: id, p_merged_id: other } as never);
    expect(noUser.error?.message).toMatch(/Not signed in/);
  });
});
