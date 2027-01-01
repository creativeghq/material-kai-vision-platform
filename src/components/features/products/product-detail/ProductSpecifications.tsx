import React from 'react';
import { Badge } from '@/components/core/ui/badge';
import { Database, Palette, ShoppingCart, Ruler } from 'lucide-react';
import {
  numericSet, formatRange, displayValue, titleCaseDisplay,
} from '@/components/features/products/productSpecDisplay';
import { sectionLabel, sectionRank } from '@/services/fieldRegistryService';
import { ProductModelsCard } from '@/components/features/products/ProductModelsCard';
import { ProductSkuTables } from '@/components/features/products/ProductSkuTables';
import { ProductRangeCard } from '@/components/features/products/ProductRangeCard';
import { colourHexIndex } from '@/components/features/products/productSkuTable';
import { splitRange } from '@/components/features/products/productRange';
import { useProductTables } from '@/components/features/products/useProductTables';
import { resolveProductCategory } from '@/lib/categoryFieldRegistry';
import { HubFigures } from '@/components/core/hub';
import type { ProductDetail } from '@/components/features/products/product-detail/buildProductDetail';

/** The specification cards under the photos. */
export const ProductSpecifications: React.FC<{ h: ProductDetail }> = ({ h }) => {
  const {
    product, fieldRegistry, images, canSeeCost, allData, appearanceData,
    patternsList, appearanceBase, commercial, renderCertificationsCard, renderValue,
    renderMetadataCategory, renderVariantsTable, lookupRegistryField, modelTable, modelColumnKeys,
    registrySizes, WIDE_SECTION_FIELDS, renderRegistrySection, leftovers, extrasFor, isCardSectionKey,
    foldedSectionKeys,
  } = h;
  const tablesLoad = useProductTables(product.id, canSeeCost);
  const range = React.useMemo(() => splitRange(tablesLoad.kind === 'loaded' ? tablesLoad.tables : []), [tablesLoad]);
  const knownColours = React.useMemo(() => [allData?.color ?? []].flat().filter((c): c is string => typeof c === 'string'), [allData?.color]);
  const hexByName = React.useMemo(() => colourHexIndex(allData?.colour_options), [allData?.colour_options]);
  const photos = React.useMemo(
    () => images.map(i => ({ url: i.url as string, colour: i.colour as string | null, shotType: i.shot_type as string | null })),
    [images],
  );
  const hasRange = range.items.length > 0;
  const hasItemTables = tablesLoad.kind === 'loaded' && tablesLoad.tables.length > 0;
  return (
    <>
      {(() => {
            const sectionUploadCat = resolveProductCategory(product.metadata, product.type, product.category);
            const registrySections = fieldRegistry.sections(sectionUploadCat);
            const activeSectionKeys = new Set(registrySections.map(s => s.key));

            // Appearance card — shared across all categories (colors/patterns are universal)
            const renderAppearanceCard = () => {
              const appearance = {
                ...appearanceBase,
                ...Object.fromEntries(extrasFor('appearance').map(e => [e.label, e.value])),
                ...(detectedWords.length ? { 'Printed Text': detectedWords.join(', ') } : {}),
              };
              const hasAppearanceFields = Object.values(appearance).some(
                v => v && v !== 'N/A' && v !== '',
              );
              const HEX_OPTION_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
              const colourOptions = (Array.isArray(allData?.colour_options) ? allData.colour_options : [])
                .map((o: unknown) => o as { code?: unknown; name?: unknown; finish?: unknown; hex?: unknown })
                .filter(o => typeof o.name === 'string' && typeof o.hex === 'string' && HEX_OPTION_RE.test(o.hex));
              if (patternsList.length === 0 && !hasAppearanceFields && (colourOptions.length === 0 || hasRange)) return null;

              // Vision-confidence indicator: only shown when confidence is
              // BELOW our trust threshold (<0.7). High-confidence rows render
              // without any badge — the absence of the badge IS the signal.
              const visionConfidenceRaw = (allData?.vision_confidence ?? null);
              const visionConfidence = typeof visionConfidenceRaw === 'number' ? visionConfidenceRaw
                : typeof visionConfidenceRaw === 'string' ? parseFloat(visionConfidenceRaw) : NaN;
              const showLowConfidence = !isNaN(visionConfidence) && visionConfidence < 0.7;

              // Use the module-level Unicode-safe titleCaseDisplay (handles accented
              // chars, Greek, hyphens). The previous local titleCase used /\b\w/g
              // which is ASCII-only and broke on é/ü/μ/Greek/etc.
              const splitToChips = (val: unknown): string[] => {
                const raw = typeof val === 'string' ? val : renderValue(val);
                if (!raw || raw === 'N/A') return [];
                return raw.split(',').map(s => s.trim()).filter(Boolean).map(titleCaseDisplay);
              };

              // Swatches with a hex ARE the colour list; the plain chips and the family would repeat them.
              const colorChips = colourOptions.length > 0 || hasRange ? [] : splitToChips(appearance['Colors']);
              const shadeChips = splitToChips(appearance['Observed Shades']).filter(c => !/\(\+\d+ more\)/i.test(c));

              const CHIP_ROW_KEYS = new Set(['Colors', 'Observed Shades']);
              // CSS hex colors are exactly 3, 4, 6, or 8 chars after the `#` (rgb / rgba / rrggbb / rrggbbaa).
      // 5 and 7 char strings are not valid CSS — exclude them so we don't render bogus swatches.
      const HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
              const seenValues = new Set<string>();
              const gridFields = Object.entries(appearance).filter(([k, v]) => {
                if (CHIP_ROW_KEYS.has(k) || !v || v === 'N/A' || v === '') return false;
                if (colourOptions.length > 0 && /^colou?r family$/i.test(k)) return false;
                const norm = renderValue(v).trim().toLowerCase();
                if (seenValues.has(norm)) return false;
                seenValues.add(norm);
                return true;
              });

              const renderChipRow = (label: string, chips: string[]) => {
                if (chips.length === 0) return null;
                return (
                  <div className="mt-6">
                    <p className="text-xs font-semibold text-muted-foreground mb-2">
                      {label} ({chips.length})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {chips.map(c => (
                        <Badge key={c} variant="outline" className="text-xs font-semibold px-2.5 py-0.5 bg-muted/40 border-border/50">
                          {c}
                        </Badge>
                      ))}
                    </div>
                  </div>
                );
              };

              return (
                <div className="dashboard-card">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Palette className="h-4 w-4" />Appearance</h3>
                    {showLowConfidence && (
                      <Badge
                        variant="outline"
                        className="text-xs font-semibold px-2 py-0.5 bg-[hsl(var(--accent-soft))] border-hairline text-[hsl(var(--accent-text))]"
                        title={`Vision confidence: ${(visionConfidence * 100).toFixed(0)}% — fields below were extracted with low certainty`}
                      >
                        Low confidence ({(visionConfidence * 100).toFixed(0)}%)
                      </Badge>
                    )}
                  </div>
                  {gridFields.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
                      {gridFields.map(([key, value]) => {
                        const str = renderValue(value);
                        if (HEX_RE.test(str)) {
                          return (
                            <div key={key} className="min-w-0">
                              <p className="text-xs font-medium text-muted-foreground">{key}</p>
                              <div className="mt-1 flex items-center gap-2">
                                <span className="inline-block w-5 h-5 rounded border border-border/50 flex-shrink-0" style={{ backgroundColor: str }} />
                                <p className="text-sm font-semibold">{str}</p>
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div key={key} className="min-w-0">
                            <p className="text-xs font-medium text-muted-foreground">{key}</p>
                            <p className="mt-1 text-sm font-semibold leading-snug break-words">{displayValue(str)}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {patternsList.length > 0 && (
                    <div className="mb-4 flex items-start gap-3 py-2 border-b border-border/20">
                      <span className="text-xs text-muted-foreground shrink-0 pt-0.5">Patterns</span>
                      <span className="text-xs font-semibold">
                        {patternsList.map(p => titleCaseDisplay(p)).join(', ')}
                      </span>
                    </div>
                  )}
                  {renderChipRow('Standard Colours', colorChips)}
                  {renderChipRow('Shades seen in the photos', shadeChips)}
                  {colourOptions.length > 0 && !hasRange && (
                    <div className="mt-6">
                      <p className="text-xs font-semibold text-muted-foreground mb-2">
                        Colour Options ({colourOptions.length})
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {colourOptions.map(o => (
                          <div key={`${String(o.code)}-${String(o.name)}`} className="flex items-center gap-2 text-xs">
                            <span
                              className="inline-block h-6 w-6 shrink-0 rounded-sm border border-border/50"
                              style={{ backgroundColor: o.hex as string }}
                            />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{String(o.name)}</span>
                              <span className="block text-xs text-muted-foreground">
                                {[o.code ? `code ${String(o.code)}` : '', typeof o.finish === 'string' ? o.finish : ''].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            // ── Registry-driven section cards (category-agnostic, complete) ──
            // Render EVERY section the registry defines for THIS category, with
            // EVERY field that has a value — looked up across flat + nested
            // metadata. Special sections rendered by dedicated cards below are
            // skipped here. Each rendered key is marked consumed so the catch-all
            // neither drops nor duplicates it.
            const cardSections = registrySections
              .filter(section => isCardSectionKey(section.key) && !foldedSectionKeys.has(section.key));

            // ── Detected text (vision OCR) — brand names, codes, dimensions
            // visible on the material image. Skipped when empty.
            const detectedTextRaw = (() => {
              const raw = appearanceData?.detected_text ?? allData?.detected_text;
              const inner = (raw && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>))
                ? (raw as Record<string, unknown>).value
                : raw;
              if (!Array.isArray(inner)) return [];
              const seen = new Set<string>();
              const out: string[] = [];
              for (const t of inner as unknown[]) {
                const s = String(t).trim();
                if (!s) continue;
                const k = s.toLowerCase();
                if (seen.has(k)) continue;
                seen.add(k);
                out.push(s);
              }
              return out;
            })();
            const SIZE_TEXT_RE = /\d\s*[x×]\s*\d|\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|kg|w|kw|l|bar)\b/i;
            const CODE_TEXT_RE = /^(?=.*\d)[A-Z0-9][A-Z0-9 ./_-]{3,}$/;
            const detectedSizes = detectedTextRaw.filter(t => SIZE_TEXT_RE.test(t));
            const detectedCodes = detectedTextRaw.filter(t => !SIZE_TEXT_RE.test(t) && CODE_TEXT_RE.test(t));
            const detectedWords = detectedTextRaw.filter(t => !SIZE_TEXT_RE.test(t) && !CODE_TEXT_RE.test(t));

            // One Dimensions card: every size and weight fact as a big figure; a spread of
            // values (a range sold in many sizes) reads as min – max with the sizes beneath.
            const renderDimensionsCard = () => {
              const tiles: Array<{ label: string; unit: string; text: string; count: number }> = [];
              const addTile = (label: string, key: string, unit: string) => {
                if (modelColumnKeys.has(key)) return;
                const hit = lookupRegistryField(key);
                const set = hit ? numericSet(hit.raw) : null;
                if (!set) return;
                tiles.push({ label, unit, text: formatRange(set, ''), count: set.values.length });
              };
              addTile('Width', 'width_mm', 'mm');
              addTile('Height', 'height_mm', 'mm');
              addTile('Depth', 'depth_mm', 'mm');
              addTile('Length', 'length_mm', 'mm');
              addTile('Diameter', 'diameter_mm', 'mm');
              addTile('Weight', 'weight_kg', 'kg');
              const sections = lookupRegistryField('sections');
              const sizeChips = (() => {
                const raw = lookupRegistryField('available_sizes')?.raw;
                const v = (raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in (raw as Record<string, unknown>))
                  ? (raw as Record<string, unknown>).value : raw;
                const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;]/) : [];
                const label = (x: unknown): string => {
                  if (x && typeof x === 'object') {
                    const o = x as Record<string, unknown>;
                    const h = numericSet(o.height_mm);
                    const w = numericSet(o.width_mm);
                    if (h && w) return `${h.min} × ${w.min}`;
                    return String(o.model ?? o.label ?? o.name ?? o.size ?? '').trim();
                  }
                  const t = String(x).trim();
                  const m = /^(\d{2,4})\.(\d{2,4})$/.exec(t);
                  return m ? `${m[1]} × ${m[2]}` : t;
                };
                return Array.from(new Set(list.map(label).filter(Boolean)));
              })();
              if (modelTable || hasRange) sizeChips.length = 0;
              if (tiles.length === 0 && sizeChips.length === 0 && !sections && detectedSizes.length === 0) return null;
              return (
                <div className="dashboard-card">
                  <div className="mb-4">
                    <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                      <Ruler className="h-4 w-4" />
                      Dimensions
                    </h3>
                  </div>
                  {(tiles.length > 0 || sections) && (
                    <HubFigures
                      figures={[
                        ...tiles.map((t) => ({
                          label: t.label,
                          value: <>{t.text}<span className="ml-1 text-sm font-normal text-muted-foreground">{t.unit}</span></>,
                          note: t.count > 1 ? `${t.count} options` : undefined,
                        })),
                        ...(sections ? [{ label: 'Sections', value: sections.value }] : []),
                      ]}
                    />
                  )}
                  {detectedSizes.length > 0 && (
                    <div className={tiles.length > 0 || sections ? 'mt-5' : ''}>
                      <p className="text-xs font-medium text-muted-foreground">Marked On The Product</p>
                      <p className="mt-1 text-sm font-semibold leading-snug break-words">{detectedSizes.join(', ')}</p>
                    </div>
                  )}
                  {sizeChips.length > 0 && (
                    <div className={tiles.length > 0 || sections || detectedSizes.length > 0 ? 'mt-5' : ''}>
                      <p className="text-xs text-muted-foreground mb-2">{sizeChips.some(c => /cm/i.test(c)) ? 'Available Sizes' : 'Available sizes — height × width (mm)'}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {sizeChips.map(c => (
                          <Badge key={c} variant="outline" className="text-xs font-semibold tabular-nums px-2.5 py-0.5 bg-muted/40 border-border/50">
                            {c}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            const dimensionsCard = renderDimensionsCard();
            const appearanceCard = renderAppearanceCard();
            const commercialCard = renderMetadataCategory('Commercial Information', detectedCodes.length ? { ...commercial, 'Codes On Product': detectedCodes.join(', ') } : commercial, undefined, <ShoppingCart className="h-4 w-4" />);
            const variantsCard = (activeSectionKeys.has('commercial') || sectionUploadCat === 'tiles') && renderVariantsTable();
            const certificationsCard = renderCertificationsCard();

            const registryCards = cardSections
              .map(section => ({
                key: section.key,
                node: renderRegistrySection(section, extrasFor(section.key), true),
              }))
              .filter(c => c.node !== null);
            const isWideCard = (key: string) => (registrySizes.get(key) ?? 0) >= WIDE_SECTION_FIELDS;
            const registrySectionCards = registryCards.filter(c => !isWideCard(c.key)).map(c => c.node);
            const wideRegistryCards = registryCards.filter(c => isWideCard(c.key)).map(c => c.node);
            const cardKeys = new Set(cardSections.map(section => section.key));
            const stragglers = [...leftovers.entries()]
              .filter(([key]) => !cardKeys.has(key) && isCardSectionKey(key) && !foldedSectionKeys.has(key))
              .sort((x, y) => sectionRank(x[0]) - sectionRank(y[0]));
            const rowsOf = (fields: Array<{ label: string; value: string }>) =>
              Object.fromEntries(fields.map(f => [f.label, f.value]));

            return (
              <div className="space-y-6 mt-6">
                {hasRange && <ProductRangeCard key={product.id} range={range} hexByName={hexByName} photos={photos} colours={knownColours} />}
                {dimensionsCard}
                {modelTable && !hasItemTables && <ProductModelsCard table={modelTable} />}
                {appearanceCard}

                {registrySectionCards.length > 0 && (
                  <div className="columns-1 lg:columns-2 gap-6 [&>*]:mb-6 [&>*]:break-inside-avoid">
                    {registrySectionCards}
                  </div>
                )}
                {wideRegistryCards}

                {/* Commercial — curated (filters SKU/grout to THIS product, adds
                    grout suggestions). Auto-hides if empty. */}
                {commercialCard}

                {variantsCard}

                <ProductSkuTables load={tablesLoad} tables={range.others} hexByName={hexByName} />

                {certificationsCard}

                {stragglers.map(([key, fields]) => (
                  <React.Fragment key={key}>
                    {renderMetadataCategory(sectionLabel(key), rowsOf(fields), undefined, <Database className="h-4 w-4" />, true)}
                  </React.Fragment>
                ))}
              </div>
            );
          })()}
    </>
  );
};
