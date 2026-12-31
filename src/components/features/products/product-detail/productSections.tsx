import { formatDate } from '@/utils/datetime';
import React from 'react';
import { Badge } from '@/components/core/ui/badge';
import {
  Activity, Sparkles, Settings2, Star, Wrench, Droplets, ShoppingCart, Ruler, Layers, ShieldCheck,
} from 'lucide-react';
import {
  summariseSkuMap, isNoiseSpecKey, isProvenanceRecord, isContactKey, complianceFlagLabel,
  DIMENSION_KEYS, displayValue, titleCaseDisplay, describeValue,
} from '@/components/features/products/productSpecDisplay';
import { buildModelTable, modelColumnLabel, keyUnit } from '@/components/features/products/productModelTable';
import { placeFields } from '@/components/features/products/productFieldPlacement';
import { certMatches } from '@/components/features/products/useProductCertificates';
import { presentValidity } from '@/components/features/products/certificateValidity';
import { resolveProductCategory } from '@/lib/categoryFieldRegistry';
import {
  extractValue, DISPLAY_SENTINEL, isSentinel, normColor, normSize, normVariantName,
} from '@/components/features/products/product-detail/productDetailShared';
import { productFacts } from '@/components/features/products/product-detail/productFacts';
import { productVariants } from '@/components/features/products/product-detail/productVariants';
import type { LoadedProductState } from '@/components/features/products/product-detail/useProductState';

// Per-field confidence — pulls from the {value, confidence} wrapper if
// present. Stage 0 AI extraction writes these wrappers on every field it
// extracts; Stage 4.5/4.6/4.7 fills also tag confidence under
// _extraction_metadata. We surface this as a small badge so low-confidence
// fields don't masquerade as authoritative.
const LOW_CONFIDENCE_THRESHOLD = 0.6;

const getFieldConfidence = (val: unknown): number | undefined => {
  if (!val || typeof val !== 'object') return undefined;
  const obj = val as Record<string, unknown>;
  // Wrapper shape: {value, confidence}
  if ('value' in obj && 'confidence' in obj) {
    const c = obj.confidence;
    if (typeof c === 'number') return c;
    if (typeof c === 'string') {
      const n = parseFloat(c);
      return Number.isFinite(n) ? n : undefined;
    }
  }
  return undefined;
};

const isLowConfidence = (val: unknown): boolean => {
  const c = getFieldConfidence(val);
  return typeof c === 'number' && c < LOW_CONFIDENCE_THRESHOLD;
};

const normPattern = (s: string): string =>
  isSentinel(s) ? DISPLAY_SENTINEL : titleCaseDisplay(s.trim());

/** The specification sections, as the field registry declares them. */
export function productSections(h: LoadedProductState & ReturnType<typeof productFacts> & ReturnType<typeof productVariants>) {
  const {
    product, fieldRegistry, recordedCerts, canSeeCost, allData, designData, appearanceData,
    materialPropsData, applicationData, normalizeMatch, productNameNorm, commercialData,
    packagingData, performanceData, complianceData, productVariants, certList, certSource,
    findCertificateDoc, openKnowledgeDoc, certifications,
  } = h;
  // Renders the certifications section: a header, chip list, and the
  // remaining key/value fields below. Hidden entirely when there is nothing.
  const renderCertificationsCard = () => {
    const hasChips = certList.length > 0;
    const hasFields = Object.values(certifications).some(v => v && v !== 'N/A' && v !== '');
    if (!hasChips && !hasFields) return null;
    return (
      <div className="dashboard-card">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            Certifications & Compliance
          </h3>
        </div>
        {hasChips && (
          <div className="mb-4">
            <p className="text-xs font-semibold text-muted-foreground  mb-2">
              Certifications
              {certSource === 'catalog_knowledge' && (
                <span className="ml-2 normal-case font-normal text-xs text-muted-foreground/60">
                  (catalog-wide)
                </span>
              )}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {certList.map(cert => {
                const record = recordedCerts.find(r => certMatches(cert, r.standard));
                const doc = findCertificateDoc(cert);
                const chipClass = 'text-xs font-semibold px-2.5 py-0.5 bg-primary/10 border-primary/30 text-primary';
                if (!record && !doc) {
                  return <Badge key={cert} variant="outline" className={chipClass}>{cert}</Badge>;
                }
                const verdict = record ? presentValidity(record.validity) : null;
                const dot = verdict?.tone === 'success' ? 'bg-foreground'
                  : verdict?.tone === 'warning' ? 'bg-[hsl(var(--accent-text))]'
                  : verdict?.tone === 'error' ? 'bg-destructive' : 'bg-muted-foreground';
                const title = record
                  ? [
                      verdict?.label,
                      record.certificate_number && `No. ${record.certificate_number}`,
                      record.issuer,
                      record.valid_until && `until ${formatDate(record.valid_until)}`,
                    ].filter(Boolean).join(' · ')
                  : `Document: ${doc?.title}`;
                return (
                  <button
                    key={cert}
                    type="button"
                    title={`${title} — open in Knowledge`}
                    onClick={() => openKnowledgeDoc(doc?.id)}
                    className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Badge variant="outline" className={`${chipClass} gap-1.5 cursor-pointer hover:bg-primary/20`}>
                      {record && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />}
                      {cert}
                    </Badge>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {hasFields && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.entries(certifications)
              .filter(([, v]) => v && v !== 'N/A' && v !== '')
              .map(([key, value]) => (
                <div key={key} className="bg-muted/30 rounded-lg p-3">
                  <p className="text-xs font-semibold text-muted-foreground  mb-1">{key}</p>
                  <p className="text-xs font-semibold">{displayValue(renderValue(value))}</p>
                </div>
              ))}
          </div>
        )}
      </div>
    );
  };

  // Helper function to safely render any value (handles objects, arrays, primitives).
  // Strips internal metadata keys (confidence, source, extraction_method) that
  // should never be shown to end users.
  const INTERNAL_KEYS = new Set(['confidence', 'source', 'extraction_method', 'extraction_timestamp']);

  const renderValue = (value: unknown): string => {
    if (value === null || value === undefined) return 'N/A';

    // Handle {value, confidence} objects FIRST — extract just the value
    if (typeof value === 'object' && value !== null && 'value' in value) {
      const obj = value as Record<string, unknown>;
      const innerValue = obj.value;
      if (innerValue === null || innerValue === undefined) return 'N/A';
      return renderValue(innerValue); // Recurse to handle nested structures
    }

    // Handle arrays
    if (Array.isArray(value)) {
      return value.map(v => renderValue(v)).filter(v => v !== 'N/A').join(', ');
    }

    // Handle plain objects — format as readable key: value pairs,
    // skipping internal/metadata keys
    if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !INTERNAL_KEYS.has(k));
      if (entries.length === 0) return 'N/A';
      // If only one meaningful entry, just show the value
      if (entries.length === 1) return renderValue(entries[0][1]);
      return entries
        .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${renderValue(v)}`)
        .join(', ');
    }

    // Handle primitives
    return String(value);
  };

  // Helper function to render metadata category.
  // `lowConfidenceKeys` — optional set of display keys whose values were
  // extracted with confidence < LOW_CONFIDENCE_THRESHOLD. Populated by the
  // dynamic-discovery sections that have direct access to wrappers.
  // Low-confidence cells render at reduced opacity with a tooltip so users
  // know the value is less trustworthy than the un-marked ones.
  const renderMetadataCategory = (
    title: string,
    data: Record<string, unknown>,
    lowConfidenceKeys?: Set<string>,
    icon?: React.ReactNode,
    compact = false,
  ) => {
    const filteredData = Object.entries(data).filter(([, value]) => {
      const str = renderValue(value);
      return str && str !== 'N/A' && str !== '';
    });
    if (filteredData.length === 0) return null;

    // CSS hex colors are exactly 3, 4, 6, or 8 chars after the `#` (rgb / rgba / rrggbb / rrggbbaa).
    // 5 and 7 char strings are not valid CSS — exclude them so we don't render bogus swatches.
    const HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

    return (
      <div className="dashboard-card">
        <div className="mb-5 flex items-center gap-2 border-b border-hairline pb-3">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">{icon}{title}</h3>
        </div>
        <div className={compact ? 'grid grid-cols-1 gap-y-5' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-10 gap-y-5'}>
          {filteredData.map(([key, value]) => {
            const str = renderValue(value);
            const lowConf = lowConfidenceKeys?.has(key) ?? false;
            const lowConfClass = lowConf ? 'opacity-60' : '';
            const lowConfTitle = lowConf ? 'Low extraction confidence — verify against source' : undefined;

            // Hex color values → render as color swatch + code
            if (HEX_RE.test(str)) {
              return (
                <div
                  key={key}
                  title={lowConfTitle}
                  className={`min-w-0 ${lowConfClass}`}
                >
                  <p className="text-xs font-medium text-muted-foreground">{key}{lowConf && <span className="ml-1 text-[hsl(var(--accent-text))]">·</span>}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="inline-block w-4 h-4 rounded border border-border/50 flex-shrink-0" style={{ backgroundColor: str }} />
                    <span className="text-sm font-semibold">{str}</span>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={key}
                title={lowConfTitle}
                className={`min-w-0 ${!compact && str.length > 56 ? 'sm:col-span-2 lg:col-span-3' : ''} ${lowConfClass}`}
              >
                <p className="text-xs font-medium text-muted-foreground">{key}{lowConf && <span className="ml-1 text-[hsl(var(--accent-text))]">·</span>}</p>
                <p className="mt-1 text-sm font-semibold leading-snug break-words">{displayValue(str)}</p>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Helper function to render product variants table.
  // Columns are: SKU, Variant, Color, Pattern, Size, then ONE column per
  // grout supplier that actually has data for at least one variant.
  // Grout suppliers come from commercial.grout_color_codes via extractVariants().
  const renderVariantsTable = () => {
    if (productVariants.length === 0) return null;

    // Union of supplier keys across all variants, ordered canonically.
    const SUPPLIER_ORDER = ['mapei', 'kerakoll', 'isomat', 'technica'] as const;
    const supplierSet = new Set<string>();
    productVariants.forEach(v => {
      Object.keys(v.groutCodes || {}).forEach(s => supplierSet.add(s));
    });
    const suppliers: string[] = [
      ...SUPPLIER_ORDER.filter(s => supplierSet.has(s)),
      ...Array.from(supplierSet).filter(s => !(SUPPLIER_ORDER as readonly string[]).includes(s)),
    ];

    const colorSwatch = (color: string): string => {
      const c = color.toLowerCase();
      const map: Record<string, string> = {
        white: '#f5f5f5', anthracite: '#424242', sand: '#c2b280',
        bordeaux: '#800020', brown: '#795548', mint: '#98ff98',
        green: '#4caf50', grey: '#9e9e9e', gray: '#9e9e9e',
        taupe: '#8b8589', clay: '#b5651d', blue: '#1e88e5',
        red: '#e53935', black: '#212121', beige: '#d7c9a7',
        ivory: '#fffff0', cream: '#f5f0e1',
      };
      return map[c] || '#e0e0e0';
    };

    return (
      <div className="dashboard-card">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
            <Layers className="h-4 w-4" />
            Product Variants ({productVariants.length})
          </h3>
        </div>
        <div className="overflow-hidden -mx-6 -mb-6 mt-2">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                <tr className="text-xs font-semibold text-muted-foreground">
                  <th className="text-left px-6 py-2.5 whitespace-nowrap">SKU</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Variant Name</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Color</th>
                  <th className="hidden md:table-cell text-left px-3 py-2.5 whitespace-nowrap">Pattern</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Size</th>
                  {suppliers.map(sup => (
                    <th key={sup} className="hidden md:table-cell text-left px-3 py-2.5 whitespace-nowrap">
                      {displayValue(sup)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {productVariants.map((variant, index) => (
                  <tr
                    key={`${variant.sku}-${index}`}
                    className="border-b border-hairline hover:bg-surface-hover transition-colors"
                  >
                    <td className="px-6 py-2 font-mono font-semibold whitespace-nowrap">{variant.sku}</td>
                    <td className="px-3 py-2 font-medium break-words">{normVariantName(variant.name)}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full border border-border/50 flex-shrink-0"
                          style={{ backgroundColor: colorSwatch(variant.color) }}
                        />
                        {normColor(variant.color)}
                      </span>
                    </td>
                    <td className="hidden md:table-cell px-3 py-2 text-muted-foreground">{normPattern(variant.pattern)}</td>
                    <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{normSize(variant.size)}</td>
                    {suppliers.map(sup => (
                      <td key={sup} className="hidden md:table-cell px-3 py-2 font-mono text-muted-foreground">
                        {variant.groutCodes[sup] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };


  // ─── Completeness infrastructure (category-agnostic) ────────────────────────
  // The Details tab must surface EVERY metadata field that has a value,
  // regardless of category. `consumedKeys` tracks every raw metadata key that
  // a curated/structured renderer has already shown, so the catch-all at the
  // bottom can render literally everything else without duplication.
  const consumedKeys = new Set<string>([
    // Key Specs sidebar (summary) + packaging block
    'factory_name', 'factory_group_name', 'brand', 'origin', 'country_of_origin',
    'collection', 'material_category', 'zone_intent', 'body_type', 'finish',
    'material_subtype', 'available_sizes', 'dimensions', 'size', 'thickness_mm', 'edge_type',
    'pieces_per_box', 'patterns_count',
    'm2_per_box', 'm2_per_pallet',
    'weight_per_box_kg', 'weight_kg',
    'boxes_per_pallet', 'weight_per_pallet_kg',
    'pallet_dimensions_cm', 'per_variant',
    // Appearance card
    'color', 'colors_from_vision', 'primary_color_hex', 'colour_options',
    'pattern', 'texture', 'textures', 'category', 'subcategory',
    'v_rating', 'color_variation', 'visual_effect', 'vision_description', 'detected_text',
    // Certifications card
    'certifications', 'standards', 'certifications_source', 'eco_friendly',
    'sustainability_rating', 'fire_rating',
    // Commercial card + Variants table
    'product_codes', 'sku_codes', 'grout_color_codes',
    'vision_variants', 'product_table',
    // Internal / non-display / blobs
    'extraction_timestamp', 'extraction_method', 'extraction_date', 'extracted_from',
    'auto_generated', 'generation_timestamp', 'import_source', 'import_job_id', 'confidence_scores',
    'source_page', 'chunk_index', 'product_name', 'name', 'description',
    'long_description', 'image_url', 'images', 'vision_confidence',
    // Dimensions card
    ...DIMENSION_KEYS,
  ]);

  // Look up a registry field key across the top-level metadata and every known
  // nested group, so flat OR grouped storage both resolve. Returns the display
  // string + the raw wrapper (for low-confidence detection).
  const registryNestedGroups: Array<Record<string, unknown>> = [
    allData as Record<string, unknown>,
    materialPropsData as Record<string, unknown>,
    performanceData as Record<string, unknown>,
    applicationData as Record<string, unknown>,
    designData as Record<string, unknown>,
    appearanceData as Record<string, unknown>,
    commercialData as Record<string, unknown>,
    packagingData as Record<string, unknown>,
    complianceData as Record<string, unknown>,
    ...Object.values(
      (allData?.unregistered_spec_fields && typeof allData.unregistered_spec_fields === 'object'
        ? allData.unregistered_spec_fields
        : {}) as Record<string, unknown>,
    ).filter((g): g is Record<string, unknown> => !!g && typeof g === 'object' && !Array.isArray(g)),
  ];
  const lookupRegistryField = (key: string): { value: string; raw: unknown } | null => {
    for (const grp of registryNestedGroups) {
      if (grp && typeof grp === 'object' && Object.prototype.hasOwnProperty.call(grp, key)) {
        const raw = grp[key];
        const v = extractValue(raw);
        if (v && v !== 'N/A' && v !== '') return { value: v, raw };
      }
    }
    return null;
  };

  // Per-section heading icon. Falls back to a neutral icon for unmapped keys.
  const sectionIcon = (key: string): React.ReactNode => {
    const map: Record<string, React.ReactNode> = {
      material_specs: <Settings2 className="h-4 w-4" />,
      electrical_specs: <Settings2 className="h-4 w-4" />,
      thermal_performance: <Activity className="h-4 w-4" />,
      water_performance: <Droplets className="h-4 w-4" />,
      performance: <Activity className="h-4 w-4" />,
      application: <Wrench className="h-4 w-4" />,
      installation: <Wrench className="h-4 w-4" />,
      dimensions: <Ruler className="h-4 w-4" />,
      features: <Star className="h-4 w-4" />,
      coverage: <Ruler className="h-4 w-4" />,
      care: <Droplets className="h-4 w-4" />,
      design: <Sparkles className="h-4 w-4" />,
      commercial: <ShoppingCart className="h-4 w-4" />,
    };
    return map[key] || <Layers className="h-4 w-4" />;
  };

  const CERT_OWNED_KEYS = new Set(['certifications', 'standards']);
  const modelTable = buildModelTable([
    allData as Record<string, unknown>,
    allData?._discovered_extra as Record<string, unknown> | undefined,
  ]);
  modelTable?.consumed.forEach(k => consumedKeys.add(k));
  const modelColumnKeys = new Set(modelTable?.columns.map(c => c.key) ?? []);
  // One registry section as a card; every field it renders is marked consumed.
  const registrySizes = new Map<string, number>();
  const WIDE_SECTION_FIELDS = 6;
  const registrySectionData = (
    section: ReturnType<typeof fieldRegistry.sections>[number],
    extras: Array<{ label: string; value: string }> = [],
  ) => {
    const data: Record<string, unknown> = {};
    const lowConf = new Set<string>();
    for (const field of section.fields) {
      // Per-key sensitivity gate; an unresolved verdict (null) withholds.
      if (fieldRegistry.isInternalField(field.key) !== false) {
        consumedKeys.add(field.key);
        continue;
      }
      if (CERT_OWNED_KEYS.has(field.key) || complianceFlagLabel(field.key) || modelColumnKeys.has(field.key)) {
        consumedKeys.add(field.key);
        continue;
      }
      if (isContactKey(field.key) || isNoiseSpecKey(field.key)) continue;
      const hit = lookupRegistryField(field.key);
      if (!hit) continue;
      consumedKeys.add(field.key);
      const shown = summariseSkuMap(hit.raw) ?? describeValue(hit.raw) ?? hit.value;
      // A field whose value is the product's own name repeats the title.
      if (typeof shown === 'string' && normalizeMatch(shown) === productNameNorm) continue;
      data[field.label] = shown;
      if (isLowConfidence(hit.raw)) lowConf.add(field.label);
    }
    for (const e of extras) if (!(e.label in data)) data[e.label] = e.value;
    return { data, lowConf };
  };
  const renderRegistrySection = (
    section: ReturnType<typeof fieldRegistry.sections>[number],
    extras: Array<{ label: string; value: string }> = [],
    wide = false,
  ) => {
    const { data, lowConf } = registrySectionData(section, extras);
    const size = Object.keys(data).length;
    if (size === 0) return null;
    registrySizes.set(section.key, size);
    return (
      <React.Fragment key={section.key}>
        {renderMetadataCategory(section.label, data, lowConf, sectionIcon(section.key), !(wide && size >= WIDE_SECTION_FIELDS))}
      </React.Fragment>
    );
  };

  const SPECIAL_SECTION_KEYS = new Set(['appearance', 'certifications', 'compliance', 'packaging', 'commercial', 'dimensions', 'material_properties']);
  // Rendered inside the Specifications card rather than as a card of their own.
  const MERGED_INTO_SPECS = new Set(['thermal_performance']);
        const computeLeftovers = () => {
          // ── Sensitivity (#368 PD-1) ──────────────────────────────────
          // Everything above this point is gated by SECTION: stock, cost, listings,
          // movements each ask whether this viewer may see that section. This block is not
          // a section — it is a walker over whatever keys the product happens to carry, so
          // section gating does not reach it.
          const canSeeInternalFields = canSeeCost;
          const withholdKey = (key: string): boolean => {
            if (canSeeInternalFields) return false;
            const verdict = fieldRegistry.isInternalField(key);
            return verdict !== false;
          };

          // Groups the registry already rendered above — their leftover inner
          // fields go to the generic bucket (not a duplicate titled card).
          const KNOWN_GROUPS = new Set([
            'design', 'appearance', 'material_properties', 'application',
            'commercial', 'packaging', 'performance', 'compliance', 'dimensions',
            '_extraction_metadata',
          ]);
          const seen = new Set<string>();
          const leafExtras: Array<{ key: string; label: string; value: string; hint?: string }> = [];

          // Collect the displayable, not-yet-consumed leaf fields of an object.
          const keyLabel = (k: string): string => {
            if (/\p{Ll}\p{Lu}/u.test(k)) return modelColumnLabel(k.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, '_').toLowerCase());
            return /[A-Z]/.test(k) || /^\d/.test(k) ? k : modelColumnLabel(k);
          };
          const collectFields = (obj: Record<string, unknown>, own?: { unit: string }) => {
            const out: Array<{ key: string; label: string; value: string }> = [];
            for (const [ik, iv] of Object.entries(obj)) {
              if (!ik || ik.startsWith('_')) continue;
              if (consumedKeys.has(ik) || (!own && seen.has(ik))) continue;
              if (withholdKey(ik) || isNoiseSpecKey(ik) || isContactKey(ik) || complianceFlagLabel(ik) || isProvenanceRecord(iv)) continue;
              const described = summariseSkuMap(iv) ?? describeValue(iv) ?? extractValue(iv);
              if (!described || described === 'N/A' || described === 'undefined' || described === 'null') continue;
              const str = own?.unit && /^-?[\d.,]+$/.test(described) ? `${described} ${own.unit}` : described;
              if (!own) seen.add(ik);
              out.push({ key: ik, label: keyLabel(ik), value: str });
            }
            return out;
          };

          // AI-discovered unknown attributes → generic bucket.
          const discoveredExtra = allData?._discovered_extra;
          if (discoveredExtra && typeof discoveredExtra === 'object' && !Array.isArray(discoveredExtra)) {
            leafExtras.push(...collectFields(discoveredExtra as Record<string, unknown>));
          }

          // Walk every top-level metadata key.
          Object.entries(allData || {}).forEach(([k, v]) => {
            if (k.startsWith('_')) return;
            if (consumedKeys.has(k) || withholdKey(k) || isNoiseSpecKey(k) || isContactKey(k) || complianceFlagLabel(k) || isProvenanceRecord(v)) return;
            const inner = (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>))
              ? (v as Record<string, unknown>).value
              : v;

            // The importer parks fields it cannot place under named groups; each group is read on
            // its own, so a spec list joins the rest and a per-model table keeps its own card.
            if (k === 'unregistered_spec_fields' && inner && typeof inner === 'object' && !Array.isArray(inner)) {
              for (const [gk, gv] of Object.entries(inner as Record<string, unknown>)) {
                if (gk.startsWith('_')) continue;
                if (gv && typeof gv === 'object' && !Array.isArray(gv)) {
                  const generic = /^other_spec/.test(gk);
                  const groupFields = collectFields(gv as Record<string, unknown>, generic ? undefined : { unit: keyUnit(gk) });
                  if (groupFields.length === 0) continue;
                  leafExtras.push(...groupFields.map(f => ({ ...f, hint: generic ? '' : gk })));
                } else {
                  const text = describeValue(gv);
                  if (text) leafExtras.push({ key: gk, label: modelColumnLabel(gk), value: text });
                }
              }
              return;
            }

            // Nested group (object, not array) → descend.
            if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
              const fields = collectFields(inner as Record<string, unknown>);
              if (fields.length === 0) return;
              if (KNOWN_GROUPS.has(k)) {
                // Already-titled above — surface only its leftovers generically.
                leafExtras.push(...fields);
              } else {
                // Brand-new group the registry never heard of → its own card,
                // headline derived from the data.
                leafExtras.push(...fields.map(f => ({ ...f, hint: k })));
              }
              return;
            }

            // Flat orphan leaf.
            if (consumedKeys.has(k) || seen.has(k)) return;
            const str = summariseSkuMap(v) ?? describeValue(v) ?? extractValue(v);
            if (!str || str === 'N/A' || str === '' || str === 'undefined' || str === 'null') return;
            seen.add(k);
            leafExtras.push({ key: k, label: keyLabel(k), value: str });
          });

          return placeFields(fieldRegistry.snapshot?.fields ?? [], leafExtras);
        };

  fieldRegistry
    .sections(resolveProductCategory(product.metadata, product.type, product.category))
    .filter(section => !SPECIAL_SECTION_KEYS.has(section.key) || section.key === 'material_properties')
    .forEach(section => renderRegistrySection(section));
  const leftovers = computeLeftovers();
  const extrasFor = (key: string): Array<{ label: string; value: string }> =>
    (leftovers.get(key) ?? []).map(f => ({ label: f.label, value: f.value }));
  const isCardSectionKey = (key: string) => !SPECIAL_SECTION_KEYS.has(key) && !MERGED_INTO_SPECS.has(key)
    && key !== 'application' && key !== 'other';
  // A section with ONE row is a fact, not a card: it joins Key Specifications instead.
  const foldedSectionKeys = new Set<string>();
  const foldedSpecRows: Array<{ label: string; value: unknown }> = [];
  {
    const sections = fieldRegistry.sections(resolveProductCategory(product.metadata, product.type, product.category));
    const sectionKeys = new Set(sections.map(s => s.key));
    for (const s of sections.filter(s => isCardSectionKey(s.key))) {
      const rows = Object.entries(registrySectionData(s, extrasFor(s.key)).data);
      if (rows.length !== 1) continue;
      foldedSectionKeys.add(s.key);
      foldedSpecRows.push({ label: rows[0][0], value: rows[0][1] });
    }
    for (const [key, fields] of leftovers.entries()) {
      if (sectionKeys.has(key) || !isCardSectionKey(key) || fields.length !== 1) continue;
      foldedSectionKeys.add(key);
      foldedSpecRows.push({ label: fields[0].label, value: fields[0].value });
    }
  }
  // The general specification rows ('other' + merged sections + unplaced extras + single-row sections) live in Key Specifications.
  const generalSpecRows = (() => {
    const sections = fieldRegistry.sections(resolveProductCategory(product.metadata, product.type, product.category));
    const extras = [
      ...[...MERGED_INTO_SPECS].flatMap(key => extrasFor(key)),
      ...extrasFor('other'),
      ...[...leftovers.keys()]
        .filter(key => SPECIAL_SECTION_KEYS.has(key) && key !== 'material_properties' && key !== 'appearance')
        .flatMap(key => extrasFor(key)),
    ];
    const generalSections = sections.filter(s => s.key === 'other' || MERGED_INTO_SPECS.has(s.key));
    const data: Record<string, unknown> = {};
    for (const s of generalSections) Object.assign(data, registrySectionData(s).data);
    for (const e of extras) if (!(e.label in data)) data[e.label] = e.value;
    for (const r of foldedSpecRows) if (!(r.label in data)) data[r.label] = r.value;
    return Object.entries(data).map(([label, value]) => ({ label, value }));
  })();

  return {
    renderCertificationsCard, renderValue, renderMetadataCategory, renderVariantsTable,
    lookupRegistryField, modelTable, modelColumnKeys, registrySizes, WIDE_SECTION_FIELDS,
    renderRegistrySection, leftovers, extrasFor, isCardSectionKey, foldedSectionKeys, generalSpecRows,
  };
}
