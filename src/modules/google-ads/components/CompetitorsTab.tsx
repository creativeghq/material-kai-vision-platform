import React, { useState } from 'react';
import { Binoculars, ExternalLink, FilterX, Loader2, Plus, Search } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { CountryCombobox } from '@/components/core/CountryCombobox';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';
import { ORIGIN_COUNTRY_OPTIONS } from '@/lib/originCountries';
import { formatDate } from '@/utils/datetime';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type LibraryAd, type LibrarySearch } from '../services/socialAdsService';
import { LoadError, NUM_CELL, NUM_HEAD, count, enumLabel, type GoogleAdsTabContext } from './shared';

const STATUS: Record<LibrarySearch['status'], string> = { ACTIVE: 'Running Now', INACTIVE: 'Stopped', ALL: 'All' };

export const CompetitorsTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('');
  const [status, setStatus] = useState<LibrarySearch['status']>('ACTIVE');
  const [exact, setExact] = useState(false);
  const [found, setFound] = useState<{ ads: LibraryAd[]; next: string | null; search: LibrarySearch } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; retry: () => void } | null>(null);

  const run = async (search: LibrarySearch) => {
    setBusy(true);
    setError(null);
    try {
      const res = await socialAdsService.searchLibrary(ctx.workspaceId, search);
      setFound((prev) => ({ ads: [...(search.cursor && prev ? prev.ads : []), ...res.ads], next: res.next_cursor, search }));
    } catch (e) {
      setError({ message: errorSentence(e), retry: () => { void run(search); } });
    } finally {
      setBusy(false);
    }
  };
  const fresh = (): LibrarySearch => ({ query: query.trim(), countries: country ? [country] : [], status, exact });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Competitor Ads</CardTitle>
        <CardDescription>
          Ads other companies run on Facebook and Instagram, from Meta's public library. It holds ads shown in the EU or the UK in the last year.
          An ad that has been running for months usually works.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(fresh()); }}>
          <FormGrid cols={3}>
            <FormField label="Company or Product" hint="In the language of the ads.">
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A company name or a product" />
            </FormField>
            <FormField label="Country">
              <CountryCombobox options={ORIGIN_COUNTRY_OPTIONS} value={country} onChange={setCountry} allowUnset placeholder="Any country" triggerClassName="w-full" />
            </FormField>
            <FormField label="Status">
              <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(STATUS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          </FormGrid>
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" disabled={busy || query.trim().length < 2}>{busy ? <Loader2 className="animate-spin" /> : <Search />} Search</Button>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={exact} onCheckedChange={(v) => setExact(v === true)} /> These exact words together</label>
          </div>
        </form>
      </CardContent>
      {error && <LoadError what="other companies' ads" message={error.message} onRetry={error.retry} />}
      {found && !error && (
        <div className="border-t border-hairline">
          {found.ads.length === 0 && !found.next ? (
            <HubEmptyState
              variant="filtered"
              icon={Binoculars}
              title="No ads match this search"
              description="Try fewer words, another country, or ads that have stopped."
              action={<Button variant="outline" onClick={() => { setCountry(''); setExact(false); setStatus('ALL'); void run({ query: found.search.query, countries: [], status: 'ALL', exact: false }); }}><FilterX /> Search Everything</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Company</TableHead>
                  <TableHead>Ad Text</TableHead>
                  <TableHead>Where</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead className={NUM_HEAD}>People Reached, EU</TableHead>
                  <TableHead className="w-28"><span className="sr-only">Open</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {found.ads.map((a) => (
                  <TableRow key={a.ad_id}>
                    <TableCell className="font-medium">
                      {a.company ?? '—'}
                      {a.page_id && a.page_id !== found.search.page_ids?.[0] && (
                        <Button variant="link" size="sm" className="mt-1 flex h-auto justify-start p-0 text-xs" disabled={busy} onClick={() => { void run({ ...found.search, page_ids: [a.page_id!], cursor: undefined }); }}>
                          <Search /> Only This Company
                        </Button>
                      )}
                    </TableCell>
                    <TableCell className="max-w-lg"><p className="line-clamp-4 whitespace-pre-line text-sm">{a.text ?? '—'}</p></TableCell>
                    <TableCell>{a.platforms.length ? a.platforms.map((p) => enumLabel(p)).join(', ') : '—'}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {a.started ? formatDate(a.started) : '—'}
                      {a.stopped && <p className="text-xs text-muted-foreground">Stopped {formatDate(a.stopped)}</p>}
                    </TableCell>
                    <TableCell className={NUM_CELL}>{count(a.people_reached_eu)}</TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" variant="outline"><a href={a.url} target="_blank" rel="noreferrer"><ExternalLink /> See the Ad</a></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {found.next && (
            <div className="flex justify-center border-t border-hairline p-3">
              <Button variant="outline" disabled={busy} onClick={() => { void run({ ...found.search, cursor: found.next! }); }}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Show More</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
