import React, { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink, Eye, EyeOff, KeyRound, Pencil, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { HubEmptyState } from '@/components/core/hub';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/utils/errorText';
import { httpUrlOrNull } from '@/utils/safeUrl';
import { supplierSitesService, type SupplierSite } from '@/modules/crm/services/supplierSitesService';
import { SupplierSiteDialog } from './SupplierSiteDialog';
import { WorkPanelError, WorkPanelHeader, WorkPanelLoading } from './WorkPanelHeader';

const CopyButton: React.FC<{ value: string; what: string }> = ({ value, what }) => {
  const { toast } = useToast();
  return (
    <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Copy ${what}`} title={`Copy ${what}`}
      onClick={() => { navigator.clipboard.writeText(value).then(() => toast({ title: `Copied the ${what}` }), () => undefined); }}>
      <Copy className="h-3.5 w-3.5" />
    </Button>
  );
};

const Password: React.FC<{ siteId: string }> = ({ siteId }) => {
  const { toast } = useToast();
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (shown !== null) { setShown(null); return; }
    setBusy(true);
    try { setShown(await supplierSitesService.revealPassword(siteId)); } catch (e) {
      toast({ title: 'Could not show the password', description: getErrorMessage(e), variant: 'destructive' });
    } finally { setBusy(false); }
  };
  const label = shown === null ? 'Show password' : 'Hide password';
  return (
    <>
      <span className="break-all font-mono text-xs">{shown ?? '••••••••'}</span>
      <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => void toggle()} aria-label={label} title={label}>
        {shown === null ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      </Button>
      {shown !== null && <CopyButton value={shown} what="password" />}
    </>
  );
};

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="flex min-h-7 min-w-0 items-center gap-1 break-words">{children}</dd>
  </>
);

export const B2bLoginCard: React.FC<{ workspaceId: string; companyId: string }> = ({ workspaceId, companyId }) => {
  const canManage = usePermissions().can('finance.operate');
  const [sites, setSites] = useState<SupplierSite[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<SupplierSite | 'new' | null>(null);

  const load = useCallback(async () => {
    try { setSites(await supplierSitesService.list(workspaceId, { companyId })); setFailed(false); } catch { setFailed(true); }
  }, [workspaceId, companyId]);
  useEffect(() => { setSites(null); void load(); }, [load]);

  const addButton = canManage && <Button size="sm" variant="outline" onClick={() => setEditing('new')}><Plus />Add B2B Login</Button>;

  return (
    <Card>
      <WorkPanelHeader icon={KeyRound} title="B2B Login" description="Where we buy from this company online, and how to sign in."
        action={!failed && !!sites?.length && addButton} />
      <CardContent className="p-0">
        {failed ? (
          <>
            <WorkPanelError>The login could not be read just now. This does not mean there is none.</WorkPanelError>
            <div className="px-5 pb-5"><Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try Again</Button></div>
          </>
        ) : !sites ? <WorkPanelLoading /> : sites.length === 0 ? (
          <HubEmptyState icon={KeyRound} title="No B2B login yet" action={addButton || undefined}
            description={canManage ? 'Save the website and login we use to buy from them.' : 'An owner, admin or accountant can add it.'} />
        ) : (
          <ul className="divide-y divide-hairline">
            {sites.map((s) => {
              const href = httpUrlOrNull(s.url);
              return (
                <li key={s.id} className="flex items-start justify-between gap-3 px-5 py-4">
                  <dl className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 text-sm">
                    <Row label={s.label ?? 'Website'}>
                      {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all font-semibold text-[hsl(var(--accent-text))] hover:underline">
                          {s.url.replace(/^https?:\/\//i, '')} <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : s.url}
                    </Row>
                    {s.username && <Row label="Username">{s.username}<CopyButton value={s.username} what="username" /></Row>}
                    {s.has_password && canManage && <Row label="Password"><Password siteId={s.id} /></Row>}
                    {s.customer_number && <Row label="Customer Number">{s.customer_number}</Row>}
                    {s.sells && <Row label="What They Sell">{s.sells}</Row>}
                    {s.notes && <Row label="Notes">{s.notes}</Row>}
                  </dl>
                  {canManage && <Button size="sm" variant="ghost" onClick={() => setEditing(s)}><Pencil />Edit</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      {editing && (
        <SupplierSiteDialog site={editing === 'new' ? null : editing} companyId={companyId}
          onClose={() => setEditing(null)} onChanged={() => void load()} />
      )}
    </Card>
  );
};
