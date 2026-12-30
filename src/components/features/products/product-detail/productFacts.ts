import { formatMaterialCategory } from '@/utils/productMetadata';
import { titleCaseDisplay } from '@/components/features/products/productSpecDisplay';
import { tileFormats } from '@/components/features/products/tileFormats';
import { formatGroutSuggestion, type GroutSuggestion } from '@/utils/groutSuggestions';
import { resolveProductCategory } from '@/lib/categoryFieldRegistry';
import {
  extractValue, GROUT_BRANDS, isSentinel,
} from '@/components/features/products/product-detail/productDetailShared';
import type { LoadedProductState } from '@/components/features/products/product-detail/useProductState';

const GROUT_CODE_META_KEYS = new Set<string>([...GROUT_BRANDS, 'suppliers', 'details']);

const normFinish = (s: string | undefined): string | undefined =>
  isSentinel(s) ? s : titleCaseDisplay((s as string).trim());

/** Who may see what, and the facts beside the photo: maker, sizes, finish, colours, codes. */
export function productFacts(h: LoadedProductState) {
  const {
    product, can, canAny, activeWorkspaceId, currentImageIndex, setCurrentImageIndex, images,
    groutRecommendations,
  } = h;
  // Two axes decide who sees what and BOTH must pass — a capability alone is not enough,
  // because this modal mounts on admin, Discover, moodboards, quote lines and the 3D designer.
  const isOwnProduct = !!activeWorkspaceId && product.workspace_id === activeWorkspaceId;
  /** Warehouse rows, locations, the movement ledger, listings. Operations data. */
  const canSeeStock = isOwnProduct && can('warehouse.manage');
  // Catalog-level after-sale config (#343). Same shape as the fiscal gate: whoever runs pricing,
  // the warehouse or finance sets it — it is not a `pricing.manage`-only field.
  const canSeeService = isOwnProduct && canAny('pricing.manage', 'warehouse.manage', 'finance.manage');
  /** "In stock / Low / Out" and a total, nothing else — so a rep doesn't quote thin air. */
  const canSeeAvailability = isOwnProduct && canAny('warehouse.manage', 'sales.portal');
  /** What we PAID and to whom. Owner/admin personas, plus the sales manager who carries margin. */
  const canSeeCost = isOwnProduct && canAny('pricing.manage', 'sales.team.view');
  /** Fiscal identity is set by whoever does intake or invoicing, so it is not pricing-only. */
  const canSeeFiscal = isOwnProduct && canAny('pricing.manage', 'warehouse.manage', 'finance.manage');
  /** Compliance records are intake data — same hands as the fiscal fields. */
  const canEditCertificates = isOwnProduct && canAny('pricing.manage', 'warehouse.manage', 'finance.manage');


  const handlePrevImage = () => {
    setCurrentImageIndex((prev) =>
      prev === 0 ? images.length - 1 : prev - 1,
    );
  };

  const handleNextImage = () => {
    setCurrentImageIndex((prev) =>
      prev === images.length - 1 ? 0 : prev + 1,
    );
  };

  const currentImage = images[currentImageIndex];

  // Extract key metadata from all possible sources
  const allData = {
    // `attributes` FIRST, so curated metadata still wins on a key both carry. It is included at
    // all because facts written there — the normalised product_type / material the classifier
    // perceives, and anything the XML importer lands — were invisible on this tab otherwise:
    // the catch-all below walks `allData`, and `attributes` was simply not in it. That is the
    // same write-only shape this modal was rebuilt to remove, reintroduced by a later feature.
    ...(product as unknown as { attributes?: Record<string, unknown> }).attributes,
    ...product.metadata,
    ...product.properties,
    ...product.specifications,
  };

  // Extract from correct nested paths
  const designData = allData?.design || {};
  const appearanceData = allData?.appearance || {};
  const materialPropsData = allData?.material_properties || {};
  const applicationData = allData?.application || {};
  const dimensionsData = allData?.dimensions || [];
  // `available_sizes` is the normalised list; `dimensions` can hold OCR cell fragments, so it is only the fallback.
  const formatList = (() => { const a = tileFormats(allData?.available_sizes); return a.length ? a : tileFormats(dimensionsData); })();

  // Product name uppercased for matching against product-keyed metadata dicts
  const productNameUpper = (typeof product.name === 'string' ? product.name : '').toUpperCase().trim();
  // Accent-stripped normalised form (e.g. "PIQUÉ" → "PIQUE") used for all key comparisons
  const normalizeMatch = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const productNameNorm = normalizeMatch(productNameUpper);

  // Factory chain: primary → group → brand → em-dash (avoid hallucinated
  // "Unknown Factory" placeholder that reads like a real value).
  const factory = extractValue(allData?.factory_name)
    || extractValue(allData?.factory_group_name)
    || extractValue(allData?.brand)
    || '—';
  const origin = extractValue(allData?.origin) || extractValue(allData?.country_of_origin) || '';
  const collection = extractValue(designData?.collection) || extractValue(allData?.collection) || '';

  // Extract tile dimensions — prefer the structured `dimensions` array written
  // by Stage 4.7 enrichment (`{metric_cm: "11.8x11.8", imperial_in: "4.65x4.65"}`)
  // over the legacy `available_sizes` which used to be populated with
  // AI-hallucinated values by older extractor runs.
  const availableSizes = (Array.isArray(dimensionsData) && dimensionsData.length > 0)
    ? dimensionsData
    : (allData?.available_sizes || []);
  const size = Array.isArray(availableSizes) && availableSizes.length > 0
    ? availableSizes.map((d: unknown) => {
        if (typeof d === 'object' && d !== null) {
          const dim = d as Record<string, unknown>;
          // Structured dimension object from Stage 4.7 chunk regex extractor
          if (dim.metric_cm) {
            const metric = String(dim.metric_cm);
            const imperial = dim.imperial_in ? ` (${dim.imperial_in}")` : '';
            return `${metric} cm${imperial}`;
          }
          // Format: width x height (e.g., "15×38 cm")
          if (dim.width && dim.height) {
            const unit = dim.unit || 'cm';
            return `${dim.width}×${dim.height}${dim.depth ? `×${dim.depth}` : ''} ${unit}`;
          }
          // Handle string format like "15×38 cm"
          if (typeof dim === 'string') {
            return dim;
          }
          return JSON.stringify(d);
        }
        return String(d);
      }).join(', ')
    : (() => {
        // Try multiple fallback sources
        const dimValue = extractValue(allData?.dimensions) ||
                        extractValue(allData?.size) ||
                        extractValue(allData?.dimension);
        if (dimValue && dimValue !== 'N/A') return dimValue;

        // Priority: use product_lines[productName].sizes if available (catalog products)
        const productLines = allData?.product_lines;
        if (productLines && typeof productLines === 'object') {
          const lineKey = Object.keys(productLines).find(k =>
            normalizeMatch(k) === productNameNorm ||
            normalizeMatch(k).includes(productNameNorm),
          );
          if (lineKey) {
            const lineData = (productLines as Record<string, unknown>)[lineKey] as Record<string, unknown>;
            const lineSizes = lineData?.sizes;
            const lineSizesVal = (lineSizes && typeof lineSizes === 'object' && 'value' in (lineSizes as Record<string, unknown>))
              ? (lineSizes as Record<string, unknown>).value
              : lineSizes;
            if (Array.isArray(lineSizesVal) && lineSizesVal.length > 0) {
              return (lineSizesVal as string[]).join(', ');
            }
          }
        }

        // Smart fallback: Extract sizes from SKU codes, filtered to THIS product only
        const extractedSizes = new Set<string>();

        // Extract from SKU codes — only keys that belong to this product
        const skuCodes = allData?.commercial?.sku_codes ?? allData?.sku_codes;
        if (skuCodes) {
          const skuObj = typeof skuCodes === 'object' && 'value' in skuCodes
            ? skuCodes.value as Record<string, unknown>
            : skuCodes as Record<string, unknown>;
          if (typeof skuObj === 'object') {
            const normSkuProduct = productNameUpper.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
            Object.keys(skuObj).forEach(key => {
              // Only extract from keys whose first segment exactly matches this product name
              const keyBase = key.split('_')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
              if (keyBase === normSkuProduct) {
                const sizeMatch = key.match(/(\d+)[Xx](\d+)/);
                if (sizeMatch) {
                  extractedSizes.add(`${sizeMatch[1]}×${sizeMatch[2]} cm`);
                }
              }
            });
          }
        }

        if (extractedSizes.size > 0) {
          return Array.from(extractedSizes).sort().join(', ');
        }

        return 'N/A';
      })();
  // Smart thickness extraction — returns ONLY this product's thickness, or undefined
  const thickness = (() => {
    const thData = materialPropsData?.thickness_mm ?? allData?.thickness_mm;
    if (!thData) return undefined;
    // Unwrap {value, confidence} wrapper
    const thVal = (typeof thData === 'object' && !Array.isArray(thData) && 'value' in (thData as Record<string, unknown>))
      ? (thData as Record<string, unknown>).value
      : thData;
    if (!thVal) return undefined;
    // Simple string — belongs to this product
    if (typeof thVal === 'string') return thVal || undefined;
    if (typeof thVal === 'number') return String(thVal);
    // Array of per-product-line objects: [{product, thickness_mm}, ...]
    if (Array.isArray(thVal)) {
      const arr = thVal as Array<Record<string, string>>;
      const match = arr.find(t =>
        t.product && (
          normalizeMatch(t.product) === productNameNorm ||
          normalizeMatch(t.product).includes(productNameNorm)
        ),
      );
      return match ? `${match.thickness_mm}mm` : undefined;
    }
    if (typeof thVal === 'object' && thVal !== null) {
      const obj = thVal as Record<string, unknown>;
      const mm = obj.mm || obj.thickness_mm;
      return mm ? `${mm}mm` : undefined;
    }
    return undefined;
  })();
  // Finish: AI-extracted first, vision_analysis rollup second, em-dash last.
  // Normalized to title case so "matte" / "Matte" / "MATTE" all render as "Matte".
  const finishRaw = extractValue(materialPropsData?.finish)
    || extractValue(allData?.finish)
    || '—';
  const finish = normFinish(finishRaw) || '—';
  // Material category chain: AI/vision-extracted → body_type → product.type.
  // Formatted via `formatMaterialCategory` so slugs like "ceramic_tile" become
  // "Ceramic Tile" for display. Returns "—" when nothing is set.
  const materialRaw = extractValue(allData?.material_category)
    || extractValue(materialPropsData?.body_type)
    || product.type
    || null;
  const material = formatMaterialCategory(materialRaw, '—');

  // Metadata categories
  // Extract commercial data
  const commercialData = allData?.commercial || {};
  const packagingData = allData?.packaging || {};
  const performanceData = allData?.performance || {};
  const complianceData = allData?.compliance || {};



  // Smart color extraction — a per-product `color` list, else a name-keyed `color` map.
  // Output is title-cased and deduped (case-insensitive) so "warm white" / "Warm White" /
  // duplicates from upstream sources collapse to one entry.
  const formatColorList = (raw: unknown): string | undefined => {
    if (!raw) return undefined;
    const arr = Array.isArray(raw)
      ? (raw as unknown[]).map(c => String(c).trim()).filter(Boolean)
      : typeof raw === 'string'
        ? raw.split(',').map(s => s.trim()).filter(Boolean)
        : [String(raw)];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of arr) {
      const t = titleCaseDisplay(c);
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out.length ? out.join(', ') : undefined;
  };
  const extractProductColors = (): string | undefined => {
    const avColors = allData?.color;
    if (Array.isArray(avColors) && avColors.length > 0) {
      return formatColorList(avColors);
    }
    const colData = appearanceData?.color;
    const colVal = (colData && typeof colData === 'object' && 'value' in (colData as Record<string, unknown>))
      ? (colData as Record<string, unknown>).value
      : colData;
    if (!colVal) return undefined;
    if (Array.isArray(colVal)) return formatColorList(colVal);
    if (typeof colVal === 'object' && colVal !== null) {
      const entries = Object.entries(colVal as Record<string, unknown>);
      // Try to find key matching this product
      const match = entries.find(([k]) => {
        const kn = normalizeMatch(k);
        return kn === productNameNorm || kn.includes(productNameNorm);
      });
      if (match) {
        const v = match[1];
        return Array.isArray(v) ? formatColorList(v) : formatColorList(String(v));
      }
      // No match for this product — leave empty
      return undefined;
    }
    return formatColorList(String(colVal));
  };

  // The extracted `color` first, the vision-rollup shades beside it when they differ.
  const primaryColors = extractProductColors() || formatColorList(extractValue(allData?.color));
  const visionColorsRaw = appearanceData?.colors_from_vision;
  const visionColors = (() => {
    if (!Array.isArray(visionColorsRaw)) return undefined;
    const all = (visionColorsRaw as unknown[])
      .map(c => String(c).trim())
      .filter(Boolean);
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const c of all) {
      const t = titleCaseDisplay(c);
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push(t);
    }
    if (deduped.length === 0) return undefined;
    const cap = 12;
    const shown = deduped.slice(0, cap);
    const overflow = deduped.length - cap;
    return overflow > 0 ? `${shown.join(', ')} (+${overflow} more)` : shown.join(', ');
  })();
  // Compare primary vs observed as case-insensitive sets so "[White, Grey]" and
  // "[grey, white]" don't both render under different headings.
  const colorSetKey = (s: string | undefined): string =>
    !s ? '' : s.replace(/\s*\(\+\d+\s*more\)\s*$/, '')
      .split(',').map(c => c.trim().toLowerCase()).filter(Boolean).sort().join('|');
  const showObservedShades = visionColors && colorSetKey(visionColors) !== colorSetKey(primaryColors);


  // ─── Patterns aggregated across variants (chip list) ──────────────
  // Vision rollup writes every unique pattern it saw on each variant image
  // into appearance.patterns. Rendered as a chip list above the Appearance
  // card key/value grid so multi-pattern products don't collapse into a
  // single "Pattern" line.
  const patternsList: string[] = (() => {
    const raw = appearanceData?.patterns ?? materialPropsData?.patterns ?? allData?.pattern;
    const inner = (raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>))
      ? (raw as Record<string, unknown>).value
      : raw;
    const collect = (items: unknown[]): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      items.forEach(p => {
        const s = String(p).trim();
        if (!s || isSentinel(s)) return;
        const t = titleCaseDisplay(s);
        const k = t.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        out.push(t);
      });
      return out.sort();
    };
    if (Array.isArray(inner)) return collect(inner as unknown[]);
    if (typeof inner === 'string' && inner.trim()) {
      return collect(inner.split(/[,;]/));
    }
    return [];
  })();

  // Vision-rolled-up textures (post-2026-05-04 schema fix) — list, deduped + title-cased
  const visionTexturesList: string[] = (() => {
    const raw = appearanceData?.textures ?? allData?.textures;
    const inner = (raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>))
      ? (raw as Record<string, unknown>).value
      : raw;
    if (!Array.isArray(inner)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of inner as unknown[]) {
      const s = String(t).trim();
      if (!s || isSentinel(s)) continue;
      const pretty = titleCaseDisplay(s);
      const k = pretty.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(pretty);
    }
    return out.sort();
  })();

  const appearanceBase = {
    'Colors': primaryColors,
    'Observed Shades': showObservedShades ? visionColors : undefined,
    'Primary Color': extractValue(appearanceData?.primary_color_hex),  // hex swatch (legacy field — typically empty post-2026-05-04)
    'Vision Category': normFinish(extractValue(appearanceData?.category)),
    'Vision Subcategory': normFinish(extractValue(appearanceData?.subcategory)),
    // Only show singular "Pattern" key if we DON'T have the aggregated list
    // (avoids duplicating information with the chip row above).
    'Pattern': patternsList.length === 0 ? normFinish(extractValue(appearanceData?.pattern ?? allData?.pattern)) : undefined,
    'Texture': visionTexturesList.length === 0 ? normFinish(extractValue(appearanceData?.texture ?? allData?.texture)) : undefined,
    'Textures': visionTexturesList.length > 0 ? visionTexturesList.join(', ') : undefined,
    'Shade Variation': extractValue(appearanceData?.v_rating ?? appearanceData?.color_variation ?? allData?.v_rating),
    'Visual Effect': extractValue(appearanceData?.visual_effect ?? allData?.visual_effect),
  };



  // Extract a value that may be keyed by product/variant names — returns undefined if no match for this product
  const extractProductValue = (val: unknown): string | undefined => {
    if (!val) return undefined;
    const inner = (typeof val === 'object' && !Array.isArray(val) && 'value' in (val as Record<string, unknown>))
      ? (val as Record<string, unknown>).value
      : val;
    if (!inner) return undefined;
    if (typeof inner === 'string') return inner || undefined;
    if (typeof inner === 'number') return String(inner);
    if (Array.isArray(inner)) return (inner as unknown[]).map(String).join(', ');
    if (typeof inner === 'object' && inner !== null) {
      const entries = Object.entries(inner as Record<string, unknown>);
      // Check if keys are product/variant name-like (contain letters, not just digits)
      const hasNameKeys = entries.some(([k]) => /[A-Za-zÀ-ú]/.test(k));
      if (hasNameKeys) {
        // Filter to entries whose key matches this product
        const matches = entries.filter(([k]) => {
          const kn = normalizeMatch(k);
          return kn === productNameNorm || kn.includes(productNameNorm);
        });
        if (matches.length > 0) {
          return matches.map(([k, v]) => {
            if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
              // Nested object e.g. {kg: "1.39", lb: "3.06"}
              const inner2 = Object.entries(v as Record<string, unknown>)
                .map(([ik, iv]) => `${iv} ${ik}`).join(' / ');
              return `${k}: ${inner2}`;
            }
            return `${k}: ${Array.isArray(v) ? (v as unknown[]).join(', ') : v}`;
          }).join(', ');
        }
        return undefined; // Keyed dict but no match — leave empty
      }
      // Non-name keys (e.g., SKU numbers) — show all as plain text.
      // For nested values we flatten instead of relying on toString() which
      // would turn {dose: 100, supplier: "Mapei"} into "[object Object]".
      return entries.map(([k, v]) => {
        if (v === null || v === undefined) return `${k}: —`;
        if (Array.isArray(v)) {
          return `${k}: ${(v as unknown[]).map(String).join(', ')}`;
        }
        if (typeof v === 'object') {
          // Flatten nested object: {dose:100, supplier:"Mapei"} → "Mapei (100)"
          const nested = v as Record<string, unknown>;
          const supplier = nested.supplier ?? nested.brand ?? nested.name;
          const dose = nested.dose ?? nested.amount ?? nested.quantity;
          if (supplier && dose !== undefined) return `${k}: ${supplier} (${dose})`;
          // Fallback: join inner entries "key: val"
          const innerStr = Object.entries(nested)
            .map(([ik, iv]) => `${ik}: ${iv}`)
            .join(', ');
          return `${k}: ${innerStr}`;
        }
        return `${k}: ${v}`;
      }).join(', ');
    }
    return undefined;
  };

  // Extract code/SKU dictionaries filtered to entries that belong to THIS product.
  // Keys may be space-separated ("ONA MINT/12X45") or underscore-separated ("valenova_blue_30x60").
  const extractFilteredCodes = (val: unknown): string | undefined => {
    if (!val) return undefined;
    const inner = (typeof val === 'object' && !Array.isArray(val) && 'value' in (val as Record<string, unknown>))
      ? (val as Record<string, unknown>).value
      : val;
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return extractValue(val);
    const entries = Object.entries(inner as Record<string, unknown>);
    const filtered = entries.filter(([k]) => {
      const underscorePrefix = normalizeMatch(k.split('_')[0]);
      const spacePrefix = normalizeMatch(k.split(' ')[0]);
      return underscorePrefix === productNameNorm || spacePrefix === productNameNorm;
    });
    if (filtered.length === 0) return undefined;
    return filtered.map(([k, v]) => `${k}: ${v}`).join(', ');
  };

  // `grout_color_codes` holds one entry per grout brand (mapei, kerakoll, …) plus `suppliers` /
  // `details`, and colour-keyed codes; the brand entries are read here, the rest below.
  const groutCodesRaw = (() => {
    const g = commercialData?.grout_color_codes ?? allData?.grout_color_codes;
    const inner = g && typeof g === 'object' && 'value' in (g as Record<string, unknown>)
      ? (g as Record<string, unknown>).value : g;
    return inner && typeof inner === 'object' && !Array.isArray(inner) ? inner as Record<string, unknown> : {};
  })();
  // Only a category the product actually states: an absent one resolves to the default (tiles).
  const statedCategory = product.metadata?.material_category || product.type || product.category;
  const groutApplies = Boolean(statedCategory) && ['tiles', 'general_materials'].includes(
    resolveProductCategory(product.metadata, product.type, product.category),
  );
  const groutBrand = (brand: GroutSuggestion['brand']): string | undefined =>
    extractValue(groutCodesRaw[brand]) ||
    (groutApplies && groutRecommendations[brand] ? `${formatGroutSuggestion(groutRecommendations[brand])} (AI Suggested)` : undefined);
  const groutColorCodes = Object.fromEntries(
    Object.entries(groutCodesRaw).filter(([k]) => !GROUT_CODE_META_KEYS.has(k)),
  );
  const commercial = {
    'Product Codes': extractFilteredCodes(commercialData?.product_codes ?? allData?.product_codes),
    'SKU Codes': extractFilteredCodes(commercialData?.sku_codes ?? allData?.sku_codes),
    'Grout Suppliers': extractValue(groutCodesRaw.suppliers),
    'Grout Mapei': groutBrand('mapei'),
    'Grout Kerakoll': groutBrand('kerakoll'),
    'Grout Isomat': groutBrand('isomat'),
    'Grout Technica': groutBrand('technica'),
    'Grout Color Codes': extractProductValue(Object.keys(groutColorCodes).length ? groutColorCodes : undefined),
  };

  return {
    isOwnProduct, canSeeStock, canSeeService, canSeeAvailability, canSeeCost, canSeeFiscal,
    canEditCertificates, handlePrevImage, handleNextImage, currentImage, allData, designData,
    appearanceData, materialPropsData, applicationData, formatList, productNameUpper, normalizeMatch,
    productNameNorm, factory, origin, collection, size, thickness, finish, material, commercialData,
    packagingData, performanceData, complianceData, primaryColors, patternsList, appearanceBase,
    groutCodesRaw, groutColorCodes, commercial,
  };
}
