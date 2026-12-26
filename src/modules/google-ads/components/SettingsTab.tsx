import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Copy, Link2, Loader2, Megaphone, Plus, RefreshCw, ShieldCheck, Target, Check, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState, HubSubViews } from '@/components/core/hub';

import { GOOGLE_ADS_CONVERSION_CATEGORIES, type GoogleAdsConversionCategory } from '../campaignSpec';
import {
  errorSentence, googleAdsService, isOutcomeUnknown, type GoogleAdsAccountList, type GoogleAdsConnection,
  type GoogleAdsConversionActionCreated, type GoogleAdsStatus, type GoogleAdsWebsiteOption,
} from '../services/googleAdsService';
import {
  ConfirmDialog, EntityStatusBadge, LoadError, LoadingBlock, enumLabel, formatCustomerId, isUsable, money,
  useGoogleAdsReport,
} from './shared';

const NO_WEBSITE = '__none';

interface SettingsTabProps {
  workspaceId: string;
  status: GoogleAdsStatus;
  onChanged: () => void;
}

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
    <dd className="mt-0.5 truncate text-sm text-foreground">{children}</dd>
  </div>
);

const AccountPicker: React.FC<{ workspaceId: string; current: string | null; onChosen: () => void }> = ({
  workspaceId, current, onChosen,
}) => {
  const { toast } = useToast();
  const [list, setList] = useState<GoogleAdsAccountList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setList(await googleAdsService.listAccounts(workspaceId));
    } catch (e) {
      setError(errorSentence(e));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const choose = async (customerId: string) => {
    setSaving(customerId);
    try {
      await googleAdsService.setAccount(workspaceId, customerId);
      toast({ title: 'Account chosen' });
      onChosen();
    } catch (e) {
      toast({ title: 'Could not choose that account', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  if (loading) return <LoadingBlock text="Listing the accounts this Google login can reach" />;
  if (error) return <LoadError what="the Google Ads accounts" message={error} onRetry={() => { void load(); }} />;

  const accounts = list?.accounts ?? [];
  const unreadable = list?.unreadable ?? [];
  return (
    <div>
      {accounts.length === 0 ? (
        <HubEmptyState
          icon={Megaphone}
          title="No advertiser account found"
          description="The connected Google login reaches no enabled Google Ads account. Sign in with the login that manages the account, or ask to be added to it in Google Ads."
          action={<Button variant="outline" onClick={() => { void load(); }}><RefreshCw /> Check again</Button>}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Account</TableHead>
              <TableHead>Customer ID</TableHead>
              <TableHead>Currency</TableHead>
              <TableHead>Time Zone</TableHead>
              <TableHead className="w-28"><span className="sr-only">Choose</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.customer_id}>
                <TableCell>
                  <span className="mr-1.5 font-medium">{a.name ?? 'Unnamed account'}</span>
                  {a.is_manager && <Badge variant="neutral">Manager Account</Badge>}
                  {a.is_test_account && <Badge variant="info" className="ml-1">Test Account</Badge>}
                </TableCell>
                <TableCell className="tabular-nums">{formatCustomerId(a.customer_id)}</TableCell>
                <TableCell>{a.currency_code ?? '—'}</TableCell>
                <TableCell>{a.time_zone ?? '—'}</TableCell>
                <TableCell className="text-right">
                  {a.is_manager ? (
                    <span className="text-xs text-muted-foreground">Not selectable</span>
                  ) : a.customer_id === current ? (
                    <Badge variant="success">Chosen</Badge>
                  ) : (
                    <Button size="sm" variant="outline" disabled={saving !== null} onClick={() => { void choose(a.customer_id); }}>
                      {saving === a.customer_id && <Loader2 className="animate-spin" />} Choose
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {unreadable.length > 0 && (
        <div className="space-y-1 border-t border-hairline px-4 py-3">
          <p className="text-xs font-semibold text-muted-foreground">Accounts Google would not let us read</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {unreadable.map((u) => (
              <li key={u.customer_id}>
                <span className="font-semibold tabular-nums text-foreground">{formatCustomerId(u.customer_id)}</span>: {u.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const ConversionActions: React.FC<{ workspaceId: string; connection: GoogleAdsConnection }> = ({ workspaceId, connection }) => {
  const { toast } = useToast();
  const report = useGoogleAdsReport(workspaceId, 'conversion_actions', 30, true);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<GoogleAdsConversionCategory>('SUBMIT_LEAD_FORM');
  const [value, setValue] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<GoogleAdsConversionActionCreated | null>(null);

  const openCreate = () => { setName(''); setCategory('SUBMIT_LEAD_FORM'); setValue(null); setCreated(null); setOpen(true); };

  const create = async () => {
    setBusy(true);
    try {
      const res = await googleAdsService.createConversionAction(workspaceId, {
        name: name.trim(), category, ...(value && value > 0 ? { default_value: value } : {}),
      });
      setCreated(res);
      report.reload();
    } catch (e) {
      toast({
        title: isOutcomeUnknown(e) ? 'Outcome unknown' : 'Conversion action not created',
        description: errorSentence(e),
        variant: 'destructive',
      });
      if (isOutcomeUnknown(e)) report.reload();
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: 'Copied' });
    } catch {
      toast({ title: 'Could not copy', description: 'Select the code and copy it by hand.', variant: 'destructive' });
    }
  };

  const rows = report.data?.rows ?? [];
  const createButton = <Button variant="outline" onClick={openCreate}><Plus /> Create conversion action</Button>;
  const snippets = (created?.tag_snippets ?? []).flatMap((s) => [
    ...(s.globalSiteTag ? [{ title: 'Google tag, on every page', code: s.globalSiteTag }] : []),
    ...(s.eventSnippet ? [{ title: `Event snippet, on the conversion page${s.pageFormat ? ` (${s.pageFormat})` : ''}`, code: s.eventSnippet }] : []),
  ]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Conversion Actions</CardTitle>
          <CardDescription>What the account counts as a result. Conversion-based bidding has nothing to optimise for without one.</CardDescription>
        </div>
        {rows.length > 0 && createButton}
      </CardHeader>
      <CardContent className="p-0">
        {report.loading ? (
          <LoadingBlock text="Loading conversion actions" />
        ) : report.error ? (
          <LoadError what="the conversion actions" message={report.error} onRetry={report.reload} />
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={Target}
            title="No conversion actions"
            description="A conversion action records a lead form, a call or a purchase that followed an ad click, so spend can be judged by results."
            action={createButton}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Origin</TableHead>
                <TableHead>Goal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.conversion_action_id}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell><EntityStatusBadge status={row.status} /></TableCell>
                  <TableCell>{enumLabel(row.category)}</TableCell>
                  <TableCell>{enumLabel(row.type)}</TableCell>
                  <TableCell>{enumLabel(row.origin)}</TableCell>
                  <TableCell>{row.primary ? <Badge variant="info">Primary</Badge> : <Badge variant="neutral">Secondary</Badge>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{created ? 'Conversion action created' : 'Create conversion action'}</DialogTitle>
            <DialogDescription>
              {created
                ? `“${created.name}” exists in Google Ads. It records nothing until the tag below is on the website.`
                : 'A website conversion action, enabled straight away and counted once per ad click (every time for a purchase).'}
            </DialogDescription>
          </DialogHeader>
          {created ? (
            <div className="space-y-3">
              {snippets.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Google returned no tag snippet for this action. Open it in Google Ads to copy the tag.
                </p>
              )}
              {snippets.map((s) => (
                <div key={s.title} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-muted-foreground">{s.title}</p>
                    <Button size="sm" variant="ghost" onClick={() => { void copy(s.code); }}><Copy /> Copy</Button>
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-sm border border-hairline bg-surface-sunken p-3 text-xs"><code>{s.code}</code></pre>
                </div>
              ))}
            </div>
          ) : (
            <FormGrid cols={2}>
              <FormField label="Name" className="sm:col-span-2">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Quote request form" />
              </FormField>
              <FormField label="Category">
                <Select value={category} onValueChange={(v) => setCategory(v as GoogleAdsConversionCategory)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {GOOGLE_ADS_CONVERSION_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{enumLabel(c)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={`Default Value (${connection.currency_code ?? 'EUR'})`} optional hint="What one conversion is worth, when every one is worth the same.">
                <MoneyInput value={value} onValueChange={setValue} />
              </FormField>
            </FormGrid>
          )}
          <DialogFooter>
            {created ? (
              <Button onClick={() => setOpen(false)}><Check />Done</Button>
            ) : (
              <>
                <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}><X />Cancel</Button>
                <Button disabled={busy || !name.trim()} onClick={() => { void create(); }}>
                  {busy && <Loader2 className="animate-spin" />} Create conversion action
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export const SettingsTab: React.FC<SettingsTabProps> = ({ workspaceId, status, onChanged }) => {
  const { toast } = useToast();
  const { connection, can_manage: canManage, configured } = status;
  const [connecting, setConnecting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [ceiling, setCeiling] = useState<number | null>(connection?.max_daily_budget ?? null);
  const [savingCeiling, setSavingCeiling] = useState(false);
  const [websites, setWebsites] = useState<GoogleAdsWebsiteOption[]>([]);
  const [websitesError, setWebsitesError] = useState<string | null>(null);
  const [savingWebsite, setSavingWebsite] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => { setCeiling(connection?.max_daily_budget ?? null); }, [connection?.max_daily_budget]);

  const loadWebsites = useCallback(async () => {
    setWebsitesError(null);
    try {
      setWebsites(await googleAdsService.listWebsites(workspaceId));
    } catch (e) {
      setWebsitesError(errorSentence(e));
    }
  }, [workspaceId]);

  useEffect(() => { if (connection) void loadWebsites(); }, [connection, loadWebsites]);

  const connect = async () => {
    setConnecting(true);
    try {
      window.location.assign(await googleAdsService.connectUrl(workspaceId));
    } catch (e) {
      toast({ title: 'Could not start Google sign-in', description: errorSentence(e), variant: 'destructive' });
      setConnecting(false);
    }
  };

  const saveCeiling = async () => {
    setSavingCeiling(true);
    try {
      await googleAdsService.setSettings(workspaceId, { max_daily_budget: ceiling });
      toast({ title: ceiling ? 'Daily budget ceiling saved' : 'Daily budget ceiling cleared' });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not save the ceiling', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setSavingCeiling(false);
    }
  };

  const saveWebsite = async (value: string) => {
    setSavingWebsite(true);
    try {
      await googleAdsService.setSettings(workspaceId, { website_id: value === NO_WEBSITE ? null : value });
      toast({ title: 'Linked website saved' });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not save the website', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setSavingWebsite(false);
    }
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try {
      const res = await googleAdsService.disconnect(workspaceId);
      toast({
        title: 'Google Ads disconnected',
        description: res.google_access_revoked === false
          ? 'The stored access is deleted here, but Google did not confirm the revoke. Remove the app under your Google account security settings.'
          : undefined,
      });
      setConfirmDisconnect(false);
      onChanged();
    } catch (e) {
      toast({ title: 'Could not disconnect', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setDisconnecting(false);
    }
  };

  const connectButton = (label: string) => (
    <Button disabled={connecting} onClick={() => { void connect(); }}>
      {connecting && <Loader2 className="animate-spin" />} {label}
    </Button>
  );

  if (!connection) {
    return (
      <Card>
        <HubEmptyState
          icon={Megaphone}
          title="Google Ads is not connected"
          description={
            !configured
              ? 'Google sign-in is not configured on this platform yet, so an account cannot be connected. Contact support.'
              : canManage
                ? 'Connect the workspace\'s own Google Ads account. Access is read and manage; nothing is created or spent without a confirmation here.'
                : 'A workspace owner or admin connects the Google Ads account. Ask one of them to open this page.'
          }
          action={configured && canManage ? connectButton('Connect Google Ads') : undefined}
        />
      </Card>
    );
  }

  const usable = isUsable(connection);
  const currency = connection.currency_code;
  const ceilingDirty = (ceiling ?? null) !== (connection.max_daily_budget ?? null);

  return (
    <div className="space-y-6">
      {connection.status === 'needs_reconnect' && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[hsl(var(--warning)/0.25)] bg-[hsl(var(--warning-bg))] p-4">
          <div className="flex min-w-0 items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--warning))]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Google access was revoked or expired</p>
              <p className="text-sm text-muted-foreground">
                Nothing can be read or changed until the account is reconnected.
                {connection.last_error ? ` Google said: ${connection.last_error}` : ''}
              </p>
            </div>
          </div>
          {canManage
            ? connectButton('Reconnect')
            : <p className="text-sm text-muted-foreground">A workspace owner or admin reconnects it.</p>}
        </div>
      )}

      <HubSubViews
        aria-label="Google Ads settings"
        views={[
          { id: 'connection', label: 'Connection', icon: Link2, content: (
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>Connection</CardTitle>
            <CardDescription>
              {connection.status === 'pending_account'
                ? 'Google is connected. Choose the advertiser account this workspace works in.'
                : 'The Google Ads account this workspace reads and manages.'}
            </CardDescription>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              {usable && <Button variant="outline" onClick={() => setPicking((p) => !p)}>{picking ? 'Hide accounts' : 'Change account'}</Button>}
              <Button variant="outline" onClick={() => setConfirmDisconnect(true)}>Disconnect</Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {connection.customer_id && (
              <>
                <Fact label="Account">
                  <span className="mr-1.5">{connection.account_name ?? 'Unnamed account'}</span>
                  {connection.is_test_account && <Badge variant="info">Test Account</Badge>}
                </Fact>
                <Fact label="Customer ID"><span className="tabular-nums">{formatCustomerId(connection.customer_id)}</span></Fact>
                <Fact label="Currency">{connection.currency_code ?? '—'}</Fact>
                <Fact label="Time Zone">{connection.time_zone ?? '—'}</Fact>
              </>
            )}
            <Fact label="Connected Google Login">{connection.google_email ?? '—'}</Fact>
          </dl>
        </CardContent>
        {(connection.status === 'pending_account' || picking) && (
          <div className="border-t border-hairline">
            {canManage ? (
              <AccountPicker
                workspaceId={workspaceId}
                current={connection.customer_id}
                onChosen={() => { setPicking(false); onChanged(); }}
              />
            ) : (
              <p className="px-4 py-6 text-sm text-muted-foreground">A workspace owner or admin chooses the advertiser account.</p>
            )}
          </div>
        )}
      </Card>
          ) },
          { id: 'spending', label: 'Spending Guard', icon: ShieldCheck, hidden: !connection.customer_id, content: (
        <Card>
          <CardHeader>
            <CardTitle>Spending Guard</CardTitle>
            <CardDescription>
              Nothing can be launched or enabled until a daily budget ceiling is set, and the total of enabled campaign
              budgets may not exceed it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FormGrid cols={2}>
              <FormField
                label={`Daily Budget Ceiling (${currency ?? 'EUR'})`}
                hint={connection.max_daily_budget
                  ? `Currently ${money(connection.max_daily_budget, currency)} per day.`
                  : 'Not set: launching and enabling are refused.'}
              >
                <div className="flex gap-2">
                  <MoneyInput value={ceiling} onValueChange={setCeiling} disabled={!canManage} />
                  {canManage && (
                    <Button variant="outline" disabled={savingCeiling || !ceilingDirty} onClick={() => { void saveCeiling(); }}>
                      {savingCeiling && <Loader2 className="animate-spin" />} Save
                    </Button>
                  )}
                </div>
              </FormField>
              <FormField
                label="Linked Website"
                optional
                hint={websitesError ?? 'The site these ads send people to, from Profile → Websites.'}
              >
                <Select
                  value={connection.website_id ?? NO_WEBSITE}
                  onValueChange={(v) => { void saveWebsite(v); }}
                  disabled={!canManage || savingWebsite}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_WEBSITE}>No Website</SelectItem>
                    {websites.map((w) => <SelectItem key={w.id} value={w.id}>{w.display_name || w.url}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            </FormGrid>
            {!canManage && (
              <p className="mt-3 text-xs text-muted-foreground">Only a workspace owner or admin can change these settings.</p>
            )}
          </CardContent>
        </Card>
          ) },
          { id: 'conversions', label: 'Conversions', icon: Target, hidden: !usable, content: <ConversionActions workspaceId={workspaceId} connection={connection} /> },
        ]}
      />

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title="Disconnect Google Ads?"
        confirmLabel="Disconnect"
        destructive
        busy={disconnecting}
        onConfirm={() => { void disconnect(); }}
      >
        <p>
          The stored Google access is revoked and deleted. Campaigns already in Google Ads keep running and spending
          exactly as they are; this page just stops being able to read or change them.
        </p>
      </ConfirmDialog>
    </div>
  );
};
