import { supabase } from '@/integrations/supabase/client';
import type { OrderProfitPosition, PartyProfitPosition, ProfitAllocation, ProfitTakenRow } from './types/payment';

export const profitMethods = {
  /**
   * What an order made and how much of it has been taken as profit.
   *
   * `get_order_profit_positions` is the ONE derivation — the dialog's cap, the button's
   * visibility, the panel's figures and the allocate RPC's own guard all read it, so the number
   * offered and the number enforced cannot drift apart. Never recompute margin beside it.
   */
  async orderProfitPositions(orderIds: string[]): Promise<Map<string, OrderProfitPosition>> {
    const ids = [...new Set(orderIds.filter(Boolean))];
    if (ids.length === 0) return new Map();
    const { data, error } = await (supabase as any).rpc('get_order_profit_positions', { p_order_ids: ids });
    if (error) throw error;
    const out = new Map<string, OrderProfitPosition>();
    for (const r of (data ?? []) as Array<Record<string, unknown>>) {
      out.set(String(r.order_id), {
        order_id: String(r.order_id),
        currency: String(r.currency ?? 'EUR'),
        revenue_net: Number(r.revenue_net ?? 0),
        cogs: Number(r.cogs ?? 0),
        margin: Number(r.margin ?? 0),
        allocated: Number(r.allocated ?? 0),
        available: Number(r.available ?? 0),
      });
    }
    return out;
  },

  /**
   * Take an order's margin (or part of it) as profit. The cash does not move — this records that
   * the money the order made has been claimed, with a date, a category and an undo.
   *
   * `allocatedOn` is the OPERATOR's local day and is required by the RPC: the DB session is UTC,
   * so a server-stamped date would read yesterday for a Greek operator before 03:00.
   */
  async allocateOrderProfit(input: {
    orderId: string;
    amount?: number | null;
    categoryId?: string | null;
    allocatedOn: string;
    notes?: string | null;
  }): Promise<{ allocated: number; available: number; allocation_id: string | null }> {
    const { data, error } = await (supabase as any).rpc('allocate_order_profit', {
      p_order_id: input.orderId,
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_allocated_on: input.allocatedOn,
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as { allocated?: number; available?: number; allocation_id?: string | null };
    return {
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      allocation_id: r.allocation_id ?? null,
    };
  },

  /**
   * What is takeable across ALL of one party's sales orders — the party-screen counterpart of
   * `orderProfitPositions`, and an aggregation of the very same per-order derivation rather than
   * a second answer to "how much may be taken". Refuses (22000) when the party's orders span more
   * than one currency: a cross-currency sum is a confident number in no currency at all.
   */
  async getPartyProfitPosition(workspaceId: string, party: { companyId?: string | null; contactId?: string | null }): Promise<PartyProfitPosition> {
    const { data, error } = await (supabase as any).rpc('get_party_profit_position', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.companyId ? null : (party.contactId ?? null),
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      currency: String(r.currency ?? 'EUR'),
      margin: Number(r.margin ?? 0),
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      order_count: Number(r.order_count ?? 0),
      orders: ((r.orders ?? []) as Array<Record<string, unknown>>).map((o) => ({
        order_id: String(o.order_id),
        order_number: (o.order_number as string | null) ?? null,
        available: Number(o.available ?? 0),
      })),
    };
  },

  /**
   * Take margin across a party's orders in one go — spread oldest-first, capped per order by the
   * same derivation, one `finance_profit_allocations` row per order. Never a party-level row: each
   * order has to keep telling the truth about itself, and each take stays separately reversible.
   *
   * `allocatedOn` is the OPERATOR's local day and is required by the RPC — same reason as
   * `allocateOrderProfit`.
   */
  async allocatePartyProfit(input: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    amount?: number | null;
    categoryId?: string | null;
    allocatedOn: string;
    notes?: string | null;
  }): Promise<{ allocated: number; available: number; currency: string; orders: Array<{ order_id: string; order_number: string | null; amount: number }> }> {
    const { data, error } = await (supabase as any).rpc('allocate_party_profit', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? null,
      p_contact_id: input.companyId ? null : (input.contactId ?? null),
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_allocated_on: input.allocatedOn,
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      allocated: Number(r.allocated ?? 0),
      available: Number(r.available ?? 0),
      currency: String(r.currency ?? 'EUR'),
      orders: ((r.orders ?? []) as Array<Record<string, unknown>>).map((o) => ({
        order_id: String(o.order_id),
        order_number: (o.order_number as string | null) ?? null,
        amount: Number(o.amount ?? 0),
      })),
    };
  },

  /** Undo one profit allocation. Soft — the row stays, marked reversed, so the trail survives. */
  async reverseProfitAllocation(allocationId: string): Promise<number> {
    const { data, error } = await (supabase as any).rpc('reverse_profit_allocation', { p_allocation_id: allocationId });
    if (error) throw error;
    return Number((data as { reversed?: number } | null)?.reversed ?? 0);
  },

  /**
   * "Profit taken" — allocations grouped by category, by the day they were TAKEN.
   *
   * Deliberately a different date basis from the per-party `profit_allocated` figure, which is
   * scoped by the order's date so that "earned" and "of which taken" describe the same orders.
   * This one answers a different question: what was drawn out of the business this period.
   */
  async reportProfitTaken(workspaceId: string, from: string, to: string): Promise<ProfitTakenRow[]> {
    const { data, error } = await (supabase as any).rpc('report_profit_taken', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as ProfitTakenRow[];
  },

  /**
   * Claimed against actually drawn — the two halves of taking profit, side by side.
   *
   * Allocating margin is a RECORD and moves nothing; the cash leaves only on a money-out payment.
   * Both facts existed and nothing compared them, so the one question an operator has at this point
   * — how much of what I have claimed is still sitting in the bank — had no answer anywhere.
   *
   * `drawn` counts money-out payments in the owner-distribution categories. A bill in one
   * category with no payment against it is an intention, not a drawing.
   */
  async getProfitDrawdown(workspaceId: string, from?: string | null, to?: string | null): Promise<{
    category_id: string | null; claimed: number; drawn: number; undrawn: number;
    /** Drawn beyond what has been claimed — an advance against future margin, not a negative balance. */
    over_drawn: number;
    currency: string;
    /** Claims and withdrawals in more than one currency: the comparison is not meaningful, say so. */
    mixed_currency: boolean;
  }> {
    const { data, error } = await (supabase as any).rpc('get_profit_drawdown', {
      p_workspace_id: workspaceId, p_from: from ?? null, p_to: to ?? null,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      category_id: (r.category_id as string | null) ?? null,
      claimed: Number(r.claimed ?? 0),
      drawn: Number(r.drawn ?? 0),
      undrawn: Number(r.undrawn ?? 0),
      over_drawn: Number(r.over_drawn ?? 0),
      currency: String(r.currency ?? 'EUR'),
      mixed_currency: !!r.mixed_currency,
    };
  },

  /** Profit already taken off an order (newest first) — the audit trail + undo list. */
  async listProfitAllocations(workspaceId: string, opts: { orderId?: string | null } = {}): Promise<ProfitAllocation[]> {
    let q = supabase.from('finance_profit_allocations').select('*')
      .eq('workspace_id', workspaceId)
      .order('allocated_on', { ascending: false });
    if (opts.orderId) q = q.eq('order_id', opts.orderId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as unknown as ProfitAllocation[];
  },

  /**
   * Gross margin earned on a customer, from the invoice lines' cost snapshots.
   *
   * `cost_coverage_pct` is the share of revenue whose line actually carries a cost — read the
   * margin against it, because lines with no cost snapshot look like 100% margin.
   */
  async getCustomerProfitability(workspaceId: string, party: {
    companyId?: string | null; contactId?: string | null; from?: string | null; to?: string | null;
  }): Promise<{
    revenue_net: number; cogs: number; gross_margin: number;
    gross_margin_pct: number | null; cost_coverage_pct: number | null;
    line_count: number; currency: string;
    /** Of that margin, how much has been taken as profit (non-reversed allocations). */
    profit_allocated: number;
    /** What is left to take. `gross_margin − profit_allocated`, never negative. */
    profit_unallocated: number;
  }> {
    const { data, error } = await supabase.rpc('report_customer_profitability', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.contactId ?? null,
      p_from: party.from ?? null,
      p_to: party.to ?? null,
    });
    if (error) throw error;
    return data as any;
  },
};
