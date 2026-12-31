/** Actions that create or change a record. Each write is held to the flow's workspace. */
import { userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { isActiveWorkspaceMember } from '../lib/access.ts';
import { flowActorId } from '../lib/billing.ts';
import { actingWorkspaceId, given, isPlainObject, skip, type Fields, type FlowAction, type FlowScope } from '../lib/types.ts';

// deno-lint-ignore no-explicit-any
type Query = any;

/** The service role skips row security, so this filter is the boundary. An operator flow has no workspace of its own. */
const within = (query: Query, scope: FlowScope | undefined): Query =>
  scope?.workspaceId ? query.eq('workspace_id', scope.workspaceId) : query;

/** A plain date somebody supplied. "Today" is never derived here: the server's day is not the operator's. */
const plainDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// Identity, trust, tenancy and cost columns are never writable from a flow.
const CONTACT_UPDATABLE = [
  'name', 'email', 'phone', 'mobile', 'position', 'department', 'company', 'website', 'industry',
  'address', 'city', 'state', 'postal_code', 'country', 'country_code', 'lead_source', 'lead_status',
  'status', 'notes', 'profession', 'contact_group',
];
const PRODUCT_UPDATABLE = [
  'name', 'description', 'long_description', 'status', 'sku', 'external_sku', 'category',
  'barcode', 'measurement_unit_code', 'work_category',
];

const updateRecord = (kind: string, table: string, idKey: string, allowed: string[]): FlowAction => async ({ supabase, resolved, scope }) => {
  const id = given(resolved[idKey]);
  if (!id) return skip(`no_${idKey}`);
  const fields = isPlainObject(resolved.fields) ? resolved.fields : {};
  const patch = Object.fromEntries(allowed.filter((k) => k in fields).map((k) => [k, fields[k]]));
  if (!Object.keys(patch).length) return skip('no allowed fields to update');
  const { data, error } = await within(supabase.from(table).update(patch).eq('id', id), scope).select('id').maybeSingle();
  if (error) throw new Error(`update_${kind} failed: ${error.message}`);
  return data ? { updated: true, fields: Object.keys(patch) } : skip(`${kind}_not_found_in_workspace`);
};
export const updateContact = updateRecord('contact', 'crm_contacts', 'contact_id', CONTACT_UPDATABLE);
export const updateProduct = updateRecord('product', 'products', 'product_id', PRODUCT_UPDATABLE);

export const buildQuote: FlowAction = async (run) => {
  const { supabase, resolved } = run;
  const workspaceId = actingWorkspaceId(run);
  if (!workspaceId) throw new Error('Build quote failed: neither the automation nor its event names a workspace');
  const ownerId = given(resolved.user_id);
  if (ownerId && !(await userHasWorkspaceCapability(supabase, ownerId, workspaceId, 'quotes.use'))) {
    throw new Error('Build quote failed: the quote owner cannot use quotes in that workspace');
  }
  const { data, error } = await supabase.from('quotes').insert({
    user_id: ownerId || null, workspace_id: workspaceId, name: resolved.name || 'Auto-generated Quote', status: 'draft',
  }).select('id').single();
  if (error) throw new Error(`Build quote failed: ${error.message}`);
  return { quote_id: data.id, created: true };
};

export const approveQuote: FlowAction = async ({ supabase, resolved, scope }) => {
  const quoteId = given(resolved.quote_id);
  if (!quoteId) return skip('no_quote_id');
  const { data, error } = await within(
    supabase.from('quotes').update({ status: 'accepted', accepted_at: new Date().toISOString() }).eq('id', quoteId), scope,
  ).select('id').maybeSingle();
  if (error) throw new Error(`approve_quote failed: ${error.message}`);
  return data ? { approved: true, quote_id: quoteId } : skip('quote_not_found_in_workspace', { quote_id: quoteId });
};

export const createMoodboard: FlowAction = async ({ supabase, resolved }) => {
  const { data, error } = await supabase.from('moodboards').insert({
    user_id: resolved.user_id,
    title: resolved.title || 'Untitled Moodboard',
    description: resolved.description || '',
    is_public: resolved.is_public ?? false,
  }).select('id').single();
  if (error) throw new Error(`Create moodboard failed: ${error.message}`);
  return { moodboard_id: data.id, created: true };
};

export const addToMoodboard: FlowAction = async ({ supabase, resolved }) => {
  const { data: last, error: readErr } = await supabase
    .from('moodboard_items').select('position').eq('moodboard_id', resolved.moodboard_id)
    .order('position', { ascending: false }).limit(1).maybeSingle();
  if (readErr) throw new Error(`Add to moodboard failed: ${readErr.message}`);
  const position = (last?.position ?? -1) + 1;
  const { error } = await supabase.from('moodboard_items').insert({
    moodboard_id: resolved.moodboard_id, material_id: resolved.product_id, notes: resolved.notes || '', position,
  });
  if (error) throw new Error(`Add to moodboard failed: ${error.message}`);
  return { added: true, position };
};

export const assignUser: FlowAction = async ({ supabase, resolved, scope }) => {
  const kind = String(resolved.entity_type ?? 'contact');
  const id = given(resolved.entity_id);
  const assignee = given(resolved.assign_to);
  if (!id || !assignee) return skip('missing_entity_or_assignee');
  const target = kind === 'contact' ? { table: 'crm_contacts', patch: { responsible_sales_user_ids: [assignee] } }
    : kind === 'quote' ? { table: 'quotes', patch: { user_id: assignee } }
    : null;
  if (!target) return skip(`assign_user does not support entity_type '${kind}'`);
  if (scope?.workspaceId && !(await isActiveWorkspaceMember(supabase, assignee, scope.workspaceId))) {
    return skip('assignee_not_a_workspace_member');
  }
  const { data, error } = await within(supabase.from(target.table).update(target.patch).eq('id', id), scope).select('id').maybeSingle();
  if (error) throw new Error(`assign_user failed: ${error.message}`);
  if (!data) return skip(`${kind}_not_found_in_workspace`, { entity_id: id });
  return { assigned: true, entity_type: kind, entity_id: id, assigned_to: assignee };
};

export const addTag: FlowAction = async ({ supabase, resolved, scope }) => {
  const kind = String(resolved.entity_type ?? 'contact');
  const id = given(resolved.entity_id);
  const tag = given(resolved.tag);
  if (!id || !tag) return skip('missing_entity_or_tag');
  if (kind !== 'contact') return skip(`add_tag supports contacts only (got '${kind}')`);
  const { data: contact, error: readErr } = await within(supabase.from('crm_contacts').select('id, tags').eq('id', id), scope).maybeSingle();
  if (readErr) throw new Error(`add_tag failed: ${readErr.message}`);
  if (!contact) return skip('contact not found');
  const tags: string[] = contact.tags ?? [];
  if (tags.includes(tag)) return skip('already_tagged', { tag });
  const { error } = await supabase.from('crm_contacts').update({ tags: [...tags, tag] }).eq('id', id);
  if (error) throw new Error(`add_tag failed: ${error.message}`);
  return { added: true, tag, entity_id: id };
};

export const addNote: FlowAction = async (run) => {
  const { supabase, resolved, scope } = run;
  const kind = String(resolved.entity_type ?? 'contact');
  const id = given(resolved.entity_id);
  const note = String(resolved.note ?? '').trim();
  if (!id || !note) return skip('missing_entity_or_note');
  if (kind !== 'contact' && kind !== 'company') return skip(`add_note supports contact/company (got '${kind}')`);
  const { data: party, error: readErr } = await within(
    supabase.from(kind === 'contact' ? 'crm_contacts' : 'crm_companies').select('id, workspace_id').eq('id', id), scope,
  ).maybeSingle();
  if (readErr) throw new Error(`add_note failed: ${readErr.message}`);
  if (!party) return skip(`${kind} not found`);
  const { error } = await supabase.from('crm_notes').insert({
    target_kind: kind, target_id: id, body: note, workspace_id: party.workspace_id, created_by: flowActorId(run),
  });
  if (error) throw new Error(`add_note failed: ${error.message}`);
  return { added: true, entity_type: kind, entity_id: id };
};

export const createLead: FlowAction = async ({ supabase, resolved, event, scope }) => {
  const sourceRef = given(resolved.source_ref);
  if (!scope?.flowId || !sourceRef) return skip('missing_flow_or_source_ref');
  // The customer's own words may hold braces, so only a whole unresolved placeholder counts as missing.
  const text = (k: string) => {
    const v = resolved[k];
    return typeof v === 'string' && v && !/^\{\{.*\}\}$/.test(v) ? v : null;
  };
  const { data, error } = await supabase.rpc('create_lead_from_inquiry', {
    p_flow_id: scope.flowId, p_source_ref: sourceRef, p_name: text('name'), p_email: text('email'), p_phone: text('phone'),
    p_title: text('title'), p_request: text('request'), p_received_at: text('received_at') ?? new Date().toISOString(),
    // The RPC keeps only the keys a customer may fill.
    p_custom_fields: isPlainObject(resolved.custom_fields) ? resolved.custom_fields
      : isPlainObject(event.lead_custom_fields) ? event.lead_custom_fields : null,
  });
  if (error) throw new Error(`create_lead failed: ${error.message}`);
  const lead = (data ?? {}) as { lead_id?: string; created?: boolean; owner_user_id?: string | null };
  return { lead_id: lead.lead_id ?? null, created: !!lead.created, owner_user_id: lead.owner_user_id ?? null };
};

export const createTask: FlowAction = async (run) => {
  const { supabase, resolved, scope } = run;
  const projectId = given(resolved.project_id);
  const title = given(resolved.title);
  if (!projectId) return skip('unresolved_project_id');
  if (!title) return skip('unresolved_title');
  const { data: project, error: readErr } = await within(supabase.from('projects').select('id').eq('id', projectId), scope).maybeSingle();
  if (readErr) throw new Error(`create_task failed: ${readErr.message}`);
  if (!project) return skip('project not found in this workspace');
  const { data, error } = await supabase.from('project_tasks').insert({
    project_id: projectId,
    title,
    description: typeof resolved.description === 'string' ? resolved.description : null,
    status: 'todo',
    // Internal unless said otherwise: the other value shows the task to the customer.
    visibility: resolved.visibility === 'client_visible' ? 'client_visible' : 'internal',
    due_date: plainDate(resolved.due_date),
    assignee_id: given(resolved.assignee_id) || null,
    created_by: flowActorId(run),
  }).select('id').single();
  if (error) throw new Error(`create_task failed: ${error.message}`);
  return { created: true, task_id: data.id, project_id: projectId };
};

export const advanceDealStage: FlowAction = async ({ supabase, resolved, scope }) => {
  const dealId = given(resolved.deal_id);
  const stage = given(resolved.stage);
  if (!dealId) return skip('unresolved_deal_id');
  if (!stage) return skip('unresolved_stage');
  const { data: deal, error: readErr } = await within(supabase.from('crm_deals').select('id, stage').eq('id', dealId), scope).maybeSingle();
  if (readErr) throw new Error(`advance_deal_stage failed: ${readErr.message}`);
  if (!deal) return skip('deal not found in this workspace');
  if (deal.stage === stage) return skip('already_in_stage', { stage });
  // A composite key refuses a stage of another deal type; that refusal is the message.
  const { data, error } = await within(supabase.from('crm_deals').update({ stage }).eq('id', dealId), scope).select('id').maybeSingle();
  if (error) throw new Error(`advance_deal_stage failed: ${error.message}`);
  return { moved: !!data, deal_id: dealId, from: deal.stage ?? null, to: stage };
};

export const createPlannedPayment: FlowAction = async (run) => {
  const { supabase, resolved, scope } = run;
  const title = given(resolved.title);
  const amount = Number(resolved.amount);
  const direction = resolved.direction === 'out' || resolved.direction === 'in' ? resolved.direction : null;
  const scheduledFor = plainDate(resolved.scheduled_for);
  if (!scope?.workspaceId) return skip('no_workspace_scope');
  if (!title) return skip('unresolved_title');
  if (!Number.isFinite(amount) || amount <= 0) return skip('amount must be a positive number');
  if (!direction) return skip("direction must be 'in' or 'out'");
  if (!scheduledFor) return skip('scheduled_for must be a YYYY-MM-DD date');

  const settles = { invoice_id: given(resolved.invoice_id) || null, supplier_bill_id: given(resolved.supplier_bill_id) || null };
  for (const [table, id] of [['invoices', settles.invoice_id], ['supplier_bills', settles.supplier_bill_id]] as const) {
    if (!id) continue;
    const { data: doc } = await supabase.from(table).select('id').eq('id', id).eq('workspace_id', scope.workspaceId).maybeSingle();
    if (!doc) return skip(`${table} not found in this workspace`);
  }
  const { data, error } = await supabase.from('planned_payments').insert({
    workspace_id: scope.workspaceId,
    title,
    amount,
    direction,
    scheduled_for: scheduledFor,
    currency: given(resolved.currency) || 'EUR',
    notes: typeof resolved.notes === 'string' ? resolved.notes : null,
    ...settles,
    created_by: flowActorId(run),
  }).select('id').single();
  if (error) throw new Error(`create_planned_payment failed: ${error.message}`);
  return { created: true, planned_payment_id: data.id, direction, amount };
};

const LINKABLE_DOCUMENTS: Record<string, string> = { invoice: 'invoices', order: 'orders', quote: 'quotes', expense: 'supplier_bills' };
const LINK_TARGETS: Record<string, { column: string; table: string }> = {
  project: { column: 'project_id', table: 'projects' },
  deal: { column: 'deal_id', table: 'crm_deals' },
};

export const linkDocument: FlowAction = async ({ supabase, config, resolved, scope }) => {
  const kind = String(resolved.document_kind ?? '');
  const documentId = given(resolved.document_id);
  const targetKind = String(resolved.target_kind ?? '');
  const targetId = given(resolved.target_id);
  if (!scope?.workspaceId) return skip('no_workspace_scope');
  if (!documentId) return skip('unresolved_document_id');
  const table = LINKABLE_DOCUMENTS[kind];
  if (!table) return skip(`link_document does not support document_kind '${kind}'`);
  const target = LINK_TARGETS[targetKind];
  if (!target) return skip(`link_document does not support target_kind '${targetKind}'`);
  if (targetKind === 'deal' && kind === 'expense') {
    return skip('a supplier bill has no deal: it is a cost, not something a deal was won on');
  }
  // Left blank on purpose it detaches; a placeholder the event did not fill must not.
  if (!targetId && String(config.target_id ?? '').trim()) return skip('unresolved_target_id');
  if (targetId) {
    const { data } = await supabase.from(target.table).select('id').eq('id', targetId).eq('workspace_id', scope.workspaceId).maybeSingle();
    if (!data) return skip(`${targetKind} not found in this workspace`);
  }
  const patch: Fields = { [target.column]: targetId || null };
  const { data, error } = await supabase.from(table).update(patch)
    .eq('id', documentId).eq('workspace_id', scope.workspaceId).select('id').maybeSingle();
  if (error) throw new Error(`link_document failed: ${error.message}`);
  if (!data) return skip(`${kind} not found in this workspace`);
  return { linked: !!targetId, document_kind: kind, target_kind: targetKind };
};
