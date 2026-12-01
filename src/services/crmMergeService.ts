import { supabase } from '@/integrations/supabase/client';

import type { MergeMove } from './crmMergeLabels';

export { mergeFieldLabel, mergeTableLabel, summarizeMoves } from './crmMergeLabels';
export type { MergeMove };

export type MergeRecordType = 'contact' | 'company';

export interface MergeResult {
  preview?: boolean;
  blocked?: string;
  merge_id?: string;
  survivor_id?: string;
  merged_id?: string;
  merged_name?: string | null;
  moved?: MergeMove[];
  dropped?: MergeMove[];
  filled?: string[];
  not_carried?: string[];
  not_kept?: string[];
  phones_added?: string[];
}

export interface DuplicateParty { id: string; name: string; email: string | null; phone: string | null; vat_number: string | null; city: string | null }
export interface DuplicatePair { a: DuplicateParty; b: DuplicateParty; reasons: string[] }

async function call(recordType: MergeRecordType, survivorId: string, mergedId: string, apply: boolean): Promise<MergeResult> {
  const { data, error } = await supabase.rpc('merge_crm_records', {
    p_record_type: recordType, p_survivor_id: survivorId, p_merged_id: mergedId, p_apply: apply,
  });
  if (error) throw new Error(error.message);
  return (data ?? {}) as MergeResult;
}

export const crmMergeService = {
  /** The real merge, rolled back: exactly what applying would move, drop and fill. */
  preview: (recordType: MergeRecordType, survivorId: string, mergedId: string) => call(recordType, survivorId, mergedId, false),
  merge: (recordType: MergeRecordType, survivorId: string, mergedId: string) => call(recordType, survivorId, mergedId, true),
  /** Likely twins: same name or VAT, or a shared email/phone where the names also start alike. */
  async candidates(workspaceId: string, recordType: MergeRecordType, recordId?: string, limit = 50): Promise<DuplicatePair[]> {
    const { data, error } = await supabase.rpc('crm_duplicate_candidates', {
      p_workspace_id: workspaceId, p_record_type: recordType, p_record_id: recordId ?? undefined, p_limit: limit,
    });
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as DuplicatePair[];
  },
  /** Where a merged-away id now lives, so an old link lands on the surviving record. */
  async survivorOf(recordType: MergeRecordType, mergedId: string): Promise<string | null> {
    let id = mergedId;
    for (let hop = 0; hop < 5; hop++) {
      const { data, error } = await supabase
        .from('crm_merges').select('survivor_id').eq('record_type', recordType).eq('merged_id', id)
        .order('merged_at', { ascending: false }).limit(1).maybeSingle();
      if (error || !data) return hop === 0 ? null : id;
      id = data.survivor_id;
    }
    return id;
  },
};
