import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Eye, EyeOff, FilterX, KeyRound, Pencil, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import {
  HUB_FILTER_ALL, HubCellEmpty, HubCellLink, HubDataTable, HubEmptyState, HubFilterSelect, HubResetFilters, HubToolbar,
  useHubTable, type HubColumn, type HubTableField,
} from '@/components/core/hub';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/utils/errorText';
import { httpUrlOrNull } from '@/utils/safeUrl';
import { supplierSitesService, type SupplierSite } from '@/modules/crm/services/supplierSitesService';
import { SupplierSiteDialog } from './SupplierSiteDialog';
import { WorkPanelError, WorkPanelHeader, WorkPanelLoading } from './WorkPanelHeader';

const host = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

const FIELDS: HubTableField<SupplierSite>[] = [
  { id: 'company', sortValue: (s) => s.company, searchText: (s) => s.company },
  {
    id: 'site', sortValue: (s) => host(s.url),
    searchText: (s) => [s.label, s.url, s.sells, s.notes, s.username, ...s.categories.map((c) => c.name)].filter(Boolean).join(' '),
  },
];

const CopyButton: React.FC<{ value: string; what: string }> = ({ value, what }) => {
  const { toast } = useToast();
  return (
    <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Copy ${what}`} title={`Copy ${what}`}
      onClick={() => { navigator.clipboard.writeText(value).then(() => toast({ title: `Copied the ${what}` }), () => undefined); }}>
      <Copy className="h-3.5 w-3.5" />
    </Button>
  );
};

const PasswordCell: React.FC<{ site: SupplierSite }> = ({ site }) => {
  const { toast } = useToast();
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!site.has_password) return <HubCellEmpty />;
  const toggle = async () => {
    if (shown !== null) { setShown(null); return; }
    setBusy(true);
    try { setShown(await supplierSitesService.revealPassword(site.id)); } catch (e) {
      toast({ title: 'Could not show the password', description: getErrorMessage(e), variant: 'destructive' });
    } finally { setBusy(false); }
  };
  return (
    <span className="flex items-center gap-1">
      <span className="break-all font-mono text-xs">{shown ?? '••••••••'}</span>
      <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => void toggle()}
        aria-label={shown === null ? 'Show password' : 'Hide password'} title={shown === null ? 'Show password' : 'Hide password'}>
        {shown === null ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      </Button>
      {shown !== null && <CopyButton value={shown} what="password" />}
    </span>
  );
};

export const SupplierSitesCard: React.FC<{ workspaceId: string; companyId?: string }> = ({ workspaceId, companyId }) => {
  const canManage = usePermissions().can('finance.operate');
  const [sites, setSites] = useState<SupplierSite[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<SupplierSite | 'new' | null>(null);
  const [category, setCategory] = useState(HUB_FILTER_ALL);

  const load = useCallback(async () => {
    try { setSites(await supplierSitesService.list(workspaceId, { companyId })); setFailed(false); } catch { setFailed(true); }
  }, [workspaceId, companyId]);
  useEffect(() => { setSites(null); void load(); }, [load]);

  const all = useMemo(() => sites ?? [], [sites]);
  const categories = useMemo(() => {
    const byId = new Map(all.flatMap((s) => s.categories.map((c) => [c.id, c.name] as const)));
    return [{ value: HUB_FILTER_ALL, label: 'All' },
      ...[...byId].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))];
  }, [all]);
  const inCategory = useMemo(
    () => (category === HUB_FILTER_ALL ? all : all.filter((s) => s.categories.some((c) => c.id === category))),
    [all, category]);
  const t = useHubTable(inCategory, FIELDS, { columnId: 'company', direction: 'asc' });
  const reset = () => { t.reset(); setCategory(HUB_FILTER_ALL); };

  const columns: HubColumn<SupplierSite>[] = [
    ...(companyId ? [] : [{
      id: 'company', header: 'Company', sortable: true,
      cell: (s: SupplierSite) => <HubCellLink to={`/crm/companies/${s.company_id}`}>{s.company}</HubCellLink>,
    }]),
    {
      id: 'site', header: 'Website', sortable: true,
      cell: (s) => {
        const href = httpUrlOrNull(s.url);
        return (
          <div className="max-w-[18rem] break-words">
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-[hsl(var(--accent-text))] hover:underline">
                {s.label || host(s.url)} <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : host(s.url)}
            {s.sells && <span className="line-clamp-2 text-[11px] text-muted-foreground">{s.sells}</span>}
          </div>
        );
      },
    },
    ...(companyId ? [] : [{
      id: 'categories', header: 'Categories',
      cell: (s: SupplierSite) => (s.categories.length ? s.categories.map((c) => c.name).join(', ') : <HubCellEmpty />),
    }]),
    {
      id: 'username', header: 'Username',
      cell: (s) => (s.username
        ? <span className="flex items-center gap-1"><span className="break-all">{s.username}</span><CopyButton value={s.username} what="username" /></span>
        : <HubCellEmpty />),
    },
    ...(canManage ? [{ id: 'password', header: 'Password', cell: (s: SupplierSite) => <PasswordCell site={s} /> }] : []),
    { id: 'customer_number', header: 'Customer Number', hideBelow: 'md', cell: (s) => s.customer_number ?? <HubCellEmpty /> },
    { id: 'notes', header: 'Notes', hideBelow: 'lg', cell: (s) => (s.notes ? <span className="line-clamp-2 max-w-[16rem]">{s.notes}</span> : <HubCellEmpty />) },
    ...(canManage ? [{
      id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right' as const,
      cell: (s: SupplierSite) => <Button size="sm" variant="ghost" onClick={() => setEditing(s)}><Pencil />Edit</Button>,
    }] : []),
  ];

  const addButton = canManage && <Button size="sm" onClick={() => setEditing('new')}><Plus />Add Site</Button>;

  return (
    <Card>
      <WorkPanelHeader
        icon={KeyRound}
        title="Supplier Sites"
        description="Websites where we buy with a business account, and how to sign in."
        action={!failed && all.length > 0 && addButton}
      />
      <CardContent className="p-0">
        {failed ? (
          <>
            <WorkPanelError>The supplier sites could not be read just now. This does not mean there are none.</WorkPanelError>
            <div className="px-5 pb-5"><Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try Again</Button></div>
          </>
        ) : !sites ? <WorkPanelLoading /> : all.length === 0 ? (
          <HubEmptyState icon={KeyRound} title="No supplier sites yet" action={addButton || undefined}
            description={canManage
              ? 'Save the site, the login and what they sell, and it comes up when you look for that category.'
              : 'An owner, admin or accountant can add the sites we buy from.'} />
        ) : (
          <>
            {(!companyId || all.length > 8) && (
              <HubToolbar search={t.search} onSearchChange={t.setSearch} searchPlaceholder="Search sites, products or brands"
                filters={(
                  <>
                    <HubFilterSelect label="Category" value={category} options={categories} onChange={setCategory} />
                    <HubResetFilters count={t.activeFilterCount + (category === HUB_FILTER_ALL ? 0 : 1)} onReset={reset} />
                  </>
                )} />
            )}
            <HubDataTable className="rounded-none border-0" rows={t.rows} columns={columns} rowId={(s) => s.id} sort={t.sort} onSortChange={t.setSort}
              empty={<HubEmptyState variant="filtered" title="No supplier site matches" action={<Button size="sm" variant="outline" onClick={reset}><FilterX />Clear Filters</Button>} />} />
          </>
        )}
      </CardContent>
      {editing && (
        <SupplierSiteDialog site={editing === 'new' ? null : editing} companyId={companyId}
          onClose={() => setEditing(null)} onChanged={() => void load()} />
      )}
    </Card>
  );
};
