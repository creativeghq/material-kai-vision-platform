import React, { useState } from 'react';
import { Loader2, Plus, Search, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import type { AdNetwork } from '@/modules/creative-studio/adDraft';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type AdPlace } from '../services/socialAdsService';

export const PlacePicker: React.FC<{
  workspaceId: string;
  network: AdNetwork;
  country?: string;
  regionsOnly?: boolean;
  places: AdPlace[];
  onChange: (places: AdPlace[]) => void;
  onError: (message: string) => void;
}> = ({ workspaceId, network, country, regionsOnly = false, places, onChange, onError }) => {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<AdPlace[] | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    setBusy(true);
    try {
      const all = await socialAdsService.searchPlaces(workspaceId, network, query, country);
      setFound(regionsOnly ? all.filter((p) => p.type === 'region') : all);
    } catch (e) {
      onError(errorSentence(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={regionsOnly ? 'Region' : 'City or region'} aria-label={regionsOnly ? 'Region' : 'City or region'} />
        <Button type="submit" variant="outline" disabled={busy || query.trim().length < 2}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Find
        </Button>
      </form>
      {found && !found.length && <p className="text-xs text-muted-foreground">Nothing found. Try the name in English.</p>}
      <div className="flex flex-wrap gap-2">
        {(found ?? []).filter((p) => !places.some((x) => x.key === p.key)).map((p) => (
          <Button key={`${p.type}${p.key}`} size="sm" variant="outline" onClick={() => onChange([...places, p])}>
            <Plus /> {p.name} ({p.type === 'city' ? 'City' : 'Region'})
          </Button>
        ))}
        {places.map((p) => (
          <Button key={p.key} size="sm" variant="secondary" onClick={() => onChange(places.filter((y) => y.key !== p.key))} aria-label={`Remove ${p.name}`}>
            <X /> {p.name}
          </Button>
        ))}
      </div>
    </div>
  );
};
