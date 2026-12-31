export const finishKey = (productId: string, color: string | null): string => `${productId}|${color ?? ''}`;
export const finishName = (name: string, color: string | null): string =>
  (color ? `${name} · ${color.charAt(0).toUpperCase()}${color.slice(1)}` : name);

export function productColors(photos: { variant_attributes: unknown }[] | null): string[] {
  const colors = (photos ?? []).map((a) => (a.variant_attributes as { color?: unknown } | null)?.color);
  return [...new Set(colors.filter((c): c is string => typeof c === 'string' && !!c.trim()).map((c) => c.trim().toLowerCase()))].sort();
}
