/**
 * What lots are actually on the shelves (#420).
 *
 * A SKU with one lot is not interesting; a SKU with five is where the trouble is, because an order
 * bigger than any single one of them cannot be filled without mixing — and mixing shows, especially
 * after grouting.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Layers, Ship } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/core/ui/button';
import { HubCellEmpty, HubLead, type HubColumn, type HubTableField } from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { Badge } from '@/components/core/ui/badge';
import { stockPoolService, type StockPool } from '@/modules/stock/services/stockPoolService';

const free = (p: StockPool) => p.qty_on_hand - p.qty_reserved;

const FIELDS: HubTableField<StockPool>[] = [
  { id: 'item', sortValue: (p) => p.item?.name, searchText: (p) => `${p.item?.name ?? ''} ${p.lot_code ?? ''} ${p.tone_code ?? ''} ${p.calibre_code ?? ''}` },
  { id: 'lot', sortValue: (p) => p.lot_code },
  { id: 'tone', sortValue: (p) => p.tone_code },
  { id: 'calibre', sortValue: (p) => p.calibre_code },
  { id: 'grade', sortValue: (p) => p.grade, filterValue: (p) => p.grade, filterLabel: 'Grade' },
  { id: 'pack', filterValue: (p) => (p.is_opened_pack ? 'opened' : 'full'), filterLabel: 'Pack',
    filterOptionLabel: (v) => (v === 'opened' ? 'Opened Pack' : 'Full Pack') },
  { id: 'on_hand', sortValue: (p) => p.qty_on_hand },
  { id: 'free', sortValue: free },
];

export const StockPoolsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const [pools, setPools] = useState<StockPool[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!workspaceId) return;
    setLoading(true);
    stockPoolService.poolsForWorkspace(workspaceId)
      .then((p) => { if (!cancelled) { setPools(p); setFailed(false); } })
      .catch(() => { if (!cancelled) { setPools([]); setFailed(true); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId, reloadKey]);

  const perItem = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of pools) m.set(p.item_id, (m.get(p.item_id) ?? 0) + 1);
    return m;
  }, [pools]);

  const columns = useMemo<HubColumn<StockPool>[]>(() => [
    { id: 'item', header: 'Item', cell: (p) => (
      <span className="font-medium">
        {p.item?.name ?? '—'}
        {(perItem.get(p.item_id) ?? 0) > 1 && <Badge variant="warning" className="ml-2">{perItem.get(p.item_id)} pools</Badge>}
      </span>
    ) },
    { id: 'lot', header: 'Lot', cell: (p) => p.lot_code || <HubCellEmpty /> },
    { id: 'tone', header: 'Tone', cell: (p) => p.tone_code || <HubCellEmpty /> },
    { id: 'calibre', header: 'Calibre', cell: (p) => p.calibre_code || <HubCellEmpty /> },
    { id: 'grade', header: 'Grade', cell: (p) => p.grade || <HubCellEmpty /> },
    { id: 'pack', header: 'Pack', cell: (p) => (p.is_opened_pack ? <Badge variant="neutral">Opened Pack</Badge> : <HubCellEmpty />) },
    { id: 'on_hand', header: 'On Hand', align: 'right', cell: (p) => p.qty_on_hand },
    { id: 'free', header: 'Free', align: 'right', cell: free },
  ], [perItem]);

  const known = !loading && !failed;
  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Lots On The Shelves', icon: Layers, value: figure(pools.length, known),
          note: 'A job and its cut allowance come out of one lot, so what can be promised is the largest single lot, never the total.',
        }}
        figures={[
          { label: 'Items With Lots', value: figure(perItem.size, known) },
          { label: 'Items In More Than One Lot', value: figure([...perItem.values()].filter((n) => n > 1).length, known), note: 'Mixing them shows after grouting' },
          { label: 'Opened Packs', value: figure(pools.filter((p) => p.is_opened_pack).length, known) },
        ]}
      />
      <StockList
        rows={pools} rowId={(p) => p.id} columns={columns} fields={FIELDS} noun="lots" loading={loading}
        failed={failed ? 'The lots could not be read just now. That is not a statement that everything is one lot.' : null}
        onRetry={() => setReloadKey((k) => k + 1)}
        searchPlaceholder="Item, lot, tone or calibre"
        empty={{
          icon: Layers, title: 'No lots recorded',
          description: 'Stock received without a lot, tone or calibre sits outside the cube: it is counted on the item and cannot be promised as one lot. Lots are written when goods are received.',
          action: <Button size="sm" variant="outline" asChild><Link to="/warehouse?tab=inbound"><Ship className="h-4 w-4" />Open shipments</Link></Button>,
        }}
      />
    </div>
  );
};
