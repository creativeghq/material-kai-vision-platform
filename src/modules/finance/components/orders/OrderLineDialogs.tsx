import React from 'react';
import { buyerPlace } from '@/lib/vatCountries';
import { suggestVatExemption } from '@/modules/finance/utils/vatExemptionRules';
import { WarrantyCertificateDialog } from '@/components/business/crm/WarrantyCertificateDialog';
import { DeliveredQuantityDialog } from '@/modules/finance/components/DeliveredQuantityDialog';
import { OrderLineEditDialog } from '@/modules/finance/components/OrderLineEditDialog';
import type { OrderDetail } from '@/modules/finance/components/orders/useOrderDetail';
import { LineWarrantyDialog } from '@/modules/finance/components/orders/LineWarrantyDialog';
import { VatExemptionDialog } from '@/modules/finance/components/orders/VatExemptionDialog';
import { LineStockDialog } from '@/modules/finance/components/orders/LineStockDialog';
import { SupplierPickerDialog } from '@/modules/finance/components/orders/SupplierPickerDialog';

export const OrderLineDialogs: React.FC<{ d: OrderDetail }> = ({ d }) => {
  const {
    onChanged, order, fin, saving, supplierNames, supplierPick, setSupplierPick, stockPick, setStockPick,
    lineEdit, setLineEdit, linePurchases, deliveredEdit, setDeliveredEdit, vatExemptPick,
    setVatExemptPick, buyerVat, partyVatExemption, sellerCountry, lineItemTypes, lineAssets,
    certificateAsset, setCertificateAsset, warrantyPick, setWarrantyPick, productNames, load,
    setLineDelivered, setLineSupplier, setLineVatExemption, setLineStock, soldLockedReason, isSalesOrder,
  } = d;
  return (
    <>
      {deliveredEdit && (
        <DeliveredQuantityDialog item={deliveredEdit} saving={saving} onClose={() => setDeliveredEdit(null)}
          onSave={(qty) => { void setLineDelivered(deliveredEdit.id, qty).then(() => setDeliveredEdit(null)); }} />
      )}

      {lineEdit && order && (
        <OrderLineEditDialog item={lineEdit} bought={linePurchases.get(lineEdit.id) ?? null} currency={order.currency} isSales={isSalesOrder} soldLockedReason={soldLockedReason}
          hasDraftInvoice={!!fin?.invoices.some((i) => i.status === 'draft')}
          onClose={() => setLineEdit(null)}
          onSaved={() => { setLineEdit(null); void load(order.id); onChanged(); }} />
      )}

      {supplierPick && (
        <SupplierPickerDialog
          label={supplierPick.label}
          currentName={supplierPick.currentId ? (supplierNames.get(supplierPick.currentId) ?? null) : null}
          onClose={() => setSupplierPick(null)}
          onPick={(companyId) => void setLineSupplier(supplierPick.itemId, supplierPick.productId, companyId)}
        />
      )}

      {certificateAsset && order && (
        <WarrantyCertificateDialog workspaceId={order.workspace_id} assetId={certificateAsset} onClose={() => setCertificateAsset(null)} onIssued={() => load(order.id)} />
      )}
      {warrantyPick && order && (
        <LineWarrantyDialog
          order={order}
          item={warrantyPick}
          existing={lineAssets.get(warrantyPick.id) ?? null}
          onClose={() => setWarrantyPick(null)}
          onSaved={() => { setWarrantyPick(null); void load(order.id); }}
        />
      )}
      {vatExemptPick && order && (
        <VatExemptionDialog
          label={vatExemptPick.description}
          current={vatExemptPick.vat_exemption_category ?? null}
          inheritedFromParty={partyVatExemption}
          buyer={{
            place: buyerPlace(buyerVat.country), hasVat: !!buyerVat.vatNumber,
            supply: lineItemTypes.get(vatExemptPick.id) ?? (vatExemptPick.update_warehouse === false ? 'services' : 'unknown'),
          }}
          suggestion={suggestVatExemption({
            sellerCountry,
            buyerCountry: buyerVat.country,
            buyerVatNumber: buyerVat.vatNumber,
            buyerVatValidated: buyerVat.validated,
            // A line explicitly OFF the warehouse is hire, labour or transport — a service. One
            // that is stocked is goods. Anything else stays 'unknown', which the suggester
            // reports at low confidence rather than resolving by assumption.
            supply: lineItemTypes.get(vatExemptPick.id)
              ?? (vatExemptPick.update_warehouse === false ? 'services' : 'unknown'),
          })}
          busy={saving}
          onClose={() => setVatExemptPick(null)}
          onApply={(code) => void setLineVatExemption(vatExemptPick.id, code)}
        />
      )}

      {stockPick && order && (
        <LineStockDialog
          workspaceId={order.workspace_id}
          label={stockPick.description}
          unitCode={stockPick.measurement_unit_code ?? null}
          unitCost={stockPick.unit_cost != null ? Number(stockPick.unit_cost) : null}
          currentProductId={stockPick.product_id ?? null}
          currentProductName={stockPick.product_id ? (productNames.get(stockPick.product_id) ?? null) : null}
          updateWarehouse={stockPick.update_warehouse}
          supplierCompanyId={stockPick.supplier_company_id ?? order.supplier_company_id ?? null}
          onClose={() => setStockPick(null)}
          onApply={(patch, note) => void setLineStock(stockPick.id, patch, note)}
        />
      )}
    </>
  );
};
