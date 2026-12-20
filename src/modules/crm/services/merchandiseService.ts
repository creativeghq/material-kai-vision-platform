import { supabase } from '@/integrations/supabase/client';
import { formatMoney } from '@/utils/decimal';
import { todayLocalISO } from '@/utils/datetime';

export type MerchandiseStatus = 'in_place' | 'returned' | 'gone';

export const MERCHANDISE_STATUS_LABEL: Record<MerchandiseStatus, string> = {
  in_place: 'In Place',
  returned: 'Returned',
  gone: 'Gone',
};

export const MERCHANDISE_TYPES = 'merchandise_types';

export interface CurrencyCost { currency: string; cost: number }

export interface MerchandiseItem {
  id: string;
  item_name: string;
  merch_type: string;
  type_label: string;
  quantity: number;
  total_cost: number | null;
  currency: string;
  sent_on: string;
  status: MerchandiseStatus;
  ended_on: string | null;
  notes: string | null;
  factory_company_id: string | null;
  factory: string | null;
  holder_company_id: string | null;
  holder_contact_id: string | null;
  /** null = we hold it ourselves. */
  holder: string | null;
}

export interface MerchandiseHolder {
  holder_id: string | null;
  holder: string | null;
  is_contact: boolean;
  items: number;
  pieces: number;
  without_cost: number;
  cost: CurrencyCost[];
}

export interface MerchandiseRegister {
  items: MerchandiseItem[];
  summary: { pieces_in_place: number; cost_in_place: CurrencyCost[]; cost_all_time: CurrencyCost[]; without_cost: number };
  by_holder: MerchandiseHolder[];
}

export type MerchandiseInput = Pick<MerchandiseItem,
  'item_name' | 'merch_type' | 'quantity' | 'total_cost' | 'currency' | 'sent_on' | 'status' | 'ended_on' | 'notes'
  | 'factory_company_id' | 'holder_company_id' | 'holder_contact_id'>;

/** Amounts in different currencies are listed side by side, never added. No amount at all is unknown, not zero. */
export const formatCosts = (costs: CurrencyCost[]): string =>
  costs.length ? costs.map((c) => formatMoney(Number(c.cost), c.currency)).join(' + ') : '—';

const columns = (i: MerchandiseInput) => ({
  item_name: i.item_name.trim(),
  merch_type: i.merch_type,
  quantity: i.quantity,
  total_cost: i.total_cost,
  currency: i.currency,
  sent_on: i.sent_on,
  status: i.status,
  ended_on: i.status === 'in_place' ? null : i.ended_on ?? todayLocalISO(),
  notes: i.notes?.trim() || null,
  factory_company_id: i.factory_company_id,
  holder_company_id: i.holder_company_id,
  holder_contact_id: i.holder_contact_id,
});

export const merchandiseService = {
  async register(workspaceId: string, scope: { companyId?: string; contactId?: string } = {}): Promise<MerchandiseRegister> {
    const { data, error } = await supabase.rpc('get_merchandise_register', {
      p_workspace_id: workspaceId, p_company_id: scope.companyId ?? null, p_contact_id: scope.contactId ?? null,
    });
    if (error) throw error;
    return data as unknown as MerchandiseRegister;
  },

  async save(workspaceId: string, input: MerchandiseInput, id?: string): Promise<void> {
    if (id) {
      const { data, error } = await supabase.from('crm_merchandise').update(columns(input)).eq('id', id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('This item no longer exists.');
      return;
    }
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('crm_merchandise')
      .insert({ ...columns(input), workspace_id: workspaceId, created_by: auth?.user?.id ?? null });
    if (error) throw error;
  },

  async close(id: string, status: 'returned' | 'gone'): Promise<void> {
    const { data, error } = await supabase.from('crm_merchandise')
      .update({ status, ended_on: todayLocalISO() }).eq('id', id).eq('status', 'in_place').select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('This item was already closed or removed.');
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('crm_merchandise').delete().eq('id', id);
    if (error) throw error;
  },
};
