import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Megaphone, RefreshCw, Unplug } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';

import { errorSentence } from '../services/googleAdsService';
import type { AdNetwork } from '@/modules/creative-studio/adDraft';
import { connectionOf, socialAdsService, type SocialAccountOption, type SocialAdsStatus } from '../services/socialAdsService';
import { ConfirmDialog, LoadError, LoadingBlock, NETWORK_TEXT } from './shared';

export const SocialSettings: React.FC<{ workspaceId: string; network: AdNetwork; status: SocialAdsStatus; onChanged: () => void }> = ({ workspaceId, network, status, onChanged }) => {
  const { toast } = useToast();
  const { can_manage: canManage, configured } = status;
  const connection = connectionOf(status, network);
  const { app, ads } = NETWORK_TEXT[network];
  const tiktok = network === 'tiktok';
  const [busy, setBusy] = useState<string | null>(null);
  const [lists, setLists] = useState<{ accounts: SocialAccountOption[]; pages: Array<{ id: string; name: string; is_default: boolean }> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [advertiser, setAdvertiser] = useState(connection?.advertiser_name ?? '');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => { setAdvertiser(connection?.advertiser_name ?? ''); }, [connection?.advertiser_name]);

  const load = useCallback(async () => {
    setError(null);
    setLists(null);
    try {
      setLists(await socialAdsService.listAccounts(workspaceId, network));
    } catch (e) {
      setError(errorSentence(e));
    }
  }, [workspaceId, network]);
  const linked = !!connection;
  useEffect(() => { if (linked && canManage) void load(); }, [linked, canManage, load, connection?.platform_ad_account_id]);

  const run = async (key: string, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await work();
      toast({ title: done });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not save', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy('connect');
    try {
      window.location.assign(await socialAdsService.connectUrl(workspaceId, network));
    } catch (e) {
      toast({ title: `Could not start the ${app} sign-in`, description: errorSentence(e), variant: 'destructive' });
      setBusy(null);
    }
  };
  const connectButton = (label: string, variant?: 'outline') => (
    <Button variant={variant} disabled={busy !== null} onClick={() => { void connect(); }}>
      {busy === 'connect' ? <Loader2 className="animate-spin" /> : <Megaphone />} {label}
    </Button>
  );

  if (!connection) {
    return (
      <Card>
        <HubEmptyState
          icon={Megaphone}
          title={`${ads} ads are not connected`}
          description={
            !configured
              ? `${app} sign-in is not configured on this platform yet. Contact support.`
              : canManage
                ? `${tiktok ? 'Sign in with the TikTok login that manages your ad account.' : 'Sign in with the Facebook login that manages your ad account and your Page, and tick both.'} Nothing is created or spent without a confirmation here.`
                : 'A workspace owner or admin connects the ad account. Ask one of them to open this page.'
          }
          action={configured && canManage ? connectButton(`Connect ${app} Ads`) : undefined}
        />
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>{ads}</CardTitle>
          <CardDescription>
            {connection.status === 'active'
              ? `Ads run from ${connection.account_name ?? connection.platform_ad_account_id}, in ${connection.currency_code}.`
              : `${app} is connected. Choose the ad account this workspace works in.`}
          </CardDescription>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {connectButton('Connect Again', 'outline')}
            <Button variant="outline" onClick={() => setConfirming(true)}><Unplug /> Disconnect</Button>
          </div>
        )}
      </CardHeader>
      {!canManage ? (
        <CardContent><p className="text-sm text-muted-foreground">Only a workspace owner or admin can change these settings.</p></CardContent>
      ) : error ? (
        <LoadError what="the ad accounts" message={error} onRetry={() => { void load(); }} />
      ) : !lists ? (
        <LoadingBlock text="Listing your ad accounts" />
      ) : (
        <>
          <CardContent>
            <FormGrid cols={2}>
              <FormField
                label={tiktok ? 'TikTok Account the Ads Run As' : 'Page the Ads Come From'}
                hint={!tiktok ? 'People see its name on the ad, and its Instagram account when one is linked.'
                  : lists.pages.length || connection.status !== 'active' ? 'People see its name on the ad.'
                    : 'None is allowed yet. In TikTok Ads Manager, allow your TikTok account to be used for ads.'}
              >
                <Select
                  value={connection.page_id ?? ''}
                  disabled={busy !== null || !lists.pages.length}
                  onValueChange={(id) => { void run('page', () => socialAdsService.setSettings(workspaceId, network, { page_id: id }), tiktok ? 'TikTok account saved' : 'Page saved'); }}
                >
                  <SelectTrigger><SelectValue placeholder={lists.pages.find((p) => p.is_default)?.name ?? (tiktok ? 'Choose an Account' : 'Choose a Page')} /></SelectTrigger>
                  <SelectContent>{lists.pages.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              {!tiktok && <FormField label="Advertiser Name" hint="Who pays for the ads. EU law requires it, and Facebook shows it to the public.">
                <div className="flex gap-2">
                  <Input value={advertiser} maxLength={100} onChange={(e) => setAdvertiser(e.target.value)} placeholder="Company legal name" />
                  <Button
                    variant="outline"
                    disabled={busy !== null || advertiser.trim() === (connection.advertiser_name ?? '')}
                    onClick={() => { void run('name', () => socialAdsService.setSettings(workspaceId, network, { advertiser_name: advertiser }), 'Advertiser name saved'); }}
                  >
                    <Check /> Save
                  </Button>
                </div>
              </FormField>}
            </FormGrid>
          </CardContent>
          <div className="border-t border-hairline">
            {lists.accounts.length === 0 ? (
              <HubEmptyState
                icon={Megaphone}
                title="No ad account found"
                description={`This ${app} login reaches no ad account. Ask to be added to it in ${tiktok ? 'TikTok Business Center' : 'Meta Business settings'}, then connect again.`}
                action={<Button variant="outline" onClick={() => { void load(); }}><RefreshCw /> Check Again</Button>}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ad Account</TableHead>
                    <TableHead>Currency</TableHead>
                    <TableHead>Time Zone</TableHead>
                    <TableHead className="w-28"><span className="sr-only">Choose</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lists.accounts.map((a) => (
                    <TableRow key={a.platform_ad_account_id}>
                      <TableCell>
                        <span className="mr-1.5 font-medium">{a.name ?? a.platform_ad_account_id}</span>
                        {a.billing_missing && <Badge variant="warning">No Payment Method</Badge>}
                        {!a.usable && <p className="text-xs text-muted-foreground">{a.reason ?? `${app} does not allow ads from this account.`}</p>}
                      </TableCell>
                      <TableCell>{a.currency_code ?? '—'}</TableCell>
                      <TableCell>{a.time_zone ?? '—'}</TableCell>
                      <TableCell className="text-right">
                        {connection.status === 'active' && a.platform_ad_account_id === connection.platform_ad_account_id ? (
                          <Badge variant="success">Chosen</Badge>
                        ) : (
                          <Button
                            size="sm" variant="outline" disabled={busy !== null || !a.usable}
                            onClick={() => { void run(a.platform_ad_account_id, () => socialAdsService.setAccount(workspaceId, network, a.platform_ad_account_id), 'Ad account chosen'); }}
                          >
                            {busy === a.platform_ad_account_id ? <Loader2 className="animate-spin" /> : <Check />} Choose
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirming} onOpenChange={setConfirming} title={`Disconnect ${ads} ads?`} confirmLabel="Disconnect" destructive busy={busy === 'off'}
        onConfirm={() => {
          void run('off', async () => {
            const res = await socialAdsService.disconnect(workspaceId, network);
            if (!res.access_revoked) toast({ title: `${app} did not confirm`, description: `Remove the app in your ${app} settings too.` });
          }, `${ads} ads disconnected`).then(() => setConfirming(false));
        }}
      >
        <p>Campaigns already on {ads} keep running and spending. Pause them first if you want them to stop.</p>
      </ConfirmDialog>
    </Card>
  );
};
