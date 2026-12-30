/** Value vocabularies — the frontend reader for `public.reference_vocabularies` (issue #370). */
import { supabase } from '@/integrations/supabase/client';

export interface VocabularyTerm {
  value: string;
  label: string;
  group_key: string | null;
  group_label: string | null;
  sort_order: number;
  /** Free-form extras for the term, e.g. sourcing_markets rows carry language_code / language_name. */
  metadata?: Record<string, unknown> | null;
}

export class VocabularyStoreUnavailable extends Error {
  constructor(key: string, cause: string) {
    super(`Vocabulary store unavailable while loading "${key}": ${cause}`);
    this.name = 'VocabularyStoreUnavailable';
  }
}

/** Vocabularies change at admin speed; one fetch per key per session is plenty. */
const inflight = new Map<string, Promise<VocabularyTerm[]>>();

/**
 * Every active term of one vocabulary, in `sort_order`.
 * @throws VocabularyStoreUnavailable when the table cannot be read.
 */
export function loadVocabulary(vocabularyKey: string): Promise<VocabularyTerm[]> {
  const cached = inflight.get(vocabularyKey);
  if (cached) return cached;

  const p = (async () => {
    const { data, error } = await supabase
      .from('reference_vocabularies')
      .select('value, label, group_key, group_label, sort_order, metadata')
      .eq('vocabulary_key', vocabularyKey)
      .eq('active', true)
      .order('sort_order', { ascending: true });

    if (error) {
      inflight.delete(vocabularyKey); // a failed fetch must not be cached as an answer
      throw new VocabularyStoreUnavailable(vocabularyKey, error.message);
    }
    return (data ?? []) as VocabularyTerm[];
  })();

  inflight.set(vocabularyKey, p);
  return p;
}

/** The vocabulary key for the B2B sourcing markets — the 30 the search actually sweeps. */
export const SOURCING_MARKETS = 'sourcing_markets';
