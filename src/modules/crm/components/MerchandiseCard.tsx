/** Merchandise register: one company's, one contact's, or the whole workspace's when neither is given. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Gift, Plus, FilterX, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import {
  HUB_FILTER_ALL, HubCellEmpty, HubCellLink, HubDataTable, HubEmptyState, HubFilterSelect, HubResetFilters, HubSegmented,
  HubToolbar, useHubTable, type HubColumn, type HubTableField,
} from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { formatMoney, formatNumber } from '@/utils/decimal';
import { WorkPanelError, WorkPanelHeader, WorkPanelLoading } from './WorkPanelHeader';
import { MerchandiseDialog, type MerchandiseDefaults } from './MerchandiseDialog';
import {
  MERCHANDISE_STATUS_LABEL, formatCosts, merchandiseService,
  type MerchandiseHolder, type MerchandiseItem, type MerchandiseRegister, type MerchandiseStatus,
} from '@/modules/crm/services/merchandiseService';

const US = 'With Us';

const FIELDS: HubTableField<MerchandiseItem>[] = [
  { id: 'item', sortValue: (r) => r.item_name, searchText: (r) => `${r.item_name} ${r.notes ?? ''}` },
  { id: 'type', sortValue: (r) => r.type_label, filterValue: (r) => r.type_label },
  { id: 'factory', sortValue: (r) => r.factory, filterValue: (r) => r.factory, searchText: (r) => r.factory },
  { id: 'holder', sortValue: (r) => r.holder ?? US, filterValue: (r) => r.holder ?? US, searchText: (r) => r.holder ?? US },
  { id: 'quantity', sortValue: (r) => Number(r.quantity) },
  { id: 'cost', sortValue: (r) => (r.total_cost == null ? null : Number(r.total_cost)) },
  { id: 'sent_on', sortValue: (r) => r.sent_on },
  {
    id: 'status', sortValue: (r) => r.status, filterValue: (r) => r.status,
    filterOptionLabel: (v) => MERCHANDISE_STATUS_LABEL[v as MerchandiseStatus] ?? v,
  },
];

const HOLDER_COLUMNS: HubColumn<MerchandiseHolder>[] = [
  {
    id: 'holder', header: 'Who Has It',
    cell: (h) => (h.holder_id
      ? <HubCellLink to={`/crm/${h.is_contact ? 'contacts' : 'companies'}/${h.holder_id}`}>{h.holder}</HubCellLink>
      : US),
  },
  { id: 'items', header: 'Items', align: 'right', cell: (h) => h.items, hideBelow: 'sm' },
  { id: 'pieces', header: 'Pieces', align: 'right', cell: (h) => formatNumber(Number(h.pieces)) },
  {
    id: 'cost', header: 'Total Cost', align: 'right',
    cell: (h) => (
      <>
        {formatCosts(h.cost)}
        {h.without_cost > 0 && <span className="block text-[11px] text-muted-foreground">{h.without_cost} without a cost</span>}
      </>
    ),
  },
];

export const MerchandiseCard: React.FC<{
  workspaceId: string;
  companyId?: string;
  contactId?: string;
  /** This company is the factory that sends, so a new item starts from it and not at it. */
  isFactory?: boolean;
}> = ({ workspaceId, companyId, contactId, isFactory = false }) => {
  const { toast } = useToast();
  const [data, setData] = useState<MerchandiseRegister | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<MerchandiseItem | 'new' | null>(null);
  const [view, setView] = useState<'items' | 'holders'>('items');

  const load = useCallback(async () => {
    try {
      setData(await merchandiseService.register(workspaceId, { companyId, contactId }));
      setFailed(false);
    } catch { setFailed(true); }
  }, [workspaceId, companyId, contactId]);
  useEffect(() => { setData(null); void load(); }, [load]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const t = useHubTable(items, FIELDS);
  const everywhere = !companyId && !contactId;
  const showFactory = everywhere || items.some((i) => i.factory_company_id !== companyId);
  const showHolder = everywhere || (!!companyId && items.some((i) => i.holder_company_id !== companyId));

  const defaults: MerchandiseDefaults = contactId ? { holderContactId: contactId }
    : companyId ? (isFactory ? { factoryId: companyId } : { holderCompanyId: companyId }) : {};

  const close = async (id: string, status: 'returned' | 'gone') => {
    setBusy(true);
    try { await merchandiseService.close(id, status); await load(); } catch (e) {
      toast({ title: 'Could not update the item', description: (e as { message?: string })?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const columns: HubColumn<MerchandiseItem>[] = [
    {
      id: 'item', header: 'Item', sortable: true,
      cell: (r) => (
        <div className="max-w-[18rem] break-words">
          <button type="button" className="text-left font-semibold text-primary hover:underline" onClick={() => setEditing(r)}>{r.item_name}</button>
          {r.notes && <span className="line-clamp-2 text-[11px] text-muted-foreground">{r.notes}</span>}
        </div>
      ),
    },
    { id: 'type', header: 'Type', sortable: true, hideBelow: 'md', cell: (r) => r.type_label },
    ...(showFactory ? [{
      id: 'factory', header: 'Factory', sortable: true, hideBelow: 'sm' as const,
      cell: (r: MerchandiseItem) => (r.factory_company_id
        ? <HubCellLink to={`/crm/companies/${r.factory_company_id}`}>{r.factory}</HubCellLink> : <HubCellEmpty />),
    }] : []),
    ...(showHolder ? [{
      id: 'holder', header: 'Who Has It', sortable: true,
      cell: (r: MerchandiseItem) => {
        const to = r.holder_company_id ? `/crm/companies/${r.holder_company_id}` : r.holder_contact_id ? `/crm/contacts/${r.holder_contact_id}` : null;
        return to ? <HubCellLink to={to}>{r.holder}</HubCellLink> : US;
      },
    }] : []),
    { id: 'quantity', header: 'Quantity', align: 'right', sortable: true, cell: (r) => formatNumber(Number(r.quantity)) },
    {
      id: 'cost', header: 'Total Cost', align: 'right', sortable: true,
      cell: (r) => (r.total_cost == null ? <HubCellEmpty /> : formatMoney(Number(r.total_cost), r.currency)),
    },
    { id: 'sent_on', header: 'Sent On', sortable: true, hideBelow: 'lg', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.sent_on)}</span> },
    {
      id: 'status', header: 'Status', sortable: true,
      cell: (r) => (
        <>
          <Badge variant={r.status === 'in_place' ? 'success' : 'neutral'}>{MERCHANDISE_STATUS_LABEL[r.status]}</Badge>
          {r.ended_on && <span className="block whitespace-nowrap text-[11px] text-muted-foreground">{formatDate(r.ended_on)}</span>}
        </>
      ),
    },
    {
      id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right',
      cell: (r) => r.status === 'in_place' && (
        <div className="flex justify-end whitespace-nowrap">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void close(r.id, 'returned')}>Returned</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void close(r.id, 'gone')}>Gone</Button>
        </div>
      ),
    },
  ];

  const filters: Array<[string, string]> = [
    ['type', 'Type'],
    ...(showFactory ? [['factory', 'Factory'] as [string, string]] : []),
    ...(showHolder ? [['holder', 'Who Has It'] as [string, string]] : []),
    ['status', 'Status'],
  ];
  const addButton = <Button size="sm" onClick={() => setEditing('new')}><Plus className="mr-1 h-3.5 w-3.5" /> Add merchandise</Button>;
  const s = data?.summary;

  return (
    <Card>
      <WorkPanelHeader
        icon={Gift}
        title="Merchandise"
        description={isFactory
          ? 'Stands, boards, catalogues and other material this factory has sent, and who has it.'
          : 'Stands, boards, catalogues and other material from factories, and what it cost.'}
        action={!failed && items.length > 0 && addButton}
      />
      <CardContent className="p-0">
        {failed ? (
          <>
            <WorkPanelError>The merchandise could not be read just now. This does not mean there is none.</WorkPanelError>
            <div className="px-5 pb-5"><Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try again</Button></div>
          </>
        ) : !data || !s ? <WorkPanelLoading /> : items.length === 0 ? (
          <HubEmptyState icon={Gift} title="No merchandise yet" action={addButton}
            description="Add what a factory sent, who has it and what it cost, so you always know where it is." />
        ) : (
          <>
            <p className="border-b border-hairline px-5 py-2.5 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{formatNumber(Number(s.pieces_in_place))}</span> pieces in place, total cost{' '}
              <span className="font-semibold text-foreground">{formatCosts(s.cost_in_place)}</span>. Everything ever sent: {formatCosts(s.cost_all_time)}.
              {s.without_cost > 0 && ` ${s.without_cost} without a cost, not counted in these totals.`}
            </p>
            {(everywhere || items.length > 8) && (
              <HubToolbar
                {...(view === 'items' ? { search: t.search, onSearchChange: t.setSearch, searchPlaceholder: 'Search merchandise' } : {})}
                filters={view === 'items' && (
                  <>
                    {filters.map(([id, label]) => (
                      <HubFilterSelect key={id} label={label} value={t.filters[id] ?? HUB_FILTER_ALL} options={t.filterOptions[id]}
                        onChange={(v) => t.setFilter(id, v)} />
                    ))}
                    <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
                  </>
                )}
                actions={everywhere && (
                  <HubSegmented aria-label="View" value={view} onChange={setView}
                    options={[{ value: 'items', label: 'Items' }, { value: 'holders', label: 'By Company' }]} />
                )}
              />
            )}
            {view === 'holders' && everywhere ? (
              <HubDataTable className="rounded-none border-0" rows={data.by_holder} columns={HOLDER_COLUMNS} rowId={(h) => h.holder_id ?? 'us'}
                empty={<HubEmptyState icon={Gift} title="Nothing is in place now" description="Everything in the register came back or is gone." action={addButton} />} />
            ) : (
              <HubDataTable className="rounded-none border-0" rows={t.rows} columns={columns} rowId={(r) => r.id} sort={t.sort} onSortChange={t.setSort}
                empty={<HubEmptyState variant="filtered" title="No merchandise matches" action={<Button size="sm" variant="outline" onClick={t.reset}><FilterX />Clear filters</Button>} />} />
            )}
          </>
        )}
      </CardContent>
      {editing && (
        <MerchandiseDialog workspaceId={workspaceId} item={editing === 'new' ? null : editing} defaults={defaults}
          onClose={() => setEditing(null)} onSaved={() => void load()} />
      )}
    </Card>
  );
};
