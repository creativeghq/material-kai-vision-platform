const DIR = 'src/modules/finance/components/';

export const ORDER_FILES = [
  'orders/orderShared', 'OrdersPanel', 'orders/NewOrderModal', 'orders/useOrderDetail', 'orders/OrderDetailDialog',
  'orders/OrderDetailHeader', 'orders/OrderDetailsTab', 'orders/OrderSuppliersTab', 'orders/OrderInvoicesTab',
  'orders/OrderExpensesTab', 'orders/OrderPaymentsTab', 'orders/OrderMatchTab', 'orders/OrderCustomsTab',
  'orders/OrderShippingTab', 'orders/OrderLineDialogs', 'orders/OrderRecordDialogs', 'orders/LineWarrantyDialog',
  'orders/VatExemptionDialog', 'orders/LineStockDialog', 'orders/SupplierPickerDialog',
].map((f) => `${DIR}${f}.tsx`);

export const ordersSource = (read: (path: string) => string): string => ORDER_FILES.map(read).join('\n');
