// Client for the contracts-api edge function. One entity, three contexts (hr | finance | project).
// Authed management actions carry workspace_id (the edge gate needs it); the public sign page
// uses resolveToken / sign with just the token.
import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';

// One source (#391). Re-exported so every existing import from this service keeps working.
export { CONTRACT_CONTEXTS, isContractContext } from './contracts/contractVocabulary';
export type { ContractContext } from './contracts/contractVocabulary';

// Also imported: a re-export does not bind the name locally.
import type { ContractContext } from './contracts/contractVocabulary';
export type ContractStatus = 'draft' | 'sent' | 'signed' | 'declined' | 'void' | 'expired';

export interface Contract {
  id: string;
  workspace_id: string;
  context: ContractContext;
  contract_type: string | null;
  title: string;
  body_markdown: string | null;
  status: ContractStatus;
  currency: string | null;
  value: number | null;
  effective_date: string | null;
  expiry_date: string | null;
  hr_employee_id: string | null;
  customer_company_id: string | null;
  supplier_company_id: string | null;
  order_id: string | null;
  quote_id: string | null;
  project_id: string | null;
  property_id: string | null;
  counterparty_name: string | null;
  counterparty_email: string | null;
  sign_token: string | null;
  sign_token_expires_at: string | null;
  sent_at: string | null;
  signed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContractSignature {
  id: string;
  signer_name: string;
  signer_email: string | null;
  signer_role: string | null;
  signature_image: string | null;
  signed_at: string;
  ip: string | null;
}

export interface CreateContractInput {
  context: ContractContext;
  title: string;
  contract_type?: string;
  body_markdown?: string;
  currency?: string;
  value?: number;
  effective_date?: string;
  expiry_date?: string;
  counterparty_name?: string;
  counterparty_email?: string;
  // subject (one, matching context)
  hr_employee_id?: string;
  customer_company_id?: string;
  supplier_company_id?: string;
  order_id?: string;
  quote_id?: string;
  project_id?: string;
  property_id?: string;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('contracts-api', { body });
  if (error) throw new Error(await edgeErrorMessage(error, 'Contract request failed'));
  if (data?.error) throw new Error(data.error);
  return data as T;
}

async function subjectNames(rows: Contract[]): Promise<Map<string, { label: string; href: string | null }>> {
  const ids = (pick: (c: Contract) => string | null) => [...new Set(rows.map(pick).filter((v): v is string => !!v))];
  const read = async (table: 'projects' | 'properties' | 'crm_companies' | 'orders' | 'quotes' | 'hr_employees', cols: string, list: string[]) => {
    if (list.length === 0) return new Map<string, any>();
    const { data } = await supabase.from(table).select(cols).in('id', list);
    return new Map(((data ?? []) as any[]).map((r) => [r.id as string, r]));
  };
  const [projects, properties, companies, orders, quotes, employees] = await Promise.all([
    read('projects', 'id, name', ids((c) => c.project_id)),
    read('properties', 'id, title, reference_code', ids((c) => c.property_id)),
    read('crm_companies', 'id, name', ids((c) => c.customer_company_id ?? c.supplier_company_id)),
    read('orders', 'id, order_number', ids((c) => c.order_id)),
    read('quotes', 'id, quote_number, name', ids((c) => c.quote_id)),
    read('hr_employees', 'id, contact:crm_contacts!hr_employees_crm_contact_id_fkey(name)', ids((c) => c.hr_employee_id)),
  ]);
  const out = new Map<string, { label: string; href: string | null }>();
  for (const c of rows) {
    const company = c.customer_company_id ?? c.supplier_company_id;
    if (c.order_id && orders.get(c.order_id)) out.set(c.id, { label: `Order ${orders.get(c.order_id).order_number ?? ''}`.trim(), href: `/finance/orders/${c.order_id}` });
    else if (c.quote_id && quotes.get(c.quote_id)) out.set(c.id, { label: `Quote ${quotes.get(c.quote_id).quote_number ?? quotes.get(c.quote_id).name ?? ''}`.trim(), href: `/quotes/${c.quote_id}` });
    else if (c.project_id && projects.get(c.project_id)) out.set(c.id, { label: `Project: ${projects.get(c.project_id).name}`, href: `/projects/${c.project_id}` });
    else if (c.property_id && properties.get(c.property_id)) out.set(c.id, { label: `Property: ${properties.get(c.property_id).title ?? properties.get(c.property_id).reference_code ?? 'Listing'}`, href: `/properties/${c.property_id}` });
    else if (c.hr_employee_id && employees.get(c.hr_employee_id)) out.set(c.id, { label: `Employee: ${employees.get(c.hr_employee_id).contact?.name ?? 'Unnamed'}`, href: null });
    else if (company && companies.get(company)) out.set(c.id, { label: companies.get(company).name, href: `/crm/companies/${company}` });
  }
  return out;
}

export const contractsService = {
  subjectNames,

  async list(workspaceId: string, opts: { context?: ContractContext; status?: ContractStatus } & Partial<Pick<Contract, 'hr_employee_id' | 'customer_company_id' | 'supplier_company_id' | 'order_id' | 'quote_id' | 'project_id' | 'property_id'>> = {}): Promise<Contract[]> {
    const { contracts } = await call<{ contracts: Contract[] }>({ action: 'list', workspace_id: workspaceId, ...opts });
    return contracts;
  },

  async get(workspaceId: string, id: string): Promise<{ contract: Contract; signatures: ContractSignature[] }> {
    return call<{ contract: Contract; signatures: ContractSignature[] }>({ action: 'get', workspace_id: workspaceId, id });
  },

  async create(workspaceId: string, input: CreateContractInput): Promise<Contract> {
    const { contract } = await call<{ contract: Contract }>({ action: 'create', workspace_id: workspaceId, ...input });
    return contract;
  },

  async update(workspaceId: string, id: string, patch: Partial<CreateContractInput>): Promise<Contract> {
    const { contract } = await call<{ contract: Contract }>({ action: 'update', workspace_id: workspaceId, id, ...patch });
    return contract;
  },

  async send(workspaceId: string, id: string): Promise<{ contract: Contract; sign_token: string; sign_path: string }> {
    return call<{ contract: Contract; sign_token: string; sign_path: string }>({ action: 'send', workspace_id: workspaceId, id });
  },

  async void(workspaceId: string, id: string): Promise<Contract> {
    const { contract } = await call<{ contract: Contract }>({ action: 'void', workspace_id: workspaceId, id });
    return contract;
  },

  /** Render the contract (terms + signatures) to a PDF and return a fresh signed URL to download. */
  async generatePdf(contractId: string): Promise<string> {
    const { data, error } = await supabase.functions.invoke('generate-contract-pdf', { body: { contract_id: contractId } });
    if (error) throw new Error(await edgeErrorMessage(error));
    if (!data?.success || !data?.url) throw new Error(data?.error || 'Could not generate the contract PDF.');
    return data.url as string;
  },

  // ── Public (signer page) ──
  async resolveToken(token: string): Promise<{ contract?: { title: string; body_markdown: string | null; counterparty_name: string | null; contract_type?: string | null; value?: number | string | null; currency?: string | null; effective_date: string | null; expiry_date: string | null }; content_hash?: string; not_found?: boolean; signed?: boolean }> {
    return call({ action: 'resolve_token', token });
  },

  async sign(token: string, input: { signer_name: string; signer_email?: string; signature_image?: string; content_hash: string }): Promise<{ success: boolean; contract_id: string }> {
    return call<{ success: boolean; contract_id: string }>({ action: 'sign', token, ...input });
  },
};
