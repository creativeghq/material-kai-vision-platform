import React from 'react';
import { formatMoney } from '@/utils/decimal';
import { Link } from 'react-router-dom';
import { Building2, MapPin, BedDouble, Bath, Ruler } from 'lucide-react';
import type { PublicListingCard } from '../services/realEstateService';
import { NoneYet } from '@/components/core/hub/NoneYet';

const money = (n: number | null, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0, fallback: 'On request' });

/** Public listing cards linking to the `/p/:token` page. Shared by Discovery + the agency profile tab. */
export const PropertyCardGrid: React.FC<{ listings: PublicListingCard[] }> = ({ listings }) => {
  if (!listings.length) return <p className="py-12 text-center text-base text-muted-foreground"><NoneYet>No listings found.</NoneYet></p>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {listings.map((l) => {
        const loc = [l.town, l.region].filter(Boolean).join(', ');
        return (
          <Link key={l.id} to={`/p/${l.public_listing_token}`} className="panel-interactive group overflow-hidden rounded-[var(--radius-panel)] border border-hairline bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <div className="aspect-[4/3] w-full overflow-hidden bg-[hsl(var(--material-empty))]">
              {l.cover_url
                ? <img src={l.cover_url} alt={l.title ?? ''} className="h-full w-full object-cover transition-transform duration-500 motion-safe:group-hover:scale-105" />
                : <div className="flex h-full items-center justify-center"><Building2 className="h-8 w-8 text-muted-foreground" /></div>}
            </div>
            <div className="p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium">{l.title || 'Listing'}</span>
                <span className="shrink-0 text-lg font-medium tracking-tight tabular-nums">{money(l.price, l.currency)}</span>
              </div>
              {loc && <div className="mt-0.5 flex items-center gap-1 truncate text-sm text-muted-foreground"><MapPin className="h-4 w-4" /> {loc}</div>}
              <div className="mt-2 flex flex-wrap gap-3 text-sm text-muted-foreground">
                {l.bedrooms != null && <span className="flex items-center gap-1"><BedDouble className="h-4 w-4" />{l.bedrooms}</span>}
                {l.bathrooms != null && <span className="flex items-center gap-1"><Bath className="h-4 w-4" />{l.bathrooms}</span>}
                {(l.area_built ?? l.plot_area) != null && <span className="flex items-center gap-1"><Ruler className="h-4 w-4" />{l.area_built ?? l.plot_area} m²</span>}
                <span className="ml-auto capitalize">{String(l.transaction_type || '').replace('_', ' ')}</span>
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
};
