import React from 'react';
import { TabsContent } from '@/components/core/ui/tabs';
import { OrderCustomsCard } from '@/modules/finance/components/OrderCustomsCard';
import { OrderCbamCard } from '@/modules/finance/components/OrderCbamCard';
import { OrderEudrCard } from '@/modules/finance/components/OrderEudrCard';
import type { Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';

export const OrderCustomsTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {
    setExpenseOpen, setExpensePrefill,
  } = d;
  return (
    <TabsContent value="customs" className="mt-3">
      <OrderCustomsCard
        orderId={order.id}
        onAddCost={(s) => { setExpensePrefill({ amount: s.amount, description: `${order.order_number ?? order.id.slice(0, 8)} — ${s.description}` }); setExpenseOpen(true); }}
      />
      {/* CBAM sits here because it is the same question one layer out: what this
          consignment costs at the border, and whether the year it lands in has
          crossed the 50 t line that makes every earlier entry liable too. */}
      <div className="mt-4">
        <OrderCbamCard orderId={order.id} workspaceId={order.workspace_id} />
      </div>
      {/* Same question again for wood: which of three roles this line puts us in,
          derived from the CN code and the origin rather than set by hand. */}
      <div className="mt-4">
        <OrderEudrCard
          orderId={order.id} workspaceId={order.workspace_id}
          isSale={order.order_type === 'sales'}
          customerIsBusiness={!!order.customer_company_id}
        />
      </div>
    </TabsContent>
  );
};
