import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { quotesService } from '@/modules/quotes/services/QuotesService';
import type { LeadSource, LeadStatus } from '@/modules/crm/leadVocabulary';

export * from '@/modules/crm/leadVocabulary';

export interface Lead {
  id: string;
  custom_fields?: Record<string, unknown>;
  workspace_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  source: LeadSource;
  title: string | null;
  request: string | null;
  notes: string | null;
  estimated_value: number | null;
  currency: string;
  status: LeadStatus;
  lost_reason: string | null;
  follow_up_on: string | null;
  follow_up_note: string | null;
  owner_user_id: string | null;
  source_ref: string | null;
  created_at: string;
  updated_at: string;
  converted_at: string | null;
  converted_contact_id: string | null;
  converted_deal_id: string | null;
  converted_contact?: { name: string | null } | null;
  converted_deal?: { title: string | null } | null;
  capture_flow_id: string | null;
  conversation_summary: string | null;
  conversation_synced_at: string | null;
  auto_tracking: boolean;
}

export interface LeadTask {
  id: string;
  lead_id: string;
  title: string;
  done: boolean;
  done_at: string | null;
  due_date: string | null;
  created_at: string;
}

const LEAD_TASK_SELECT = 'id, lead_id, title, done, done_at, due_date, created_at';

export interface LeadInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  company_name?: string | null;
  source?: LeadSource;
  title?: string | null;
  request?: string | null;
  notes?: string | null;
  estimated_value?: number | null;
  status?: Exclude<LeadStatus, 'converted'>;
  lost_reason?: string | null;
  follow_up_on?: string | null;
  source_ref?: string | null;
}

export interface LeadConversion {
  contact_id: string;
  deal_id: string | null;
  reused_contact: boolean;
  already_converted: boolean;
}

export interface LeadQuote {
  id: string;
  quote_number: string | null;
  name: string | null;
  status: string | null;
  grand_total: number | null;
  currency: string | null;
  created_at: string | null;
}

const LEAD_QUOTE_SELECT = 'id, quote_number, name, status, grand_total, currency, created_at';

const LEAD_SELECT =
  'id, workspace_id, name, email, phone, company_name, source, title, request, notes, estimated_value, currency, status, lost_reason, follow_up_on, follow_up_note, owner_user_id, source_ref, created_at, updated_at, converted_at, converted_contact_id, converted_deal_id, capture_flow_id, conversation_summary, conversation_synced_at, auto_tracking, custom_fields, converted_contact:crm_contacts!crm_leads_converted_contact_id_fkey(name), converted_deal:crm_deals!crm_leads_converted_deal_id_fkey(title)';

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

function payload(input: LeadInput) {
  return {
    name: input.name.trim(),
    email: blank(input.email),
    phone: blank(input.phone),
    company_name: blank(input.company_name),
    source: input.source ?? 'email',
    title: blank(input.title),
    request: blank(input.request),
    notes: blank(input.notes),
    estimated_value: input.estimated_value ?? null,
    status: input.status ?? 'new',
    lost_reason: input.status === 'lost' ? blank(input.lost_reason) : null,
    follow_up_on: input.follow_up_on || null,
    source_ref: blank(input.source_ref),
  };
}

export const crmLeadsService = {
  async list(workspaceId: string): Promise<Lead[]> {
    const { data, error } = await supabase
      .from('crm_leads')
      .select(LEAD_SELECT)
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as Lead[];
  },

  async create(workspaceId: string, input: LeadInput, customFields?: Record<string, unknown>): Promise<Lead> {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('crm_leads')
      .insert({ ...payload(input), workspace_id: workspaceId, owner_user_id: user?.id ?? null, custom_fields: (customFields ?? {}) as never })
      .select(LEAD_SELECT)
      .single();
    if (error) throw error;
    return data as Lead;
  },

  async update(leadId: string, input: LeadInput): Promise<Lead> {
    const { data, error } = await supabase
      .from('crm_leads')
      .update(payload(input))
      .eq('id', leadId)
      .is('converted_at', null)
      .select(LEAD_SELECT)
      .single();
    if (error) throw error;
    return data as Lead;
  },

  async setAutoTracking(leadId: string, on: boolean): Promise<void> {
    const { error } = await supabase.from('crm_leads').update({ auto_tracking: on }).eq('id', leadId);
    if (error) throw error;
  },

  async remove(leadId: string): Promise<void> {
    const { error } = await supabase.from('crm_leads').delete().eq('id', leadId);
    if (error) throw error;
  },

  async convert(leadId: string, createDeal: boolean): Promise<LeadConversion> {
    const { data, error } = await supabase.rpc('convert_crm_lead', { p_lead_id: leadId, p_create_deal: createDeal });
    if (error) throw error;
    return data as unknown as LeadConversion;
  },

  async get(leadId: string): Promise<Lead | null> {
    const { data, error } = await supabase.from('crm_leads').select(LEAD_SELECT).eq('id', leadId).maybeSingle();
    if (error) throw error;
    return (data as Lead | null) ?? null;
  },

  /** Subject for an email to the lead: a reply to the last Inbox email on it, else to the subject they wrote. */
  async replySubject(leadId: string): Promise<string> {
    const [lead, { data: thread }] = await Promise.all([
      crmLeadsService.get(leadId),
      supabase.from('inbox_threads').select('subject')
        .eq('metadata->>lead_id', leadId).not('subject', 'is', null)
        .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
    ]);
    return replySubjectFrom((thread as { subject?: string | null } | null)?.subject ?? lead?.title ?? null);
  },

  async setStatus(leadId: string, status: Exclude<LeadStatus, 'converted'>, lostReason?: string | null): Promise<void> {
    const { error } = await supabase
      .from('crm_leads')
      .update(status === 'lost' ? { status, lost_reason: lostReason?.trim() || null } : { status, lost_reason: null })
      .eq('id', leadId)
      .is('converted_at', null);
    if (error) throw error;
  },

  async setFollowUp(leadIds: string[], on: string | null, note?: string | null): Promise<void> {
    if (!leadIds.length) return;
    const patch = note === undefined ? { follow_up_on: on } : { follow_up_on: on, follow_up_note: note?.trim() || null };
    const { error } = await supabase.from('crm_leads').update(patch).in('id', leadIds).is('converted_at', null);
    if (error) throw error;
  },

  async setOwner(leadIds: string[], userId: string | null): Promise<void> {
    if (!leadIds.length) return;
    const { error } = await supabase.from('crm_leads').update({ owner_user_id: userId }).in('id', leadIds);
    if (error) throw error;
  },

  async setStatusMany(leadIds: string[], status: Exclude<LeadStatus, 'converted' | 'lost'>): Promise<number> {
    if (!leadIds.length) return 0;
    const { data, error } = await supabase.from('crm_leads').update({ status, lost_reason: null }).in('id', leadIds).is('converted_at', null).select('id');
    if (error) throw error;
    return (data ?? []).length;
  },

  async removeMany(leadIds: string[]): Promise<void> {
    if (!leadIds.length) return;
    const { error } = await supabase.from('crm_leads').delete().in('id', leadIds);
    if (error) throw error;
  },

  /** The platform conversation this lead lives in: its WhatsApp thread, else the newest one opened from it. */
  async conversationThreadId(lead: Pick<Lead, 'id' | 'source_ref'>): Promise<string | null> {
    if (lead.source_ref?.startsWith('whatsapp:')) return lead.source_ref.slice('whatsapp:'.length);
    const { data, error } = await supabase.from('inbox_threads').select('id')
      .eq('metadata->>lead_id', lead.id).is('archived_at', null)
      .order('last_message_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return (data as { id: string } | null)?.id ?? null;
  },

  async listTasks(leadId: string): Promise<LeadTask[]> {
    const { data, error } = await supabase.from('crm_deal_tasks').select(LEAD_TASK_SELECT)
      .eq('lead_id', leadId).order('done').order('due_date', { ascending: true, nullsFirst: false }).order('created_at');
    if (error) throw error;
    return (data ?? []) as LeadTask[];
  },

  async addTask(lead: Pick<Lead, 'id' | 'workspace_id'>, title: string, dueDate: string | null): Promise<LeadTask> {
    const { data, error } = await supabase.from('crm_deal_tasks')
      .insert({ workspace_id: lead.workspace_id, lead_id: lead.id, title: title.trim(), due_date: dueDate || null })
      .select(LEAD_TASK_SELECT).single();
    if (error) throw error;
    return data as LeadTask;
  },

  async updateTask(taskId: string, patch: { done?: boolean; title?: string; due_date?: string | null }): Promise<void> {
    const { error } = await supabase.from('crm_deal_tasks').update(patch).eq('id', taskId);
    if (error) throw error;
  },

  async deleteTask(taskId: string): Promise<void> {
    const { error } = await supabase.from('crm_deal_tasks').delete().eq('id', taskId);
    if (error) throw error;
  },

  /** Open task counts and the earliest open due date, per lead, for the list. */
  async openTaskSummary(workspaceId: string): Promise<Map<string, { open: number; nextDue: string | null }>> {
    const { data, error } = await supabase.from('crm_deal_tasks').select('lead_id, due_date')
      .eq('workspace_id', workspaceId).not('lead_id', 'is', null).eq('done', false);
    if (error) throw error;
    const out = new Map<string, { open: number; nextDue: string | null }>();
    for (const r of (data ?? []) as Array<{ lead_id: string; due_date: string | null }>) {
      const cur = out.get(r.lead_id) ?? { open: 0, nextDue: null };
      cur.open += 1;
      if (r.due_date && (!cur.nextDue || r.due_date < cur.nextDue)) cur.nextDue = r.due_date;
      out.set(r.lead_id, cur);
    }
    return out;
  },

  async quotes(leadId: string): Promise<LeadQuote[]> {
    const { data, error } = await supabase
      .from('quotes')
      .select(LEAD_QUOTE_SELECT)
      .eq('lead_id', leadId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as LeadQuote[];
  },

  async quoteCounts(workspaceId: string): Promise<Map<string, number>> {
    const { data, error } = await supabase
      .from('quotes')
      .select('lead_id')
      .eq('workspace_id', workspaceId)
      .not('lead_id', 'is', null);
    if (error) throw error;
    const counts = new Map<string, number>();
    for (const r of data ?? []) if (r.lead_id) counts.set(r.lead_id, (counts.get(r.lead_id) ?? 0) + 1);
    return counts;
  },

  async linkableQuotes(workspaceId: string): Promise<LeadQuote[]> {
    const { data, error } = await supabase
      .from('quotes')
      .select(LEAD_QUOTE_SELECT)
      .eq('workspace_id', workspaceId)
      .is('lead_id', null)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    return (data ?? []) as LeadQuote[];
  },

  async linkQuote(quoteId: string, lead: Lead | null): Promise<void> {
    const { error } = await supabase.from('quotes').update({ lead_id: lead?.id ?? null }).eq('id', quoteId);
    if (error) throw error;
    if (lead) await markQuoted(lead.id);
  },

  /** A draft quote for the lead; `productIds` become its first lines. A line that fails to add is counted, never hidden. */
  async createQuote(lead: Lead, productIds: readonly string[] = []): Promise<{ quoteId: string; linesNotAdded: number }> {
    const quote = await quotesService.createQuote({
      name: lead.title ?? `Quote — ${lead.name}`,
      workspace_id: lead.workspace_id,
      custom_request_text: lead.request ?? lead.title ?? undefined,
      lead_id: lead.id,
    });
    await markQuoted(lead.id);
    let linesNotAdded = 0;
    for (const product_id of productIds) {
      try {
        await quotesService.addItem({ quote_id: quote.id, product_id, quantity: 1, added_from: 'search' });
      } catch {
        linesNotAdded += 1;
      }
    }
    return { quoteId: quote.id, linesNotAdded };
  },

  /** No `query`: matches across the lead's whole conversation (cached server-side). `query`: a live search for those words. */
  async suggestProducts(leadId: string, opts: { query?: string; refresh?: boolean } = {}): Promise<LeadProductSuggestions> {
    const { data, error } = await supabase.functions.invoke('crm-api/leads/suggest-products', {
      method: 'POST',
      body: { lead_id: leadId, ...(opts.query?.trim() ? { query: opts.query.trim() } : {}), ...(opts.refresh ? { refresh: true } : {}) },
    });
    if (error) throw await edgeError(error, 'Could not load suggested products');
    return data as LeadProductSuggestions;
  },
};

export interface LeadProductSuggestions {
  query: string;
  suggestions: LeadProductSuggestion[];
  cached: boolean;
  sources?: number;
  computed_at?: string;
}

export interface LeadProductSuggestion {
  product_id: string;
  name: string;
  sku: string | null;
  image_url: string | null;
  score: number | null;
  strength: 'strong' | 'weak' | 'name';
}

async function markQuoted(leadId: string): Promise<void> {
  const { error } = await supabase
    .from('crm_leads')
    .update({ status: 'quoted' })
    .eq('id', leadId)
    .in('status', ['new', 'contacted']);
  if (error) throw error;
}

export function replySubjectFrom(subject: string | null | undefined): string {
  const bare = (subject ?? '').replace(/^\s*((re|fwd?|απ|σχετ)\s*:\s*)+/i, '').trim();
  return bare ? `Re: ${bare}` : '';
}
