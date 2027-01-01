import { SkuTableCard } from './SkuTableCard';
import type { SkuTable } from './productSkuTable';
import type { ProductTablesLoad } from './useProductTables';

interface Props {
  load: ProductTablesLoad;
  tables: SkuTable[];
  hexByName: Record<string, string>;
}

export function ProductSkuTables({ load, tables, hexByName }: Props) {
  if (load.kind === 'loading') return null;
  if (load.kind === 'failed') {
    return (
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold text-destructive">Item tables could not be loaded</span>
        {' '}— this is not a statement that the product has none. {load.reason}
      </p>
    );
  }
  if (tables.length === 0 && load.hidden === 0) return null;
  return (
    <div className="space-y-4">
      {tables.map(t => <SkuTableCard key={t.id} table={t} hexByName={hexByName} />)}
      {load.hidden > 0 && (
        <p className="text-xs text-muted-foreground">
          {`${load.hidden} raw table fragment${load.hidden === 1 ? '' : 's'} read from the source PDF ${load.hidden === 1 ? 'is' : 'are'} not shown.`}
          {load.capped && ' Only the first tables were loaded.'}
        </p>
      )}
    </div>
  );
}
