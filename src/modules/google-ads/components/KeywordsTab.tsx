import React, { useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';

import type { GoogleAdsEntityStatus } from '../campaignSpec';
import { googleAdsService, type GoogleAdsKeywordRow } from '../services/googleAdsService';
import {
  ConfirmDialog, EntityStatusBadge, LoadError, LoadingBlock, NotConnected, NUM_CELL, NUM_HEAD, RowActions,
  WindowSelect, count, reportCapNote, enumLabel, isUsable, money, statusActions, useAdsMutation, useGoogleAdsReport,
  type GoogleAdsTabContext, type WindowValue,
} from './shared';

const VERB: Record<GoogleAdsEntityStatus, string> = { ENABLED: 'Enable', PAUSED: 'Pause', REMOVED: 'Remove' };

export const KeywordsTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const usable = isUsable(ctx.connection);
  const [windowDays, setWindowDays] = useState<WindowValue>('30');
  const report = useGoogleAdsReport(ctx.workspaceId, 'keywords', Number(windowDays), usable);
  const [pending, setPending] = useState<{ row: GoogleAdsKeywordRow; next: GoogleAdsEntityStatus } | null>(null);
  const { busy, run } = useAdsMutation(report.reload);

  if (!usable) return <NotConnected ctx={ctx} />;

  const currency = report.data?.currency_code ?? ctx.connection?.currency_code;
  const rows = report.data?.rows ?? [];

  const apply = async () => {
    if (!pending) return;
    const { row, next } = pending;
    await run(
      () => googleAdsService.setKeywordStatus(ctx.workspaceId, row.ad_group_id, row.criterion_id, next),
      next === 'ENABLED' ? 'Keyword enabled' : next === 'PAUSED' ? 'Keyword paused' : 'Keyword removed',
    );
    setPending(null);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Keywords</CardTitle>
          <CardDescription>Keywords that are not removed, by cost over the complete days of the window (ending yesterday).{reportCapNote(rows.length)}</CardDescription>
        </div>
        <WindowSelect value={windowDays} onChange={setWindowDays} />
      </CardHeader>
      <CardContent className="p-0">
        {report.loading ? (
          <LoadingBlock text="Loading keywords" />
        ) : report.error ? (
          <LoadError what="the keywords" message={report.error} onRetry={report.reload} />
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={KeyRound}
            title="No keywords in this window"
            description="Keywords are the searches a campaign bids on. They arrive with the first campaign launched from a draft."
            action={<Button onClick={() => ctx.goToTab('drafts')}><Plus /> New campaign draft</Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Keyword</TableHead>
                <TableHead>Match Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>Ad Group</TableHead>
                <TableHead className={NUM_HEAD}>Quality Score</TableHead>
                <TableHead className={NUM_HEAD}>Cost</TableHead>
                <TableHead className={NUM_HEAD}>Clicks</TableHead>
                <TableHead className={NUM_HEAD}>Impressions</TableHead>
                <TableHead className={NUM_HEAD}>Conversions</TableHead>
                <TableHead className={NUM_HEAD}>Avg. CPC</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={`${row.ad_group_id}~${row.criterion_id}`}>
                  <TableCell className="font-medium">{row.keyword}</TableCell>
                  <TableCell>{enumLabel(row.match_type)}</TableCell>
                  <TableCell><EntityStatusBadge status={row.status} /></TableCell>
                  <TableCell>{row.campaign}</TableCell>
                  <TableCell>{row.ad_group}</TableCell>
                  <TableCell className={NUM_CELL}>{row.quality_score ?? '—'}</TableCell>
                  <TableCell className={NUM_CELL}>{money(row.cost, currency)}</TableCell>
                  <TableCell className={NUM_CELL}>{count(row.clicks)}</TableCell>
                  <TableCell className={NUM_CELL}>{count(row.impressions)}</TableCell>
                  <TableCell className={NUM_CELL}>{count(row.conversions)}</TableCell>
                  <TableCell className={NUM_CELL}>{money(row.avg_cpc, currency)}</TableCell>
                  <TableCell>
                    <RowActions
                      label={`Actions for ${row.keyword}`}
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
        title={pending ? `${VERB[pending.next]} this keyword?` : ''}
        confirmLabel={pending ? `${VERB[pending.next]} keyword` : ''}
        destructive={pending?.next === 'REMOVED'}
        busy={busy}
        onConfirm={() => { void apply(); }}
      >
        {pending?.next === 'ENABLED' && <p>“{pending.row.keyword}” starts matching searches again and can spend from its campaign&apos;s budget.</p>}
        {pending?.next === 'PAUSED' && <p>“{pending.row.keyword}” stops matching searches until someone enables it again.</p>}
        {pending?.next === 'REMOVED' && <p>“{pending.row.keyword}” is removed from ad group “{pending.row.ad_group}”. A removed keyword cannot be enabled again.</p>}
      </ConfirmDialog>
    </Card>
  );
};
