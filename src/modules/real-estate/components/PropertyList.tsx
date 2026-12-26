import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';

import { FilterBar, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { HubDataTable, HubEmptyState, type HubColumn } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';

/** Loads one workspace list. `error` means the answer is unknown, so a pane never shows it as an empty list. */
export function useWorkspaceLoad<T>(ws: string | null, fetcher: (ws: string) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(ws);
  latest.current = ws;
  const load = useCallback(() => {
    if (!ws) return;
    setError(null);
    fetcher(ws)
      .then((r) => { if (latest.current === ws) setData(r); })
      .catch((e) => { if (latest.current === ws) setError((e as Error).message); });
  }, [ws, fetcher]);
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, load };
}

/** What a pane shows before it has rows: the spinner, or the failure with its retry. */
export const LoadState: React.FC<{ error: string | null; title: string; unknown: string; onRetry: () => void }> = ({ error, title, unknown, onRetry }) => (error ? (
  <HubEmptyState variant="error" title={title} description={`${error}. ${unknown}`}
    action={<Button variant="outline" onClick={onRetry}><RefreshCw className="h-4 w-4" />Retry</Button>} />
) : (
  <div className="flex items-center justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
));

export const NoMatches: React.FC<{ noun: string; onReset: () => void }> = ({ noun, onReset }) => (
  <HubEmptyState variant="filtered" title={`No ${noun} match your filters`} description="Widen the search or clear a filter to see the rest."
    action={<Button variant="outline" onClick={onReset}><X className="h-4 w-4" />Clear filters</Button>} />
);

/** Filters, then one open table: the body of every Real Estate list. */
export function PropertyList<Row>({ rows, groups, columns, rowId, noun, actions, onRowClick }: {
  rows: Row[];
  /** Memoized. A text field with the key `q` becomes the search box. */
  groups: FilterGroupDef[];
  columns: HubColumn<Row>[];
  rowId: (row: Row) => string;
  /** Lower-case plural, for the search box, the count and the empty state. */
  noun: string;
  actions?: React.ReactNode;
  onRowClick?: (row: Row) => void;
}) {
  const { values, setValues, filtered, previewCount, reset } = useFilters<Row>(rows, groups);
  const [page, setPage] = useState(1);
  const at = clampPage(page, filtered.length);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterBar groups={groups} values={values} onChange={setValues} previewCount={previewCount}
          title={`Filter ${noun}`} searchPlaceholder={`Search ${noun}…`} />
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {filtered.length === 0 ? <NoMatches noun={noun} onReset={reset} /> : (
        <div>
          <HubDataTable rows={paginate(filtered, at)} columns={columns} rowId={rowId} onRowClick={onRowClick}
            className="rounded-none border-0 bg-transparent" />
          <TablePagination page={at} total={filtered.length} onPageChange={setPage} label={noun} />
        </div>
      )}
    </div>
  );
}
