import { useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { productDetailService } from '@/services/productDetailService';
import { isCompleteShipAddress, type ShipAddress } from '@/modules/finance/components/ShipAddressFields';
import type { ServiceItem } from '@/modules/finance/services/servicesService';
import { financeService } from '@/modules/finance/services/financeService';
import { isFirstLineDiscount } from '@/modules/finance/lib/vatMath';
import { CRM_VAT_COLUMN, normalizeVat } from '@/services/crm/vatNormalize';
import { invoiceLinesFromDocument, rowsTotal } from '@/modules/finance/utils/documentRowsToInvoice';
import { parseDecimalOr } from '@/utils/decimal';
import { unitDef } from '@/lib/units';
import { projectIdentity, variantKey, availabilityKey, SIZE_KEYS, COLOR_KEYS } from '@/services/lineIdentityRules';
import { ordersService } from '@/modules/finance/services/ordersService';
import { productUomService } from '@/services/productUomService';
import type { Customer, LineItem } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { PRODUCT_SUGGEST_MIN, emptyLine } from '@/modules/finance/components/invoice-form/invoiceFormShared';
import { useInvoiceLoad } from '@/modules/finance/components/invoice-form/useInvoiceLoad';
import type { InvoiceState } from '@/modules/finance/components/invoice-form/useInvoiceState';

// Best-effort extraction of color/size/unit from heterogeneous product metadata.
//
// #374 Phase 7 — a SINGULAR value only. `meta.variants[0]` and `dimensions[0]` were "the first of
// several", which is a guess wearing the costume of a fact: it pre-answered which colour the
// customer is being invoiced for, and an invoice is a fiscal record. Where the product genuinely
// offers a choice the operator now makes it in the variant picker, which ranks stocked values
// first; where it offers one value, that value is a fact and still flows through.
function pickFromMeta(meta: any): { color?: string; size?: string } {
  if (!meta || typeof meta !== 'object') return {};
  const app = meta.appearance ?? {};
  const dims = Array.isArray(meta.dimensions) ? meta.dimensions : [];
  const soleVariant = Array.isArray(meta.variants) && meta.variants.length === 1 ? meta.variants[0] : {};
  const soleDim = dims.length === 1 ? dims[0] : null;
  const color = app.color ?? app.colour ?? meta.color ?? soleVariant.color ?? '';
  const size = app.size ?? meta.size ?? soleVariant.format ?? soleVariant.size ?? (soleDim?.label ?? soleDim?.value ?? '');
  return { color: typeof color === 'string' ? color : '', size: typeof size === 'string' ? size : '' };
}

/** Rows, products, addresses and the buyer: what the person changes. */
export function useInvoiceLines(h: InvoiceState & ReturnType<typeof useInvoiceLoad>) {
  const {
    workspaceId, open, editInvoiceId, toast, setTab, customer, setCustomer, setCustomerSearch,
    setCustomerOptions, customerAddr, issuer, currency, setCurrency, pricesIncludeVat,
    setPricesIncludeVat, services, gUnit, gVat, gIncType, gIncCat, lines, setLines, setProdSearch,
    setProdResults, setProdOpenRow, setHasShipping, fromAddr, setFromAddr, toAddr, setToAddr, stockByKey,
    setStockByKey, discountAsked, setDiscountForAll, setReadingPdf,
  } = h;
  const update = (idx: number, patch: Partial<LineItem>) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  // Free stock (on hand − reserved) per catalog line's product + chosen variant, from the same
  // SQL derivation the order form reads.
  const stockPairsSig = JSON.stringify(
    lines.filter((l) => l.product_id && l.item_type !== 'service')
      .map((l) => [l.product_id, variantKey(l.selected_attributes ?? {}) ?? null]),
  );
  useEffect(() => {
    const pairs = (JSON.parse(stockPairsSig) as Array<[string, string | null]>)
      .map(([productId, vk]) => ({ productId, variantKey: vk }));
    if (pairs.length === 0) { setStockByKey(new Map()); return; }
    let cancelled = false;
    void ordersService.availabilityFor(pairs).then((m) => { if (!cancelled) setStockByKey(m); });
    return () => { cancelled = true; };
  }, [stockPairsSig]);
  const stockLabel = (l: LineItem): { text: string; tone: string } | null => {
    if (!l.product_id || l.item_type === 'service') return null;
    const vk = variantKey(l.selected_attributes ?? {}) ?? null;
    const a = stockByKey.get(availabilityKey(l.product_id, vk));
    if (!a) return null;
    const free = vk ? a.exact : a.productTotal;
    const extra = vk && a.unassigned > 0 ? ` (+${a.unassigned} unassigned)` : '';
    const scope = vk ? 'this variant' : 'all variants';
    if (free <= 0 && !extra) return { text: `No free stock for ${scope}`, tone: 'text-primary' };
    return { text: `${free} free · ${scope}${extra}`, tone: free > 0 ? 'text-foreground' : 'text-primary' };
  };
  useEffect(() => { discountAsked.current = false; }, [open, editInvoiceId]);
  const offerDiscountToAll = (idx: number) => {
    if (discountAsked.current || !isFirstLineDiscount(lines, idx)) return;
    discountAsked.current = true;
    setDiscountForAll(lines[idx]);
  };
  const addLine = () => setLines((prev) => [...prev, emptyLine({ measurement_unit_code: gUnit, vat_category: gVat, income_classification_type: gIncType, income_classification_category: gIncCat })]);
  const removeLine = (idx: number) => setLines((prev) => prev.filter((_, i) => i !== idx));

  // Apply a global default to every existing row.
  const applyGlobal = (field: keyof LineItem, value: string) => setLines((prev) => prev.map((l) => ({ ...l, [field]: value })));
  const loadPdf = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) { toast({ title: 'That file is larger than 10 MB', variant: 'destructive' }); return; }
    setReadingPdf(true);
    try {
      const doc = await financeService.readDocumentRows(workspaceId, file);
      const ours = normalizeVat(issuer?.business_vat);
      const issuedByUs = !!ours && normalizeVat(doc.issuer_vat) === ours;
      const kept = lines.filter((l) => l.description.trim());
      const loaded = invoiceLinesFromDocument(doc, { pricesAreOurCost: !!doc.issuer_vat && !issuedByUs && (doc.currency ?? 'EUR') === 'EUR' });
      setLines([...kept, ...loaded.map((l) => emptyLine(l))]);
      setTab('items');

      const notes: string[] = [];
      if (kept.length === 0) setPricesIncludeVat(doc.prices_include_vat);
      else if (doc.prices_include_vat !== pricesIncludeVat) notes.push('Its prices treat VAT differently from the rows already here.');
      let formCurrency = currency;
      if (kept.length === 0 && doc.currency && ['EUR', 'USD', 'GBP'].includes(doc.currency)) { formCurrency = doc.currency; setCurrency(doc.currency); }
      if (doc.currency && doc.currency !== formCurrency) notes.push(`Its prices are in ${doc.currency}, not ${formCurrency}.`);

      const buyerVat = normalizeVat(doc.buyer_vat);
      if (!customer && buyerVat && buyerVat !== ours) {
        const [companies, contacts] = await Promise.all([
          supabase.from('crm_companies').select('id, name').eq('workspace_id', workspaceId).eq(CRM_VAT_COLUMN, buyerVat).limit(2),
          supabase.from('crm_contacts').select('id, name').eq('workspace_id', workspaceId).eq(CRM_VAT_COLUMN, buyerVat).limit(2),
        ]);
        const company = companies.data?.length === 1 ? companies.data[0] : null;
        const contact = !companies.data?.length && contacts.data?.length === 1 ? contacts.data[0] : null;
        if (company) setCustomer({ type: 'company', id: company.id, label: company.name ?? buyerVat, source: 'business' });
        else if (contact) setCustomer({ type: 'contact', id: contact.id, label: contact.name ?? buyerVat, source: 'person' });
        else notes.push(`It is addressed to ${doc.buyer_name ?? buyerVat}, who could not be matched in your CRM.`);
      }

      const otherVat = loaded.filter((l, i) => !l.vat_category && doc.rows[i].vat_rate != null).length;
      if (otherVat) notes.push(`${otherVat} ${otherVat === 1 ? 'row prints' : 'rows print'} 0% or a special VAT rate and got this invoice's default rate.`);
      const sum = rowsTotal(doc);
      if (sum != null && doc.total_net != null && !doc.prices_include_vat && Math.abs(sum - doc.total_net) > 0.05) {
        notes.push(`The rows add up to ${sum.toFixed(2)} but the document says ${doc.total_net.toFixed(2)}.`);
      }
      if (!issuedByUs) notes.push('Prices and discounts are the ones on the document. Set your own where they differ.');
      toast({ title: `${loaded.length} ${loaded.length === 1 ? 'row' : 'rows'} loaded. Check them before you issue`, description: notes.join(' ') || undefined });
    } catch (err) {
      toast({ title: 'Could not load the PDF', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally { setReadingPdf(false); }
  };

  /** Buyer-, variant- and volume-aware sell price for a catalog line; '' when none resolves. */
  const resolveCatalogPrice = async (
    productId: string, attrs: Record<string, string>, quantity: string, unitLabel: string | null,
  ): Promise<string> => {
    try {
      const qty = parseDecimalOr(quantity ?? '', 0);
      // Together or not at all — see the note on ordersService.resolveLinePricing.
      const breakArgs = unitLabel && qty > 0 ? { p_quantity: qty, p_unit: unitLabel } : {};
      const { data } = await supabase.rpc('get_product_price_for_workspace', {
        p_workspace_id: workspaceId,
        p_product_id: productId,
        p_company_id: customer?.type === 'company' ? customer.id : null,
        p_contact_id: customer?.type === 'contact' ? customer.id : null,
        p_audience: 'seller',
        p_variant_key: variantKey(attrs) ?? null,
        ...breakArgs,
      });
      const row = Array.isArray(data) ? data[0] : data;
      return row?.suggested_sell != null ? String(row.suggested_sell) : '';
    } catch { return ''; }
  };

  /** The variant's unit of sale (#580) as line fields; blank when the piece's unit is not stated. */
  const saleUnitFields = async (productId: string, attrs: Record<string, string>) => {
    const unit = (await productUomService.saleUnit(productId, variantKey(attrs) ?? null, workspaceId).catch(() => null))?.unit ?? null;
    return { unit: unit ?? '', measurement_unit_code: unit ? (unitDef(unit)?.mydataCode?.toString() ?? '') : '' };
  };

  /** A new variant is a different item: re-price it unless the operator has typed their own price. */
  const changeVariant = async (idx: number, next: { selected_attributes: Record<string, string>; selected_color: string | null; selected_size: string | null }) => {
    const line = lines[idx];
    update(idx, {
      selected_attributes: next.selected_attributes,
      color: next.selected_color ?? '',
      size: next.selected_size ?? '',
    });
    if (!line?.product_id) return;
    const unitFields = await saleUnitFields(line.product_id, next.selected_attributes);
    update(idx, unitFields);
    const untouched = !line.unit_price.trim() || line.unit_price === '0' || line.unit_price === line.auto_price;
    if (!untouched) return;
    const price = await resolveCatalogPrice(line.product_id, next.selected_attributes, line.quantity, unitFields.unit || null);
    update(idx, { unit_price: price, auto_price: price });
  };

  const pickProduct = async (idx: number, p: any) => {
    const meta = pickFromMeta(p.metadata);
    // #374 — seed the registry-keyed map, then PROJECT color/size out of it, the same contract
    // AddProductsSheet and LineIdentityPicker follow.
    const attrs: Record<string, string> = {};
    if (meta.color) attrs[COLOR_KEYS[0]] = meta.color;
    if (meta.size) attrs[SIZE_KEYS[0]] = meta.size;
    const projected = projectIdentity(attrs);
    const unitFields = await saleUnitFields(p.id, attrs);
    const price = await resolveCatalogPrice(p.id, attrs, lines[idx]?.quantity ?? '', unitFields.unit || null);
    // Cost is internal and optional; an unknown or foreign-currency cost stays blank rather than
    // landing as a wrong margin.
    const pc = (await productDetailService.costs([p.id])).get(p.id);
    const cost = pc?.cost != null && (!pc.cost_currency || pc.cost_currency === currency) ? String(pc.cost) : '';
    update(idx, {
      product_id: p.id,
      item_type: (p as { item_type?: string | null }).item_type ?? 'good',
      description: p.name ?? '',
      sku: p.sku ?? '',
      ...unitFields,
      selected_attributes: attrs,
      product_income: {
        type: p.mydata_income_classification_type ?? null,
        category: p.mydata_income_classification_category ?? null,
        typeRetail: p.mydata_income_classification_type_retail ?? null,
        categoryRetail: p.mydata_income_classification_category_retail ?? null,
      },
      color: projected.selected_color ?? '',
      size: projected.selected_size ?? '',
      ...(price ? { unit_price: price, auto_price: price } : {}),
      ...(cost && !lines[idx]?.unit_cost.trim() ? { unit_cost: cost } : {}),
    });
    setProdOpenRow(null); setProdSearch(''); setProdResults([]);
  };

  const pickService = (idx: number, s: ServiceItem) => {
    update(idx, {
      product_id: s.id,
      item_type: 'service',
      description: s.name,
      unit_price: s.list_price != null ? String(s.list_price) : '0',
      vat_category: s.vat_category != null ? String(s.vat_category) : '',
      income_classification_type: s.income_classification_type ?? gIncType,
      income_classification_category: s.income_classification_category ?? gIncCat,
      expanded: true,
    });
    setProdOpenRow(null); setProdSearch(''); setProdResults([]);
  };
  const matchedServices = (term: string) => term.length < PRODUCT_SUGGEST_MIN ? [] : services.filter((s) => s.name.toLowerCase().includes(term.toLowerCase())).slice(0, 6);

  // Shipping prefills
  const addrOf = (a: any): ShipAddress => ({
    street: a?.business_address ?? a?.street ?? a?.address ?? '', number: a?.business_street_number ?? a?.street_number ?? '',
    postal: a?.business_postal_code ?? a?.postal_code ?? '', city: a?.business_city ?? a?.city ?? '',
  });
  const useHqAddress = () => setFromAddr(addrOf(issuer));
  const useCustomerDelivery = () => setToAddr(addrOf(customerAddr));
  const toggleShipping = (on: boolean) => {
    setHasShipping(on);
    if (!on) return;
    if (!isCompleteShipAddress(fromAddr) && issuer) setFromAddr(addrOf(issuer));
    if (!isCompleteShipAddress(toAddr) && customerAddr) setToAddr(addrOf(customerAddr));
  };

  // Adopt whatever the shared dialog created (or matched). The ' (company)' suffix is load-bearing
  // — the preview strips exactly that to print the buyer's name (see the `customer` memo below).
  const adoptCreatedClient = (company: { id: string; name: string }) => {
    setCustomer({ type: 'company', id: company.id, label: `${company.name} (company)` });
    setCustomerSearch(''); setCustomerOptions([]);
  };

  // Pick a billing party from the search results. Business rollup: if the chosen
  // party is a PERSON attached to a company, the invoice is issued to the
  // BUSINESS (its details load), even though the operator searched by person.
  const pickCustomer = async (o: Customer) => {
    setCustomerSearch(''); setCustomerOptions([]);
    if (o.type === 'contact') {
      try {
        const companyId = await financeService.resolvePrimaryCompanyId(o.id);
        if (companyId) {
          const { data: comp } = await supabase.from('crm_companies').select('id, name').eq('id', companyId).maybeSingle();
          if (comp) {
            setCustomer({ type: 'company', id: comp.id, label: comp.name as string, source: 'business' });
            toast({
              title: 'Billed to the business',
              description: `${o.label} is linked to ${comp.name} — the invoice is issued to the business, not the person.`,
            });
            return;
          }
        }
      } catch { /* fall back to billing the person directly */ }
    }
    setCustomer(o);
  };

  return {
    update, stockLabel, offerDiscountToAll, addLine, removeLine, applyGlobal, loadPdf, changeVariant,
    pickProduct, pickService, matchedServices, useHqAddress, useCustomerDelivery, toggleShipping,
    adoptCreatedClient, pickCustomer,
  };
}
