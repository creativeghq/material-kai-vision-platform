import React from 'react';
import { Loader2, Send, ShieldQuestion } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { todayLocalISO } from '@/utils/datetime';
import { invoicingSetupService, type RefRow } from '@/services/invoicingSetupService';
import { MYDATA_EXEMPTION_CATEGORIES } from '@/lib/mydataExemptionCategories';
import { FileExpenseDialog } from '@/modules/finance/components/FileExpenseDialog';
import { CREDIT_FILING_TYPE, MYDATA_VAT_RATE as VAT_RATE } from '@/modules/finance/expenseFiling';
import { inboundService } from '@/modules/finance/services/inboundService';
import { getErrorMessage } from '@/utils/errorText';

const VAT_CATEGORIES: Array<{ code: number; label: string }> = [
  { code: 1, label: '24%' }, { code: 2, label: '13%' }, { code: 3, label: '6%' },
  { code: 4, label: '17%' }, { code: 5, label: '9%' }, { code: 6, label: '4%' },
  { code: 7, label: 'Without VAT' }, { code: 8, label: 'No VAT clause (art. 43b)' },
];

interface Props {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecorded?: () => void;
}

export const RecordExpenseDocumentDialog: React.FC<Props> = ({ workspaceId, open, onOpenChange: setOpen, onRecorded }) => {
  const { toast } = useToast();
  const [busy, setBusy] = React.useState(false);
  const [types, setTypes] = React.useState<RefRow[]>([]);
  const [expTypes, setExpTypes] = React.useState<RefRow[]>([]);
  const [expCats, setExpCats] = React.useState<RefRow[]>([]);
  /** A purchase from abroad is reviewed in the filing dialog, which knows what ΑΑΔΕ accepts for it. */
  const [filingId, setFilingId] = React.useState<string | null>(null);

  const [form, setForm] = React.useState({
    docType: '16.1',
    series: 'A',
    aa: '',
    issueDate: todayLocalISO(),
    issuerVat: '',
    issuerName: '',
    issuerCountry: 'GR',
    net: '',
    vatCategory: '7',
    vatAmount: '0.00',
    vatExemption: '',
    classificationType: '',
    classificationCategory: '',
  });
  const set = (k: keyof typeof form, v: string) => setForm((f) => {
    const next = { ...f, [k]: v };
    if (k === 'net' || k === 'vatCategory') {
      const rate = VAT_RATE[Number(next.vatCategory)] ?? 0;
      next.vatAmount = (Math.round(Number(next.net || 0) * rate) / 100).toFixed(2);
    }
    return next;
  });

  React.useEffect(() => {
    if (!open) return;
    void Promise.all([
      invoicingSetupService.listReference('invoice_type'),
      invoicingSetupService.listReference('expense_classification_type'),
      invoicingSetupService.listReference('expense_classification_category'),
    ]).then(([t, et, ec]) => {
      setTypes(t.filter((r) => r.direction === 'received' || r.direction === 'entity'));
      setExpTypes(et); setExpCats(ec);
    }).catch(() => undefined);
  }, [open]);

  const isEntity = form.docType.startsWith('17.');
  const isForeign = ['14.1', '14.2', '14.3', '14.4', CREDIT_FILING_TYPE].includes(form.docType);
  const needsExemption = form.vatCategory === '7';
  const zeroRated = (VAT_RATE[Number(form.vatCategory)] ?? 0) === 0;
  const total = Number(form.net || 0) + Number(form.vatAmount || 0);

  const checkRights = () => void (async () => {
    setBusy(true);
    try {
      const out = await inboundService.checkMydataSendRights(workspaceId);
      toast({
        title: out.canSend ? 'ΑΑΔΕ accepts filings from here' : 'ΑΑΔΕ will not accept filings',
        description: out.detail,
        variant: out.canSend ? undefined : 'destructive',
      });
    } catch (e) {
      toast({
        title: 'Could not reach ΑΑΔΕ',
        description: getErrorMessage(e),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  })();

  const save = async (andSend: boolean) => {
    setBusy(true);
    try {
      const doc = await inboundService.recordExpenseDocument(workspaceId, {
        docType: form.docType,
        series: form.series.trim(),
        aa: form.aa.trim(),
        issueDate: form.issueDate,
        issuerVat: isEntity ? null : form.issuerVat.trim(),
        issuerName: isEntity ? null : (form.issuerName.trim() || null),
        issuerCountry: isEntity ? 'GR' : form.issuerCountry.trim().toUpperCase(),
        net: Number(form.net || 0),
        vatCategory: Number(form.vatCategory),
        vatAmount: Number(form.vatAmount || 0),
        vatExemptionCategory: needsExemption && form.vatExemption ? Number(form.vatExemption) : null,
        classificationType: form.classificationType || null,
        classificationCategory: form.classificationCategory,
      });
      if (!andSend) {
        toast({ title: 'Recorded', description: 'It is in Expenses, and not filed with ΑΑΔΕ yet.' });
      } else if (isForeign) {
        setFilingId(doc.id);
      } else {
        const out = await inboundService.sendToMydata(workspaceId, doc.id);
        if (!out.ok) {
          toast({
            title: 'ΑΑΔΕ refused it',
            description: out.errors?.join(' · ') ?? 'No reason given.',
            variant: 'destructive',
          });
        } else {
          toast({ title: 'Filed', description: `MARK ${out.mark}` });
        }
      }
      setOpen(false);
      onRecorded?.();
    } catch (e) {
      toast({
        title: 'Could not record it',
        description: getErrorMessage(e),
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  if (filingId) {
    return (
      <FileExpenseDialog
        workspaceId={workspaceId}
        documentId={filingId}
        onOpenChange={(o) => { if (!o) setFilingId(null); }}
        onFiled={() => onRecorded?.()}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Record an expense document</DialogTitle>
          <DialogDescription>
            Rent, a foreign purchase, a contract or your own payroll entry. These are yours to
            file, so they go straight to ΑΑΔΕ rather than through an e-invoicing provider.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <FormSection title="Document">
            <FormGrid cols={3}>
              <FormField label="Document Type" htmlFor="xd-type" className="sm:col-span-3">
                <Select value={form.docType} onValueChange={(v) => set('docType', v)}>
                  <SelectTrigger id="xd-type" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {types.map((t) => (
                      <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Series" htmlFor="xd-series">
                <Input id="xd-series" className="h-9" value={form.series} onChange={(e) => set('series', e.target.value)} />
              </FormField>
              <FormField label="Number" htmlFor="xd-aa">
                <Input id="xd-aa" className="h-9" value={form.aa} onChange={(e) => set('aa', e.target.value)} />
              </FormField>
              <FormField label="Issue date" htmlFor="xd-date">
                <Input id="xd-date" type="date" className="h-9" value={form.issueDate} onChange={(e) => set('issueDate', e.target.value)} />
              </FormField>
            </FormGrid>
          </FormSection>

          {!isEntity && (
            <FormSection title="Supplier">
              <FormGrid cols={6}>
                <FormField label="ΑΦΜ / VAT number" htmlFor="xd-vat" className="sm:col-span-2">
                  <Input id="xd-vat" className="h-9" value={form.issuerVat} onChange={(e) => set('issuerVat', e.target.value)} />
                </FormField>
                <FormField label="Name" htmlFor="xd-name" className="sm:col-span-3">
                  <Input id="xd-name" className="h-9" value={form.issuerName} onChange={(e) => set('issuerName', e.target.value)} />
                </FormField>
                <FormField label="Country" htmlFor="xd-country">
                  <Input id="xd-country" maxLength={2} className="h-9 uppercase" value={form.issuerCountry} onChange={(e) => set('issuerCountry', e.target.value)} />
                </FormField>
              </FormGrid>
            </FormSection>
          )}

          <FormSection title="Amounts">
            <FormGrid cols={3}>
              <FormField label="Net Amount" htmlFor="xd-net">
                <Input id="xd-net" type="number" step="0.01" inputMode="decimal" className="h-9 text-right tabular-nums" value={form.net} onChange={(e) => set('net', e.target.value)} />
              </FormField>
              <FormField label="VAT category" htmlFor="xd-vatcat">
                <Select value={form.vatCategory} onValueChange={(v) => set('vatCategory', v)}>
                  <SelectTrigger id="xd-vatcat" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {VAT_CATEGORIES.map((c) => <SelectItem key={c.code} value={String(c.code)}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="VAT amount" htmlFor="xd-vatamt">
                <Input id="xd-vatamt" type="number" step="0.01" inputMode="decimal" className="h-9 text-right tabular-nums" value={form.vatAmount} disabled={zeroRated} onChange={(e) => set('vatAmount', e.target.value)} />
              </FormField>

              {needsExemption && (
                <FormField
                  label="Exemption Article"
                  htmlFor="xd-exempt"
                  hint="ΑΑΔΕ refuses a 0% line that does not state one."
                  className="sm:col-span-3"
                >
                  <Select value={form.vatExemption} onValueChange={(v) => set('vatExemption', v)}>
                    <SelectTrigger id="xd-exempt" className="h-9"><SelectValue placeholder="Choose the article…" /></SelectTrigger>
                    <SelectContent>
                      {MYDATA_EXEMPTION_CATEGORIES.map((e) => <SelectItem key={e.code} value={String(e.code)}>{e.code} — {e.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
              )}

              <div className="flex items-baseline justify-between border-t border-hairline pt-2 sm:col-span-3">
                <span className="text-xs text-muted-foreground">Total</span>
                <span className="text-sm font-semibold tabular-nums">{total.toFixed(2)}</span>
              </div>
            </FormGrid>
          </FormSection>

          <FormSection title="Classification">
            <FormGrid>
              <FormField label="Type" htmlFor="xd-ecls-type" optional>
                <Select value={form.classificationType} onValueChange={(v) => set('classificationType', v)}>
                  <SelectTrigger id="xd-ecls-type" className="h-9"><SelectValue placeholder="Choose a type…" /></SelectTrigger>
                  <SelectContent>
                    {expTypes.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Category" htmlFor="xd-ecls-cat">
                <Select value={form.classificationCategory} onValueChange={(v) => set('classificationCategory', v)}>
                  <SelectTrigger id="xd-ecls-cat" className="h-9"><SelectValue placeholder="Choose a category…" /></SelectTrigger>
                  <SelectContent>
                    {expCats.map((c) => <SelectItem key={c.code} value={c.code}>{c.code} — {c.description}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            </FormGrid>
          </FormSection>
        </div>

        <DialogFooter className="border-t border-hairline pt-4">
          <Button variant="ghost" onClick={checkRights} disabled={busy} className="sm:mr-auto">
            <ShieldQuestion className="mr-1 h-3.5 w-3.5" /> Check My ΑΑΔΕ Rights
          </Button>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="secondary" onClick={() => void save(false)} disabled={busy || !form.classificationCategory}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Record Only
          </Button>
          <Button onClick={() => void save(true)} disabled={busy || !form.classificationCategory}>
            {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1 h-3.5 w-3.5" />}
            {isForeign ? 'Record and Review Filing' : 'Record and File with ΑΑΔΕ'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
