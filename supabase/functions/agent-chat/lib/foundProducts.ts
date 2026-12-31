/** Search results as the product cards the chat draws. MIVAA says `product_name` and `related_images`. */
export function productsFromSearch(tool: string, parsed: any): any[] {
  if (tool !== 'material_search' && tool !== 'visual_search') return [];
  if (!Array.isArray(parsed?.results) || !parsed.results.some((r: any) => r?.id || r?.product_id || r?.product_name)) return [];
  return parsed.results.map((r: any) => {
    // MIVAA returns "product_name" not "name", and images in "related_images"
    const productName = r.product_name || r.name || r.title || 'Unnamed Product';
    const relatedImg = r.related_images?.[0]?.url;
    const imageUrl = r.image_url || r.thumbnail || relatedImg || r.metadata?.image_url;
    return {
      id: r.id || r.product_id || `product-${Date.now()}`,
      sku: r.sku || r.metadata?.sku || '',
      name: productName,
      description: r.description || r.content || '',
      category: r.category || r.metadata?.category || null,
      type: r.type || r.metadata?.material || 'general',
      status: 'active',
      images: imageUrl ? [{ url: imageUrl, alt: productName, isPrimary: true }] : [],
      metadata: {
        ...r.metadata,
        factory_name: r.factory || r.metadata?.factory_name || r.manufacturer,
        score: r.score || r.similarity_score,
      },
      pricing: {
        retail: r.price ?? r.metadata?.price ?? null,
        wholesale: null,
        currency: r.cost_currency || r.currency || 'EUR',
      },
      stock: { quantity: r.stock || 0, status: 'available', unit: r.unit || 'piece' },
      tags: r.tags || [],
    };
  });
}
