import React, { useEffect, useMemo, useState } from 'react';
import { RotateCw, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';
import {
  HubDataTable, HubEmptyState, HubFilterSelect, HubResetFilters, HubToolbar, HUB_FILTER_ALL, useHubTable,
  type HubColumn, type HubSort, type HubTableField,
} from '@/components/core/hub';

interface StockListProps<Row> {
  rows: readonly Row[];
  rowId: (row: Row) => string;
  columns: HubColumn<Row>[];
  /** Search, filter and sort sources. Must be stable: a module const or a memo. */
  fields: readonly HubTableField<Row>[];
  /** Plural noun for the pager and the messages: "items". */
  noun: string;
  loading?: boolean;
  /** The sentence for a read that failed. Set it and the table says so instead of "none". */
  failed?: string | null;
  onRetry?: () => void;
  empty: { icon: LucideIcon; title: string; description: string; action?: React.ReactNode };
  searchPlaceholder?: string;
  /** Extra controls before the filters, such as a warehouse picker. */
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  sort?: HubSort;
  onRowClick?: (row: Row) => void;
  note?: React.ReactNode;
  /** The rows on this page, and every row the search and filters leave. Must be stable. */
  onShown?: (page: Row[], all: Row[]) => void;
  /** Set when a filter outside this list has already narrowed `rows`. */
  outerFilter?: { total: number; onReset: () => void };
}

/** The one way a Warehouse tab shows a list: search and filters, then a single table. */
export function StockList<Row>({
  rows, rowId, columns, fields, noun, loading, failed, onRetry, empty, searchPlaceholder, leading, actions, sort, onRowClick, note,
  onShown, outerFilter,
}: StockListProps<Row>) {
  const table = useHubTable(rows, fields, sort);
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [table.search, table.filters]);
  useEffect(() => { setPage((p) => clampPage(p, table.rows.length)); }, [table.rows.length]);

  const sortable = useMemo(() => new Set(fields.filter((f) => f.sortValue).map((f) => f.id)), [fields]);
  const cols = useMemo(() => columns.map((c) => ({ ...c, sortable: sortable.has(c.id) })), [columns, sortable]);
  const searchable = fields.some((f) => f.searchText);
  const hasRows = (rows.length > 0 || !!outerFilter) && !failed;
  const shown = useMemo(() => (failed ? [] : paginate(table.rows, page)), [failed, table.rows, page]);
  useEffect(() => { onShown?.(shown, table.rows); }, [onShown, shown, table.rows]);
  const total = outerFilter?.total ?? rows.length;

  return (
    <div className="min-w-0 space-y-3">
      {(hasRows || leading || actions) && (
        <HubToolbar
          className="border-0 bg-transparent px-0"
          search={table.search}
          onSearchChange={searchable && hasRows ? table.setSearch : undefined}
          searchPlaceholder={searchPlaceholder ?? `Search ${noun}`}
          filters={<>
            {leading}
            {hasRows && fields.filter((f) => f.filterValue && (table.filterOptions[f.id]?.length ?? 0) > 2).map((f) => (
              <HubFilterSelect
                key={f.id}
                label={f.filterLabel ?? f.id}
                value={table.filters[f.id] ?? HUB_FILTER_ALL}
                options={table.filterOptions[f.id]}
                onChange={(v) => table.setFilter(f.id, v)}
              />
            ))}
            <HubResetFilters count={table.activeFilterCount} onReset={table.reset} />
          </>}
          actions={actions}
        />
      )}
      <HubDataTable
        rows={shown}
        columns={cols}
        rowId={rowId}
        loading={loading && rows.length === 0}
        sort={table.sort}
        onSortChange={table.setSort}
        onRowClick={onRowClick}
        empty={failed ? (
          <HubEmptyState
            variant="error" title="This could not be loaded" description={failed}
            action={onRetry && <Button size="sm" variant="outline" onClick={onRetry}><RotateCw className="h-4 w-4" />Try again</Button>}
          />
        ) : total > 0 ? (
          <HubEmptyState
            variant="filtered" icon={empty.icon} title={`No ${noun} match`}
            description={`There are ${total} here. The search or the filters leave them out.`}
            action={<Button size="sm" variant="outline" onClick={() => { table.reset(); outerFilter?.onReset(); }}><X className="h-4 w-4" />Clear filters</Button>}
          />
        ) : <HubEmptyState icon={empty.icon} title={empty.title} description={empty.description} action={empty.action} />}
      />
      {!failed && <TablePagination className="border-t-0 px-0" page={page} total={table.rows.length} onPageChange={setPage} label={noun} />}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}
