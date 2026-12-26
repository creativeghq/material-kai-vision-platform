import { usersAPI, contactsAPI, companiesAPI } from '@/services/crm.service';
import { quotesService } from '@/modules/quotes/services/QuotesService';
import { moodboardAPI } from '@/services/moodboardAPI';
import { agentChatHistoryService } from '@/services/agents/agentChatHistoryService';
import { sanitizeIlikeTerm } from '@/components/core/filters';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import { formatMoney } from '@/utils/decimal';
import { humanizeLabel } from '@/utils/humanize';
import { supabase } from '@/integrations/supabase/client';
import { FLOW_RUNNABLE_EDGE_FUNCTIONS } from '@/config/flowEdgeFunctions';

// ─── Types ───────────────────────────────────────────────
export type EntityType =
  | 'user'
  | 'product'
  | 'contact'
  | 'company'
  | 'edge_function'
  | 'moodboard'
  | 'quote'
  | 'conversation'
  | 'expense'
  | RecordType;

/** Records found by one text column each; `sub` is the second line. */
const RECORD_SOURCES = {
  deal: { table: 'crm_deals', name: 'title', sub: 'status', fallback: 'Untitled Deal' },
  project: { table: 'projects', name: 'name', sub: 'status', fallback: 'Untitled Project' },
  invoice: { table: 'invoices', name: 'internal_number', sub: 'status', fallback: 'Draft Invoice' },
  order: { table: 'orders', name: 'order_number', sub: 'status', fallback: 'Order' },
  email_campaign: { table: 'campaigns', name: 'name', sub: 'status', fallback: 'Untitled Campaign' },
  tracked_query: { table: 'tracked_queries', name: 'search_query', sub: 'manufacturer', fallback: 'Tracked Query' },
} as const;
type RecordType = keyof typeof RECORD_SOURCES;
const isRecordType = (t: EntityType): t is RecordType => t in RECORD_SOURCES;

/** Most bills name their supplier through the CRM company, so both places are searched. */
async function readExpenses(match: { term: string } | { id: string }): Promise<EntityResult[]> {
  const base = supabase.from('supplier_bills')
    .select('id, supplier_name, supplier_bill_number, total, currency, supplier:crm_companies!supplier_bills_supplier_company_id_fkey ( name )');
  let query;
  if ('id' in match) {
    query = base.eq('id', match.id).limit(1);
  } else {
    const { data: companies, error } = await supabase.from('crm_companies').select('id')
      .ilike(CRM_SEARCH_COLUMN, foldedLike(match.term)).limit(50);
    if (error) throw error;
    const term = sanitizeIlikeTerm(match.term);
    const ids = (companies ?? []).map((c) => c.id);
    query = base.or([
      `supplier_name.ilike.%${term}%`,
      `supplier_bill_number.ilike.%${term}%`,
      ...(ids.length ? [`supplier_company_id.in.(${ids.join(',')})`] : []),
    ].join(',')).order('created_at', { ascending: false }).limit(20);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((b) => ({
    id: b.id,
    label: b.supplier?.name || b.supplier_name || 'Expense',
    sublabel: [b.supplier_bill_number, b.total != null ? formatMoney(b.total, b.currency) : null].filter(Boolean).join(' · ') || undefined,
  }));
}

async function readRecords(type: RecordType, match: { term: string } | { id: string }): Promise<EntityResult[]> {
  const src = RECORD_SOURCES[type];
  const base = supabase.from(src.table as 'crm_deals').select(`id, ${src.name}, ${src.sub}`);
  const term = 'term' in match ? sanitizeIlikeTerm(match.term) : '';
  const { data, error } = 'id' in match
    ? await base.eq('id', match.id).limit(1)
    : await base.or(`${src.name}.ilike.%${term}%${src.sub === 'status' ? '' : `,${src.sub}.ilike.%${term}%`}`)
      .order('created_at', { ascending: false }).limit(20);
  if (error) throw error;
  return ((data ?? []) as unknown as Array<Record<string, string | null>>).map((r) => ({
    id: String(r.id),
    label: r[src.name] || src.fallback,
    sublabel: (src.sub === 'status' ? humanizeLabel(r.status) : r[src.sub]) || undefined,
  }));
}

export interface EntityResult {
  id: string;
  label: string;
  sublabel?: string;
}

// ─── Edge functions ──────────────────────────────────────
// Exactly what flow-engine's run_edge_function will invoke; offering any other name built a node
// that failed at run time.
const EDGE_FUNCTIONS: EntityResult[] = FLOW_RUNNABLE_EDGE_FUNCTIONS.map((f) => ({
  id: f.name,
  label: f.name,
  sublabel: f.description,
}));

// ─── Search dispatcher ───────────────────────────────────
export async function searchEntities(
  entityType: EntityType,
  query: string,
): Promise<EntityResult[]> {
  const q = query.trim().toLowerCase();
  if (entityType === 'expense') return readExpenses({ term: q });
  if (isRecordType(entityType)) return readRecords(entityType, { term: q });

  switch (entityType) {
    case 'user': {
      const res = await usersAPI.listUsers(20, 0, q);
      return (res.data || []).map((u: any) => ({
        id: u.id,
        label: u.email || u.id,
        sublabel: u.user_profiles?.full_name || undefined,
      }));
    }

    case 'product': {
      const products = await quotesService.searchProductsWithImages(q, 15);
      return products.map((p) => ({
        id: p.id,
        label: p.name || p.id,
        sublabel: p.sku || undefined,
      }));
    }

    case 'contact': {
      const res = await contactsAPI.listContacts(20, 0, { search: q });
      return (res.data || []).map((c: any) => ({
        id: c.id,
        label: c.name || c.email || c.id,
        sublabel: c.email || undefined,
      }));
    }

    case 'company': {
      const res = await companiesAPI.listCompanies(20, 0, q);
      return (res.data || []).map((c: any) => ({
        id: c.id,
        label: c.name || c.id,
        sublabel: c.industry || undefined,
      }));
    }

    case 'edge_function': {
      return EDGE_FUNCTIONS.filter(
        (ef) => ef.id.includes(q) || (ef.sublabel || '').toLowerCase().includes(q),
      );
    }

    case 'moodboard': {
      const boards = await moodboardAPI.getUserMoodBoards();
      return boards
        .filter((b) => b.title.toLowerCase().includes(q))
        .slice(0, 20)
        .map((b) => ({
          id: b.id,
          label: b.title,
          sublabel: b.description || undefined,
        }));
    }

    case 'quote': {
      const { data } = await supabase
        .from('quotes')
        .select('id, name, quote_number, status, created_at')
        .or(`name.ilike.%${sanitizeIlikeTerm(q)}%,quote_number.ilike.%${sanitizeIlikeTerm(q)}%,status.ilike.%${sanitizeIlikeTerm(q)}%`)
        .order('created_at', { ascending: false })
        .limit(20);
      return (data || []).map((r: any) => ({
        id: r.id,
        label: r.name || r.quote_number || 'Untitled Quote',
        sublabel: [r.quote_number, humanizeLabel(r.status)].filter(Boolean).join(' · ') || undefined,
      }));
    }

    case 'conversation': {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];
      const convos = await agentChatHistoryService.getUserConversations(user.id);
      return convos
        .filter((c) => (c.title || '').toLowerCase().includes(q))
        .slice(0, 20)
        .map((c) => ({
          id: c.id,
          label: c.title || `Chat ${c.id.slice(0, 8)}`,
          sublabel: c.agentId ? `Agent: ${c.agentId}` : undefined,
        }));
    }

    default:
      return [];
  }
}

// ─── Resolve label for a known entity ID ─────────────────
export async function resolveEntityLabel(
  entityType: EntityType,
  id: string,
): Promise<string | null> {
  if (!id) return null;

  try {
    if (entityType === 'expense') return (await readExpenses({ id }))[0]?.label ?? id;
    if (isRecordType(entityType)) return (await readRecords(entityType, { id }))[0]?.label ?? id;
    switch (entityType) {
      case 'user': {
        const res = await usersAPI.getUser(id);
        return res.data?.email || id;
      }
      case 'product': {
        const { data } = await supabase
          .from('products')
          .select('name, sku')
          .eq('id', id)
          .single();
        return data?.name || data?.sku || id;
      }
      case 'contact': {
        const res = await contactsAPI.getContact(id);
        const c = res.data;
        return [c?.first_name, c?.last_name].filter(Boolean).join(' ') || id;
      }
      case 'company': {
        const res = await companiesAPI.getCompany(id);
        return res.data?.name || id;
      }
      case 'edge_function': {
        return EDGE_FUNCTIONS.find((ef) => ef.id === id)?.label || id;
      }
      case 'moodboard': {
        const { data } = await supabase
          .from('moodboards')
          .select('title')
          .eq('id', id)
          .single();
        return data?.title || id;
      }
      case 'quote': {
        const { data } = await supabase
          .from('quotes')
          .select('name, quote_number')
          .eq('id', id)
          .single();
        return data?.name || data?.quote_number || id;
      }
      case 'conversation': {
        const { data } = await supabase
          .from('agent_chat_conversations')
          .select('title')
          .eq('id', id)
          .single();
        return data?.title || id;
      }
      default:
        return id;
    }
  } catch {
    return id;
  }
}
