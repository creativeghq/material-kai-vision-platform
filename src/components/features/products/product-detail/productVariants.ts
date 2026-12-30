import {
  complianceFlagLabel, isAffirmative, titleCaseDisplay,
} from '@/components/features/products/productSpecDisplay';
import { certMatches, mentionsStandard } from '@/components/features/products/useProductCertificates';
import { supabase } from '@/integrations/supabase/client';
import {
  extractValue, DISPLAY_SENTINEL, GROUT_BRANDS, isSentinel, normColor, normSize, normVariantName,
} from '@/components/features/products/product-detail/productDetailShared';
import { productFacts } from '@/components/features/products/product-detail/productFacts';
import type { LoadedProductState } from '@/components/features/products/product-detail/useProductState';

// Strip trailing units for dedup-key purposes so "11,8x11,8" and
// "11,8x11,8 cm" collapse onto the same row.
const sizeDedupKey = (s: string): string =>
  normSize(s).replace(/\s*(cm|mm|m)\s*$/i, '').trim().toLowerCase();

// Title-case for cert chips. Common all-caps acronyms stay all-caps. The
// matcher splits on whitespace AND hyphens so "ISO-14001" → "ISO-14001"
// (not "Iso-14001").
const CERT_ALL_CAPS = new Set(['iso', 'ce', 'en', 'leed', 'breeam', 'ul', 'astm', 'din', 'epd', 'voc', 'cri', 'fsc', 'pefc', 'reach', 'rohs']);

const normCertToken = (w: string): string => {
  // Word with digits like "14001" stays as-is; pure-alpha tokens get acronym/title rules.
  if (!/[a-zA-Z]/.test(w)) return w;
  return CERT_ALL_CAPS.has(w.toLowerCase()) ? w.toUpperCase() : titleCaseDisplay(w);
};

const normCertName = (s: string): string => {
  if (isSentinel(s)) return s;
  // Tokenize on whitespace, then per token re-tokenize on hyphens so each
  // hyphen-separated piece gets its own all-caps check.
  return s.trim().split(/\s+/).map(word =>
    word.split('-').map(normCertToken).join('-'),
  ).join(' ');
};

/** Variants, certificates and what the knowledge tab does. */
export function productVariants(h: LoadedProductState & ReturnType<typeof productFacts>) {
  const {
    toast, kbDocs, setKbReload, setPublishingDocId, setActiveTab, recordedCerts, allData,
    productNameUpper, normalizeMatch, productNameNorm, commercialData, complianceData,
    groutCodesRaw, groutColorCodes,
  } = h;
  // Extract product variants using the new commercial schema.
  // Data sources, in priority order:
  //   1. commercial.vision_variants  — Structured array produced by the Claude
  //      Vision spec extractor: [{sku, name, color, format, pattern?}].
  //      This is the canonical source when the spec vision pass has run.
  //   2.
  interface Variant {
    sku: string;
    name: string;
    color: string;
    pattern: string;
    size: string;
    groutCodes: Record<string, string>; // supplier → code
  }

  const extractVariants = (): Variant[] => {
    const variants: Variant[] = [];

    // Helper: unwrap {value, confidence} wrappers
    const unwrap = (v: unknown): unknown => {
      if (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>)) {
        return (v as Record<string, unknown>).value;
      }
      return v;
    };

    // ─── Grout lookup table ────────────────────────────────────────────
    // Build once per product: variantKey (lowercased) → {supplier: code}
    const groutByVariant: Record<string, Record<string, string>> = {};

    // `details`: structured array from the vision extractor
    const groutDetails = unwrap(groutCodesRaw.details);
    if (Array.isArray(groutDetails)) {
      groutDetails.forEach((g: any) => {
        const supplier = String(g?.supplier || '').toLowerCase().trim();
        const code = String(g?.code || g?.product || '').trim();
        const forVariant = String(g?.for_variant || '').toLowerCase().trim();
        if (!supplier || !code || !forVariant) return;
        if (!groutByVariant[forVariant]) groutByVariant[forVariant] = {};
        groutByVariant[forVariant][supplier] = code;
      });
    }

    // colour-keyed codes: {variantName: code} or {variantName: {supplier: code}}
    Object.entries(groutColorCodes).forEach(([variantKey, code]) => {
      const key = variantKey.toLowerCase().trim();
      if (!groutByVariant[key]) groutByVariant[key] = {};
      if (typeof code === 'string' || typeof code === 'number') {
        // Single code — assume Mapei unless key says otherwise
        groutByVariant[key].mapei = String(code);
      } else if (code && typeof code === 'object') {
        Object.entries(code as Record<string, unknown>).forEach(([sup, c]) => {
          if (c !== null && c !== undefined) {
            groutByVariant[key][sup.toLowerCase()] = String(c);
          }
        });
      }
    });

    // Per-brand dicts: grout_color_codes.mapei = {color: code}, etc.
    GROUT_BRANDS.forEach(sup => {
      const supData = unwrap(groutCodesRaw[sup]);
      if (supData && typeof supData === 'object' && !Array.isArray(supData)) {
        Object.entries(supData as Record<string, unknown>).forEach(([vkey, code]) => {
          const key = vkey.toLowerCase().trim();
          if (!groutByVariant[key]) groutByVariant[key] = {};
          if (code !== null && code !== undefined && !groutByVariant[key][sup]) {
            groutByVariant[key][sup] = String(code);
          }
        });
      }
    });

    const lookupGrout = (...keys: string[]): Record<string, string> => {
      for (const k of keys) {
        const lower = k.toLowerCase().trim();
        if (lower && groutByVariant[lower]) return groutByVariant[lower];
      }
      return {};
    };

    // ─── Source 1: commercial.vision_variants (preferred) ──────────────
    const visionVariants = unwrap(commercialData?.vision_variants);
    if (Array.isArray(visionVariants) && visionVariants.length > 0) {
      visionVariants.forEach((v: any) => {
        // Filter to this product only — vision_variants may be shared across
        // all products in a chunk and contain other product's rows.
        const vName = String(v?.name || '').trim();
        const vProduct = String(v?.product || v?.product_name || '').trim();
        const matchesProduct =
          !vProduct ||
          normalizeMatch(vProduct) === productNameNorm ||
          normalizeMatch(vName).includes(productNameNorm);
        if (!matchesProduct) return;

        const color = String(v?.color || '').trim();
        const pattern = String(v?.pattern || '').trim();
        const size = String(v?.format || v?.size || '').trim();
        const sku = String(v?.sku || v?.sku_code || '').trim();

        variants.push({
          sku: sku || '—',
          name: vName || [productNameUpper, pattern, color].filter(Boolean).join(' '),
          color: color || '—',
          pattern: pattern || '—',
          size: size || '—',
          groutCodes: lookupGrout(vName, color, sku),
        });
      });
    }

    // ─── Source 2: commercial.sku_codes (legacy fallback) ──────────────
    if (variants.length === 0) {
      const skuCodes = unwrap(commercialData?.sku_codes);
      if (skuCodes && typeof skuCodes === 'object' && !Array.isArray(skuCodes)) {
        Object.entries(skuCodes as Record<string, unknown>).forEach(([key, value]) => {
          // First segment of the key identifies the product
          // ("valenova_blue_30x60" → "VALENOVA").
          const keyBase = normalizeMatch(key.split('_')[0]);
          if (keyBase !== productNameNorm) return;

          const parts = key.toLowerCase().split('_');
          const sizeMatch = key.match(/(\d+)[xX](\d+)/);
          const size = sizeMatch ? `${sizeMatch[1]}×${sizeMatch[2]}` : '—';

          const colorKeywords = ['white', 'clay', 'sand', 'taupe', 'bordeaux', 'anthracite', 'anth', 'brown', 'mint', 'green', 'grey', 'gray', 'blue', 'red', 'black', 'beige', 'ivory', 'cream'];
          const color = parts.find(p => colorKeywords.includes(p)) || '';
          const colorLabel = color === 'anth' ? 'Anthracite' : color ? color.charAt(0).toUpperCase() + color.slice(1) : '—';

          const patternKeywords = ['3d', 'cloth', 'mosaic', 'waffle', 'wave', 'relief'];
          const pattern = parts.find(p => patternKeywords.includes(p)) || '';
          const patternLabel = pattern === '3d' ? '3D Relief' : pattern ? pattern.charAt(0).toUpperCase() + pattern.slice(1) : '—';

          const nameParts = parts.filter(p =>
            !colorKeywords.includes(p) && !patternKeywords.includes(p) && !/^\d+x\d+$/.test(p),
          );
          const nameLabel = nameParts.map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
          const variantName = [nameLabel, patternLabel !== '—' ? patternLabel : '', colorLabel !== '—' ? colorLabel : '']
            .filter(Boolean).join(' ').trim();

          variants.push({
            sku: String(value),
            name: variantName || key,
            color: colorLabel,
            pattern: patternLabel,
            size,
            groutCodes: lookupGrout(variantName, colorLabel, color, key),
          });
        });
      }
    }

    // Three sources can emit one physical variant in different shapes: SKU format,
    // casing, unit-trailing sizes, partially-populated patterns.
    const isMoreInformativeSku = (a: string, b: string): boolean => {
      // Prefer non-sentinel, then non-compound (no "/"), then numeric, then shorter
      if (a === DISPLAY_SENTINEL && b !== DISPLAY_SENTINEL) return false;
      if (b === DISPLAY_SENTINEL && a !== DISPLAY_SENTINEL) return true;
      const aCompound = a.includes('/');
      const bCompound = b.includes('/');
      if (aCompound !== bCompound) return !aCompound;
      const aNumeric = /^\d+$/.test(a);
      const bNumeric = /^\d+$/.test(b);
      if (aNumeric !== bNumeric) return aNumeric;
      return a.length < b.length;
    };
    const pickBetter = (a: string, b: string): string => {
      if (!a || a === DISPLAY_SENTINEL) return b || a;
      if (!b || b === DISPLAY_SENTINEL) return a;
      // Prefer the longer non-sentinel value (more info: "12 Patterns" > "—",
      // "11,8x11,8 cm" > "11,8x11,8")
      return b.length > a.length ? b : a;
    };

    const groups = new Map<string, Variant>();
    for (const v of variants) {
      // Dedup key: normalized name + color + size-without-unit. SKUs and grout
      // codes are NOT in the key — they're allowed to differ between siblings.
      const key = [
        normVariantName(v.name),
        normColor(v.color),
        sizeDedupKey(v.size),
      ].join('|');
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, { ...v, groutCodes: { ...v.groutCodes } });
        continue;
      }
      existing.sku = isMoreInformativeSku(v.sku, existing.sku) ? v.sku : existing.sku;
      existing.name = pickBetter(existing.name, v.name);
      existing.color = pickBetter(existing.color, v.color);
      existing.pattern = pickBetter(existing.pattern, v.pattern);
      existing.size = pickBetter(existing.size, v.size);
      // Union grout codes — keep first non-empty per supplier
      for (const [sup, code] of Object.entries(v.groutCodes || {})) {
        if (code && !existing.groutCodes[sup]) existing.groutCodes[sup] = code;
      }
    }

    return Array.from(groups.values());
  };

  const productVariants = extractVariants();


  // Certs live on top-level metadata OR under compliance.certifications, and the catalog
  // extractor propagates catalog-level certs to every product in the document.
  const extractCertList = (val: unknown): string[] => {
    if (!val) return [];
    const inner = (val && typeof val === 'object' && 'value' in (val as Record<string, unknown>))
      ? (val as Record<string, unknown>).value
      : val;
    if (Array.isArray(inner)) {
      return (inner as unknown[]).map(v => String(v).trim()).filter(Boolean);
    }
    if (typeof inner === 'string') {
      return inner.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    }
    return [];
  };
  const complianceFlagChips: string[] = (() => {
    const out: string[] = [];
    for (const bag of [complianceData, allData] as Array<Record<string, unknown> | undefined>) {
      for (const [k, v] of Object.entries(bag || {})) {
        const label = complianceFlagLabel(k);
        if (label && isAffirmative(v)) out.push(label);
      }
    }
    return out;
  })();
  const certList: string[] = (() => {
    const candidates: string[] = [
      ...extractCertList(complianceData?.certifications),
      ...extractCertList(allData?.certifications),
      ...extractCertList(complianceData?.standards),
      ...extractCertList(allData?.standards),
      ...complianceFlagChips,
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of candidates) {
      const cert = normCertName(raw);
      const norm = cert.toLowerCase().replace(/[\s-]/g, '');
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push(cert);
    }
    for (const r of recordedCerts) {
      if (r.standard && !out.some(c => certMatches(c, r.standard))) out.push(r.standard);
    }
    return out;
  })();
  const certSource = extractValue(complianceData?.certifications_source);

  const findCertificateDoc = (standard: string) => kbDocs.find(
    d => ['certification', 'compliance', 'regulation'].includes(d.relationship_type)
      && (certMatches(standard, `${d.title} ${d.summary ?? ''}`.trim())
        || mentionsStandard(d.content_markdown || d.content, standard)),
  );

  const openKnowledgeDoc = (docId?: string | null) => {
    setActiveTab('knowledge');
    if (!docId) return;
    window.setTimeout(() => {
      document.getElementById(`kb-doc-${docId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const publishKbDoc = async (docId: string, title: string) => {
    if (!window.confirm(`Publish "${title}"?

It becomes searchable from this product and by the agents. Its visibility stays as it is (private documents are not on the public knowledge base).`)) return;
    setPublishingDocId(docId);
    const { error } = await supabase.from('kb_docs').update({ status: 'published' }).eq('id', docId);
    setPublishingDocId(null);
    if (error) {
      toast({ title: 'Document not published', description: error.message, variant: 'destructive' });
      return;
    }
    setKbReload(n => n + 1);
  };

  // Remaining fields that still render as a normal key/value card.
  const certifications = {
    'Eco Friendly': extractValue(allData?.eco_friendly) || extractValue(complianceData?.eco_friendly),
    'Sustainability Rating': extractValue(allData?.sustainability_rating) || extractValue(complianceData?.sustainability_rating),
    'Fire Rating': extractValue(complianceData?.fire_rating) || extractValue(allData?.fire_rating),
  };

  return {
    productVariants, certList, certSource, findCertificateDoc, openKnowledgeDoc, publishKbDoc,
    certifications,
  };
}
