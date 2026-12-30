import React from 'react';
import { variantKey } from '@/services/lineIdentityRules';
import { productUomService } from '@/services/productUomService';
import { DropdownMenuLabel } from '@/components/core/ui/dropdown-menu';
import { VAT_CATEGORIES } from '@/modules/finance/services/financeService';
import { UNITS } from '@/lib/units';
import type { ThreeWayMatchStatus } from '@/modules/finance/services/ordersService';

export const pctOf = (code: string) => VAT_CATEGORIES.find((v) => v.code === code)?.pct ?? 0;

export const DEFAULT_VAT_CODE = '1';

 // 24%
export const vatCodeOf = (pct?: number | null) => VAT_CATEGORIES.find((v) => v.pct === (pct ?? 0))?.code ?? DEFAULT_VAT_CODE;

// Units of measure for a line. Derived from the canonical list in src/lib/units.ts — never a
// local array, which is how 'item' here comes to disagree with quotes' 'pcs' and ingestion's 'sqm'.
export const UNIT_OPTIONS: Array<{ code: string; label: string }> =
  UNITS.map((u) => ({ code: u.key, label: u.label }));

export const DEFAULT_UNIT = 'pcs';

/** The variant's unit of sale (#580); '' when the piece's unit is not stated, so the user picks it. */
export async function variantUnitCode(productId: string | null | undefined, attrs: Record<string, string>, workspaceId: string): Promise<string | null> {
  if (!productId) return null;
  const sale = await productUomService.saleUnit(productId, variantKey(attrs) ?? null, workspaceId).catch(() => null);
  return sale ? (sale.unit ?? '') : null;
}

export type Line = {
  product_id?: string | null; description: string; quantity: number; unit_price: number;
  unit_cost: number | null; unit_code: string; vat_code: string; available?: number | null;
  supplier_company_id?: string | null;
  /**
   * True while the price is the RESOLVER's answer, false once a human has typed over it.
   *
   * Quantity-break repricing has to update the price when the quantity or unit changes — that is
   * the whole point of "5 pallets is cheaper per m²" — but it must never overwrite a figure the
   * operator entered deliberately. Without this flag those two requirements are in direct
   * conflict and one of them loses silently.
   */
  price_auto?: boolean;
  /** Which ladder rung the resolver applied, so the line can say why the price moved. */
  price_source?: string | null;
  /**
   * Which variant this line is (#347 phase 5). The registry decides which fields count as
   * identity; size/colour are projected from the map so the two can never disagree.
   */
  selected_attributes?: Record<string, string>;
  selected_size?: string | null;
  selected_color?: string | null;
  /**
   * What was chosen in the configurator, frozen on the line (#375). NOT a variant — the deltas
   * are already inside `unit_price`, and the operator has to be able to see what the customer's
   * document says.
   */
  configured_options?: unknown;
};

export const blankLine = (): Line => ({ description: '', quantity: 1, unit_price: 0, unit_cost: null, unit_code: DEFAULT_UNIT, vat_code: DEFAULT_VAT_CODE, available: null, supplier_company_id: null });

// 3-way match verdict → badge label + tone. Shared by the PO list row and detail panel.
export const MATCH_META: Record<ThreeWayMatchStatus, { label: string; cls: string }> = {
  no_lines:         { label: 'No lines',         cls: 'text-muted-foreground border-border' },
  awaiting_receipt: { label: 'Awaiting Receipt', cls: 'text-muted-foreground border-hairline' },
  awaiting_bill:    { label: 'Awaiting Bill',    cls: 'text-primary border-primary/40' },
  matched:          { label: 'Matched',          cls: 'text-foreground border-hairline' },
  variance:         { label: 'Variance',         cls: 'text-destructive border-destructive/40' },
};

export const MenuGroup: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <DropdownMenuLabel className="text-xs text-muted-foreground">{children}</DropdownMenuLabel>
);

/** Exported so the dedicated order page (`/finance/orders/:orderId`) renders the SAME detail
 *  surface as the list's row click — one order form, two entry points, no second copy. */
export type OrderFilingKind = 'general' | 'project' | 'trip' | 'property';
