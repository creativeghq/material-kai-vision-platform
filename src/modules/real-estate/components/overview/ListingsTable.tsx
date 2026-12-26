import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Globe } from 'lucide-react';

import { HubMaterialImage } from '@/components/core/hub';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';
import { displayValue } from '@/utils/labelCase';
import { formatMoney } from '@/utils/decimal';
import { propertyName } from '@/utils/propertyLabel';
import type { PropertyListItem } from '../../services/realEstateService';
import { StateBadge } from '../StateBadge';

const PER_PAGE = 12;

export const placeOf = (r: PropertyListItem) => [r.town, r.region].filter(Boolean).join(', ');

/** Every listing with its picture first. */
export const ListingsTable: React.FC<{ rows: PropertyListItem[]; covers: Record<string, string>; perPage?: number }> = ({ rows, covers, perPage = PER_PAGE }) => {
  const [page, setPage] = useState(1);
  const at = clampPage(page, rows.length, perPage);
  useEffect(() => { setPage(1); }, [rows]);
  return (
    <div className="overflow-hidden rounded-[1.25rem] border border-hairline bg-card">
      <div className="table-scroll">
        <table className="w-full min-w-[760px] text-base">
          <thead>
            <tr>
              <th className="px-4 py-3 text-left">Listing</th>
              <th className="px-4 py-3 text-left">Place</th>
              <th className="px-4 py-3 text-left">Type</th>
              <th className="px-4 py-3 text-right">Views</th>
              <th className="px-4 py-3 text-left">Status</th>
              <th className="px-4 py-3 text-right">Price</th>
            </tr>
          </thead>
          <tbody>
            {paginate(rows, at, perPage).map((r) => (
              <tr key={r.id} className="border-t border-hairline hover:bg-surface-hover">
                <td className="px-4 py-2.5">
                  <Link to={`/properties/${r.id}`} className="flex items-center gap-3.5 hover:text-primary">
                    <HubMaterialImage src={covers[r.id]} className="h-12 w-16 shrink-0 rounded-xs" iconClassName="h-5 w-5" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{propertyName(r)}</span>
                      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        {r.reference_code ? `#${r.reference_code}` : 'No reference'}
                        {r.is_public && <><Globe aria-hidden="true" className="h-3.5 w-3.5" />Public</>}
                      </span>
                    </span>
                  </Link>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground"><span className="block truncate">{placeOf(r) || '—'}</span></td>
                <td className="whitespace-nowrap px-4 py-2.5">
                  {displayValue(r.property_type)}
                  <span className="block text-sm text-muted-foreground">{displayValue(r.transaction_type)}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5"><Eye aria-hidden="true" className="h-4 w-4" />{r.view_count ?? 0}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-2.5"><StateBadge value={r.listing_status} /></td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums">{r.price == null ? '—' : formatMoney(r.price, r.currency || 'EUR', { decimals: 0 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TablePagination page={at} pageSize={perPage} total={rows.length} onPageChange={setPage} label="listings" />
    </div>
  );
};
