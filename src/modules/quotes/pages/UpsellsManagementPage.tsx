import React from 'react';
import { PackagePlus } from 'lucide-react';

import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { formatMoney } from '@/utils/decimal';
import { OrderedListManager, type OrderedItemInput, type OrderedListConfig } from '../components/OrderedListManager';
import { quotesService, type Upsell } from '../services/QuotesService';

/** `usage` is null when the count could not be read: unknown, never zero. */
type UpsellRow = Upsell & { usage: number | null };

const withPrice = ({ price, ...rest }: OrderedItemInput) => ({ ...rest, price: price ?? 0 });
const quoteCount = (n: number) => `${n} ${n === 1 ? 'quote' : 'quotes'}`;

const CONFIG: OrderedListConfig<UpsellRow> = {
  noun: 'upsell',
  nounTitle: 'Upsell',
  icon: PackagePlus,
  sectionTitle: 'Upsell Items',
  sectionSubtitle: 'Create and manage upsell items to offer customers additional products or services',
  emptyDescription: 'An upsell is an optional extra offered alongside a quote — an extended warranty, a fitting service, a care kit. Define one and it can be attached to any quote.',
  namePlaceholder: 'e.g., Express Shipping',
  load: async () => {
    const upsells = await quotesService.getUpsells();
    return Promise.all(upsells.map(async (u) => ({ ...u, usage: await quotesService.getUpsellUsageCount(u.id).catch(() => null) })));
  },
  create: (input) => quotesService.createUpsell(withPrice(input)),
  update: (id, input) => quotesService.updateUpsell(id, withPrice(input)),
  remove: (id) => quotesService.deleteUpsell(id),
  reorder: (order) => quotesService.reorderUpsells(order),
  price: { currency: 'EUR', of: (u) => u.price, format: (v) => formatMoney(v, 'EUR') },
  extraColumn: { header: 'Usage', cell: (u) => (u.usage == null ? '—' : quoteCount(u.usage)) },
  deleteWarning: (u) => (u.usage == null
    ? 'We could not check whether quotes use it. Deleting it also removes it from them.'
    : u.usage > 0 ? `This also removes it from ${quoteCount(u.usage)}. Switch it to inactive to keep it there.` : null),
};

/** The workspace's own extras plus the platform-wide ones, which only a platform operator changes. */
export const UpsellsManagement: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const { isPlatformOperator } = useWorkspace();
  const list = (
    <OrderedListManager config={CONFIG} embedded={embedded} canCreate canEdit={(u) => isPlatformOperator || !!u.workspace_id} />
  );
  if (embedded) return list;
  return (
    <div className="min-h-screen">
      <GlobalAdminHeader icon={PackagePlus} title="Upsells Management" description="Manage upsell items that can be added to quotes" />
      {list}
    </div>
  );
};
