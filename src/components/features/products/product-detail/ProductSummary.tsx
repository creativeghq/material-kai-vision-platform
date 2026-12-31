import React from 'react';
import { Button } from '@/components/core/ui/button';
import { Info, Video } from 'lucide-react';
import { pickPackagingValue, packagingByFormat } from '@/components/features/products/productDisplayUnits';
import { PackagingByFormatTable } from '@/components/features/products/PackagingByFormatTable';
import { displayValue } from '@/components/features/products/productSpecDisplay';
import { categoryDisplayName, resolveProductCategory } from '@/lib/categoryFieldRegistry';
import { extractValue, safeString } from '@/components/features/products/product-detail/productDetailShared';
import type { ProductDetail } from '@/components/features/products/product-detail/buildProductDetail';

/** Description and key facts beside the photos. */
export const ProductSummary: React.FC<{ h: ProductDetail }> = ({ h }) => {
  const {
    onClose, onGenerateVideo, product, isAdmin, fieldRegistry, currentImage, allData, designData,
    appearanceData, materialPropsData, formatList, normalizeMatch, productNameNorm, factory, origin,
    collection, size, thickness, finish, material, renderRegistrySection, extrasFor, generalSpecRows,
  } = h;
  return (
    <div className="lg:col-span-2 space-y-4">
      {/* The product's own description only; raw catalogue chunks are never shown as one. */}
      {(() => {
        const longDesc = safeString((product as unknown as Record<string, unknown>).long_description);
        const ownDesc = longDesc || safeString(product.description);
        // What the photos show leads, then the catalogue's own words, under one heading.
        const visualDesc = safeString(extractValue(appearanceData?.vision_description));
        const fullDesc = [visualDesc, ownDesc].filter(Boolean).join(' ');
        if (!fullDesc) return null;
        return (
          <div className="dashboard-card">
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                <Info className="h-4 w-4" />
                Product Description
              </h3>
            </div>
            <p className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap">
              {fullDesc}
            </p>
          </div>
        );
      })()}
      {/* Key Specifications Card — category-adaptive.
          Universal rows (Factory, Origin, Collection, Material) always show.
          Category-specific rows are driven by the registry config.
          Packaging subsection only shows for categories that have it. */}
      {(() => {
        const uploadCat = resolveProductCategory(product.metadata, product.type, product.category);

        // ── Universal rows (always shown) ──────────────────────────
        const universalRows: Array<{ label: string; value: string }> = [];
        if (factory !== '—') universalRows.push({ label: 'Brand', value: factory });

        const group = extractValue(allData?.factory_group_name);
        if (group && group !== factory) universalRows.push({ label: 'Brand Group', value: String(group) });
        if (origin) universalRows.push({ label: 'Country of Origin', value: origin });
        if (collection && normalizeMatch(collection) !== productNameNorm) universalRows.push({ label: 'Collection', value: collection });
        universalRows.push({ label: 'Material', value: material });

        // ── Category-specific rows ─────────────────────────────────
        // Each category defines which specs matter most in the sidebar.
        const categorySpecRows: Array<{ label: string; value: string }> = [];

        // Helper to try extracting a value from multiple possible paths
        const tryExtract = (...paths: unknown[]): string | undefined => {
          for (const p of paths) {
            const v = extractValue(p);
            if (v && v !== 'N/A' && v !== '—') return v;
          }
          return undefined;
        };

        if (uploadCat === 'tiles') {
          const bodyType = tryExtract(materialPropsData?.body_type, allData?.body_type);
          if (bodyType) categorySpecRows.push({ label: 'Body Type', value: bodyType });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const subtype = tryExtract(materialPropsData?.material_subtype, allData?.material_subtype);
          if (subtype) categorySpecRows.push({ label: 'Subtype', value: subtype });
          if (size !== 'N/A' && formatList.length === 0) categorySpecRows.push({ label: 'Size', value: size });
          if (thickness) categorySpecRows.push({ label: 'Thickness', value: thickness });
          const edgeType = tryExtract(allData?.edge_type, materialPropsData?.rectified);
          if (edgeType) categorySpecRows.push({ label: 'Edge Type', value: edgeType });
        } else if (uploadCat === 'wood') {
          const species = tryExtract(allData?.wood_species, allData?.species);
          if (species) categorySpecRows.push({ label: 'Species', value: species });
          const construction = tryExtract(allData?.wood_type, allData?.construction);
          if (construction) categorySpecRows.push({ label: 'Construction', value: construction });
          const wearLayer = tryExtract(allData?.wear_layer_mm);
          if (wearLayer) categorySpecRows.push({ label: 'Wear Layer', value: `${wearLayer} mm` });
          if (thickness) categorySpecRows.push({ label: 'Total Thickness', value: thickness });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const clickSystem = tryExtract(allData?.click_system);
          if (clickSystem) categorySpecRows.push({ label: 'Click System', value: clickSystem });
          if (size !== 'N/A') categorySpecRows.push({ label: 'Plank Size', value: size });
        } else if (uploadCat === 'lighting') {
          const wattage = tryExtract(allData?.wattage_w, allData?.wattage);
          if (wattage) categorySpecRows.push({ label: 'Wattage', value: `${wattage}W` });
          const lumens = tryExtract(allData?.lumens_lm, allData?.lumens);
          if (lumens) categorySpecRows.push({ label: 'Lumens', value: `${lumens} lm` });
          const colorTemp = tryExtract(allData?.color_temperature_k, allData?.color_temperature);
          if (colorTemp) categorySpecRows.push({ label: 'Color Temp', value: `${colorTemp}K` });
          const cri = tryExtract(allData?.cri_ra, allData?.cri);
          if (cri) categorySpecRows.push({ label: 'CRI', value: `Ra ${cri}` });
          const dimmable = tryExtract(allData?.dimmable);
          if (dimmable) categorySpecRows.push({ label: 'Dimmable', value: dimmable });
          const lampType = tryExtract(allData?.lamp_type);
          if (lampType) categorySpecRows.push({ label: 'Lamp / Socket', value: lampType });
          const ipRating = tryExtract(allData?.ip_rating);
          if (ipRating) categorySpecRows.push({ label: 'IP Rating', value: ipRating });
          categorySpecRows.push({ label: 'Finish', value: finish });
        } else if (uploadCat === 'heating') {
          const heatOutput = tryExtract(allData?.heat_output_w);
          if (heatOutput) categorySpecRows.push({ label: 'Heat Output', value: `${heatOutput}W` });
          const panelType = tryExtract(allData?.panel_type);
          if (panelType) categorySpecRows.push({ label: 'Panel Type', value: panelType });
          const energyClass = tryExtract(allData?.energy_class);
          if (energyClass) categorySpecRows.push({ label: 'Energy Class', value: energyClass });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const thermostat = tryExtract(allData?.thermostat_type);
          if (thermostat) categorySpecRows.push({ label: 'Thermostat', value: thermostat });
        } else if (uploadCat === 'sanitary') {
          const productType = tryExtract(allData?.product_type);
          if (productType) categorySpecRows.push({ label: 'Product Type', value: productType });
          const bodyMat = tryExtract(allData?.material);
          if (bodyMat) categorySpecRows.push({ label: 'Material', value: bodyMat });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const flowRate = tryExtract(allData?.flow_rate_l_min);
          if (flowRate) categorySpecRows.push({ label: 'Flow Rate', value: `${flowRate} L/min` });
          const flushVol = tryExtract(allData?.flush_volume_l);
          if (flushVol) categorySpecRows.push({ label: 'Flush Volume', value: `${flushVol}L` });
          const mounting = tryExtract(allData?.mounting_type);
          if (mounting) categorySpecRows.push({ label: 'Mounting', value: mounting });
        } else if (uploadCat === 'kitchen') {
          const productType = tryExtract(allData?.product_type);
          if (productType) categorySpecRows.push({ label: 'Product Type', value: productType });
          const bodyMat = tryExtract(allData?.material);
          if (bodyMat) categorySpecRows.push({ label: 'Body Material', value: bodyMat });
          const doorMat = tryExtract(allData?.door_material);
          if (doorMat) categorySpecRows.push({ label: 'Door Material', value: doorMat });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const worktopThk = tryExtract(allData?.worktop_thickness_mm);
          if (worktopThk) categorySpecRows.push({ label: 'Worktop Thickness', value: `${worktopThk} mm` });
        } else if (uploadCat === 'furniture') {
          const frameMat = tryExtract(allData?.frame_material);
          if (frameMat) categorySpecRows.push({ label: 'Frame', value: frameMat });
          const upholstery = tryExtract(allData?.upholstery);
          if (upholstery) categorySpecRows.push({ label: 'Upholstery', value: upholstery });
          const topMat = tryExtract(allData?.top_material);
          if (topMat) categorySpecRows.push({ label: 'Top Surface', value: topMat });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const seatH = tryExtract(allData?.seat_height_mm);
          if (seatH) categorySpecRows.push({ label: 'Seat Height', value: `${seatH} mm` });
          const weightCap = tryExtract(allData?.weight_capacity_kg);
          if (weightCap) categorySpecRows.push({ label: 'Weight Capacity', value: `${weightCap} kg` });
        } else if (uploadCat === 'paint_wall_decor') {
          const productType = tryExtract(allData?.product_type);
          if (productType) categorySpecRows.push({ label: 'Product Type', value: productType });
          const baseType = tryExtract(allData?.base_type);
          if (baseType) categorySpecRows.push({ label: 'Base Type', value: baseType });
          const sheen = tryExtract(allData?.finish);
          if (sheen) categorySpecRows.push({ label: 'Finish / Sheen', value: sheen });
          const coverage = tryExtract(allData?.coverage_per_litre_m2);
          if (coverage) categorySpecRows.push({ label: 'Coverage', value: `${coverage} m²/L` });
          const voc = tryExtract(allData?.voc_level_g_l, allData?.voc_class);
          if (voc) categorySpecRows.push({ label: 'VOC', value: voc });
          const coats = tryExtract(allData?.coats_recommended);
          if (coats) categorySpecRows.push({ label: 'Coats', value: coats });
        } else if (uploadCat === 'decor') {
          const primaryMat = tryExtract(allData?.material);
          if (primaryMat) categorySpecRows.push({ label: 'Material', value: primaryMat });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const style = tryExtract(allData?.style, designData?.design_style);
          if (style) categorySpecRows.push({ label: 'Style', value: style });
          const handmade = tryExtract(allData?.handmade);
          if (handmade) categorySpecRows.push({ label: 'Handmade', value: handmade });
        } else if (uploadCat === 'general_materials') {
          const bodyType = tryExtract(materialPropsData?.body_type, allData?.body_type);
          if (bodyType) categorySpecRows.push({ label: 'Body Type', value: bodyType });
          categorySpecRows.push({ label: 'Finish', value: finish });
          const subtype = tryExtract(materialPropsData?.material_subtype, allData?.material_subtype);
          if (subtype) categorySpecRows.push({ label: 'Subtype', value: subtype });
          if (size !== 'N/A' && formatList.length === 0) categorySpecRows.push({ label: 'Size', value: size });
          if (thickness) categorySpecRows.push({ label: 'Thickness', value: thickness });
        } else {
          // No curated branch. The registry's identity fields ARE "what tells these
          // products apart", so a category added in admin gets real headline specs
          // rather than the tile-shaped rows this used to fall through to.
          const bag = allData as Record<string, unknown>;
          for (const f of fieldRegistry.identityFields(uploadCat)) {
            if (categorySpecRows.length >= 8) break;
            const nested = bag?.[f.section] as Record<string, unknown> | undefined;
            const v = tryExtract(bag?.[f.key], nested?.[f.key]);
            if (v) categorySpecRows.push({ label: f.label, value: v });
          }
        }

        // Designer — universal but only if present
        const designer = Array.isArray(designData?.designers) && designData.designers.length > 0
          ? designData.designers.join(', ') : tryExtract(allData?.designer);
        if (designer) categorySpecRows.push({ label: 'Designer', value: designer });

        // ── Packaging subsection (only for categories that use it) ─
        // "Which categories have packaging" is a registry fact — the set of categories
        // any `section = 'packaging'` field applies to — not a list to keep by hand.
        // The hand-kept one said tiles/wood/general_materials; the registry says tiles
        // and wood, and general_materials has no packaging field at all.
        const pkg = (allData?.packaging || {}) as Record<string, unknown>;
        // Ingest writes packaging flat OR nested; both resolve, so a flat key is never
        // marked consumed and then rendered nowhere.
        const pickPkg = (k: string): string | null =>
          pickPackagingValue(pkg, allData as Record<string, unknown>, k);

        let packagingRows: Array<{ label: string; value: string }> = [];
        if (fieldRegistry.hasSection(uploadCat, 'packaging')) {
          const pieces = pickPkg('pieces_per_box');
          const patternsCount = pickPkg('patterns_count');
          const boxes = pickPkg('boxes_per_pallet');
          const coverageM2 = pickPkg('m2_per_box');
          const weightKg = pickPkg('weight_per_box_kg');
          const palletKg = pickPkg('weight_per_pallet_kg');
          const palletM2 = pickPkg('m2_per_pallet');
          const palletDims = pickPkg('pallet_dimensions_cm');

          packagingRows = [
            pieces && { label: uploadCat === 'wood' ? 'Planks / Pack' : 'Pieces / Box', value: pieces },
            patternsCount && { label: 'Patterns', value: patternsCount },
            coverageM2 && { label: 'Coverage / Box', value: `${coverageM2} m²` },
            weightKg && { label: 'Weight / Box', value: `${weightKg} kg` },
            boxes && { label: 'Boxes / Pallet', value: boxes },
            palletM2 && { label: 'Coverage / Pallet', value: `${palletM2} m²` },
            palletKg && { label: 'Pallet Weight', value: `${palletKg} kg` },
            palletDims && { label: 'Pallet Dimensions', value: `${palletDims} cm` },
          ].filter(Boolean) as Array<{ label: string; value: string }>;
        }

        // Reference fields captured at intake. Shown here so they are not write-only.
        const shownLabels = new Set([...universalRows, ...categorySpecRows].map(r => r.label));
        for (const r of generalSpecRows) {
          if (!shownLabels.has(r.label)) categorySpecRows.push({ label: r.label, value: typeof r.value === 'string' ? r.value : String(r.value) });
        }
        const productUrl = (product as any)?.product_url as string | null | undefined;
        if (productUrl) categorySpecRows.push({ label: 'Link', value: String(productUrl) });
        const productNotes = (product as any)?.notes as string | null | undefined;
        if (productNotes && isAdmin) categorySpecRows.push({ label: 'Notes', value: String(productNotes) });

        // ── Render ─────────────────────────────────────────────────
        return (
          <div className="dashboard-card">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                <Info className="h-4 w-4" />
                Key Specifications
              </h3>
            </div>
            <div className="space-y-0">
              {universalRows.map((r, _i) => (
                <div key={r.label} className="flex justify-between items-center py-2 border-b border-border/30">
                  <span className="text-xs text-muted-foreground">{r.label}</span>
                  <span className="text-xs font-semibold">{displayValue(r.value)}</span>
                </div>
              ))}
              {categorySpecRows.length > 0 && (
                <>
                  <div className="pt-2 pb-1">
                    <p className="text-xs  text-muted-foreground/70 font-semibold">
                      {categoryDisplayName(uploadCat)} Specs
                    </p>
                  </div>
                  {categorySpecRows.map((r, i) => {
                    // Multi-value size rows render as a list
                    if (r.label === 'Size' || r.label === 'Plank Size') {
                      const parts = r.value.split(', ');
                      if (parts.length > 1) {
                        return (
                          <div key={r.label} className={`py-2 ${i < categorySpecRows.length - 1 ? 'border-b border-border/30' : ''}`}>
                            <span className="text-xs text-muted-foreground">{r.label}</span>
                            <ul className="mt-1 space-y-0.5">
                              {parts.map((s, j) => (
                                <li key={j} className="text-xs font-semibold flex items-center gap-1.5">
                                  <span className="w-1 h-1 rounded-full bg-muted-foreground/40 flex-shrink-0" />
                                  {s.trim()}
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      }
                    }
                    return (
                      <div key={r.label} className={`flex justify-between items-center py-2 ${i < categorySpecRows.length - 1 ? 'border-b border-border/30' : ''}`}>
                        <span className="text-xs text-muted-foreground">{r.label}</span>
                        <span className="text-xs font-semibold">{displayValue(r.value)}</span>
                      </div>
                    );
                  })}
                </>
              )}
              {packagingByFormat(pkg).length > 0 && fieldRegistry.hasSection(uploadCat, 'packaging') ? (
                <>
                  <div className="pt-2 pb-1">
                    <p className="text-xs  text-muted-foreground/70 font-semibold">Packaging</p>
                  </div>
                  <PackagingByFormatTable packaging={pkg} />
                </>
              ) : packagingRows.length > 0 && (
                <>
                  <div className="pt-2 pb-1">
                    <p className="text-xs  text-muted-foreground/70 font-semibold">Packaging</p>
                  </div>
                  {packagingRows.map((r, i) => (
                    <div
                      key={r.label}
                      className={`flex justify-between items-center py-2 ${i < packagingRows.length - 1 ? 'border-b border-border/30' : ''}`}
                    >
                      <span className="text-xs text-muted-foreground">{r.label}</span>
                      <span className="text-xs font-semibold">{displayValue(r.value)}</span>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        );
      })()}

      {(() => {
        const sections = fieldRegistry.sections(resolveProductCategory(product.metadata, product.type, product.category));
        const application = sections.find(sec => sec.key === 'application');
        const material = sections.find(sec => sec.key === 'material_properties');
        return (
          <>
            {application && renderRegistrySection(application, extrasFor('application'))}
            {material && renderRegistrySection(material, extrasFor('material_properties'))}
          </>
        );
      })()}

      {/* Pricing & Availability intentionally removed —
          quote-based platform, retail/wholesale/stock aren't tracked.
          Quick quote/moodboard actions live in the DialogHeader. */}

      {/* Video — still handler-gated: it SPENDS CREDITS and its output has nowhere to land
          outside the agent chat yet. Exempted by name in gatedPropParity.test.ts. */}
      {onGenerateVideo && currentImage?.url && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex items-center gap-1.5 text-xs"
            onClick={() => { onGenerateVideo(currentImage.url); onClose(); }}
          >
            <Video className="h-3.5 w-3.5" />
            Generate Video
          </Button>
        </div>
      )}

    </div>
  );
};
