/** Record a supplier's proforma against a sales order: it becomes a confirmed purchase order covering the sale. */
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Search, Trash2, Upload } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Badge } from '@/components/core/ui/badge';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import { ordersService } from '@/modules/finance/services/ordersService';
import { formatMoney, parseDecimalOr, round2 } from '@/utils/decimal';
import { todayLocalISO } from '@/utils/datetime';

export interface ProformaSalesLine {
  id: string;
  description: string | null;
  quantity: number;
  supplier_company_id: string | null;
}

interface Supplier { id: string; name: string; vat_number: string | null }

interface DraftLine {
  key: string;
  include: boolean;
  description: string;
  quantity: string;
  unitCost: string;
  salesItemIds: string[];
  supplierIds: Array<string | null>;
}

const VAT_RATES = [0, 6, 13, 24];

const normDesc = (s: string | null) => (s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

/** A VAT number with a country prefix other than Greece (EL/GR) belongs to a foreign entity. */
const isForeignVat = (vat: string | null) => {
  const m = (vat ?? '').trim().toUpperCase().match(/^([A-Z]{2})/);
  return !!m && m[1] !== 'EL' && m[1] !== 'GR';
};

/** One row per distinct description, so a tile sold room by room is bought as one line. */
function groupSalesLines(lines: ProformaSalesLine[]): DraftLine[] {
  const groups = new Map<string, DraftLine>();
  for (const l of lines) {
    const k = normDesc(l.description);
    if (!k) continue;
    const g = groups.get(k);
    if (g) {
      g.quantity = String(round2(parseDecimalOr(g.quantity) + Number(l.quantity || 0)));
      g.salesItemIds.push(l.id);
      g.supplierIds.push(l.supplier_company_id);
    } else {
      groups.set(k, {
        key: l.id, include: false, description: (l.description ?? '').trim(),
        quantity: String(round2(Number(l.quantity || 0))), unitCost: '',
        salesItemIds: [l.id], supplierIds: [l.supplier_company_id],
      });
    }
  }
  return [...groups.values()];
}

export const SupplierProformaDialog: React.FC<{
  workspaceId: string;
  salesOrder: { id: string; order_number: string | null; currency: string };
  salesLines: ProformaSalesLine[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}> = ({ workspaceId, salesOrder, salesLines, open, onOpenChange, onSaved }) => {
  const { toast } = useToast();
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [term, setTerm] = useState('');
  const [opts, setOpts] = useState<Supplier[]>([]);
  const [lineSuppliers, setLineSuppliers] = useState<Supplier[]>([]);
  const [sibling, setSibling] = useState<Supplier | null>(null);
  const [reference, setReference] = useState('');
  const [issuedOn, setIssuedOn] = useState(todayLocalISO());
  const [vat, setVat] = useState('24');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSupplier(null); setTerm(''); setOpts([]); setSibling(null);
    setReference(''); setIssuedOn(todayLocalISO()); setVat('24'); setFile(null);
    setLines(groupSalesLines(salesLines));
    const ids = [...new Set(salesLines.map((l) => l.supplier_company_id).filter((x): x is string => !!x))];
    if (ids.length === 0) { setLineSuppliers([]); return; }
    void supabase.from('crm_companies').select('id, name, vat_number').in('id', ids)
      .then(({ data }) => setLineSuppliers((data ?? []) as Supplier[]));
  }, [open, salesLines]);

  useEffect(() => {
    const t = term.trim();
    if (!open || t.length < 2) { setOpts([]); return; }
    const h = setTimeout(async () => {
      const { data } = await supabase.from('crm_companies').select('id, name, vat_number')
        .eq('workspace_id', workspaceId).eq('is_supplier', true)
        .ilike(CRM_SEARCH_COLUMN, foldedLike(t)).limit(8);
      setOpts((data ?? []) as Supplier[]);
    }, 200);
    return () => clearTimeout(h);
  }, [term, open, workspaceId]);

  // Picking a supplier ticks the lines already assigned to it, or every unassigned line if none are.
  const pickSupplier = (s: Supplier) => {
    setSupplier(s); setTerm(''); setOpts([]);
    setLines((prev) => {
      const mine = prev.some((l) => l.supplierIds.includes(s.id));
      return prev.map((l) => ({
        ...l,
        include: mine ? l.supplierIds.includes(s.id) : l.supplierIds.every((x) => !x),
      }));
    });
  };

  // The same business can exist twice (a foreign company and its Greek branch). No VAT on the
  // proforma usually means the foreign one invoices; Greek VAT means the branch does.
  useEffect(() => {
    if (!supplier) { setSibling(null); return; }
    const word = supplier.name.trim().split(/\s+/)[0] ?? '';
    if (word.length < 4) { setSibling(null); return; }
    let cancelled = false;
    void supabase.from('crm_companies').select('id, name, vat_number')
      .eq('workspace_id', workspaceId).eq('is_supplier', true).neq('id', supplier.id)
      .ilike(CRM_SEARCH_COLUMN, foldedLike(word)).limit(5)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = (data ?? []) as Supplier[];
        const wantForeign = Number(vat) === 0;
        const mismatch = isForeignVat(supplier.vat_number) !== wantForeign;
        setSibling(mismatch ? rows.find((r) => isForeignVat(r.vat_number) === wantForeign) ?? null : null);
      });
    return () => { cancelled = true; };
  }, [supplier, vat, workspaceId]);

  const picked = lines.filter((l) => l.include);
  const preview = useMemo(() => {
    const net = round2(picked.reduce((s, l) => s + round2(parseDecimalOr(l.quantity) * parseDecimalOr(l.unitCost)), 0));
    const tax = round2(net * Number(vat) / 100);
    return { net, tax, total: round2(net + tax) };
  }, [picked, vat]);

  const patch = (key: string, p: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const addLine = () => setLines((prev) => [...prev, {
    key: crypto.randomUUID(), include: true, description: '', quantity: '1', unitCost: '',
    salesItemIds: [], supplierIds: [],
  }]);

  const problem = !supplier ? 'Pick the supplier.'
    : !reference.trim() ? 'Enter the supplier\'s document number.'
      : picked.length === 0 ? 'Tick at least one line.'
        : picked.some((l) => !l.description.trim()) ? 'Every line needs a description.'
          : picked.some((l) => !(parseDecimalOr(l.quantity) > 0)) ? 'Every line needs a quantity.'
            : picked.some((l) => l.unitCost.trim() === '' || parseDecimalOr(l.unitCost) < 0) ? 'Every line needs its unit cost from the proforma.'
              : null;

  const save = async () => {
    if (problem || !supplier) return;
    setBusy(true);
    try {
      const doc = file ? await ordersService.uploadSupplierDocument(workspaceId, file) : null;
      const res = await ordersService.recordSupplierProforma({
        salesOrderId: salesOrder.id,
        supplierCompanyId: supplier.id,
        reference: reference.trim(),
        issuedOn: issuedOn || null,
        vatPercent: Number(vat),
        currency: salesOrder.currency,
        lines: picked.map((l) => ({
          description: l.description.trim(),
          quantity: parseDecimalOr(l.quantity),
          unit_cost: parseDecimalOr(l.unitCost),
          sales_item_ids: l.salesItemIds,
        })),
        documentPath: doc?.path ?? null,
        documentName: doc?.name ?? null,
      });
      toast({
        title: res.replayed ? 'Already recorded' : 'Proforma recorded',
        description: `${supplier.name} ${reference.trim()} is purchase order ${res.order_number ?? ''} for ${formatMoney(res.total, res.currency)}. Pay it from the order or from the bank feed.`,
      });
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toast({ title: 'Could not record the proforma', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Supplier Proforma</DialogTitle>
          <DialogDescription>
            For sales order {salesOrder.order_number ?? ''}. It becomes a purchase order on this job, so you can pay it now and attach the supplier&apos;s invoice when it arrives.
          </DialogDescription>
        </DialogHeader>

        <FormSection title="Supplier">
          {supplier ? (
            <div className="flex items-center justify-between gap-2 rounded-sm border border-hairline px-3 py-2 text-sm">
              <span>{supplier.name}{supplier.vat_number ? <span className="ml-2 text-xs text-muted-foreground">VAT {supplier.vat_number}</span> : null}</span>
              <Button size="sm" variant="ghost" onClick={() => setSupplier(null)}>Change</Button>
            </div>
          ) : (
            <div className="space-y-2">
              {lineSuppliers.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {lineSuppliers.map((s) => (
                    <Button key={s.id} size="sm" variant="outline" onClick={() => pickSupplier(s)}>{s.name}</Button>
                  ))}
                </div>
              )}
              <div className="relative">
                <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-7" placeholder="Search supplier companies…" value={term} onChange={(e) => setTerm(e.target.value)} />
              </div>
              {opts.length > 0 && (
                <div className="rounded-sm border border-hairline divide-y divide-border/40">
                  {opts.map((o) => (
                    <button key={o.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => pickSupplier(o)}>
                      {o.name}{o.vat_number ? <span className="ml-2 text-xs text-muted-foreground">VAT {o.vat_number}</span> : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {sibling && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-sm border border-hairline bg-surface-sunken px-3 py-2 text-xs">
              <span>
                {Number(vat) === 0 ? 'No VAT is charged, which usually means ' : 'VAT is charged, which usually means '}
                <strong>{sibling.name}</strong>{sibling.vat_number ? ` (VAT ${sibling.vat_number})` : ''} issued this.
              </span>
              <Button size="sm" variant="outline" onClick={() => pickSupplier(sibling)}>Use It</Button>
            </div>
          )}
        </FormSection>

        <FormSection title="Proforma">
          <FormGrid>
            <FormField label="Supplier's Document Number">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. 024340" />
            </FormField>
            <FormField label="Document Date">
              <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
            </FormField>
            <FormField label="VAT">
              <Select value={vat} onValueChange={setVat}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {VAT_RATES.map((r) => <SelectItem key={r} value={String(r)}>{r}%</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Document" optional>
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-sm border border-hairline px-3 text-sm text-muted-foreground hover:bg-muted">
                <Upload className="h-3.5 w-3.5" />
                <span className="truncate">{file ? file.name : 'Attach the PDF'}</span>
                <input type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </FormField>
          </FormGrid>
        </FormSection>

        <FormSection title="Lines" description="Lines sold under the same name are merged. Enter the quantity and unit cost as the proforma states them, net of VAT.">
          <div className="table-scroll rounded-sm border border-hairline">
            <table className="w-full text-sm">
              <thead className="bg-surface-sunken text-[11px] font-semibold text-muted-foreground">
                <tr>
                  <th className="w-8 px-2 py-1.5"><span className="sr-only">Include</span></th>
                  <th className="px-2 py-1.5 text-left">Description</th>
                  <th className="w-28 px-2 py-1.5 text-right">Quantity</th>
                  <th className="w-28 px-2 py-1.5 text-right">Unit Cost</th>
                  <th className="w-28 px-2 py-1.5 text-right">Net</th>
                  <th className="w-8 px-2 py-1.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key} className="border-t border-hairline">
                    <td className="px-2 py-1"><Checkbox checked={l.include} onCheckedChange={(c) => patch(l.key, { include: c === true })} /></td>
                    <td className="px-2 py-1">
                      <Input className="h-8" value={l.description} onChange={(e) => patch(l.key, { description: e.target.value })} />
                      {l.salesItemIds.length > 1 && <span className="text-[11px] text-muted-foreground">{l.salesItemIds.length} sold lines</span>}
                    </td>
                    <td className="px-2 py-1"><Input className="h-8 text-right tabular-nums" inputMode="decimal" value={l.quantity} onChange={(e) => patch(l.key, { quantity: e.target.value })} /></td>
                    <td className="px-2 py-1"><Input className="h-8 text-right tabular-nums" inputMode="decimal" value={l.unitCost} onChange={(e) => patch(l.key, { unitCost: e.target.value })} /></td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {l.include && l.unitCost.trim() !== '' ? formatMoney(round2(parseDecimalOr(l.quantity) * parseDecimalOr(l.unitCost)), salesOrder.currency) : '—'}
                    </td>
                    <td className="px-2 py-1">
                      {l.salesItemIds.length === 0 && (
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Remove line" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <Button size="sm" variant="ghost" onClick={addLine}><Plus className="mr-1 h-3.5 w-3.5" /> Add line</Button>
            <div className="flex items-center gap-3 text-sm tabular-nums">
              <span className="text-muted-foreground">Net {formatMoney(preview.net, salesOrder.currency)}</span>
              <span className="text-muted-foreground">VAT {formatMoney(preview.tax, salesOrder.currency)}</span>
              <Badge variant="neutral">Total {formatMoney(preview.total, salesOrder.currency)}</Badge>
            </div>
          </div>
        </FormSection>

        <DialogFooter className="items-center">
          {problem && <span className="mr-auto text-xs text-muted-foreground">{problem}</span>}
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !!problem}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Record proforma
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
