import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Megaphone, Plug } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubLead } from '@/components/core/hub';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type AdsLimit, type NetworkLive, type SocialAdsStatus } from '../services/socialAdsService';
import { LoadError, LoadingBlock, NETWORK_LABEL, NUM_CELL, NUM_HEAD, isUsable, money, type GoogleAdsTabContext } from './shared';

export const AllNetworksTab: React.FC<{ ctx: GoogleAdsTabContext; social: SocialAdsStatus }> = ({ ctx, social }) => {
  const [data, setData] = useState<{ limit: AdsLimit | null; networks: NetworkLive[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setData(null);
    try {
      setData(await socialAdsService.liveTotals(ctx.workspaceId));
    } catch (e) {
      setError(errorSentence(e));
    }
  }, [ctx.workspaceId]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <Card><LoadError what="what is live now" message={error} onRetry={() => { void load(); }} /></Card>;
  if (!data) return <LoadingBlock text="Reading what is live now" />;

  const limit = data.limit?.max_daily_budget ?? null;
  const currency = data.limit?.currency_code ?? data.networks[0]?.currency_code ?? 'EUR';
  const known = data.networks.every((n) => n.daily_total !== null && (n.daily_total === 0 || n.currency_code === currency));
  const total = known ? data.networks.reduce((s, n) => s + (n.daily_total ?? 0), 0) : null;
  const rows = [
    { network: 'google' as const, name: NETWORK_LABEL.google, account: ctx.connection?.account_name, connected: isUsable(ctx.connection), tab: 'google' as const },
    { network: 'meta' as const, name: NETWORK_LABEL.meta, account: social.connection?.account_name, connected: social.connection?.status === 'active', tab: 'meta' as const },
    { network: 'tiktok' as const, name: NETWORK_LABEL.tiktok, account: social.tiktok?.account_name, connected: social.tiktok?.status === 'active', tab: 'tiktok' as const },
  ];

  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Live per Day',
          value: total === null ? 'Unknown' : money(total, currency),
          note: total === null ? 'A network could not be read or uses another currency, so there is no total.' : undefined,
          help: 'The daily budgets of every campaign that is switched on now, on all connected networks together.',
        }}
        figures={[
          { label: 'Daily Spending Limit', value: limit ? money(limit, currency) : 'Not Set', note: limit ? undefined : 'Nothing can be started until it is set.', help: 'The most all networks together may have live per day, set in Settings.' },
          { label: 'Left per Day', value: limit && total !== null ? money(Math.max(limit - total, 0), currency) : '—', help: 'The limit minus the daily budgets that are live now.' },
        ]}
      />
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>Networks</CardTitle>
            <CardDescription>Your own ad accounts, all counted under one limit.</CardDescription>
          </div>
          {!limit && social.can_manage && <Button onClick={() => ctx.goToTab('settings', 'limit')}><Megaphone /> Set the Limit</Button>}
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Network</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className={NUM_HEAD}>Live per Day</TableHead>
                <TableHead className="w-36"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const live = data.networks.find((n) => n.network === r.network);
                return (
                  <TableRow key={r.network}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell>{r.account ?? '—'}</TableCell>
                    <TableCell>
                      {live?.error ? <Badge variant="error">Could Not Be Read</Badge> : r.connected ? <Badge variant="success">Connected</Badge> : <Badge variant="neutral">Not Connected</Badge>}
                      {live?.error && <p className="mt-1 max-w-sm text-xs text-muted-foreground">{live.error}</p>}
                    </TableCell>
                    <TableCell className={NUM_CELL}>{live ? (live.daily_total === null ? 'Unknown' : money(live.daily_total, live.currency_code)) : '—'}</TableCell>
                    <TableCell className="text-right">
                      {r.connected
                        ? <Button size="sm" variant="outline" onClick={() => ctx.goToTab(r.tab)}><ArrowRight /> Open</Button>
                        : <Button size="sm" variant="outline" onClick={() => ctx.goToTab('settings', r.network)}><Plug /> Connect</Button>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};
