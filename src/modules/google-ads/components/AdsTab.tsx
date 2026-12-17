import React, { useState } from 'react';
import { Plus, RectangleHorizontal } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';

import type { GoogleAdsEntityStatus } from '../campaignSpec';
import { googleAdsService, type GoogleAdsAdRow } from '../services/googleAdsService';
import {
  ConfirmDialog, EntityStatusBadge, LoadError, LoadingBlock, NotConnected, NUM_CELL, NUM_HEAD, RowActions,
  WindowSelect, count, enumLabel, isUsable, money, reportCapNote, statusActions, useAdsMutation, useGoogleAdsReport,
  type GoogleAdsTabContext, type WindowValue,
} from './shared';

const VERB: Record<GoogleAdsEntityStatus, string> = { ENABLED: 'Enable', PAUSED: 'Pause', REMOVED: 'Remove' };

const STRENGTH_VARIANT: Record<string, 'success' | 'info' | 'warning' | 'error' | 'neutral'> = {
  EXCELLENT: 'success', GOOD: 'info', AVERAGE: 'warning', POOR: 'error', NO_ADS: 'error',
};

const adTitle = (row: GoogleAdsAdRow) => row.headlines.slice(0, 3).join(' | ') || `Ad ${row.ad_id}`;

export const AdsTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const usable = isUsable(ctx.connection);
  const [windowDays, setWindowDays] = useState<WindowValue>('30');
  const report = useGoogleAdsReport(ctx.workspaceId, 'ads', Number(windowDays), usable);
  const [pending, setPending] = useState<{ row: GoogleAdsAdRow; next: GoogleAdsEntityStatus } | null>(null);
  const { busy, run } = useAdsMutation(report.reload);

  if (!usable) return <NotConnected ctx={ctx} />;

  const currency = report.data?.currency_code ?? ctx.connection?.currency_code;
  const rows = report.data?.rows ?? [];

  const apply = async () => {
    if (!pending) return;
    const { row, next } = pending;
    await run(
      () => googleAdsService.setAdStatus(ctx.workspaceId, row.ad_group_id, row.ad_id, next),
      next === 'ENABLED' ? 'Ad enabled' : next === 'PAUSED' ? 'Ad paused' : 'Ad removed',
    );
    setPending(null);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Ads</CardTitle>
          <CardDescription>Ads that are not removed, by cost over the complete days of the window (ending yesterday).{reportCapNote(rows.length)}</CardDescription>
        </div>
        <WindowSelect value={windowDays} onChange={setWindowDays} />
      </CardHeader>
      <CardContent className="p-0">
        {report.loading ? (
          <LoadingBlock text="Loading ads" />
        ) : report.error ? (
          <LoadError what="the ads" message={report.error} onRetry={report.reload} />
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={RectangleHorizontal}
            title="No ads in this window"
            description="An ad is the headlines and descriptions Google assembles for a search. They arrive with the first campaign launched from a draft."
            action={<Button onClick={() => ctx.goToTab('drafts')}><Plus /> New campaign draft</Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ad</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Ad Strength</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>Ad Group</TableHead>
                <TableHead className={NUM_HEAD}>Cost</TableHead>
                <TableHead className={NUM_HEAD}>Clicks</TableHead>
                <TableHead className={NUM_HEAD}>Impressions</TableHead>
                <TableHead className={NUM_HEAD}>Conversions</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={`${row.ad_group_id}~${row.ad_id}`}>
                  <TableCell className="max-w-md">
                    <p className="font-medium">{adTitle(row)}</p>
                    <p className="truncate text-xs text-muted-foreground">{row.final_url ?? '—'}</p>
                  </TableCell>
                  <TableCell><EntityStatusBadge status={row.status} /></TableCell>
                  <TableCell>
                    {row.ad_strength
                      ? <Badge variant={STRENGTH_VARIANT[row.ad_strength] ?? 'neutral'}>{enumLabel(row.ad_strength)}</Badge>
                      : '—'}
                  </TableCell>
                  <TableCell>{row.campaign}</TableCell>
                  <TableCell>{row.ad_group}</TableCell>
                  <TableCell className={NUM_CELL}>{money(row.cost, currency)}</TableCell>
                  <TableCell className={NUM_CELL}>{count(row.clicks)}</TableCell>
                  <TableCell className={NUM_CELL}>{count(row.impressions)}</TableCell>
                  <TableCell className={NUM_CELL}>{count(row.conversions)}</TableCell>
                  <TableCell>
                    <RowActions
                      label={`Actions for ${adTitle(row)}`}
                      actions={statusActions(row.status, (next) => setPending({ row, next }))}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => { if (!open) setPending(null); }}
        title={pending ? `${VERB[pending.next]} this ad?` : ''}
        confirmLabel={pending ? `${VERB[pending.next]} ad` : ''}
        destructive={pending?.next === 'REMOVED'}
        busy={busy}
        onConfirm={() => { void apply(); }}
      >
        {pending?.next === 'ENABLED' && <p>“{adTitle(pending.row)}” starts showing again and can spend from its campaign&apos;s budget.</p>}
        {pending?.next === 'PAUSED' && <p>“{adTitle(pending.row)}” stops showing until someone enables it again.</p>}
        {pending?.next === 'REMOVED' && <p>“{adTitle(pending.row)}” is removed from ad group “{pending.row.ad_group}”. A removed ad cannot be enabled again.</p>}
      </ConfirmDialog>
    </Card>
  );
};
