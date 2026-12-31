import { supabase } from '@/integrations/supabase/client';
import type { VatReportRow, VatByCodeRow, MyDataReconRow, IntrastatRow, MyfRow } from './types/report';

export const taxReportsMethods = {
  /** VAT analysis (ΦΠΑ): output by rate + input, each net of credit notes. */
  async getVatReport(workspaceId: string, from: string, to: string): Promise<VatReportRow[]> {
    const { data, error } = await supabase.rpc('finance_vat_report', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as VatReportRow[];
  },

  /** VAT analysis by myDATA classification CODE (complements VAT-by-rate). */
  async getVatByCode(workspaceId: string, from: string, to: string): Promise<VatByCodeRow[]> {
    const { data, error } = await supabase.rpc('finance_vat_by_code', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as VatByCodeRow[];
  },

  /** myDATA reconciliation: every issued legal doc bucketed by its AADE state. */
  async getMyDataReconciliation(workspaceId: string, from: string, to: string): Promise<MyDataReconRow[]> {
    const { data, error } = await supabase.rpc('finance_mydata_reconciliation', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as MyDataReconRow[];
  },

  /**
   * Intrastat — the monthly statistical return for goods crossing an intra-EU border.
   *
   * Flattened to one row per commodity code / partner / origin so it drops straight into the
   * generic report table and its CSV export. The RPC also returns how many in-scope lines had NO
   * commodity code or NO weight; those are surfaced as a warning rather than dropped, because a
   * return that is quietly short is worse than one that says what it is missing.
   */
  async reportIntrastat(
    workspaceId: string, from: string, to: string, direction: 'dispatch' | 'arrival',
  ): Promise<{ rows: IntrastatRow[]; unclassified: number; unclassifiedValue: number; unweighed: number }> {
    const { data, error } = await supabase.rpc('get_intrastat_lines', {
      p_workspace_id: workspaceId, p_from: from, p_to: to, p_direction: direction,
    });
    if (error) throw error;
    const r = (data ?? {}) as Record<string, unknown>;
    return {
      rows: (r.rows ?? []) as IntrastatRow[],
      unclassified: Number(r.unclassified_lines ?? 0),
      // What the omission is WORTH. A line count reads as housekeeping; the value is the size of
      // the hole in a statutory declaration.
      unclassifiedValue: Number(r.unclassified_value ?? 0),
      unweighed: Number(r.unweighed_lines ?? 0),
    };
  },

  async reportMyf(workspaceId: string, from: string, to: string): Promise<MyfRow[]> {
    const { data, error } = await supabase.rpc('report_myf', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as MyfRow[];
  },
};
