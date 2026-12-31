/**
 * Resend Audience / Contacts. Shows the workspace's Resend audience, the daily auto-sync toggle,
 * "Sync now" and the last-sync status. The synced set is CRM contacts AND companies with an email;
 * an address without a mailing basis is kept as unsubscribed. Sync never deletes.
 */
import React, { useEffect, useState } from 'react';
import { RefreshCw, Loader2, Users, AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { FilterBar, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { Button } from '@/components/core/ui/button';
import { Switch } from '@/components/core/ui/switch';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { formatDistanceToNow } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { ACTIVE_EMAIL_PROVIDER } from '@/modules/email/emailProviders';
import { marketingService, type ResendContact, type ResendContactsResult } from '../services/marketingService';
import { OFFERED_EMAIL_PROVIDER_NAMES } from '@/modules/email/emailProviders';

const NO_CONTACTS: ResendContact[] = [];
const FILTER_GROUPS: FilterGroupDef[] = [{
  key: 'contacts', label: 'Contacts', icon: Users,
  fields: [
    { key: 'q', label: 'Search', type: 'text', accessor: (c: ResendContact) => [c.email, [c.first_name, c.last_name].filter(Boolean).join(' ')] },
    { key: 'status', label: 'Status', type: 'select', accessor: (c: ResendContact) => (c.unsubscribed ? 'unsubscribed' : 'subscribed'),
      options: [{ value: 'subscribed', label: 'Subscribed' }, { value: 'unsubscribed', label: 'Unsubscribed' }] },
  ],
}];

export const MarketingContactsTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [data, setData] = useState<ResendContactsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [savingToggle, setSavingToggle] = useState(false);
  const [page, setPage] = useState(1);
  const provider = data?.provider_label ?? 'Email Provider';
  const contacts = data?.contacts ?? NO_CONTACTS;
  const filter = useFilters(contacts, FILTER_GROUPS);
  const curPage = clampPage(page, filter.filtered.length);

  const load = async () => {
    setLoading(true);
    try {
      const res = await marketingService.listResendContacts(workspaceId);
      setData(res);
      // A re-sync can return a different-sized audience — keep the page in range.
      setPage((p) => clampPage(p, res.contacts?.length ?? 0));
    }
    catch (e: any) { toast({ title: 'Error', description: e?.message || 'Failed to load contacts', variant: 'destructive' }); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (workspaceId) load(); /* eslint-disable-next-line */ }, [workspaceId]);

  const sync = async () => {
    setSyncing(true);
    try {
      const res = await marketingService.syncResendContacts(workspaceId);
      const parts = [`${res.added} added`, `${res.already} already present`];
      if (res.unsubscribed) parts.push(`${res.unsubscribed} held back as unsubscribed (no consent or opted out)`);
      if (res.failed) parts.push(`${res.failed} failed`);
      toast({
        title: res.failed ? 'Sync finished with errors' : 'Sync complete',
        description: `${parts.join(', ')} of ${res.total_crm} CRM addresses${res.capped ? ' — capped, run again for the rest' : ''}.`,
        variant: res.failed ? 'destructive' : undefined,
      });
      await load();
    } catch (e: any) {
      toast({ title: 'Sync failed', description: e?.message || `Could not sync to ${provider}`, variant: 'destructive' });
    } finally {
      setSyncing(false);
    }
  };

  const toggleAuto = async (on: boolean) => {
    setSavingToggle(true);
    try {
      await marketingService.setContactAutoSync(workspaceId, on);
      setData((d) => (d ? { ...d, auto_sync: on } : d));
      toast({ title: on ? 'Auto-sync enabled' : 'Auto-sync disabled', description: on ? `CRM contacts and companies sync to ${provider} daily.` : undefined });
    } catch (e: any) {
      toast({ title: 'Error', description: e?.message || 'Failed to update', variant: 'destructive' });
    } finally {
      setSavingToggle(false);
    }
  };

  if (loading) return <div className="dashboard-card py-8 text-center text-muted-foreground">Loading contacts…</div>;

  if (data && !data.allowed) {
    return (
      <div className="dashboard-card">
        <div className="flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-[hsl(var(--accent-text))] mt-0.5" />
          <div className="text-sm">
            <p className="font-medium">Connect your email provider first.</p>
            <p className="text-xs text-muted-foreground">Contacts sync into an audience in your own {OFFERED_EMAIL_PROVIDER_NAMES} account. Connect one in the Setup tab.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sync controls */}
      <div className="dashboard-card space-y-4">
        <SectionHeader
          className="mb-0"
          icon={Users}
          title={`${provider} Audience`}
          subtitle={`Contacts synced into your ${provider} account for campaigns.`}
          actions={
            <Button onClick={sync} disabled={syncing}>
              {syncing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />} Sync Now
            </Button>
          }
        />

        <div className="flex items-center justify-between rounded-md border p-3">
          <div>
            <p className="text-sm font-medium">Auto-sync CRM contacts and companies to {provider}</p>
            <p className="text-xs text-muted-foreground">When on, new CRM addresses are pushed to your {provider} audience daily.</p>
          </div>
          <Switch aria-label="Sync CRM contacts automatically" checked={!!data?.auto_sync} disabled={savingToggle} onCheckedChange={toggleAuto} />
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {data?.last_sync_error ? (
            <><AlertTriangle className="h-3.5 w-3.5 text-destructive" /> Last sync failed: {data.last_sync_error}</>
          ) : data?.last_synced_at ? (
            <><CheckCircle2 className="h-3.5 w-3.5 text-foreground" /> Last synced {formatDistanceToNow(new Date(data.last_synced_at), { addSuffix: true })}
              {data.last_sync_count != null && ` · ${data.last_sync_count} added`}</>
          ) : (
            <>Not synced yet — click “Sync now” to push your CRM contacts and companies.</>
          )}
        </div>
      </div>

      {/* Contact list */}
      <div className="dashboard-card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Contacts in {provider} ({contacts.length})</h4>
          {contacts.length > 0 && (
            <FilterBar groups={FILTER_GROUPS} values={filter.values} onChange={(next) => { filter.setValues(next); setPage(1); }}
              previewCount={filter.previewCount} searchPlaceholder="Search name or email" title="Filter contacts" />
          )}
        </div>
        {contacts.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground"><NoneYet>No contacts in your {ACTIVE_EMAIL_PROVIDER.label} audience yet. Click “Sync now”.</NoneYet></div>
        ) : filter.filtered.length === 0 ? (
          <HubEmptyState variant="filtered" icon={Users} title="No contacts match" description="Your search or filters excluded every contact."
            action={<Button variant="outline" onClick={filter.reset}><X />Clear Filters</Button>} />
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-table-head">
                <tr>
                  <th className="text-left py-2 px-3 font-medium">Email</th>
                  <th className="text-left py-2 px-3 font-medium">Name</th>
                  <th className="text-left py-2 px-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {paginate(filter.filtered, curPage).map((c) => (
                  <tr key={c.id || c.email} className="border-b last:border-0">
                    <td className="py-2 px-3">{c.email}</td>
                    <td className="py-2 px-3 text-muted-foreground">{[c.first_name, c.last_name].filter(Boolean).join(' ') || '—'}</td>
                    <td className="py-2 px-3">
                      {c.unsubscribed
                        ? <span className="text-sm capitalize text-muted-foreground">Unsubscribed</span>
                        : <span className="text-sm capitalize text-foreground">Subscribed</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={curPage}
            total={filter.filtered.length}
            onPageChange={setPage}
            label="contacts"
          />
          </>
        )}
      </div>
    </div>
  );
};

export default MarketingContactsTab;
