import React, { useCallback, useState } from 'react';
import { Plug, Target } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';

import { socialAdsService } from '../services/socialAdsService';
import { LoadError, LoadingBlock, NETWORK_LABEL, NUM_CELL, NUM_HEAD, WindowSelect, count, money, useLoad, type GoogleAdsTabContext, type WindowValue } from './shared';

const known = (value: number | null, text: string, unknown = 'Unknown') => (value === null ? unknown : text);

export const ResultsTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const ws = ctx.workspaceId;
  const [days, setDays] = useState<WindowValue>('90');
  const { data, error, reload } = useLoad(useCallback(() => socialAdsService.results(ws, Number(days)), [ws, days]));

  if (error) return <Card><LoadError what="the results" message={error} onRetry={() => { reload(); }} /></Card>;
  if (!data) return <LoadingBlock text="Comparing what each network cost and brought" />;
  if (!data.networks.length && !data.campaigns.length) {
    return (
      <Card>
        <HubEmptyState
          icon={Target}
          title="No ad account is connected"
          description="Connect the accounts you advertise from and see here what each enquiry cost and which campaigns led to orders."
          action={<Button onClick={() => ctx.goToTab('settings')}><Plug /> Connect an Account</Button>}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>Cost per Enquiry</CardTitle>
            <CardDescription>What each network says it brought in the last {days} days. Each one counts in its own way, shown beside its name.</CardDescription>
          </div>
          <WindowSelect value={days} onChange={setDays} />
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Network</TableHead>
                <TableHead>Counted As</TableHead>
                <TableHead className={NUM_HEAD}>Cost</TableHead>
                <TableHead className={NUM_HEAD}>Enquiries</TableHead>
                <TableHead className={NUM_HEAD}>Cost per Enquiry</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.networks.map((n) => (
                <TableRow key={n.network}>
                  <TableCell className="font-medium">
                    {NETWORK_LABEL[n.network]}
                    {n.error && <><Badge variant="error" className="ml-2">Could Not Be Read</Badge><p className="mt-1 max-w-sm text-xs font-normal text-muted-foreground">{n.error}</p></>}
                  </TableCell>
                  <TableCell>{data.counted[n.network]}</TableCell>
                  <TableCell className={NUM_CELL}>{known(n.cost, money(n.cost, n.currency_code))}</TableCell>
                  <TableCell className={NUM_CELL}>{known(n.enquiries, count(n.enquiries))}</TableCell>
                  <TableCell className={NUM_CELL}>{n.enquiries === 0 && n.cost ? 'No Enquiries' : money(n.cost_per_enquiry, n.currency_code)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Campaigns and Orders</CardTitle>
          <CardDescription>
            Reached Us counts lead forms and chats from an ad that arrived in your Inbox. Won Orders are sales orders from the same person afterwards, before VAT.
            Google does not say which visitor wrote to you, so there it is not known.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.campaigns.length === 0 ? (
            <HubEmptyState
              icon={Target}
              title="No campaign ran in this period"
              description="Choose a longer period, or start a campaign."
              action={<Button variant="outline" onClick={() => ctx.goToTab('overview')}><Target /> Open Overview</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Network</TableHead>
                  <TableHead className={NUM_HEAD}>Cost</TableHead>
                  <TableHead className={NUM_HEAD}>Enquiries</TableHead>
                  <TableHead className={NUM_HEAD}>Cost per Enquiry</TableHead>
                  <TableHead className={NUM_HEAD}>Reached Us</TableHead>
                  <TableHead className={NUM_HEAD}>Won Orders</TableHead>
                  <TableHead className={NUM_HEAD}>Won Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.campaigns.map((c) => (
                  <TableRow key={`${c.network}${c.campaign_id}`}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell className="whitespace-nowrap">{NETWORK_LABEL[c.network]}</TableCell>
                    <TableCell className={NUM_CELL}>{known(c.cost, money(c.cost, c.currency_code))}</TableCell>
                    <TableCell className={NUM_CELL}>{known(c.enquiries, count(c.enquiries))}</TableCell>
                    <TableCell className={NUM_CELL}>{money(c.cost_per_enquiry, c.currency_code)}</TableCell>
                    <TableCell className={NUM_CELL}>{known(c.inbox_enquiries, count(c.inbox_enquiries), 'Not Known')}</TableCell>
                    <TableCell className={NUM_CELL}>{known(c.won_orders, count(c.won_orders), 'Not Known')}</TableCell>
                    <TableCell className={NUM_CELL}>{known(c.won_value_eur, money(c.won_value_eur, 'EUR'), c.won_orders === null ? 'Not Known' : 'Unknown')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
