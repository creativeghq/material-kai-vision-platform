import React, { useCallback, useState } from 'react';
import { Megaphone, Plus, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState, HubLead } from '@/components/core/hub';

import type { GoogleAdsEntityStatus } from '../campaignSpec';
import { googleAdsService, type GoogleAdsCampaignRow } from '../services/googleAdsService';
import {
  ConfirmDialog, EntityStatusBadge, LoadError, LoadingBlock, NotConnected, NUM_CELL, NUM_HEAD, RowActions,
  WindowSelect, count, enumLabel, isUsable, money, reportCapNote, share, useAdsMutation, useGoogleAdsReport,
  type GoogleAdsTabContext, type WindowValue,
} from './shared';

interface PendingStatus { row: GoogleAdsCampaignRow; next: GoogleAdsEntityStatus }

export const GoogleAdsOverviewTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const usable = isUsable(ctx.connection);
  const [windowDays, setWindowDays] = useState<WindowValue>('30');
  const days = Number(windowDays);
  const account = useGoogleAdsReport(ctx.workspaceId, 'account', days, usable, 10);
  const campaigns = useGoogleAdsReport(ctx.workspaceId, 'campaigns', days, usable);
  const [pendingStatus, setPendingStatus] = useState<PendingStatus | null>(null);
  const [budgetRow, setBudgetRow] = useState<GoogleAdsCampaignRow | null>(null);
  const [budgetValue, setBudgetValue] = useState<number | null>(null);

  const reloadAccount = account.reload;
  const reloadCampaigns = campaigns.reload;
  const refresh = useCallback(() => { reloadAccount(); reloadCampaigns(); }, [reloadAccount, reloadCampaigns]);
  const { busy, run } = useAdsMutation(refresh);

  if (!usable) return <NotConnected ctx={ctx} />;

  const currency = campaigns.data?.currency_code ?? account.data?.currency_code ?? ctx.connection?.currency_code;
  const rows = account.data?.rows ?? [];
  const total = (key: 'cost' | 'clicks' | 'impressions' | 'conversions') => rows.reduce((s, r) => s + (r[key] ?? 0), 0);
  const cost = total('cost');
  const conversions = total('conversions');

  const applyStatus = async () => {
    if (!pendingStatus) return;
    const { row, next } = pendingStatus;
    const done = next === 'ENABLED' ? 'Campaign enabled' : next === 'PAUSED' ? 'Campaign paused' : 'Campaign removed';
    await run(() => googleAdsService.setCampaignStatus(ctx.workspaceId, row.campaign_id, next), done);
    setPendingStatus(null);
  };

  const applyBudget = async () => {
    if (!budgetRow || !budgetValue || budgetValue <= 0) return;
    const ok = await run(() => googleAdsService.setCampaignBudget(ctx.workspaceId, budgetRow.campaign_id, budgetValue), 'Daily budget updated');
    if (ok) setBudgetRow(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {ctx.connection?.account_name ?? 'Google Ads account'} · last {days} complete days, ending yesterday
        </p>
        <WindowSelect value={windowDays} onChange={setWindowDays} />
      </div>

      {account.loading ? (
        <LoadingBlock text="Loading account totals" />
      ) : account.error ? (
        <Card><LoadError what="the account totals" message={account.error} onRetry={account.reload} /></Card>
      ) : (
        <HubLead
          lead={{
            label: 'Cost',
            value: money(cost, currency),
            help: `Total ad spend across the whole Google Ads account in the last ${days} complete days, ending yesterday, in the account currency.`,
          }}
          figures={[
            {
              label: 'Clicks',
              value: count(total('clicks')),
              help: `Ad clicks across the whole Google Ads account in the last ${days} complete days, ending yesterday.`,
            },
            {
              label: 'Impressions',
              value: count(total('impressions')),
              help: `Times the account's ads were shown in the last ${days} complete days, ending yesterday, as Google Ads reports it.`,
            },
            {
              label: 'Conversions',
              value: count(conversions),
              help: `Conversions Google Ads attributed to the account's ads in the last ${days} complete days, ending yesterday, using the conversion actions set up in the account.`,
            },
            {
              label: 'Cost per Conversion',
              value: conversions > 0 ? money(cost / conversions, currency) : '—',
              note: conversions > 0 ? undefined : 'No conversions were recorded in this window.',
              help: `Cost divided by conversions for the last ${days} complete days, ending yesterday.`,
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Campaigns</CardTitle>
          <CardDescription>Campaigns in the account that are not removed, by cost in the window.{reportCapNote(campaigns.data?.rows.length ?? 0)}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {campaigns.loading ? (
            <LoadingBlock text="Loading campaigns" />
          ) : campaigns.error ? (
            <LoadError what="the campaigns" message={campaigns.error} onRetry={campaigns.reload} />
          ) : (campaigns.data?.rows.length ?? 0) === 0 ? (
            <HubEmptyState
              icon={Megaphone}
              title="No campaigns in this account"
              description="A campaign groups the keywords, ads and daily budget for one goal. Draft one here and launch it paused."
              action={<Button onClick={() => ctx.goToTab('drafts')}><Plus /> New campaign draft</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Channel</TableHead>
                  <TableHead>Bidding</TableHead>
                  <TableHead className={NUM_HEAD}>Daily Budget</TableHead>
                  <TableHead className={NUM_HEAD}>Cost</TableHead>
                  <TableHead className={NUM_HEAD}>Clicks</TableHead>
                  <TableHead className={NUM_HEAD}>Conversions</TableHead>
                  <TableHead className={NUM_HEAD}>Cost / Conv.</TableHead>
                  <TableHead className={NUM_HEAD}>Impression Share</TableHead>
                  <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {campaigns.data?.rows.map((row) => (
                  <TableRow key={row.campaign_id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell><EntityStatusBadge status={row.status} /></TableCell>
                    <TableCell>{enumLabel(row.channel)}</TableCell>
                    <TableCell>{enumLabel(row.bidding)}</TableCell>
                    <TableCell className={NUM_CELL}>{money(row.daily_budget, currency)}</TableCell>
                    <TableCell className={NUM_CELL}>{money(row.cost, currency)}</TableCell>
                    <TableCell className={NUM_CELL}>{count(row.clicks)}</TableCell>
                    <TableCell className={NUM_CELL}>{count(row.conversions)}</TableCell>
                    <TableCell className={NUM_CELL}>{money(row.cost_per_conversion, currency)}</TableCell>
                    <TableCell className={NUM_CELL}>{share(row.impression_share)}</TableCell>
                    <TableCell>
                      <RowActions
                        label={`Actions for ${row.name}`}
                        actions={[
                          row.status === 'ENABLED'
                            ? { label: 'Pause', onSelect: () => setPendingStatus({ row, next: 'PAUSED' }) }
                            : { label: 'Enable', onSelect: () => setPendingStatus({ row, next: 'ENABLED' }) },
                          { label: 'Edit daily budget', onSelect: () => { setBudgetRow(row); setBudgetValue(row.daily_budget); } },
                          { label: 'Remove', onSelect: () => setPendingStatus({ row, next: 'REMOVED' }), destructive: true },
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!pendingStatus}
        onOpenChange={(open) => { if (!open) setPendingStatus(null); }}
        title={pendingStatus?.next === 'ENABLED' ? 'Enable this campaign?' : pendingStatus?.next === 'PAUSED' ? 'Pause this campaign?' : 'Remove this campaign?'}
        confirmLabel={pendingStatus?.next === 'ENABLED' ? 'Enable campaign' : pendingStatus?.next === 'PAUSED' ? 'Pause campaign' : 'Remove campaign'}
        destructive={pendingStatus?.next === 'REMOVED'}
        busy={busy}
        onConfirm={() => { void applyStatus(); }}
      >
        {pendingStatus?.next === 'ENABLED' && (
          <p>
            Enabling “{pendingStatus.row.name}” starts spending real money: up to{' '}
            <span className="font-semibold text-foreground">{money(pendingStatus.row.daily_budget, currency)} per day</span>,
            charged by Google to the account&apos;s payment method.
          </p>
        )}
        {pendingStatus?.next === 'PAUSED' && (
          <p>“{pendingStatus.row.name}” stops showing ads and stops spending until someone enables it again.</p>
        )}
        {pendingStatus?.next === 'REMOVED' && (
          <p>“{pendingStatus.row.name}” is removed from the Google Ads account. A removed campaign cannot be enabled again.</p>
        )}
      </ConfirmDialog>

      <Dialog open={!!budgetRow} onOpenChange={(open) => { if (!open && !busy) setBudgetRow(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit daily budget</DialogTitle>
            <DialogDescription>
              {budgetRow?.name}
              {budgetRow?.status === 'ENABLED' ? ' is enabled, so the new amount starts spending straight away.' : ' is not enabled, so nothing spends until it is.'}
            </DialogDescription>
          </DialogHeader>
          <FormField label={`Daily Budget (${currency ?? 'EUR'})`} hint={`Currently ${money(budgetRow?.daily_budget, currency)} per day.`}>
            <MoneyInput value={budgetValue} onValueChange={setBudgetValue} />
          </FormField>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setBudgetRow(null)}><X />Cancel</Button>
            <Button disabled={busy || !budgetValue || budgetValue <= 0} onClick={() => { void applyBudget(); }}>Save budget</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
