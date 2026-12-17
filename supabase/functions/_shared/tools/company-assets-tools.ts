/**
 * Company Assets Tools — agent-chat surface for the shared Company Assets register (the same
 * data the Finance + HR "Assets" panels use). One tool, action enum: list / add / assign / return.
 */

import { findOrCreateParty } from '../crm-party.ts';

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
function svc() { return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY); }
import { callerDbClient } from '../caller-client.ts';

// One source (#391) — the generated mirror. These were hand-written twins of the unions
// in `assetsService`, and they feed the z.enums below.
import {
  ASSET_CATEGORIES as CATEGORIES,
  ACQUISITION_TYPES as ACQ_TYPES,
} from '../assetVocabulary.generated.ts';
import { moduleGate, roleGate } from './module-gate.ts';
import { stageApproval } from './approval-gate.ts';
import { userHasWorkspaceCapability } from '../auth.ts';
import { postgrestSafeIlikeTerm } from '../order-intake/match.ts';

const WRITE_CAPABILITIES = ['workspace.manage', 'finance.manage', 'finance.operate', 'hr.manage'] as const;

function mayWriteAssets(userId: string, workspaceId: string): Promise<boolean> {
  return userHasWorkspaceCapability(svc(), userId, workspaceId, WRITE_CAPABILITIES);
}

type Resolved<T> = { one: T } | { none: true } | { many: Array<{ id: string; name: string | null }> };

function contactName(c: any): string | null {
  if (!c) return null;
  return c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.billing_name || null;
}

/** Find one company asset in this workspace by id or name; more than one fuzzy match is returned for the user to choose. */
async function resolveAsset(workspaceId: string, ref: { id?: string; name?: string }): Promise<Resolved<{ id: string; name: string; category: string }>> {
  const sb = svc();
  const cols = 'id, name, category';
  if (ref.id) {
    const { data, error } = await sb.from('company_assets').select(cols).eq('workspace_id', workspaceId).eq('id', ref.id).maybeSingle();
    if (error) throw error;
    return data ? { one: data } : { none: true };
  }
  const term = postgrestSafeIlikeTerm(ref.name ?? '');
  if (!term) return { none: true };
  const { data, error } = await sb.from('company_assets').select(cols)
    .eq('workspace_id', workspaceId).ilike('name', `%${term}%`).limit(10);
  if (error) throw error;
  const rows = (data ?? []) as Array<{ id: string; name: string; category: string }>;
  const exact = rows.filter((r) => r.name.trim().toLowerCase() === (ref.name ?? '').trim().toLowerCase());
  if (exact.length === 1) return { one: exact[0] };
  if (rows.length === 1) return { one: rows[0] };
  return rows.length ? { many: rows.map((r) => ({ id: r.id, name: `${r.name} (${r.category})` })) } : { none: true };
}

/**
 * Resolve a person (by name) to an assignee. If the contact is linked to an hr_employee we assign
 * as employee; otherwise as a plain contact. Workspace-scoped find only — never creates.
 */
async function resolveAssignee(workspaceId: string, ref: { id?: string; name?: string }): Promise<Resolved<{ employeeId: string | null; contactId: string | null; displayName: string; contactRowId: string }>> {
  const sb = svc();
  const cols = 'id, name, first_name, last_name, billing_name';
  let contact: any = null;
  if (ref.id) {
    const { data, error } = await sb.from('crm_contacts').select(cols).eq('workspace_id', workspaceId).eq('id', ref.id).maybeSingle();
    if (error) throw error;
    contact = data;
  } else {
    const term = postgrestSafeIlikeTerm(ref.name ?? '');
    if (!term) return { none: true };
    const { data, error } = await sb.from('crm_contacts').select(cols)
      .eq('workspace_id', workspaceId).ilike('name', `%${term}%`).limit(10);
    if (error) throw error;
    const rows = (data ?? []) as any[];
    const exact = rows.filter((r) => String(r.name ?? '').trim().toLowerCase() === (ref.name ?? '').trim().toLowerCase());
    if (exact.length === 1) contact = exact[0];
    else if (rows.length === 1) contact = rows[0];
    else if (rows.length > 1) return { many: rows.map((r) => ({ id: r.id, name: contactName(r) })) };
  }
  if (!contact?.id) return { none: true };
  const { data: emp, error: empErr } = await sb.from('hr_employees')
    .select('id').eq('workspace_id', workspaceId).eq('crm_contact_id', contact.id).limit(1).maybeSingle();
  if (empErr) throw empErr;
  return { one: {
    contactRowId: contact.id,
    employeeId: emp?.id ?? null,
    contactId: emp?.id ? null : contact.id,
    displayName: contactName(contact) || 'the person',
  } };
}

/** Find (or create) a supplier/lessor company by name. */
async function resolveSupplier(workspaceId: string, name: string): Promise<{ id: string; name: string }> {
  const party = await findOrCreateParty(svc(), 'crm_companies', workspaceId, { name },
    { name: name.trim(), is_supplier: true, is_customer: false });
  if (party.status === 'unavailable' || party.status === 'failed') throw new Error(party.message);
  return { id: party.id, name: party.name };
}

export const createManageCompanyAssetsTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void, jwt?: string) =>
  tool(async (args: {
    action: 'list' | 'add' | 'assign' | 'return';
    category?: typeof CATEGORIES[number];
    name?: string; identifier?: string; acquisition_type?: typeof ACQ_TYPES[number];
    cost?: number; currency?: string; supplier?: string; notes?: string;
    asset_name?: string; assignee_name?: string; asset_id?: string; assignee_contact_id?: string; confirm?: boolean;
  }) => {
    try {
      let denied = await moduleGate(workspaceId, 'sales-finance');
      if (denied) denied = (await moduleGate(workspaceId, 'hr')) ? denied : null;
      if (denied) return denied;
      const sb = svc();

      if (args.action === 'list') {
        let q = sb.from('company_assets')
          .select('id, name, category, identifier, status, acquisition_type, acquisition_cost, currency, assignments:asset_assignments(returned_at, employee:hr_employees(contact:crm_contacts!hr_employees_crm_contact_id_fkey(name, first_name, last_name)), contact:crm_contacts(name, first_name, last_name))')
          .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(50);
        if (args.category) q = q.eq('category', args.category);
        const { data, error } = await q;
        if (error) throw error;
        const book = new Map<string, any>();
        let bookNote: string | null = null;
        if (jwt && data?.length) {
          const db = callerDbClient(jwt, userId, workspaceId);
          const denied = await roleGate(db, workspaceId, 'is_workspace_finance_viewer');
          if (denied) bookNote = 'Book values are finance data and are not shown to your role.';
          else {
            const { data: values, error: bvErr } = await db.rpc('get_asset_book_values', { p_asset_ids: data.map((a: any) => a.id) });
            if (bvErr) bookNote = `Book values could not be read: ${bvErr.message}`;
            for (const v of (values ?? []) as any[]) book.set(v.asset_id, v);
          }
        } else if (!jwt) bookNote = 'Book values need a signed-in session.';
        const rows = (data || []).map((a: any) => {
          const active = (a.assignments || []).find((x: any) => !x.returned_at);
          const holder = active ? (contactName(active.employee?.contact) || contactName(active.contact)) : null;
          const bv = book.get(a.id);
          return {
            id: a.id, name: a.name, category: a.category, identifier: a.identifier, status: a.status, acquisition_type: a.acquisition_type, cost: a.acquisition_cost, currency: a.currency, held_by: holder,
            book_value: bv?.book_value ?? null, accumulated_depreciation: bv?.accumulated ?? null, fully_depreciated: bv?.fully_depreciated ?? null,
          };
        });
        onChunk?.({ type: 'company_assets_list', data: { count: rows.length, assets: rows, book_value_note: bookNote } });
        return JSON.stringify({ success: true, assets: rows, book_value_note: bookNote ?? undefined });
      }

      if (!(await mayWriteAssets(userId, workspaceId))) {
        return JSON.stringify({ success: false, error: 'Changing the assets register needs a finance, HR-manager or workspace-admin role in this workspace.' });
      }
      if (!jwt) return JSON.stringify({ success: false, error: 'Asset changes are made as you, and this session carries no sign-in.' });
      const db = callerDbClient(jwt, userId, workspaceId);

      if (args.action === 'add') {
        if (!args.name?.trim()) return JSON.stringify({ success: false, error: 'An asset name is required.' });
        if (args.confirm !== true) {
          const { confirm: _c, ...input } = args;
          return stageApproval(onChunk, {
            tool: 'manage_company_assets', toolkit_id: 'company-assets', danger: false, input,
            title: `Add "${args.name.trim()}" to the assets register?`,
            summary: [args.category || 'other', args.identifier, args.cost != null ? `${args.cost} ${args.currency || 'EUR'}` : null, args.supplier ? `from ${args.supplier}` : null].filter(Boolean).join(' · '),
          });
        }
        const supplier = args.supplier?.trim() ? await resolveSupplier(workspaceId, args.supplier) : null;
        const ins = await db.from('company_assets').insert({
          workspace_id: workspaceId,
          category: args.category || 'other',
          name: args.name.trim(),
          identifier: args.identifier?.trim() || null,
          acquisition_type: args.acquisition_type || 'owned',
          acquisition_cost: args.cost ?? null,
          currency: args.currency || 'EUR',
          supplier_company_id: supplier?.id ?? null,
          notes: args.notes?.trim() || null,
          created_by: userId,
        }).select('id, name, category').single();
        if (ins.error) throw ins.error;
        onChunk?.({ type: 'company_asset_added', data: { id: ins.data.id, name: ins.data.name, category: ins.data.category, supplier: supplier?.name ?? null } });
        return JSON.stringify({ success: true, id: ins.data.id, message: `Added ${ins.data.name} (${ins.data.category}) to the company assets register.` });
      }

      // assign / return both need the target asset resolved by name
      const targetName = args.asset_name || args.name;
      if (!args.asset_id && !targetName?.trim()) return JSON.stringify({ success: false, error: 'Which asset? Give its name.' });
      const pickedAsset = await resolveAsset(workspaceId, { id: args.asset_id, name: targetName });
      if ('many' in pickedAsset) {
        return JSON.stringify({ success: false, needs_disambiguation: true, error: `More than one asset matches "${targetName}". Ask which one, then pass its asset_id.`, candidates: pickedAsset.many });
      }
      if ('none' in pickedAsset) return JSON.stringify({ success: false, error: `No asset matching "${targetName ?? args.asset_id}" in this workspace.` });
      const asset = pickedAsset.one;

      if (args.action === 'return') {
        if (args.confirm !== true) {
          return stageApproval(onChunk, {
            tool: 'manage_company_assets', toolkit_id: 'company-assets', danger: false,
            input: { action: 'return', asset_id: asset.id },
            title: `Mark "${asset.name}" as returned?`,
            summary: 'Releases it from whoever holds it now.',
          });
        }
        const { error } = await db.from('asset_assignments')
          .update({ returned_at: new Date().toISOString() })
          .eq('asset_id', asset.id).eq('workspace_id', workspaceId).is('returned_at', null);
        if (error) throw error;
        onChunk?.({ type: 'company_asset_returned', data: { id: asset.id, name: asset.name } });
        return JSON.stringify({ success: true, message: `Marked "${asset.name}" as returned (released from its current holder).` });
      }

      // action === 'assign'
      if (!args.assignee_contact_id && !args.assignee_name?.trim()) return JSON.stringify({ success: false, error: 'Assign to whom? Give a person name.' });
      const pickedWho = await resolveAssignee(workspaceId, { id: args.assignee_contact_id, name: args.assignee_name });
      if ('many' in pickedWho) {
        return JSON.stringify({ success: false, needs_disambiguation: true, error: `More than one person matches "${args.assignee_name}". Ask which one, then pass assignee_contact_id.`, candidates: pickedWho.many });
      }
      if ('none' in pickedWho) return JSON.stringify({ success: false, error: `No employee or contact matching "${args.assignee_name ?? args.assignee_contact_id}" in this workspace.` });
      const who = pickedWho.one;
      if (args.confirm !== true) {
        return stageApproval(onChunk, {
          tool: 'manage_company_assets', toolkit_id: 'company-assets', danger: false,
          input: { action: 'assign', asset_id: asset.id, assignee_contact_id: who.contactRowId },
          title: `Assign "${asset.name}" to ${who.displayName}?`,
          summary: 'Releases it from any current holder first.',
        });
      }
      // Release any current holder, then assign (one active holder — DB unique index enforces it too).
      // Checked so the failure is legible. The DB unique index does stop a genuine double-hold,
      // but only by rejecting the INSERT below — which surfaced as a confusing unique-violation
      // instead of "could not release the current holder" (#347 audit).
      const { error: releaseErr } = await db.from('asset_assignments')
        .update({ returned_at: new Date().toISOString() }).eq('asset_id', asset.id).eq('workspace_id', workspaceId).is('returned_at', null);
      if (releaseErr) {
        return JSON.stringify({ success: false, error: `could not release the current holder: ${releaseErr.message}` });
      }
      const ins = await db.from('asset_assignments').insert({
        workspace_id: workspaceId, asset_id: asset.id,
        assignee_employee_id: who.employeeId, assignee_contact_id: who.contactId, created_by: userId,
      }).select('id').single();
      if (ins.error) throw ins.error;
      onChunk?.({ type: 'company_asset_assigned', data: { id: asset.id, name: asset.name, assignee: who.displayName, kind: who.employeeId ? 'employee' : 'contact' } });
      return JSON.stringify({ success: true, message: `Assigned "${asset.name}" to ${who.displayName}.` });
    } catch (e: any) {
      return JSON.stringify({ success: false, error: e?.message || 'Company assets action failed' });
    }
  }, {
    name: 'manage_company_assets',
    description: 'Manage the company assets register (vehicles, phones, payment cards, laptops, equipment) shared across Finance and HR. Actions: "list" (optionally filtered by category; each asset carries its written-down book value, accumulated depreciation and whether it is fully depreciated — derived by the platform, quote it rather than the purchase price), "add" a new asset, "assign" an asset to a person by name (employee or contact — releases any current holder), "return" an asset (release its holder). Use for e.g. "add a company phone iPhone 15 for sales", "assign the Ford Transit to Maria", "who holds what / list company vehicles", "mark the laptop returned".',
    schema: z.object({
      action: z.enum(['list', 'add', 'assign', 'return']).describe('What to do'),
      category: z.enum(CATEGORIES).optional().describe('Asset category (filter for list; type for add)'),
      name: z.string().optional().describe('Asset name (for add; also accepted to identify the asset in assign/return)'),
      identifier: z.string().optional().describe('Plate / IMEI / card last-4 / serial (add)'),
      acquisition_type: z.enum(ACQ_TYPES).optional().describe('owned (default), leased, or financed (add)'),
      cost: z.number().optional().describe('Acquisition cost (add)'),
      currency: z.string().optional().describe('ISO currency, default EUR (add)'),
      supplier: z.string().optional().describe('Supplier / lessor company name, created if new (add)'),
      notes: z.string().optional().describe('Free-text notes (add)'),
      asset_name: z.string().optional().describe('Name of the asset to assign/return (fuzzy match within the workspace)'),
      assignee_name: z.string().optional().describe('Person to assign to — an employee or CRM contact name (assign)'),
      asset_id: z.string().uuid().optional().describe('The asset id, when a name matched several (assign/return)'),
      assignee_contact_id: z.string().uuid().optional().describe('The person\'s contact id, when a name matched several (assign)'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });
