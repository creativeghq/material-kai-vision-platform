import React from 'react';
import { Loader2, Send, ShieldQuestion, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { toLocalISODate, todayLocalISO, formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';
import { MYDATA_EXEMPTION_CATEGORIES } from '@/lib/mydataExemptionCategories';
import { VAT_COUNTRY_OPTIONS } from '@/lib/vatCountries';
import { invoicingSetupService, type RefRow } from '@/services/invoicingSetupService';
import { inboundService, type ExpenseCombination, type FiledPurchase, type InboundDocument } from '@/modules/finance/services/inboundService';
import { CREDIT_FILING_TYPE, MYDATA_VAT_RATE, expenseFilingType, purchaseKindOf, vatReturnField, type PurchaseKind } from '@/modules/finance/expenseFiling';

const EU = new Set<string>(VAT_COUNTRY_OPTIONS.filter((o) => o.eu).map((o) => o.code));
const RATES = Object.entries(MYDATA_VAT_RATE).map(([code, rate]) => ({ code, label: rate > 0 ? `${rate}%` : code === '7' ? 'Without VAT' : 'No VAT Clause (Art. 43b)' }));

interface Props {
  workspaceId: string;
  documentId: string;
  onOpenChange: (open: boolean) => void;
  onFiled: () => void;
}

const EMPTY = {
  credit: false, corrects: '', kind: 'goods' as PurchaseKind, vat: '', name: '', country: '', street: '', number: '', postal: '', city: '',
  series: '', aa: '', received: '', vatCategory: '1', exemption: '', category: '', e3: '', vatField: '',
};

/** A filing is filled from an earlier one: its own draft, the purchase a credit note corrects, or the last for this supplier. */
function vatAndClassOf(from: Pick<FiledPurchase, 'doc_type' | 'vat_category' | 'vat_exemption_category' | 'expenses_classification'> | null, inEu: boolean) {
  const kind = purchaseKindOf(from);
  const classes = from?.expenses_classification ?? [];
  const e3 = classes.find((x) => !x.classification_type?.startsWith('VAT_'));
  const category = e3?.classification_category ?? classes[0]?.classification_category ?? '';
  return {
    kind, category, e3: e3?.classification_type ?? '',
    vatCategory: String(from?.vat_category ?? 1),
    exemption: from?.vat_exemption_category ? String(from.vat_exemption_category) : '',
    vatField: classes.find((x) => x.classification_type?.startsWith('VAT_'))?.classification_type ?? vatReturnField(kind, inEu, category),
  };
}

/** The review before a foreign purchase becomes a tax record. Nothing is sent until the button. */
export const FileExpenseDialog: React.FC<Props> = ({ workspaceId, documentId, onOpenChange, onFiled }) => {
  const { toast } = useToast();
  const [doc, setDoc] = React.useState<InboundDocument | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [refs, setRefs] = React.useState<RefRow[]>([]);
  const [combos, setCombos] = React.useState<ExpenseCombination[]>([]);
  const [netEur, setNetEur] = React.useState<number | null>(null);
  const [filed, setFiled] = React.useState<FiledPurchase[]>([]);
  const [typedCredit, setTypedCredit] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [f, setF] = React.useState(EMPTY);
  const set = (patch: Partial<typeof EMPTY>) => setF((prev) => {
    const next = { ...prev, ...patch };
    if ('kind' in patch || 'country' in patch || 'category' in patch) next.vatField = vatReturnField(next.kind, EU.has(next.country), next.category);
    if ('kind' in patch) { next.category = ''; next.e3 = ''; }
    if ('category' in patch) next.e3 = '';
    return next;
  });

  React.useEffect(() => {
    let live = true;
    Promise.all([
      inboundService.getFull(documentId),
      inboundService.expenseFilingPrefill(documentId),
      inboundService.expenseCombinations(),
      invoicingSetupService.listReference('expense_classification_type'),
      invoicingSetupService.listReference('expense_classification_category'),
    ]).then(([d, pre, c, types, cats]) => {
      if (!live) return;
      if (!d) throw new Error('This document could not be read.');
      const own = pre.filing;
      const from = own ?? pre.last_filed;
      const country = (own?.issuer_country ?? d.issuer_country ?? pre.last_filed?.issuer_country ?? '').toUpperCase();
      const address = own?.issuer_address ?? d.issuer_address ?? pre.last_filed?.issuer_address;
      const receivedAt = (d as { received_at?: string | null }).received_at;
      setDoc(d); setCombos(c); setRefs([...types, ...cats]); setNetEur(pre.net_eur);
      setFiled(pre.filed); setTypedCredit(pre.is_credit);
      setRefused(pre.last_error);
      setNotice(!own && pre.last_filed ? `Filled in from what you filed for this supplier on ${formatDate(pre.last_filed.issue_date)} (MARK ${pre.last_filed.mark}).` : null);
      setF({
        ...vatAndClassOf(from ?? { doc_type: d.doc_type ?? '', vat_category: null, vat_exemption_category: null, expenses_classification: null }, EU.has(country)),
        credit: pre.is_credit || own?.doc_type === CREDIT_FILING_TYPE,
        corrects: own?.correlated_mark ?? '',
        vat: own?.issuer_vat ?? d.issuer_vat ?? '',
        name: own?.issuer_name ?? d.issuer_name ?? '',
        country,
        street: address?.street ?? '', number: address?.number ?? '',
        postal: address?.postal_code ?? '', city: address?.city ?? '',
        series: own?.series && own.series !== '0' ? own.series : d.series ?? '',
        aa: own?.aa ?? d.aa ?? d.supplier_invoice_number ?? '',
        received: receivedAt ? toLocalISODate(new Date(receivedAt)) : '',
      });
    }).catch((e) => { if (live) setLoadError(getErrorMessage(e)); });
    return () => { live = false; };
  }, [documentId]);

  const label = (code: string) => refs.find((r) => r.code === code)?.description ?? code;
  const docType = f.credit ? CREDIT_FILING_TYPE : expenseFilingType(f.kind, EU.has(f.country));
  const allowed = combos.filter((c) => c.doc_type === docType);
  const categories = [...new Set(allowed.map((c) => c.category))].sort((a, b) => Number(a.split('_')[1]) - Number(b.split('_')[1]));
  const types = allowed.filter((c) => c.category === f.category && c.e3_type).map((c) => c.e3_type).sort();
  const rate = MYDATA_VAT_RATE[Number(f.vatCategory)] ?? 0;
  const vat = netEur === null ? null : Math.round(netEur * rate) / 100;
  const foreign = /^[A-Z]{2}$/.test(f.country) && f.country !== 'GR' && f.country !== 'EL';
  const missing = !doc ? 'Loading'
    : !foreign ? 'The supplier’s country is needed. A Greek supplier files its own invoice.'
      : !f.vat.trim() ? 'The supplier’s VAT number is needed.'
        : !f.name.trim() ? 'The supplier’s name is needed.'
          : !f.aa.trim() ? 'The supplier’s document number is needed.'
            : !f.category ? 'Choose the expense category.'
              : types.length > 0 && !f.e3 ? 'Choose the E3 line.'
                : f.vatCategory === '7' && !f.exemption ? 'Choose the exemption article.'
                  : netEur === null ? 'There is no exchange rate for this document’s date.'
                    : null;

  const correct = (mark: string) => {
    const original = filed.find((p) => p.mark === mark);
    setF((prev) => ({ ...prev, corrects: original?.mark ?? '', ...(original ? vatAndClassOf(original, EU.has(prev.country)) : {}) }));
  };

  const checkRights = async () => {
    setBusy(true);
    try {
      const out = await inboundService.checkMydataSendRights(workspaceId);
      toast({ title: out.canSend ? 'ΑΑΔΕ accepts filings from here' : 'ΑΑΔΕ will not accept filings', description: out.detail, variant: out.canSend ? undefined : 'destructive' });
    } catch (e) {
      toast({ title: 'Could not reach ΑΑΔΕ', description: getErrorMessage(e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const file = async () => {
    setBusy(true);
    try {
      const out = await inboundService.sendToMydata(workspaceId, documentId, {
        doc_type: docType, issuer_vat: f.vat.trim(), issuer_name: f.name.trim(), issuer_country: f.country,
        street: f.street.trim(), street_number: f.number.trim(), postal_code: f.postal.trim(), city: f.city.trim(),
        series: f.series.trim(), aa: f.aa.trim(), received_on: f.received || null,
        vat_category: Number(f.vatCategory), vat_exemption_category: f.vatCategory === '7' ? Number(f.exemption) : null,
        classification_category: f.category, classification_type: f.e3 || null, vat_classification: f.vatCategory === '7' ? null : f.vatField || null,
        correlated_mark: f.credit && f.corrects ? f.corrects : null,
      });
      if (!out.ok) { setRefused(out.errors?.join(' · ') || 'No reason given.'); return; }
      toast({ title: 'Filed with ΑΑΔΕ', description: `MARK ${out.mark}` });
      onFiled();
      onOpenChange(false);
    } catch (e) {
      setRefused(getErrorMessage(e));
      onFiled();
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>File with ΑΑΔΕ</DialogTitle>
          <DialogDescription>
            A purchase from abroad, or a credit note for one, is filed by you and not by the supplier. This creates a tax record; only a cancellation at ΑΑΔΕ undoes it.
          </DialogDescription>
        </DialogHeader>

        {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        {!doc && !loadError && <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {doc && (
          <div className="space-y-5">
            {refused && <p role="alert" className="text-sm text-destructive">Not filed: {refused}</p>}
            {notice && <p className="text-xs text-muted-foreground">{notice}</p>}

            <FormSection title="Supplier">
              <FormGrid cols={6}>
                <FormField label="Name" htmlFor="fx-name" className="sm:col-span-3">
                  <Input id="fx-name" className="h-9" value={f.name} onChange={(e) => set({ name: e.target.value })} />
                </FormField>
                <FormField label="VAT Number" htmlFor="fx-vat" className="sm:col-span-2">
                  <Input id="fx-vat" className="h-9" value={f.vat} onChange={(e) => set({ vat: e.target.value })} />
                </FormField>
                <FormField label="Country" htmlFor="fx-country">
                  <Input id="fx-country" maxLength={2} className="h-9 uppercase" value={f.country} onChange={(e) => set({ country: e.target.value.toUpperCase() })} />
                </FormField>
                <FormField label="Street" htmlFor="fx-street" optional className="sm:col-span-2">
                  <Input id="fx-street" className="h-9" value={f.street} onChange={(e) => set({ street: e.target.value })} />
                </FormField>
                <FormField label="No." htmlFor="fx-number" optional>
                  <Input id="fx-number" className="h-9" value={f.number} onChange={(e) => set({ number: e.target.value })} />
                </FormField>
                <FormField label="Postal Code" htmlFor="fx-postal" optional>
                  <Input id="fx-postal" className="h-9" value={f.postal} onChange={(e) => set({ postal: e.target.value })} />
                </FormField>
                <FormField label="City" htmlFor="fx-city" optional className="sm:col-span-2">
                  <Input id="fx-city" className="h-9" value={f.city} onChange={(e) => set({ city: e.target.value })} />
                </FormField>
              </FormGrid>
            </FormSection>

            <FormSection title="Document">
              <FormGrid cols={3}>
                <FormField label="Document Type" htmlFor="fx-doc" hint={typedCredit ? 'The supplier issued it as a credit note.' : undefined}>
                  <Select value={f.credit ? 'credit' : 'invoice'} disabled={typedCredit} onValueChange={(v) => set({ credit: v === 'credit', corrects: '', category: '' })}>
                    <SelectTrigger id="fx-doc" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="invoice">Invoice</SelectItem>
                      <SelectItem value="credit">Credit Note</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
                {f.credit && (
                  <FormField label="Corrects" htmlFor="fx-corrects" optional className="sm:col-span-2" hint={filed.length === 0 ? 'Nothing has been filed for this supplier yet.' : 'VAT and categories are filled in from it.'}>
                    <Select value={f.corrects || 'none'} disabled={filed.length === 0} onValueChange={correct}>
                      <SelectTrigger id="fx-corrects" className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not One Invoice</SelectItem>
                        {filed.map((p) => <SelectItem key={p.mark} value={p.mark}>{p.number ?? `MARK ${p.mark}`} · {formatDate(p.issue_date)} · {formatMoney(p.total_net ?? 0, p.currency ?? 'EUR')}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </FormField>
                )}
                <FormField label={f.credit ? 'What Is Credited' : 'What Was Bought'} htmlFor="fx-kind">
                  <Select value={f.kind} onValueChange={(v) => set({ kind: v as PurchaseKind })}>
                    <SelectTrigger id="fx-kind" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="goods">Goods</SelectItem>
                      <SelectItem value="services">Services</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label={f.credit ? 'Credit Note Number' : 'Invoice Number'} htmlFor="fx-aa">
                  <Input id="fx-aa" className="h-9" value={f.aa} onChange={(e) => set({ aa: e.target.value })} />
                </FormField>
                <FormField label="Series" htmlFor="fx-series" optional>
                  <Input id="fx-series" className="h-9" value={f.series} onChange={(e) => set({ series: e.target.value })} />
                </FormField>
                <FormField label="Issue Date" htmlFor="fx-issued">
                  <Input id="fx-issued" type="date" className="h-9" value={doc.issue_date ?? ''} disabled />
                </FormField>
                <FormField label="Received On" htmlFor="fx-received" optional hint="From 1 July 2030 the limit is 5 days after this date." className="sm:col-span-2">
                  <Input id="fx-received" type="date" max={todayLocalISO()} className="h-9" value={f.received} onChange={(e) => set({ received: e.target.value })} />
                </FormField>
              </FormGrid>
            </FormSection>

            <FormSection title="VAT and Classification">
              <FormGrid cols={2}>
                <FormField label="Greek VAT Rate" htmlFor="fx-rate" hint={f.credit ? 'Use the rate of the invoice it corrects, so the VAT you declared then is taken back.' : 'You declare it and deduct it yourself. The supplier is not paid it.'}>
                  <Select value={f.vatCategory} onValueChange={(v) => set({ vatCategory: v })}>
                    <SelectTrigger id="fx-rate" className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>{RATES.map((r) => <SelectItem key={r.code} value={r.code}>{r.label}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
                {f.vatCategory !== '7' && <FormField label="VAT Return Field" htmlFor="fx-vatfield">
                  <Select value={f.vatField} onValueChange={(v) => set({ vatField: v })}>
                    <SelectTrigger id="fx-vatfield" className="h-9"><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>
                      {refs.filter((r) => r.code.startsWith('VAT_36')).map((r) => <SelectItem key={r.code} value={r.code}>{r.code.slice(4)}: {r.description}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>}
                {f.vatCategory === '7' && (
                  <FormField label="Exemption Article" htmlFor="fx-exempt" className="sm:col-span-2">
                    <Select value={f.exemption} onValueChange={(v) => set({ exemption: v })}>
                      <SelectTrigger id="fx-exempt" className="h-9"><SelectValue placeholder="Choose the article…" /></SelectTrigger>
                      <SelectContent>{MYDATA_EXEMPTION_CATEGORIES.map((c) => <SelectItem key={c.code} value={String(c.code)}>{c.code}: {c.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                )}
                <FormField label="Expense Category" htmlFor="fx-cat">
                  <Select value={f.category} onValueChange={(v) => set({ category: v })}>
                    <SelectTrigger id="fx-cat" className="h-9"><SelectValue placeholder="Choose a category…" /></SelectTrigger>
                    <SelectContent>{categories.map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
                <FormField label="E3 Line" htmlFor="fx-e3">
                  <Select value={f.e3} onValueChange={(v) => set({ e3: v })} disabled={types.length === 0}>
                    <SelectTrigger id="fx-e3" className="h-9"><SelectValue placeholder={f.category && types.length === 0 ? 'Not needed' : 'Choose a line…'} /></SelectTrigger>
                    <SelectContent>{types.map((t) => <SelectItem key={t} value={t}>{t.replace('E3_', '')}: {label(t)}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
              </FormGrid>
            </FormSection>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-hairline pt-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">Filed As</dt><dd className="font-semibold">{foreign ? docType : '—'}</dd></div>
              <div>
                <dt className="text-xs text-muted-foreground">Net</dt>
                <dd className="font-semibold tabular-nums">
                  {netEur === null ? '—' : formatMoney(netEur, 'EUR')}
                  {(doc.currency ?? 'EUR') !== 'EUR' && <span className="ml-1 text-xs font-normal text-muted-foreground">({formatMoney(doc.total_net ?? 0, doc.currency)})</span>}
                </dd>
              </div>
              <div><dt className="text-xs text-muted-foreground">{f.credit ? 'VAT Taken Back' : 'Self-Assessed VAT'}</dt><dd className="font-semibold tabular-nums">{vat === null ? '—' : formatMoney(vat, 'EUR')}</dd></div>
            </dl>
            {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
          </div>
        )}

        <DialogFooter className="border-t border-hairline pt-4">
          <Button variant="ghost" onClick={() => void checkRights()} disabled={busy} className="sm:mr-auto">
            <ShieldQuestion className="mr-1 h-3.5 w-3.5" /> Check My ΑΑΔΕ Rights
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}><X className="mr-1 h-3.5 w-3.5" /> Cancel</Button>
          <Button onClick={() => void file()} disabled={busy || missing !== null}>
            {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1 h-3.5 w-3.5" />} File with ΑΑΔΕ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
