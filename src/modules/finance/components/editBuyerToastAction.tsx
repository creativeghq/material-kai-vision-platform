import { ToastAction } from '@/components/core/ui/toast';

export function buyerEditUrl(type: string, id: string): string {
  return type === 'contact' ? `/crm/contacts/${id}` : `/crm/companies/${id}`;
}

/** The way out of "AADE refuses the invoice": opens the customer whose address is incomplete. */
export function editBuyerToastAction(err: unknown) {
  const buyer = (err as { body?: { buyer?: { party_type: string; party_id: string } } } | null)?.body?.buyer;
  if (!buyer?.party_id) return undefined;
  return (
    <ToastAction altText="Edit the customer" onClick={() => window.open(buyerEditUrl(buyer.party_type, buyer.party_id), '_blank', 'noopener')}>
      Edit Customer
    </ToastAction>
  );
}
