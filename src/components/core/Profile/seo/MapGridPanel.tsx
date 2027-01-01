import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, MapPin, Plus, Search, Trash2 } from 'lucide-react';

import { HubEmptyState, HubLead, HubSegmented } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { linkAndMapService, type MapGrid, type MapPlace, type MapPlaceOption } from '@/services/seo/linkAndMapService';
import { timeAgo } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';
import { MapGridFigure, mapLeaders } from './MapGridFigure';

const SIZES = [{ value: '3', label: '3 × 3' }, { value: '5', label: '5 × 5' }, { value: '7', label: '7 × 7' }] as const;
const SPACINGS = [300, 500, 1000, 2000, 5000];
const distance = (m: number) => (m < 1000 ? `${m} m` : `${m / 1000} km`);

const PlaceFinder: React.FC<{ websiteId: string; onSaved: () => Promise<void> }> = ({ websiteId, onSaved }) => {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<MapPlaceOption[] | null>(null);
  const act = async (work: () => Promise<void>, failed: string) => {
    setBusy(true);
    try { await work(); } catch (e) { toast({ title: failed, description: getErrorMessage(e), variant: 'destructive' }); } finally { setBusy(false); }
  };
  const search = () => act(async () => { setFound((await linkAndMapService.findPlaces(websiteId, query)).places); }, 'Search failed');
  const save = (p: MapPlaceOption) => act(async () => { await linkAndMapService.savePlace(websiteId, p); await onSaved(); }, 'Business not saved');
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <FormField label="Business Name on Google Maps" htmlFor="map-place" className="min-w-[14rem] flex-1">
          <Input id="map-place" value={query} onChange={(e) => setQuery(e.target.value)} />
        </FormField>
        <Button type="submit" variant="outline" disabled={busy || query.trim().length < 2}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Search className="mr-1.5 h-4 w-4" />}Find Business
        </Button>
      </form>
      {found?.length === 0 && <p className="text-sm text-muted-foreground">Google Maps shows no business for this name. Add the town to it.</p>}
      {found && found.length > 0 && (
        <ul className="divide-y divide-hairline rounded-sm border border-hairline">
          {found.map((p) => (
            <li key={p.cid} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{p.title}</div>
                <div className="truncate text-xs text-muted-foreground">{p.address ?? 'No address shown'}</div>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(p)}><Plus className="mr-1.5 h-4 w-4" />This Is Us</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** Keywords → Google Maps: the position of a business for one search, asked from points around it. */
export const MapGridPanel: React.FC<{ websiteId: string }> = ({ websiteId }) => {
  const { toast } = useToast();
  const [places, setPlaces] = useState<MapPlace[] | null>(null);
  const [grids, setGrids] = useState<MapGrid[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [placeId, setPlaceId] = useState('');
  const [adding, setAdding] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [size, setSize] = useState<'3' | '5' | '7'>('5');
  const [spacing, setSpacing] = useState('1000');
  const [cost, setCost] = useState<{ calls: number; max_credits: number | null } | null>(null);
  const [gridId, setGridId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, g] = await Promise.all([linkAndMapService.places(websiteId), linkAndMapService.grids(websiteId)]);
      setPlaces(p);
      setGrids(g);
      setPlaceId((cur) => (p.some((x) => x.id === cur) ? cur : p[0]?.id ?? ''));
      setError(null);
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, [websiteId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let live = true;
    linkAndMapService.estimateGrid(websiteId, Number(size)).then((c) => { if (live) setCost(c); }, () => { if (live) setCost(null); });
    return () => { live = false; };
  }, [websiteId, size]);

  const run = async () => {
    setBusy(true);
    try {
      const r = await linkAndMapService.runGrid(websiteId, { place_id: placeId, keyword: keyword.trim(), size: Number(size), spacing_m: Number(spacing) });
      await load();
      setGridId(r.grid_id);
    } catch (e) {
      toast({ title: 'Map not checked', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const p = places?.find((x) => x.id === placeId);
    if (!p || !window.confirm(`Remove ${p.title} and its map checks?`)) return;
    try {
      await linkAndMapService.removePlace(p.id);
      await load();
    } catch (e) {
      toast({ title: 'Business not removed', description: getErrorMessage(e), variant: 'destructive' });
    }
  };

  const ofPlace = grids.filter((g) => g.map_place_id === placeId);
  const grid = ofPlace.find((g) => g.id === gridId) ?? ofPlace[0];
  const leaders = grid ? mapLeaders(grid.points) : [];

  return (
    <Card className="dashboard-card">
      <CardHeader>
        <CardTitle>Google Maps Positions</CardTitle>
        <CardDescription>
          On Google Maps your position depends on where the person stands. This searches one phrase from points around your business and shows where you come up.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {error ? <p className="text-sm text-destructive">Could not load the map checks: {error}</p>
          : places == null ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          : places.length === 0 ? (
            <>
              <HubEmptyState icon={MapPin} title="Which business is yours?" description="Find it on Google Maps once. A website can have several shops." />
              <PlaceFinder websiteId={websiteId} onSaved={load} />
            </>
          ) : (
            <>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(); }}>
                <FormGrid cols={2}>
                  <FormField label="Business" htmlFor="map-business">
                    <div className="flex gap-1">
                      <Select value={placeId} onValueChange={(v) => { setPlaceId(v); setGridId(null); }}>
                        <SelectTrigger id="map-business"><SelectValue /></SelectTrigger>
                        <SelectContent>{places.map((p) => <SelectItem key={p.id} value={p.id}>{p.title}</SelectItem>)}</SelectContent>
                      </Select>
                      <Button type="button" size="icon" variant="ghost" aria-label="Add another business" onClick={() => setAdding((a) => !a)}><Plus className="h-4 w-4" /></Button>
                      <Button type="button" size="icon" variant="ghost" aria-label="Remove this business" onClick={() => void remove()}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </FormField>
                  <FormField label="Search Phrase" htmlFor="map-keyword"><Input id="map-keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} /></FormField>
                  <FormField label="Points"><div><HubSegmented aria-label="Points" options={SIZES} value={size} onChange={setSize} /></div></FormField>
                  <FormField label="Distance Between Points" htmlFor="map-spacing">
                    <Select value={spacing} onValueChange={setSpacing}>
                      <SelectTrigger id="map-spacing"><SelectValue /></SelectTrigger>
                      <SelectContent>{SPACINGS.map((m) => <SelectItem key={m} value={String(m)}>{distance(m)}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                </FormGrid>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" disabled={busy || keyword.trim().length < 2}>
                    {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <MapPin className="mr-1.5 h-4 w-4" />}Check the Map
                  </Button>
                  {cost && <span className="text-xs text-muted-foreground">{cost.calls} searches{cost.max_credits != null ? `, up to ${formatNumber(cost.max_credits)} credits, charged at the real cost` : ''}.</span>}
                </div>
              </form>
              {adding && <PlaceFinder websiteId={websiteId} onSaved={async () => { setAdding(false); await load(); }} />}
              {grid && (
                <div className="space-y-4 border-t border-hairline pt-4">
                  <FormField label="Saved Checks" htmlFor="map-saved">
                    <Select value={grid.id} onValueChange={setGridId}>
                      <SelectTrigger id="map-saved"><SelectValue /></SelectTrigger>
                      <SelectContent>{ofPlace.map((g) => <SelectItem key={g.id} value={g.id}>{g.keyword} · {g.size} × {g.size}, {distance(g.spacing_m)} · {timeAgo(g.created_at)}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                  <HubLead
                    lead={{ label: 'In the First Three', value: `${grid.top3} of ${grid.answered}`, help: 'Points where the business is among the first three places, which is what most people see.' }}
                    figures={[
                      { label: 'In the First 20', value: `${grid.found} of ${grid.answered}`, help: 'Points where the business appears among the first 20 places.' },
                      ...(grid.answered < grid.points.length ? [{ label: 'No Answer', value: String(grid.points.length - grid.answered), help: 'Points Google did not answer. The position there is unknown.', note: grid.error ?? undefined, tone: 'attention' as const }] : []),
                    ]}
                  />
                  <MapGridFigure size={grid.size} points={grid.points} />
                  {leaders.length > 0 && (
                    <p className="text-sm text-muted-foreground">
                      First place: {leaders.map(([name, n]) => `${name} (${n} of ${grid.answered})`).join(', ')}.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
      </CardContent>
    </Card>
  );
};
