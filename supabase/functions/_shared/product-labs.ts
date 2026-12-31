import { labFitsProduct, parseLabSpec } from './labs/labSpec.generated.ts';

type Json = Record<string, unknown>;

export interface PublicLab { slug: string; title: string; metadata: { doc_kind: string; lab: unknown } }
export interface ProductLabFields { slug: string; fields: Json }

/**
 * The public lab articles for some products, with only the fields each figure reads.
 * Goes to anonymous pages: a field the sensitivity check does not return is withheld.
 */
// deno-lint-ignore no-explicit-any
export async function labsForProducts(db: any, productIds: string[]): Promise<{ labs: PublicLab[]; byProduct: Record<string, ProductLabFields[]> }> {
  const none = { labs: [], byProduct: {} };
  if (productIds.length === 0) return none;
  const { data: products } = await db.from('products').select('id, category_id, attributes, metadata').in('id', productIds);
  const categories = [...new Set((products ?? []).map((p: Json) => p.category_id).filter(Boolean))];
  if (categories.length === 0) return none;
  const { data: links } = await db.rpc('root_lab_docs', { p_category_ids: categories });
  if (!links?.length) return none;
  const { data: docs } = await db.from('kb_docs').select('id, slug, title, metadata')
    .in('id', [...new Set(links.map((l: Json) => l.document_id))]).not('slug', 'is', null);

  const byProduct: Record<string, ProductLabFields[]> = {};
  const used = new Map<string, PublicLab>();
  for (const product of products as Json[]) {
    const all: Json = { ...(product.attributes as Json | null), ...(product.metadata as Json | null) };
    for (const doc of (docs ?? []) as Array<{ id: string; slug: string; title: string; metadata: Json }>) {
      const spec = parseLabSpec(doc.metadata);
      const linked = links.some((l: Json) => l.document_id === doc.id && l.material_category_id === product.category_id);
      if (!spec || !linked || !labFitsProduct(spec, all.product_type)) continue;
      const read = Object.fromEntries(Object.values(spec.fieldMap).flat().filter((k) => k in all).map((k) => [k, all[k]]));
      const { data: kept, error } = await db.rpc('redact_internal_product_fields', { p_data: read });
      const fields = !error && kept && typeof kept === 'object' ? kept as Json : {};
      if (Object.keys(fields).length === 0) continue;
      (byProduct[product.id as string] ??= []).push({ slug: doc.slug, fields });
      used.set(doc.slug, { slug: doc.slug, title: doc.title, metadata: { doc_kind: 'product_lab', lab: doc.metadata.lab } });
    }
  }
  return { labs: [...used.values()], byProduct };
}
