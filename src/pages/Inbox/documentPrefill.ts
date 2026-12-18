import type { InboxDocumentKind } from '@/modules/messaging/inboxDocumentKinds';
import type { InboxAttachmentDocument } from '@/services/inboxApi';
import { normalizeUnit, unitDef } from '@/lib/units';

/** The kinds shown as a card in the conversation; the rest keep their tag on the file. */
export const DOCUMENT_CARD_KINDS: readonly InboxDocumentKind[] = [
  'invoice', 'receipt', 'credit_note', 'quote', 'order_confirmation', 'purchase_order', 'delivery_note', 'statement',
];

export const isCardDocument = (d: InboxAttachmentDocument | undefined | null): d is InboxAttachmentDocument & { kind: InboxDocumentKind } =>
  d?.status === 'ok' && !!d.kind && DOCUMENT_CARD_KINDS.includes(d.kind);

/** A customer's purchase order is a sale for us; every other document comes from a supplier. */
export const orderTypeFor = (kind: InboxDocumentKind | undefined): 'sales' | 'purchase' => (kind === 'purchase_order' ? 'sales' : 'purchase');

const cents = (n: number) => Math.round(n * 100) / 100;

/** Net and VAT as the document states them; null when the split is not printed, never a guess. */
export function documentSplit(d: InboxAttachmentDocument): { net: number; vat: number } | null {
  const { net, vat, total } = d;
  if (typeof net === 'number' && typeof vat === 'number') return { net, vat };
  if (typeof net === 'number' && typeof total === 'number' && total >= net) return { net, vat: cents(total - net) };
  if (typeof vat === 'number' && typeof total === 'number' && total >= vat) return { net: cents(total - vat), vat };
  return null;
}

export interface DocumentOrderLine { description: string; quantity: number; unit_price: number; unit_code: string; vat_percent: number | null }

export function documentOrderLines(d: InboxAttachmentDocument): DocumentOrderLine[] {
  const split = documentSplit(d);
  const overall = split && split.net > 0 ? Math.round((split.vat / split.net) * 100) : null;
  return (d.lines ?? []).map((l) => {
    const quantity = l.quantity && l.quantity > 0 ? l.quantity : 1;
    const unitPrice = typeof l.net_amount === 'number' ? l.net_amount / quantity : l.unit_price ?? 0;
    return {
      description: l.description,
      quantity,
      unit_price: cents(unitPrice),
      unit_code: unitDef(l.unit) ? normalizeUnit(l.unit) : 'pcs',
      vat_percent: l.vat_percent ?? overall,
    };
  });
}
