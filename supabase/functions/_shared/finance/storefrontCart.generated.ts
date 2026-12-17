// GENERATED MIRROR of src/modules/finance/storefrontCart.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** How a storefront cart is priced: net per line, VAT per line, header from the lines. Mirrored to Deno. */

export function roundMoney(n: number): number {
  return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
}

export interface StorefrontCartLineInput {
  unitNet: number;
  vatPct: number;
  qty: number;
}

export interface StorefrontCartLine {
  net: number;
  vat: number;
}

export function priceStorefrontLine(line: StorefrontCartLineInput): StorefrontCartLine {
  const net = roundMoney(Number(line.unitNet) * Number(line.qty));
  const rate = Number(line.vatPct);
  return { net, vat: roundMoney(net * (Number.isFinite(rate) ? rate : 0) / 100) };
}

export function storefrontCartTotals(lines: StorefrontCartLine[]): { net: number; vat: number; gross: number } {
  const net = roundMoney(lines.reduce((s, l) => s + l.net, 0));
  const vat = roundMoney(lines.reduce((s, l) => s + l.vat, 0));
  return { net, vat, gross: roundMoney(net + vat) };
}
