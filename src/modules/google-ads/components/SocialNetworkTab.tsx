import React, { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Megaphone, Rocket, Share2, Sparkles, Upload, X } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';
import { formatDate } from '@/utils/datetime';
import { AD_GOAL_LABELS, type AdNetwork } from '@/modules/creative-studio/adDraft';

import { connectionOf, socialAdsService, type BoostablePost, type SocialCampaignRow, type PlanAd, type SocialAdsStatus } from '../services/socialAdsService';
import { BoostDialog } from './BoostDialog';
import { SocialLaunchDialog } from './SocialLaunchDialog';
import {
  ConfirmDialog, LoadError, LoadingBlock, NETWORK_LABEL, NETWORK_TEXT, NUM_CELL, NUM_HEAD, RowActions, WindowSelect, count, enumLabel, money, useAdsMutation, useLoad,
  type GoogleAdsTabContext, type WindowValue,
} from './shared';

const AD_STATUS: Record<PlanAd['status'], { label: string; variant: 'neutral' | 'info' | 'success' | 'error' | 'warning' }> = {
  draft: { label: 'Not Sent', variant: 'neutral' },
  creating: { label: 'Being Created', variant: 'info' },
  created: { label: 'In Your Account', variant: 'success' },
  failed: { label: 'Refused', variant: 'error' },
  unknown: { label: 'Check It', variant: 'warning' },
};

export const SocialNetworkTab: React.FC<{ ctx: GoogleAdsTabContext; social: SocialAdsStatus; network: AdNetwork }> = ({ ctx, social, network }) => {
  const linked = connectionOf(social, network);
  const connection = linked?.status === 'active' ? linked : null;
  const { app, ads } = NETWORK_TEXT[network];
  const ws = ctx.workspaceId;
  const connected = !!connection;
  const [days, setDays] = useState<WindowValue>('30');
  const plans = useLoad(useCallback(async () => (await socialAdsService.planAds(ws)).filter((a) => a.ad.network === network), [ws, network]));
  const report = useLoad(useCallback(async () => (connected ? socialAdsService.report(ws, network, Number(days)) : null), [ws, network, days, connected]));
  const posts = useLoad(useCallback(() => socialAdsService.boostablePosts(ws, network), [ws, network]));
  const [launching, setLaunching] = useState<PlanAd | null>(null);
  const [boosting, setBoosting] = useState<BoostablePost | null>(null);
  const [pending, setPending] = useState<{ row: SocialCampaignRow; next: 'ACTIVE' | 'PAUSED' } | null>(null);
  const [budgetRow, setBudgetRow] = useState<SocialCampaignRow | null>(null);
  const [budget, setBudget] = useState<number | null>(null);
  const reloadPlans = plans.reload;
  const reloadReport = report.reload;
  const reloadPosts = posts.reload;
  const refresh = useCallback(() => { reloadPlans(); reloadReport(); reloadPosts(); }, [reloadPlans, reloadReport, reloadPosts]);
  const { busy, run } = useAdsMutation(refresh);
  const currency = connection?.currency_code;

  return (
    <div className="space-y-6">
      {!connection && (
        <Card>
          <HubEmptyState
            icon={Megaphone}
            title={linked ? 'No ad account chosen' : `${ads} ads are not connected`}
            description={`Connect your own ${app} ad account to send ads from here, switched off, and to read their results.`}
            action={<Button onClick={() => ctx.goToTab('settings', network)}><Megaphone /> Open Settings</Button>}
          />
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Prepared Ads</CardTitle>
          <CardDescription>{ads} ads from your Creative Studio plans. Creating one puts it in your ad account, paused.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {plans.error ? (
            <LoadError what="the prepared ads" message={plans.error} onRetry={() => { plans.reload(); }} />
          ) : !plans.data ? (
            <LoadingBlock text="Loading prepared ads" />
          ) : plans.data.length === 0 ? (
            <HubEmptyState
              icon={Sparkles}
              title="No prepared ads"
              description="Describe what you want to sell and the agent prepares the pictures or video, the words and the settings."
              action={<Button asChild><Link to="/agent-hub?capability=creative-studio"><Sparkles /> Plan an Ad Campaign</Link></Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ad</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Goal</TableHead>
                  <TableHead className={NUM_HEAD}>Daily Budget</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-40"><span className="sr-only">Create</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plans.data.map((a) => (
                  <TableRow key={`${a.plan_id}${a.group}`}>
                    <TableCell className="font-medium">
                      <span className="flex items-center gap-2">
                        {a.image_url && <img src={a.image_url} alt="" className="h-10 w-10 rounded-sm border border-hairline object-cover" />}
                        {a.ad.headline ?? a.group}
                      </span>
                    </TableCell>
                    <TableCell><Link to="/creative-studio?tab=plans" className="text-accent-text underline">{a.plan_title}</Link></TableCell>
                    <TableCell>{AD_GOAL_LABELS[a.ad.goal]}</TableCell>
                    <TableCell className={NUM_CELL}>{a.ad.daily_budget ? count(a.ad.daily_budget) : '—'}</TableCell>
                    <TableCell>
                      <Badge variant={AD_STATUS[a.status].variant}>{AD_STATUS[a.status].label}</Badge>
                      {a.last_error && a.status !== 'created' && <p className="mt-1 max-w-xs text-xs text-muted-foreground">{a.last_error}</p>}
                    </TableCell>
                    <TableCell className="text-right">
                      {a.status === 'created' ? '—' : !a.ready ? (
                        <span className="text-xs text-muted-foreground">Approve and generate the plan first</span>
                      ) : connection && (
                        <Button size="sm" variant="outline" onClick={() => setLaunching(a)}><Upload /> Create Paused</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Published Posts</CardTitle>
          <CardDescription>Posts you already published from here. Boosting one shows it to more people and keeps its likes and comments. It starts paused.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {posts.error ? (
            <LoadError what="the published posts" message={posts.error} onRetry={() => { posts.reload(); }} />
          ) : !posts.data ? (
            <LoadingBlock text="Loading published posts" />
          ) : posts.data.length === 0 ? (
            <HubEmptyState
              icon={Rocket}
              title="No published posts to boost"
              description={`Publish a post to ${NETWORK_LABEL[network]} from Social Media and it appears here.`}
              action={<Button asChild variant="outline"><Link to="/profile?tab=social-accounts"><Share2 /> Open Social Media</Link></Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Post</TableHead>
                  <TableHead>Where</TableHead>
                  <TableHead>Published</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-32"><span className="sr-only">Boost</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {posts.data.map((p) => (
                  <TableRow key={p.post_id}>
                    <TableCell className="font-medium">
                      <span className="flex items-center gap-2">
                        {p.image_url && <img src={p.image_url} alt="" className="h-10 w-10 shrink-0 rounded-sm border border-hairline object-cover" />}
                        <span className="line-clamp-2 max-w-md">{p.caption ?? 'No text'}</span>
                      </span>
                    </TableCell>
                    <TableCell>{enumLabel(p.platform)}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{p.published_at ? formatDate(p.published_at) : '—'}</TableCell>
                    <TableCell>
                      <Badge variant={AD_STATUS[p.status].variant}>{p.status === 'draft' ? 'Not Boosted' : p.status === 'created' ? 'Boosted' : AD_STATUS[p.status].label}</Badge>
                      {p.last_error && p.status !== 'created' && <p className="mt-1 max-w-xs text-xs text-muted-foreground">{p.last_error}</p>}
                    </TableCell>
                    <TableCell className="text-right">
                      {connection && <Button size="sm" variant="outline" onClick={() => setBoosting(p)}><Rocket /> {p.status === 'created' ? 'Boost Again' : 'Boost'}</Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {connection && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <CardTitle>Campaigns</CardTitle>
              <CardDescription>Every campaign in {connection.account_name ?? 'the ad account'}. Figures are the last {days} complete days and can be a few hours old.</CardDescription>
            </div>
            <WindowSelect value={days} onChange={setDays} />
          </CardHeader>
          <CardContent className="p-0">
            {report.error ? (
              <LoadError what="the campaigns" message={report.error} onRetry={() => { report.reload(); }} />
            ) : !report.data ? (
              <LoadingBlock text="Loading campaigns" />
            ) : report.data.rows.length === 0 ? (
              <HubEmptyState
                icon={Megaphone}
                title="No campaigns in this account"
                description="Create one of your prepared ads and it appears here, paused."
                action={<Button asChild variant="outline"><Link to="/agent-hub?capability=creative-studio"><Sparkles /> Plan an Ad Campaign</Link></Button>}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Campaign</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Review</TableHead>
                    <TableHead className={NUM_HEAD}>Daily Budget</TableHead>
                    <TableHead className={NUM_HEAD}>Cost</TableHead>
                    <TableHead className={NUM_HEAD}>Impressions</TableHead>
                    <TableHead className={NUM_HEAD}>Clicks</TableHead>
                    <TableHead className={NUM_HEAD}>Enquiries</TableHead>
                    <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.data.rows.map((row) => (
                    <TableRow key={row.campaign_id}>
                      <TableCell className="font-medium">{row.name}</TableCell>
                      <TableCell><Badge variant={row.status === 'ACTIVE' ? 'success' : 'neutral'}>{enumLabel(row.status)}</Badge></TableCell>
                      <TableCell>{enumLabel(row.review)}</TableCell>
                      <TableCell className={NUM_CELL}>{money(row.daily_budget, currency)}</TableCell>
                      <TableCell className={NUM_CELL}>{money(row.cost, currency)}</TableCell>
                      <TableCell className={NUM_CELL}>{count(row.impressions)}</TableCell>
                      <TableCell className={NUM_CELL}>{count(row.clicks)}</TableCell>
                      <TableCell className={NUM_CELL}>{count(row.enquiries)}</TableCell>
                      <TableCell>
                        <RowActions
                          label={`Actions for ${row.name}`}
                          actions={[
                            row.status === 'ACTIVE'
                              ? { label: 'Pause', onSelect: () => setPending({ row, next: 'PAUSED' }) }
                              : { label: 'Start', onSelect: () => setPending({ row, next: 'ACTIVE' }) },
                            ...(row.budget_editable ? [{ label: 'Edit Daily Budget', onSelect: () => { setBudgetRow(row); setBudget(row.daily_budget); } }] : []),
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
      )}

      {launching && connection && (
        <SocialLaunchDialog workspaceId={ws} ad={launching} connection={connection} onClose={() => setLaunching(null)} onChanged={refresh} />
      )}

      {boosting && connection && (
        <BoostDialog workspaceId={ws} network={network} post={boosting} connection={connection} onClose={() => setBoosting(null)} onChanged={refresh} />
      )}

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => { if (!open) setPending(null); }}
        title={pending?.next === 'ACTIVE' ? 'Start this campaign?' : 'Pause this campaign?'}
        confirmLabel={pending?.next === 'ACTIVE' ? 'Start Spending' : 'Pause Campaign'}
        busy={busy}
        onConfirm={() => {
          if (!pending) return;
          void run(() => socialAdsService.setCampaignStatus(ws, network, pending.row, pending.next), pending.next === 'ACTIVE' ? 'Campaign started' : 'Campaign paused').then(() => setPending(null));
        }}
      >
        {pending?.next === 'ACTIVE' ? (
          <p>
            “{pending.row.name}” starts spending real money: about{' '}
            <span className="font-semibold text-foreground">{money(pending.row.daily_budget, currency)} per day</span>, charged by {app} to the ad account.
          </p>
        ) : <p>“{pending?.row.name}” stops showing and stops spending until someone starts it again.</p>}
      </ConfirmDialog>

      <Dialog open={!!budgetRow} onOpenChange={(open) => { if (!open && !busy) setBudgetRow(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit daily budget</DialogTitle>
            <DialogDescription>{budgetRow?.name}{budgetRow?.status === 'ACTIVE' ? ' is running, so the new amount applies straight away.' : ' is paused, so nothing spends until it is started.'}</DialogDescription>
          </DialogHeader>
          <FormField label={`Daily Budget (${currency ?? ''})`} hint={`Currently ${money(budgetRow?.daily_budget, currency)} per day.`}>
            <MoneyInput value={budget} onValueChange={setBudget} />
          </FormField>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setBudgetRow(null)}><X /> Cancel</Button>
            <Button
              disabled={busy || !budget || budget <= 0}
              onClick={() => {
                if (budgetRow && budget) void run(() => socialAdsService.setCampaignBudget(ws, network, budgetRow.campaign_id, budget), 'Daily budget updated').then((ok) => { if (ok) setBudgetRow(null); });
              }}
            >
              <Check /> Save Budget
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
