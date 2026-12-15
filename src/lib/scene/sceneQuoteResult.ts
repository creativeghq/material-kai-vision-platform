import { formatMoney } from '@/utils/decimal';

export interface SceneQuoteResult {
  quote_id: string; quote_name: string; quote_created: boolean; lines_added: number; lines_without_price: number;
  reduction: number; reduction_left: number; currency: string; choices_changed: string | null; already_sent_on: string | null;
}

export function sceneQuoteNote(r: SceneQuoteResult): string {
  const money = (n: number) => formatMoney(n, r.currency);
  return [
    r.lines_without_price ? `${r.lines_without_price} without a price: marked call for price.` : 'Every line is priced.',
    r.reduction > 0 ? `${money(r.reduction)} less for the client's choices, as a discount.` : '',
    r.reduction_left > 0 ? `${money(r.reduction_left)} of the reduction is not on it: the room has too few priced lines. Add the room again once they are priced.` : '',
    r.choices_changed ? `Left out, because the room has changed since: ${r.choices_changed}.` : '',
    r.already_sent_on ? `This room is also on ${r.already_sent_on}, which has gone out.` : '',
  ].filter(Boolean).join(' ');
}
