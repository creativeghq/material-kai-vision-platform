/** Revolut Business BYOK setup card (#315). */
import React, { useCallback, useEffect, useState } from 'react';
import { Unplug, Tags, Webhook, Copy, Landmark, Loader2, RefreshCw } from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { HubLoadFailed } from '@/components/core/hub';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { Badge } from '@/components/core/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import {
  callRevolutApi,
  getRevolutStatus,
  revolutRedirectUri,
  saveRevolutConfig,
  type RevolutAccountInfo,
  type RevolutBankAccountRow,
  type RevolutConfigStatus,
  type RevolutEnvironment,
} from '../services/revolutConfigService';

interface Props {
  workspaceId: string;
}

export const RevolutConfigCard: React.FC<Props> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [status, setStatus] = useState<RevolutConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [clientId, setClientId] = useState('');
  const [environment, setEnvironment] = useState<RevolutEnvironment>('sandbox');
  const [revtag, setRevtag] = useState('');
  const [accounts, setAccounts] = useState<RevolutAccountInfo[] | null>(null);
  const [bankAccounts, setBankAccounts] = useState<RevolutBankAccountRow[]>([]);

  const refresh = useCallback(async () => {
    try {
      const s = await getRevolutStatus(workspaceId);
      setStatus(s);
      setEnvironment(s.environment);
    } catch (err) {
      toast({
        title: 'Could not load Revolut settings',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [workspaceId, toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      toast({
        title: `${label} failed`,
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const copy = (text: string, what: string) => {
    void navigator.clipboard.writeText(text);
    toast({ title: `${what} copied` });
  };

  const generateKeys = () =>
    run('Generate keys', async () => {
      await callRevolutApi('init', workspaceId, {
        redirect_uri: revolutRedirectUri(),
        force: status?.has_keypair ? true : undefined,
      });
      await refresh();
      toast({ title: 'Keypair generated', description: 'Paste the public key into the Revolut dashboard.' });
    });

  const saveSettings = () =>
    run('Save', async () => {
      await saveRevolutConfig(workspaceId, {
        client_id: clientId,
        environment,
        enabled: status?.enabled ?? true,
        revtag: revtag.replace(/^@/, ''),
      });
      setClientId('');
      await refresh();
      toast({ title: 'Revolut settings saved' });
    });

  const authorize = () =>
    run('Authorise', async () => {
      const out = await callRevolutApi<{ url: string }>('authorize-url', workspaceId);
      window.location.href = out.url;
    });

  const loadAccounts = () =>
    run('Load accounts', async () => {
      const out = await callRevolutApi<{ accounts: RevolutAccountInfo[]; bank_accounts: RevolutBankAccountRow[] }>(
        'accounts',
        workspaceId,
      );
      setAccounts(out.accounts);
      setBankAccounts(out.bank_accounts);
    });

  const addAccount = (a: RevolutAccountInfo) =>
    run('Add account', async () => {
      await callRevolutApi('add-account', workspaceId, { revolut_account_id: a.id });
      await loadAccounts();
      toast({ title: 'Account added', description: `${a.label ?? a.currency} is in Bank accounts. It is not printed on invoices until you switch it on there.` });
    });

  useEffect(() => {
    if (status?.connected && accounts === null) void loadAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.connected]);

  const mapAccount = (revolutAccountId: string, bankAccountId: string | null) =>
    run('Map account', async () => {
      await callRevolutApi('map-account', workspaceId, {
        revolut_account_id: revolutAccountId,
        bank_account_id: bankAccountId,
      });
      await loadAccounts();
      toast({ title: 'Account mapping updated' });
    });

  const syncNow = () =>
    run('Sync', async () => {
      const out = await callRevolutApi<{ fetched: number; upserted: number }>('sync-now', workspaceId);
      await refresh();
      toast({ title: 'Sync complete', description: `${out.fetched} transactions fetched.` });
    });

  const disconnect = () => {
    if (!window.confirm('Disconnect Revolut? The saved connection and webhook are removed and you will need to authorise again. Synced transactions are kept.')) return;
    return run('Disconnect', async () => {
      await callRevolutApi('disconnect', workspaceId);
      setAccounts(null);
      await refresh();
      toast({ title: 'Revolut disconnected' });
    });
  };

  if (!loading && !status) {
    return <Card><CardContent><HubLoadFailed what="The Revolut settings" onRetry={() => { setLoading(true); void refresh(); }} /></CardContent></Card>;
  }
  if (loading || !status) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const stateWord = status.connected
    ? <span className="text-success">Connected</span>
    : status.configured
      ? <span className="text-warning">Awaiting authorisation</span>
      : <span className="text-muted-foreground">Not set up</span>;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Landmark className="h-4 w-4" /> Revolut Business
          </CardTitle>
          <CardDescription>
            Bank feed and reconciliation from the workspace&apos;s own Revolut Business account. {stateWord}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="revolut-enabled" className="text-xs text-muted-foreground">Enabled</Label>
          <Switch
            id="revolut-enabled"
            checked={status.enabled}
            onCheckedChange={(v) =>
              run('Toggle', async () => {
                await saveRevolutConfig(workspaceId, { enabled: v });
                await refresh();
              })}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Step 1 — keypair */}
        <div className="space-y-2">
          <div className="text-sm font-medium">1. Signing key</div>
          {status.has_keypair && status.public_key ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Add this certificate in Revolut dashboard → Settings → API, with redirect URI{' '}
                <code className="text-xs">{status.oauth_redirect_uri}</code>
                <Button variant="ghost" size="sm" className="ml-1 h-6 px-2" aria-label="Copy redirect URI" onClick={() => copy(status.oauth_redirect_uri ?? '', 'Redirect URI')}>
                  <Copy className="h-3 w-3" />
                </Button>
              </p>
              <div className="flex items-start gap-2">
                <pre className="max-h-24 flex-1 overflow-auto rounded-md bg-muted p-2 text-[10px] leading-tight">{status.public_key}</pre>
                <Button variant="outline" size="sm" onClick={() => copy(status.public_key ?? '', 'Certificate')}>
                  <Copy className="mr-1 h-3 w-3" /> Copy
                </Button>
              </div>
            </div>
          ) : (
            <Button size="sm" onClick={generateKeys} disabled={busy !== null}>
              {busy === 'Generate keys' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
              Generate keys
            </Button>
          )}
        </div>

        {/* Step 2 — client id + environment */}
        <div className="space-y-2">
          <div className="text-sm font-medium">2. Application</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Label htmlFor="revolut-client-id" className="text-xs">Client ID</Label>
              <Input
                id="revolut-client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder={status.has_client_id ? `${status.client_id_hint ?? '••••••••'} (saved — leave blank to keep)` : 'From the Revolut dashboard after adding the key'}
              />
            </div>
            <div>
              <Label htmlFor="revolut-env" className="text-xs">Environment</Label>
              <Select value={environment} onValueChange={(v) => setEnvironment(v as RevolutEnvironment)}>
                <SelectTrigger id="revolut-env"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="sandbox">Sandbox</SelectItem>
                  <SelectItem value="production">Production</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="sm:col-span-3">
              <Label htmlFor="revolut-revtag" className="text-xs">Revolut username (@revtag) — printed on invoices while a Revolut account is set to Show on invoice</Label>
              <Input
                id="revolut-revtag"
                value={revtag}
                onChange={(e) => setRevtag(e.target.value)}
                placeholder={status.revtag ? `@${status.revtag} (saved — leave blank to keep)` : '@yourbusiness'}
              />
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={saveSettings} disabled={busy !== null}>
            {busy === 'Save' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
            Save
          </Button>
        </div>

        {/* Step 3 — authorise */}
        <div className="space-y-2">
          <div className="text-sm font-medium">3. Authorise</div>
          {status.connected ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-success">Authorised</span>
              {status.webhook_ready
                ? <span className="text-success">· webhook active</span>
                : <span className="text-warning">· webhook missing</span>}
              <Button size="sm" variant="outline" onClick={syncNow} disabled={busy !== null}>
                {busy === 'Sync' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
                Sync now
              </Button>
              {!status.webhook_ready && (
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run('Register webhook', async () => { await callRevolutApi('register-webhook', workspaceId); await refresh(); })}><Webhook className="h-4 w-4" />Register webhook</Button>
              )}
              <HubMoreMenu busy={busy !== null && busy !== 'Sync'}>
                {status.webhook_ready && (
                  <DropdownMenuItem disabled={busy !== null} onSelect={() => void run('Register webhook', async () => { await callRevolutApi('register-webhook', workspaceId); await refresh(); })}><Webhook />Re-register webhook</DropdownMenuItem>
                )}
                <DropdownMenuItem disabled={busy !== null}
                  onSelect={() => void run('Sync labels', async () => {
                    const out = await callRevolutApi<{ created: number; total: number }>('sync-labels', workspaceId);
                    toast({ title: 'Labels synced', description: `${out.created} new ${out.created === 1 ? 'label' : 'labels'} of ${out.total} categories.` });
                  })}><Tags />Sync labels</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={busy !== null} onSelect={() => void disconnect()}><Unplug />Disconnect</DropdownMenuItem>
              </HubMoreMenu>
            </div>
          ) : (
            <Button size="sm" onClick={authorize} disabled={busy !== null || !status.has_client_id || !status.has_keypair}>
              {busy === 'Authorise' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
              Authorise with Revolut
            </Button>
          )}
          {status.last_sync_error && (
            <p className="text-xs text-destructive">Last sync error: {status.last_sync_error}</p>
          )}
          {status.last_sync_at && !status.last_sync_error && (
            <p className="text-xs text-muted-foreground">Last synced {formatDate(status.last_sync_at, { withTime: true })}</p>
          )}
        </div>

        {status.connected && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">4. Accounts</div>
                <p className="text-xs text-muted-foreground">
                  What Revolut reports for this business. Add the ones you want in Bank accounts; an added account goes on invoices only when you switch it on there.
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={loadAccounts} disabled={busy !== null}>
                {busy === 'Load accounts' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
                Resync accounts
              </Button>
            </div>
            {accounts === null ? (
              <p className="text-sm text-muted-foreground">Loading accounts from Revolut…</p>
            ) : accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">Revolut returned no active accounts.</p>
            ) : (
              <div className="divide-y divide-hairline rounded-sm border border-hairline">
                {accounts.map((a) => {
                  const row = bankAccounts.find((b) => b.revolut_account_id === a.id);
                  return (
                    <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 font-medium">
                          {a.label ?? a.name ?? a.currency}
                          {a.account_type === 'merchant' && (
                            <Badge variant="warning" title="Revolut's card-acquiring settlement account. Card and Revolut Pay sales settle here; it is not an IBAN to give customers.">Merchant</Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {a.iban ? `IBAN ${a.iban}` : 'No IBAN'} · {a.balance.toFixed(2)} {a.currency}
                          {row && <> · {row.show_on_invoice ? 'Printed on invoices' : 'Not on invoices'}</>}
                        </div>
                      </div>
                      {!row && (
                        <Button size="sm" variant="outline" onClick={() => addAccount(a)} disabled={busy !== null}>
                          {busy === 'Add account' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                          Add
                        </Button>
                      )}
                      <Select value={row?.id ?? 'none'} onValueChange={(v) => mapAccount(a.id, v === 'none' ? null : v)}>
                        <SelectTrigger aria-label={`Link ${a.label ?? a.currency} to a bank account`} className="h-9 w-56 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{row ? 'Unlink' : 'Or link an existing account…'}</SelectItem>
                          {bankAccounts.map((b) => (
                            <SelectItem key={b.id} value={b.id}>{b.name}{b.currency ? ` (${b.currency})` : ''}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
