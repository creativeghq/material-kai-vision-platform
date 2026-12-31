import React, { useMemo, useState } from 'react';
import { Ban, Search, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';

import { GOOGLE_ADS_MATCH_TYPES, type GoogleAdsMatchType } from '../campaignSpec';
import { errorSentence, googleAdsService, isOutcomeUnknown, type GoogleAdsSearchTermRow } from '../services/googleAdsService';
import {
  LoadError, LoadingBlock, NotConnected, NUM_CELL, NUM_HEAD, WindowSelect, count, enumLabel, isUsable, money,
  reportCapNote, useGoogleAdsReport, type GoogleAdsTabContext, type WindowValue,
} from './shared';

const keyOf = (r: GoogleAdsSearchTermRow) => `${r.campaign_id}|${r.ad_group}|${r.search_term}`;

export const SearchTermsTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const usable = isUsable(ctx.connection);
  const { toast } = useToast();
  const [windowDays, setWindowDays] = useState<WindowValue>('30');
  const report = useGoogleAdsReport(ctx.workspaceId, 'search_terms', Number(windowDays), usable);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [matchType, setMatchType] = useState<GoogleAdsMatchType>('EXACT');
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => report.data?.rows ?? [], [report.data]);
  const chosen = useMemo(() => rows.filter((r) => selected.has(keyOf(r))), [rows, selected]);
  const byCampaign = useMemo(() => {
    const map = new Map<string, { name: string; terms: Set<string> }>();
    for (const r of chosen) {
      const entry = map.get(r.campaign_id) ?? { name: r.campaign, terms: new Set<string>() };
      entry.terms.add(r.search_term);
      map.set(r.campaign_id, entry);
    }
    return map;
  }, [chosen]);

  if (!usable) return <NotConnected ctx={ctx} />;

  const currency = report.data?.currency_code ?? ctx.connection?.currency_code;
  const allSelected = rows.length > 0 && chosen.length === rows.length;
  const toggle = (key: string, on: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    if (on) next.add(key); else next.delete(key);
    return next;
  });

  const addNegatives = async () => {
    setBusy(true);
    let added = 0;
    const problems: string[] = [];
    let unknown = false;
    for (const [campaignId, entry] of byCampaign) {
      try {
        const res = await googleAdsService.addNegativeKeywords(
          ctx.workspaceId, campaignId, [...entry.terms].map((text) => ({ text, match_type: matchType })),
        );
        added += res.added;
      } catch (e) {
        unknown = unknown || isOutcomeUnknown(e);
        problems.push(`${entry.name}: ${errorSentence(e)}`);
      }
    }
    setBusy(false);
    setDialogOpen(false);
    if (problems.length) {
      toast({
        title: unknown ? 'Outcome unknown for some campaigns' : 'Some negative keywords were not added',
        description: `${added} added. ${problems.join(' ')}`,
        variant: 'destructive',
      });
    } else {
      toast({ title: 'Negative keywords added', description: `${added} added across ${byCampaign.size} ${byCampaign.size === 1 ? 'campaign' : 'campaigns'}.` });
      setSelected(new Set());
    }
    report.reload();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>Search Terms</CardTitle>
            <CardDescription>What people actually typed before an ad showed, by cost over the complete days of the window (ending yesterday).{reportCapNote(rows.length)}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <WindowSelect value={windowDays} onChange={(v) => { setWindowDays(v); setSelected(new Set()); }} />
            <Button variant="outline" disabled={chosen.length === 0} onClick={() => setDialogOpen(true)}>
              <Ban /> Add as Negative Keywords{chosen.length > 0 ? ` (${chosen.length})` : ''}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {report.loading ? (
            <LoadingBlock text="Loading search terms" />
          ) : report.error ? (
            <LoadError what="the search terms" message={report.error} onRetry={report.reload} />
          ) : rows.length === 0 ? (
            <HubEmptyState
              icon={Search}
              title="No search terms in this window"
              description="Google reported no searches that triggered an ad. Terms appear once an enabled campaign gets impressions."
              action={<Button variant="outline" onClick={() => ctx.goToTab('google')}>Open Performance</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all search terms"
                      checked={allSelected ? true : chosen.length > 0 ? 'indeterminate' : false}
                      onCheckedChange={(v) => setSelected(v === true ? new Set(rows.map(keyOf)) : new Set())}
                    />
                  </TableHead>
                  <TableHead>Search Term</TableHead>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Ad Group</TableHead>
                  <TableHead className={NUM_HEAD}>Cost</TableHead>
                  <TableHead className={NUM_HEAD}>Clicks</TableHead>
                  <TableHead className={NUM_HEAD}>Conversions</TableHead>
                  <TableHead>Added / Excluded</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const key = keyOf(row);
                  return (
                    <TableRow key={key}>
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${row.search_term}`}
                          checked={selected.has(key)}
                          onCheckedChange={(v) => toggle(key, v === true)}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{row.search_term}</TableCell>
                      <TableCell>{row.campaign}</TableCell>
                      <TableCell>{row.ad_group}</TableCell>
                      <TableCell className={NUM_CELL}>{money(row.cost, currency)}</TableCell>
                      <TableCell className={NUM_CELL}>{count(row.clicks)}</TableCell>
                      <TableCell className={NUM_CELL}>{count(row.conversions)}</TableCell>
                      <TableCell>{enumLabel(row.added_or_excluded)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!busy) setDialogOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add as negative keywords</DialogTitle>
            <DialogDescription>
              {chosen.length} search {chosen.length === 1 ? 'term' : 'terms'} will be blocked in {byCampaign.size} {byCampaign.size === 1 ? 'campaign' : 'campaigns'}. Ads in those campaigns stop
              showing for matching searches as soon as Google applies the change.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Match Type" hint="Exact blocks only that search; phrase blocks searches containing it; broad blocks any search with all its words.">
            <Select value={matchType} onValueChange={(v) => setMatchType(v as GoogleAdsMatchType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {GOOGLE_ADS_MATCH_TYPES.map((m) => <SelectItem key={m} value={m}>{enumLabel(m)}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm text-muted-foreground">
            {[...byCampaign.entries()].map(([id, entry]) => (
              <li key={id}>
                <span className="font-semibold text-foreground">{entry.name}</span>: {[...entry.terms].join(', ')}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDialogOpen(false)}><X />Cancel</Button>
            <Button disabled={busy || chosen.length === 0} onClick={() => { void addNegatives(); }}>Add Negative Keywords</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
