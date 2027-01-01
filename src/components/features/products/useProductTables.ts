import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import { type SkuTable, toSkuTable } from './productSkuTable';

const MAX_TABLES = 60;

export type ProductTablesLoad =
  | { kind: 'loading' }
  | { kind: 'loaded'; tables: SkuTable[]; hidden: number; capped: boolean }
  | { kind: 'failed'; reason: string };

export function useProductTables(productId: string, canSeeInternal = false): ProductTablesLoad {
  const [load, setLoad] = useState<ProductTablesLoad>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    setLoad({ kind: 'loading' });
    supabase
      .from('product_tables')
      .select('id, headers, table_data, extractor, metadata, created_at')
      .eq('product_id', productId)
      .order('created_at', { ascending: true })
      .limit(MAX_TABLES)
      .then(({ data, error }) => {
        if (!live) return;
        if (error) { setLoad({ kind: 'failed', reason: error.message }); return; }
        const rows = data ?? [];
        const tables = rows.map(r => toSkuTable(r, canSeeInternal)).filter((t): t is SkuTable => t !== null);
        setLoad({ kind: 'loaded', tables, hidden: rows.length - tables.length, capped: rows.length >= MAX_TABLES });
      }, (e: unknown) => {
        if (live) setLoad({ kind: 'failed', reason: e instanceof Error ? e.message : 'request failed' });
      });
    return () => { live = false; };
  }, [productId, canSeeInternal]);
  return load;
}
