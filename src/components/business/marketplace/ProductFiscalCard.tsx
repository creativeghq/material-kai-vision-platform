/** The one editor for a product's fiscal, catalog and customs identity. */
import React, { useEffect, useState } from 'react';
import { Loader2, Save, Receipt, Ship, Tag, Sparkles, Check, X, AlertTriangle, Info, ShieldCheck, ShieldAlert } from 'lucide-react';
import { Label } from '@/components/core/ui/label';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { invoicingSetupService, type RefRow } from '@/services/invoicingSetupService';
import { VAT_CATEGORIES } from '@/modules/finance/services/financeService';
import { warehouseService, type ProductFiscalFields } from '@/services/warehouseService';
import { taricService, formatTaricCode } from '@/services/taricService';
import { productDetailService } from '@/services/productDetailService';
import { productPricingService, type FiscalSuggestion } from '@/services/productPricingService';
import { TaricCombobox } from '@/components/core/TaricCombobox';
import { OriginCountryCombobox } from '@/components/core/OriginCountryCombobox';
import { RegulatoryRoleNotice } from '@/components/business/marketplace/RegulatoryRoleNotice';
import { DopcPanel } from '@/components/business/marketplace/DopcPanel';
import { OfferDisclosureCard } from '@/components/business/marketplace/OfferDisclosureCard';
import { PackagingComponentsPanel } from '@/modules/marketplace/components/PackagingComponentsPanel';
import { ageingService } from '@/modules/stock/services/ageingService';
import { UNITS } from '@/lib/units';

const NONE = '__none';

/** Columns this card owns. Customs columns are handled separately — see `saveCustoms`. */
const SELECT_COLUMNS = [
  'barcode', 'cpv_code', 'item_type', 'category_id', 'measurement_unit_code',
  'mydata_vat_category',
  'mydata_income_classification_type', 'mydata_income_classification_category',
  'mydata_income_classification_type_retail', 'mydata_income_classification_category_retail',
  'prices_include_vat', 'warranty', 'product_url', 'notes',
  'taric_code', 'country_of_origin', 'is_own_brand', 'dopc_product_type_code', 'workspace_id',
  'wood_species_common', 'wood_species_scientific', 'first_placed_on_eu_market_at',
  'discontinued_by_supplier_on',
  'taric_code_suggested', 'taric_confidence', 'taric_status', 'taric_source', 'taric_reasoning',
].join(', ');

interface State {
  barcode: string;
  cpv: string;
  itemType: string;
  categoryId: string;
  unitCode: string;
  vat: string;
  incType: string;
  incCat: string;
  incTypeRetail: string;
  incCatRetail: string;
  pricesIncludeVat: boolean;
  markup: string;
  warranty: string;
  productUrl: string;
  notes: string;
  taric: string;
  origin: string;
  ownBrand: boolean;
  dopcTypeCode: string;
  speciesCommon: string;
  speciesScientific: string;
  firstPlacedOn: string;
  discontinuedOn: string;
}

const EMPTY: State = {
  barcode: '', cpv: '', itemType: 'good', categoryId: '', unitCode: '',
  vat: '', incType: '', incCat: '', incTypeRetail: '', incCatRetail: '',
  pricesIncludeVat: false, markup: '', warranty: '', productUrl: '', notes: '',
  taric: '', origin: '', ownBrand: false, dopcTypeCode: '',
  speciesCommon: '', speciesScientific: '', firstPlacedOn: '', discontinuedOn: '',
};

/** Form field ← suggested column. TARIC is absent: a customs code is only ever accepted by hand. */
const PREFILL: Array<[keyof State, string]> = [
  ['unitCode', 'measurement_unit_code'],
  ['vat', 'mydata_vat_category'],
  ['incCat', 'mydata_income_classification_category'],
  ['incType', 'mydata_income_classification_type'],
  ['incCatRetail', 'mydata_income_classification_category_retail'],
  ['incTypeRetail', 'mydata_income_classification_type_retail'],
  ['origin', 'country_of_origin'],
];

export const ProductFiscalCard: React.FC<{ productId: string }> = ({ productId }) => {
  const { toast } = useToast();
  const [form, setForm] = useState<State>(EMPTY);
  const [incTypes, setIncTypes] = useState<RefRow[]>([]);
  const [incCats, setIncCats] = useState<RefRow[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // markup_percent is a cost fact read through get_product_costs; unknown = never written back.
  const [markupKnown, setMarkupKnown] = useState(false);
  const [loadedTaric, setLoadedTaric] = useState('');
  const [saving, setSaving] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [suggestion, setSuggestion] = useState<{
    code: string; confidence: number | null; reasoning: string | null; status: string;
  } | null>(null);
  /**
   * Where an ALREADY-APPLIED code came from. Previously only a pending suggestion carried its
   * reasoning, so a code applied automatically by a confirmed rule appeared as a bare number
   * with nothing saying why — the one case where "why is this code this code" is least likely
   * to have been read by a human, and most likely to be asked at a border.
   */
  const [provenance, setProvenance] = useState<{ source: string; reasoning: string | null } | null>(null);
  // The regulatory role is derived from what is STORED, so the notice re-reads after a save
  // rather than guessing from the form.
  const [savedAt, setSavedAt] = useState(0);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  /** Values offered for fields nobody has filled in, with where each came from. */
  const [hints, setHints] = useState<Record<string, FiscalSuggestion>>({});

  const set = (patch: Partial<State>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [{ data: p, error: readError }, types, cats, matCats, costs, offered] = await Promise.all([
        supabase.from('products').select(SELECT_COLUMNS).eq('id', productId).maybeSingle(),
        invoicingSetupService.listReference('income_classification_type').catch(() => [] as RefRow[]),
        invoicingSetupService.listReference('income_classification_category').catch(() => [] as RefRow[]),
        supabase.from('material_categories').select('id, name').order('name').limit(200)
          .then((r) => (r.data ?? []) as { id: string; name: string }[], () => []),
        productDetailService.costs([productId]),
        productPricingService.fiscalSuggestions(productId).catch(() => ({} as Record<string, FiscalSuggestion>)),
      ]);
      if (cancelled) return;
      setLoadError(readError ? readError.message : !p ? 'Product not found' : null);
      const row = p as any;
      const cost = costs.get(productId);
      setMarkupKnown(!!cost);
      setLoadedTaric((row?.taric_code ?? '').replace(/[^0-9]/g, ''));
      setHints(offered);
      const stored: State = {
        barcode: row?.barcode ?? '',
        cpv: row?.cpv_code ?? '',
        itemType: row?.item_type ?? 'good',
        categoryId: row?.category_id ?? '',
        unitCode: row?.measurement_unit_code != null ? String(row.measurement_unit_code) : '',
        vat: row?.mydata_vat_category != null ? String(row.mydata_vat_category) : '',
        incType: row?.mydata_income_classification_type ?? '',
        incCat: row?.mydata_income_classification_category ?? '',
        incTypeRetail: row?.mydata_income_classification_type_retail ?? '',
        incCatRetail: row?.mydata_income_classification_category_retail ?? '',
        pricesIncludeVat: row?.prices_include_vat ?? false,
        markup: cost?.markup_percent != null ? String(cost.markup_percent) : '',
        warranty: row?.warranty ?? '',
        productUrl: row?.product_url ?? '',
        notes: row?.notes ?? '',
        taric: (row?.taric_code ?? '').replace(/[^0-9]/g, ''),
        origin: row?.country_of_origin ?? '',
        ownBrand: row?.is_own_brand ?? false,
        dopcTypeCode: row?.dopc_product_type_code ?? '',
        speciesCommon: row?.wood_species_common ?? '',
        speciesScientific: row?.wood_species_scientific ?? '',
        firstPlacedOn: row?.first_placed_on_eu_market_at ?? '',
        discontinuedOn: row?.discontinued_by_supplier_on ?? '',
      };
      const prefill = Object.fromEntries(
        PREFILL.filter(([k, col]) => !stored[k] && offered[col]).map(([k, col]) => [k, offered[col].value]),
      ) as Partial<State>;
      setForm({ ...stored, ...prefill });
      setWorkspaceId(row?.workspace_id ?? null);
      setProvenance(
        row?.taric_code && row?.taric_source
          ? { source: row.taric_source as string, reasoning: (row.taric_reasoning as string) ?? null }
          : null,
      );
      setSuggestion(
        row?.taric_code_suggested
          ? {
              code: row.taric_code_suggested,
              confidence: row.taric_confidence,
              reasoning: row.taric_reasoning,
              status: row.taric_status,
            }
          : null,
      );
      setIncTypes(types); setIncCats(cats); setCategories(matCats);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [productId]);

  const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));

  const save = async () => {
    if (loadError) {
      toast({ title: 'Not saved', description: `The product could not be read (${loadError}); saving would overwrite it with blanks.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const fiscal: ProductFiscalFields = {
        barcode: form.barcode.trim() || null,
        cpv_code: form.cpv.trim() || null,
        item_type: form.itemType,
        category_id: form.categoryId || null,
        measurement_unit_code: num(form.unitCode),
        mydata_vat_category: num(form.vat),
        mydata_income_classification_type: form.incType || null,
        mydata_income_classification_category: form.incCat || null,
        mydata_income_classification_type_retail: form.incTypeRetail || null,
        mydata_income_classification_category_retail: form.incCatRetail || null,
        prices_include_vat: form.pricesIncludeVat,
        markup_percent: markupKnown ? num(form.markup) : undefined,
        warranty: form.warranty.trim() || null,
        product_url: form.productUrl.trim() || null,
        notes: form.notes.trim() || null,
      };
      const taricChanged = form.taric !== loadedTaric;
      await warehouseService.updateProductFiscal(productId, fiscal);
      // Origin and the classification audit trail are not part of FISCAL_KEYS — they belong to
      // customs, and a code chosen by hand here is a confirmed one whatever the classifier said.
      const { error } = await supabase.from('products').update({
        country_of_origin: form.origin || null,
        is_own_brand: form.ownBrand,
        dopc_product_type_code: form.dopcTypeCode.trim() || null,
        wood_species_common: form.speciesCommon.trim() || null,
        wood_species_scientific: form.speciesScientific.trim() || null,
        first_placed_on_eu_market_at: form.firstPlacedOn || null,
        ...(taricChanged
          ? {
              taric_code: form.taric || null,
              taric_status: form.taric ? 'confirmed' : 'pending',
              taric_source: form.taric ? 'manual' : null,
              taric_code_suggested: null,
              taric_confidence: null,
              taric_reasoning: null,
            }
          : {}),
      }).eq('id', productId);
      if (error) throw error;
      setLoadedTaric(form.taric);
      // #438 -- the factory dropping a range is the EARLIEST signal that stock is becoming a
      // write-down. Everything else only tells you once it has already sat.
      await ageingService.markDiscontinued(productId, form.discontinuedOn || null);
      if (taricChanged) { setSuggestion(null); setProvenance(form.taric ? { source: 'manual', reasoning: null } : null); }
      setSavedAt((n) => n + 1);
      setHints((h) => (h.taric_code && !form.taric ? { taric_code: h.taric_code } : {}));
      toast({ title: 'Product data saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const suggest = async () => {
    setClassifying(true);
    try {
      const res = await taricService.classify([productId], { force: true });
      const first = res?.results?.[0];
      if (first?.code && first.status === 'confirmed') {
        // The supplier had already declared a valid code — applied directly, nothing to confirm.
        set({ taric: first.code });
        setLoadedTaric(first.code);
        setSuggestion(null);
        toast({ title: 'TARIC code taken from the supplier data', description: formatTaricCode(first.code) });
      } else if (first?.code) {
        setSuggestion({
          code: first.code, confidence: first.confidence ?? null,
          reasoning: first.reasoning ?? null, status: 'suggested',
        });
        toast({ title: 'Suggestion ready — review before accepting' });
      } else {
        toast({
          title: 'No confident match',
          description: first?.reason === 'no candidates'
            ? 'The TARIC reference table has no candidates — import it first.'
            : 'Add a clearer description and try again.',
          variant: 'destructive',
        });
      }
    } catch (err: any) {
      toast({ title: 'Classification failed', description: err?.message, variant: 'destructive' });
    } finally { setClassifying(false); }
  };

  const acceptSuggestion = async () => {
    if (!suggestion) return;
    try {
      await taricService.confirmSuggestion(productId, suggestion.code);
      set({ taric: suggestion.code });
      setLoadedTaric(suggestion.code);
      setSuggestion(null);
      toast({ title: 'TARIC code confirmed' });
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  const rejectSuggestion = async () => {
    try {
      await taricService.rejectSuggestion(productId);
      setSuggestion(null);
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  /** Where a prefilled value came from, while the field still holds it. */
  const hint = (key: keyof State) => {
    const s = hints[PREFILL.find(([k]) => k === key)?.[1] ?? ''];
    return s && form[key] === s.value ? s.source : undefined;
  };
  const prefilled = PREFILL.filter(([k]) => hint(k)).map(([k]) => k);

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {prefilled.length > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
          <span>
            {prefilled.length} empty {prefilled.length === 1 ? 'field was' : 'fields were'} filled in for you, marked Suggested.
            Change anything you like. Nothing is stored until you save.
          </span>
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs"
            onClick={() => set(Object.fromEntries(prefilled.map((k) => [k, ''])) as Partial<State>)}>
            Clear suggestions
          </Button>
        </div>
      )}
      <Section icon={<Tag className="h-3.5 w-3.5 text-primary" />} title="Catalog identity">
        <Grid>
          <FieldBox label="Barcode (EAN / UPC)">
            <Input className="h-8 text-xs" value={form.barcode} onChange={(e) => set({ barcode: e.target.value })} />
          </FieldBox>
          <FieldBox label="CPV code">
            <Input className="h-8 text-xs" value={form.cpv} onChange={(e) => set({ cpv: e.target.value })} placeholder="procurement" />
          </FieldBox>
          <FieldBox label="Type">
            <Select value={form.itemType} onValueChange={(v) => set({ itemType: v })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="good">Merchandise</SelectItem>
                <SelectItem value="service">Service</SelectItem>
              </SelectContent>
            </Select>
          </FieldBox>
          <FieldBox label="Category">
            <Select value={form.categoryId || NONE} onValueChange={(v) => set({ categoryId: v === NONE ? '' : v })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="None" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}><span className="text-muted-foreground">No category</span></SelectItem>
                {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FieldBox>
        </Grid>
      </Section>

      <Section icon={<Receipt className="h-3.5 w-3.5 text-primary" />} title="Invoicing &amp; myDATA">
        <Grid>
          {/* The INVOICING unit, which legitimately differs from the warehouse counting unit
              (buy by pallet, sell by m²) — that one lives on the stock row. */}
          <FieldBox label="Invoicing Unit" suggested={hint('unitCode')}>
            <Select value={form.unitCode || NONE} onValueChange={(v) => set({ unitCode: v === NONE ? '' : v })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Not set" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}><span className="text-muted-foreground">Not set</span></SelectItem>
                {UNITS.filter((u) => u.mydataCode != null).map((u) => (
                  <SelectItem key={u.key} value={String(u.mydataCode)}>{u.mydataCode} — {u.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldBox>
          <FieldBox label="VAT category (sale)" suggested={hint('vat')}>
            <Select value={form.vat || NONE} onValueChange={(v) => set({ vat: v === NONE ? '' : v })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Not set" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}><span className="text-muted-foreground">Not set</span></SelectItem>
                {VAT_CATEGORIES.map((v) => <SelectItem key={v.code} value={v.code}>{v.longLabel}</SelectItem>)}
              </SelectContent>
            </Select>
          </FieldBox>
          <FieldBox label="Income Category (Wholesale)" suggested={hint('incCat')}>
            <RefSelect value={form.incCat} options={incCats} onChange={(v) => set({ incCat: v })} />
          </FieldBox>
          <FieldBox label="Income Type (Wholesale)" suggested={hint('incType')}>
            <RefSelect value={form.incType} options={incTypes} onChange={(v) => set({ incType: v })} />
          </FieldBox>
          {/* Retail is a DIFFERENT E3 code for the same article — collected on intake but never
              previously visible here, so a wrong one could not be corrected. */}
          <FieldBox label="Income Category (Retail)" suggested={hint('incCatRetail')}>
            <RefSelect value={form.incCatRetail} options={incCats} onChange={(v) => set({ incCatRetail: v })} />
          </FieldBox>
          <FieldBox label="Income Type (Retail)" suggested={hint('incTypeRetail')}>
            <RefSelect value={form.incTypeRetail} options={incTypes} onChange={(v) => set({ incTypeRetail: v })} />
          </FieldBox>
          <FieldBox label="Default Markup %">
            <Input className="h-8 text-xs" inputMode="decimal" value={form.markup}
              disabled={!markupKnown} title={markupKnown ? undefined : 'Markup is a cost fact you cannot read here'}
              onChange={(e) => set({ markup: e.target.value })} placeholder={markupKnown ? '0' : '—'} />
          </FieldBox>
          <div className="flex items-end pb-1">
            {/* htmlFor rather than nesting: Radix renders a button[role=checkbox], not a native
                input, so wrapping it in a label associates nothing. */}
            <Label htmlFor="fiscal-prices-include-vat" className="flex items-center gap-2 text-xs cursor-pointer font-normal">
              <Checkbox
                id="fiscal-prices-include-vat"
                checked={form.pricesIncludeVat}
                onCheckedChange={(v) => set({ pricesIncludeVat: v === true })}
              />
              <span>Stored prices include VAT</span>
            </Label>
          </div>
        </Grid>
      </Section>

      <Section icon={<Ship className="h-3.5 w-3.5 text-primary" />} title="Customs">
        <p className="text-[11px] text-muted-foreground -mt-1 mb-2">
          Since 1 July 2026 an EU import under €150 — IOSS included — is charged €3 of duty per
          tariff sub-heading, and only a declarable 10-digit code is accepted. Origin decides
          preference and anti-dumping, so a code on its own is not enough.
        </p>
        <Grid>
          <FieldBox className="sm:col-span-2" label="TARIC commodity code">
            <TaricCombobox value={form.taric} onChange={(code) => set({ taric: code })}
              triggerClassName="h-8 text-xs w-full" />
          </FieldBox>
          <FieldBox label="Country of Origin" suggested={hint('origin')}>
            <OriginCountryCombobox value={form.origin} onChange={(code) => set({ origin: code })}
              triggerClassName="h-8 text-xs w-full" />
          </FieldBox>
          <div className="flex items-end pb-0.5">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs"
              onClick={suggest} disabled={classifying}>
              {classifying
                ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                : <Sparkles className="h-3.5 w-3.5 mr-1" />}
              Suggest a code
            </Button>
          </div>
        </Grid>

        {hints.taric_code && !form.taric && !suggestion && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-2.5 py-2 text-xs">
            <span>
              Suggested: <span className="font-mono font-medium">{formatTaricCode(hints.taric_code.value)}</span>
              <span className="text-muted-foreground"> · {hints.taric_code.source}</span>
            </span>
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs"
              onClick={() => set({ taric: hints.taric_code.value })}>
              <Check className="h-3 w-3 mr-1" /> Use this code
            </Button>
          </div>
        )}

        {/* Provenance of a code that is already applied. */}
        {provenance && !suggestion && (
          <p className="mt-2 text-[11px] text-muted-foreground flex items-start gap-1.5">
            <Info className="h-3 w-3 mt-0.5 shrink-0" />
            <span>
              {provenance.source === 'category_rule' ? 'Applied automatically from a confirmed classification rule'
                : provenance.source === 'supplier' ? 'Taken from the supplier’s own declaration'
                : provenance.source === 'classifier' ? 'Accepted from an AI suggestion'
                : 'Set by hand'}
              {provenance.reasoning ? <> — {provenance.reasoning}</> : null}
            </span>
          </p>
        )}

        {suggestion && (
          <div className="mt-2 rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] p-2.5 space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-[hsl(var(--accent-text))] mt-0.5 shrink-0" />
              <div className="min-w-0 text-xs">
                <p className="font-medium">
                  Suggested: <span className="font-mono">{formatTaricCode(suggestion.code)}</span>
                  {suggestion.confidence != null && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      {Math.round(suggestion.confidence * 100)}% confident
                    </span>
                  )}
                </p>
                {suggestion.reasoning && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{suggestion.reasoning}</p>
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Not applied. A tariff classification is a customs liability — confirm it yourself.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="button" size="sm" className="h-7 text-xs" onClick={acceptSuggestion}>
                <Check className="h-3 w-3 mr-1" /> Accept
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={rejectSuggestion}>
                <X className="h-3 w-3 mr-1" /> Dismiss
              </Button>
            </div>
          </div>
        )}
      </Section>

      <Section icon={<ShieldCheck className="h-3.5 w-3.5 text-primary" />} title="Regulatory role">
        <label className="flex items-start gap-2 text-xs">
          <Checkbox
            className="mt-0.5"
            checked={form.ownBrand}
            onCheckedChange={(v) => set({ ownBrand: v === true })}
          />
          <span>
            We sell this under our own name or trademark
            <span className="block text-[11px] text-muted-foreground">
              Own-branding makes us the MANUFACTURER of it whatever the factory’s address is
              — the declaration of performance and the technical file become ours.
            </span>
          </span>
        </label>
        <div className="mt-2">
          <RegulatoryRoleNotice productId={productId} refreshKey={savedAt} />
        </div>
        <Grid>
          <FieldBox className="sm:col-span-2" label="Manufacturer Product-Type Code (DoPC)">
            <Input
              className="h-8 text-xs" value={form.dopcTypeCode}
              onChange={(e) => set({ dopcTypeCode: e.target.value })}
              placeholder="the manufacturer’s code, not our SKU"
            />
          </FieldBox>
        </Grid>
        <div className="mt-2">
          <DopcPanel
            productId={productId} workspaceId={workspaceId}
            productTypeCode={form.dopcTypeCode.trim()} refreshKey={savedAt}
          />
        </div>
        <p className="mt-3 text-[11px] text-muted-foreground">
          Wood under EUDR Annex I (MDF, plywood, joinery, wooden furniture) is enforced per
          SPECIES, so art. 9(1)(a) asks for the scientific name as well as the common one.
        </p>
        <Grid>
          <FieldBox label="Wood Species (Common)">
            <Input className="h-8 text-xs" value={form.speciesCommon}
              onChange={(e) => set({ speciesCommon: e.target.value })} placeholder="oak" />
          </FieldBox>
          <FieldBox label="Wood Species (Scientific)">
            <Input className="h-8 text-xs italic" value={form.speciesScientific}
              onChange={(e) => set({ speciesScientific: e.target.value })} placeholder="Quercus robur" />
          </FieldBox>
          <FieldBox label="First Placed on the EU Market">
            <Input className="h-8 text-xs" type="date" value={form.firstPlacedOn}
              onChange={(e) => set({ firstPlacedOn: e.target.value })} />
          </FieldBox>
        </Grid>
      </Section>

      {/* GPSR art. 19 reaches CE-marked goods too: art. 2(1) excludes only Chapter III
          SECTION 1, and the online-offer duty is in section 2. */}
      <Section icon={<ShieldAlert className="h-3.5 w-3.5 text-primary" />} title="Consumer safety on the offer">
        <OfferDisclosureCard productId={productId} workspaceId={workspaceId} refreshKey={savedAt} />
      </Section>

      {/* #454 -- PPWR art. 6(9) assesses each separable component on its own, and these weights
          are what the annual packaging declaration is built from. */}
      {workspaceId && (
        <Section icon={<ShieldAlert className="h-3.5 w-3.5 text-primary" />} title="Packaging">
          <PackagingComponentsPanel workspaceId={workspaceId} productId={productId} />
        </Section>
      )}

      <Section icon={<Tag className="h-3.5 w-3.5 text-primary" />} title="Commercial">
        <Grid>
          <FieldBox label="Warranty">
            <Input className="h-8 text-xs" value={form.warranty} onChange={(e) => set({ warranty: e.target.value })} placeholder="e.g. 2 years" />
          </FieldBox>
          <FieldBox className="sm:col-span-3" label="Link">
            <Input className="h-8 text-xs" value={form.productUrl} onChange={(e) => set({ productUrl: e.target.value })} placeholder="https://" />
          </FieldBox>
          <FieldBox label="Discontinued by the Supplier">
            <Input
              className="h-8 text-xs" type="date" value={form.discontinuedOn}
              onChange={(e) => set({ discontinuedOn: e.target.value })}
            />
          </FieldBox>
          <FieldBox className="sm:col-span-4" label="Notes">
            <Input className="h-8 text-xs" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Optional notes…" />
          </FieldBox>
        </Grid>
        <p className="mt-2 text-[11px] text-muted-foreground">
          A range the factory has dropped stops being inventory and starts being a write-down.
          The only other signal is that nobody has bought it for a while, which arrives late.
        </p>
      </Section>

      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={save} disabled={saving || !!loadError}>
          {saving ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Save className="h-3 w-3 mr-1" />}
          Save product data
        </Button>
      </div>
    </div>
  );
};

// ── Local layout helpers ───────────────────────────────────────────────────────────────────

const Section: React.FC<{ icon: React.ReactNode; title: React.ReactNode; children: React.ReactNode }> =
  ({ icon, title, children }) => (
    <div className="rounded-md border border-border/60 bg-muted/20 p-3">
      <div className="text-xs font-medium flex items-center gap-1 mb-2">{icon} {title}</div>
      {children}
    </div>
  );

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-4">{children}</div>
);

const FieldBox: React.FC<{ label: string; className?: string; suggested?: string; children: React.ReactNode }> =
  ({ label, className, suggested, children }) => (
    <div className={`space-y-1 ${className ?? ''}`}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
      {suggested && <p className="text-xs text-primary">Suggested · {suggested}</p>}
    </div>
  );

const RefSelect: React.FC<{ value: string; options: RefRow[]; onChange: (v: string) => void }> =
  ({ value, options, onChange }) => (
    <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? '' : v)}>
      <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Not set" /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}><span className="text-muted-foreground">Not set</span></SelectItem>
        {options.map((o) => <SelectItem key={o.code} value={o.code}>{o.code} — {o.description}</SelectItem>)}
      </SelectContent>
    </Select>
  );

export default ProductFiscalCard;
