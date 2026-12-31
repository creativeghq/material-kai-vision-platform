import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Palette } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { brandPageUrl } from '@/utils/brandPage';

import { creativeStudioService, type BrandWebsite } from '../services/creativeStudioService';

/** What the agent is told, so it does not ask again which brand this is for. */
export const brandForAgent = (site: BrandWebsite | null): string => (site ? ` Use the brand of ${site.name} (website_id ${site.id}).` : '');

/** Whose brand this is made in, by website name. `siteId` undefined is the default website; null is the company. */
export const BrandPicker: React.FC<{
  workspaceId: string; siteId: string | null | undefined; onPick: (site: BrandWebsite) => void; busy?: boolean;
}> = ({ workspaceId, siteId, onPick, busy }) => {
  const [sites, setSites] = useState<BrandWebsite[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    creativeStudioService.listWebsites(workspaceId)
      .then((rows) => { if (live) setSites(rows); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [workspaceId]);

  if (error) return <p className="text-sm text-destructive">Could not read your brands: {error}</p>;
  if (!sites) return null;
  const current = siteId === undefined ? sites[0] : sites.find((s) => s.id === siteId);
  const choose = sites.length > 1 || (sites.length === 1 && !current);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Brand</span>
      {choose ? (
        <Select value={current?.id ?? ''} disabled={busy} onValueChange={(id) => { const site = sites.find((s) => s.id === id); if (site) onPick(site); }}>
          <SelectTrigger aria-label="Brand" className="w-56"><SelectValue placeholder="Company" /></SelectTrigger>
          <SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
      ) : <span>{current?.name ?? 'Company'}</span>}
      <Button asChild size="sm" variant="outline"><Link to={brandPageUrl(current?.id)}><Palette className="h-4 w-4" />Edit Brand</Link></Button>
    </div>
  );
};
