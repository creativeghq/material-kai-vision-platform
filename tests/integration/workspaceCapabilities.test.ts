import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  hasCreds, serviceClient, createUser, createWorkspace, addMember, teardown, runId, type TestUser,
} from './_harness';
import { WORKSPACE_ROLE_CAPABILITIES } from '../../src/auth/roleCapabilities';

const suite = hasCreds ? describe : describe.skip;

suite('workspace capabilities · TS table vs. the live database', () => {
  const rid = runId();
  let svc: SupabaseClient;
  let owner: TestUser, warehouse: TestUser, client: TestUser;
  let ws = '';

  beforeAll(async () => {
    svc = serviceClient();
    owner = await createUser(svc, 'capown', rid);
    warehouse = await createUser(svc, 'capwh', rid);
    client = await createUser(svc, 'capcli', rid);
    ws = await createWorkspace(svc, 'caps', rid, owner.id);
    await addMember(svc, ws, owner.id, 'owner');
    await addMember(svc, ws, warehouse.id, 'warehouse');
    await addMember(svc, ws, client.id, 'client');
  }, 150_000);

  afterAll(async () => {
    await teardown(svc, { wsIds: [ws], userIds: [owner?.id, warehouse?.id, client?.id] });
  });

  it('workspace_role_capability_matrix() is exactly src/auth/roleCapabilities.ts — the sync-capability-matrix deploy job keeps them equal', async () => {
    const { data, error } = await svc.rpc('workspace_role_capability_matrix');
    expect(error).toBeNull();
    const live = new Set((data as Array<{ role: string; capability: string }>).map((r) => `${r.role}:${r.capability}`));
    const ts = new Set(Object.entries(WORKSPACE_ROLE_CAPABILITIES).flatMap(([r, caps]) => caps.map((c) => `${r}:${c}`)));
    expect([...ts].filter((k) => !live.has(k)), 'in TS, missing from SQL').toEqual([]);
    expect([...live].filter((k) => !ts.has(k)), 'in SQL, missing from TS').toEqual([]);
  });

  it('has_workspace_capability answers by the caller\'s role in that workspace', async () => {
    const ask = async (u: TestUser, cap: string) => {
      const { data, error } = await u.client.rpc('has_workspace_capability', { p_workspace_id: ws, p_capability: cap });
      expect(error).toBeNull();
      return data as boolean;
    };
    expect(await ask(owner, 'finance.manage')).toBe(true);
    expect(await ask(warehouse, 'warehouse.manage')).toBe(true);
    expect(await ask(warehouse, 'finance.manage')).toBe(false);
    expect(await ask(client, 'crm.view')).toBe(false);
  });

  it('row policies follow the role: staff read the business, a client reads none of it', async () => {
    const seeded = await svc.from('crm_companies').insert({ name: `Cap-${rid}`, workspace_id: ws, created_by: owner.id }).select('id').single();
    expect(seeded.error).toBeNull();
    const id = seeded.data!.id as string;
    const sees = async (u: TestUser) => ((await u.client.from('crm_companies').select('id').eq('id', id)).data ?? []).length;
    expect(await sees(owner)).toBe(1);
    expect(await sees(warehouse), 'workspace.read — a warehouse login still reads the parties it ships to').toBe(1);
    expect(await sees(client), 'a client is an outsider: membership alone must not open the CRM').toBe(0);

    const bank = await svc.from('crm_bank_accounts').insert({ workspace_id: ws, company_id: id, bank_name: `Bank-${rid}`, iban: 'GB82WEST12345698765432' }).select('id').single();
    expect(bank.error).toBeNull();
    const seesBank = async (u: TestUser) => ((await u.client.from('crm_bank_accounts').select('id').eq('id', bank.data!.id)).data ?? []).length;
    expect(await seesBank(owner)).toBe(1);
    expect(await seesBank(warehouse), 'a party IBAN needs crm.view or a finance role').toBe(0);

    const write = await warehouse.client.from('crm_companies').update({ name: `Renamed-${rid}` }).eq('id', id).select('id');
    expect(write.data ?? [], 'crm writes need crm.view or finance.operate').toEqual([]);
  });

  it('finance writes are finance.operate, and tenant RPCs refuse an outsider', async () => {
    const finance = async (u: TestUser) =>
      (await u.client.rpc('is_workspace_finance_manager', { p_workspace_id: ws })).data as boolean;
    expect(await finance(owner)).toBe(true);
    expect(await finance(warehouse)).toBe(false);
    const { error } = await client.client.rpc('assert_workspace_member', { p_workspace_id: ws });
    expect(error?.code, 'a client membership must not pass the tenant-RPC assert').toBe('42501');
  });

  it('a capability gate inside an RPC lets the edge function that already checked its caller through', async () => {
    const nobody = '00000000-0000-0000-0000-000000000000';
    const { data: quote, error: seedErr } = await svc.from('quotes')
      .insert({ workspace_id: ws, user_id: owner.id, status: 'draft' }).select('id').single();
    expect(seedErr).toBeNull();
    const asService = await svc.rpc('issue_invoice_from_quote', { p_quote_id: quote!.id });
    expect(asService.error?.message, 'past the gate, refused only because the quote is not accepted').toMatch(/not accepted/);
    const asWarehouse = await warehouse.client.rpc('issue_invoice_from_quote', { p_quote_id: quote!.id });
    expect(asWarehouse.error?.code).toBe('42501');
    const missing = await svc.rpc('ontology_propose_binding', {
      p_binding_id: nobody, p_target_id: null, p_target_key: 'x', p_confidence: 0, p_evidence: {},
    });
    expect(missing.error?.code).toBe('P0002');
    await svc.from('quotes').delete().eq('id', quote!.id);
  });

  it('an owner can save a product that names its maker, and a monitored product\'s alert settings', async () => {
    const product = await owner.client.from('products')
      .insert({ workspace_id: ws, name: `Maker-${rid}`, metadata: { factory_name: `Maker ${rid} Ltd` } }).select('id').single();
    expect(product.error).toBeNull();
    const tracked = await svc.from('tracked_queries')
      .insert({ workspace_id: ws, user_id: owner.id, product_id: product.data!.id, search_query: rid, is_active: false }).select('id').single();
    expect(tracked.error).toBeNull();
    const save = async (u: TestUser) =>
      (await u.client.from('tracked_queries').update({ alert_on_promo: true }).eq('id', tracked.data!.id).select('id')).data ?? [];
    expect(await save(owner)).toHaveLength(1);
    expect(await save(warehouse)).toHaveLength(0);
  });

  it('the agent credit minimum stays below what a new account is granted', async () => {
    const { data: setting } = await svc.from('system_settings').select('setting_value').eq('setting_key', 'agent_turn_preflight').single();
    const { data: grant } = await svc.from('credit_transactions').select('amount')
      .eq('user_id', owner.id).eq('transaction_type', 'bonus').contains('metadata', { reason: 'signup_welcome' }).single();
    expect(Number(grant!.amount)).toBeGreaterThan(Number((setting!.setting_value as { min_credits: number }).min_credits));
  });
});
