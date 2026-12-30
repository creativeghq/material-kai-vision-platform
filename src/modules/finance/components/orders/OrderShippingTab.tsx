import React from 'react';
import { TabsContent } from '@/components/core/ui/tabs';
import { OrderShipmentsCard } from '@/modules/finance/components/OrderShipmentsCard';
import { ReceptionReportCard } from '@/modules/stock/components/ReceptionReportCard';
import { OrderLineTimelineCard } from '@/modules/finance/components/OrderLineTimelineCard';
import { DeliveryEvidenceCard } from '@/modules/stock/components/DeliveryEvidenceCard';
import type { Order } from '@/modules/finance/services/ordersService';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';

export const OrderShippingTab: React.FC<{ d: OrderDetail; order: Order }> = ({ d, order }) => {
  const {

  } = d;
  return (
    <TabsContent value="shipping" className="mt-3">
      <OrderShipmentsCard orderId={order.id} workspaceId={order.workspace_id} />
      {/* #424/#440 -- the dispute record. A delivery either happened or it did not and
          there was no evidence either way; a receipt either accepted everything or it
          absorbed somebody else's breakage. */}
      <div className="mt-4">
        <DeliveryEvidenceCard
          orderId={order.id}
          workspaceId={order.workspace_id}
          isPurchase={order.order_type === 'purchase'}
        />
      </div>
      {/* #432 -- the status ladder and the eight dates. For a kitchen job the status is
          what the customer is actually asking about, and the money timeline has two
          sides that do not align. */}
      <div className="mt-4">
        <OrderLineTimelineCard orderId={order.id} />
      </div>
      {/* #433 -- who gets the pallet. `receive_order_lines` moved the goods in and
          nothing decided whose they were; around a third of merchant lines are
          non-stock specials somebody is already waiting on. */}
      {order.order_type === 'purchase' && (
        <div className="mt-4">
          <ReceptionReportCard purchaseOrderId={order.id} />
        </div>
      )}
    </TabsContent>
  );
};
