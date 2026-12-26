/** A factory's ingested price lists: the agreed discount, how our retail is set, and the prices themselves. */
import React, { useCallback, useEffect, useId, useState } from 'react';
import { FileText, Loader2, FilterX, RefreshCw, X } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { TablePagination } from '@/components/core/ui/table-pagination';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import {
  formatDiscounts, parseDiscounts, priceTermsService,
  type AppliedPrice, type FactoryPriceRow, type FactoryPricing, type PriceListInfo, type PriceSupplier,
} from '@/services/priceTermsService';
import { formatMoney, parseDecimal } from '@/utils/decimal';

interface Props {
  workspaceId: string;
  /** The factory in the CRM. Without it only the lists and their discounts are shown. */
  companyId?: string;
  supplier?: string;
  onChanged?: () => void;
}

type Saved = (title: string) => Promise<void>;

const PAGE = 20;
const ANY = '__any__';
const errorText = (e: unknown) => (e as { message?: string })?.message;
const listName = (title: string) => title.replace(/^pricing-/, '').replace(/-/g, ' ').replace(/\b(\d{4}) \1$/, '$1');

export const FactoryPricePanel: React.FC<Props> = ({ workspaceId, companyId, supplier, onChanged }) => {
  const { toast } = useToast();
  const [data, setData] = useState<FactoryPricing | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try { setData(await priceTermsService.factory(workspaceId, { companyId, supplier })); } catch { setFailed(true); }
  }, [workspaceId, companyId, supplier]);
  useEffect(() => { setData(null); void load(); }, [load]);

  /** Prices taken from the list follow it, so a new discount reaches them at once. */
  const afterChange: Saved = async (title) => {
    if (companyId && (data?.applied ?? 0) > 0) {
      const done = await priceTermsService.apply(workspaceId, companyId, { dryRun: false, onlyApplied: true });
      const changed = done.filter((r) => r.status === 'change').length;
      toast({ title, description: `${changed} product ${changed === 1 ? 'price' : 'prices'} updated to match.` });
    } else {
      toast({ title });
    }
    await load();
    onChanged?.();
  };

  if (failed) {
    return (
      <HubEmptyState variant="error" title="The price lists could not be read"
        action={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try again</Button>} />
    );
  }
  if (!data) return <div className="flex justify-center py-8"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  const link = companyId && <LinkPriceLists workspaceId={workspaceId} companyId={companyId} data={data} onSaved={afterChange} />;
  if (data.lists.length === 0) return <>{link}</>;

  return (
    <div className="space-y-4">
      <ListsCard workspaceId={workspaceId} data={data} onSaved={afterChange} />
      {companyId && data.products > 0 && (
        <SellingCard key={`${data.retail_basis}|${data.markup_pct}|${data.price_label}`}
          workspaceId={workspaceId} companyId={companyId} data={data} onSaved={afterChange}
          onApplied={async () => { await load(); onChanged?.(); }} />
      )}
      <PricesCard workspaceId={workspaceId} data={data} />
      {link}
    </div>
  );
};

const useSaver = (onSaved: Saved) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (title: string, work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); await onSaved(title); } catch (e) {
      toast({ title: 'Could not save', description: errorText(e), variant: 'destructive' });
    } finally { setBusy(false); }
  };
  return { busy, run };
};

const ListsCard: React.FC<{ workspaceId: string; data: FactoryPricing; onSaved: Saved }> = ({ workspaceId, data, onSaved }) => (
  <Card>
    <CardHeader className="border-b border-hairline px-5 py-3">
      <CardTitle className="text-base">Price Lists and Our Discount</CardTitle>
      <p className="text-xs text-muted-foreground">
        What the factory takes off its list price for us. For steps, type them in order, like 50+10. Only owners and admins see this.
      </p>
    </CardHeader>
    <CardContent className="p-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Price List</TableHead>
            <TableHead className="text-right">Prices</TableHead>
            <TableHead>Printed Prices Are</TableHead>
            <TableHead>Our Discount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.lists.map((l) => <ListRow key={l.doc_id} workspaceId={workspaceId} list={l} onSaved={onSaved} />)}
        </TableBody>
      </Table>
      {data.suppliers.map((s) => (
        <SupplierDefault key={s} workspaceId={workspaceId} supplier={s} named={data.suppliers.length > 1} onSaved={onSaved} />
      ))}
    </CardContent>
  </Card>
);

const ListRow: React.FC<{ workspaceId: string; list: PriceListInfo; onSaved: Saved }> = ({ workspaceId, list, onSaved }) => {
  const stored = list.discount.percents.map(Number).join('+');
  const [text, setText] = useState(stored);
  useEffect(() => { setText(stored); }, [stored]);
  const { busy, run } = useSaver(onSaved);
  const parsed = parseDiscounts(text);
  const name = listName(list.title);
  const set = (title: string, change: { percents?: number[]; role?: PriceListInfo['role'] }) =>
    void run(title, () => priceTermsService.setListTerms(workspaceId, list.supplier, list.doc_id, change));

  return (
    <TableRow>
      <TableCell className="min-w-[14rem]">
        <div className="text-sm font-medium">{name}</div>
        <div className="text-xs text-muted-foreground">{[list.supplier, list.effective_date].filter(Boolean).join(' · ')}</div>
      </TableCell>
      <TableCell className="text-right tabular-nums">{list.prices}</TableCell>
      <TableCell>
        <Select value={list.role} disabled={busy} onValueChange={(role) => set('Price list updated', { role: role as PriceListInfo['role'] })}>
          <SelectTrigger className="h-8 w-[11rem]" aria-label={`Type of prices in ${name}`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="list_net">List Prices</SelectItem>
            <SelectItem value="purchase_net">Our Net Prices</SelectItem>
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        {list.role === 'purchase_net' ? (
          <span className="text-xs text-muted-foreground">Already net</span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-8 w-28" value={text} placeholder="e.g. 50" aria-label={`Our discount on ${name}`}
              onChange={(e) => setText(e.target.value)} />
            {text !== stored && (
              <Button size="sm" variant="secondary" disabled={busy || !parsed}
                onClick={() => set(`Discount saved for ${name}`, { percents: parsed ?? [] })}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
              </Button>
            )}
            {text === stored && !stored && list.discount.item_rules === 0 && <Badge variant="warning">Cost Unknown</Badge>}
            {list.discount.item_rules > 0 && (
              <span className="text-xs text-muted-foreground">
                {list.discount.item_rules} {list.discount.item_rules === 1 ? 'item group has its' : 'item groups have their'} own discount
              </span>
            )}
          </div>
        )}
      </TableCell>
    </TableRow>
  );
};

const SupplierDefault: React.FC<{ workspaceId: string; supplier: string; named: boolean; onSaved: Saved }> = ({
  workspaceId, supplier, named, onSaved,
}) => {
  const uid = useId();
  const [text, setText] = useState('');
  const { busy, run } = useSaver(onSaved);
  const parsed = parseDiscounts(text);
  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-hairline px-4 py-3">
      <FormField label={named ? `Default Discount, ${supplier}` : 'Default Discount'} htmlFor={uid}>
        <Input id={uid} className="h-8 w-28" value={text} placeholder="e.g. 50" onChange={(e) => setText(e.target.value)} />
      </FormField>
      <Button size="sm" variant="outline" disabled={busy || !text.trim() || !parsed}
        onClick={() => void run('Default discount saved', async () => {
          await priceTermsService.setListTerms(workspaceId, supplier, null, { percents: parsed ?? [] });
          setText('');
        })}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Set default'}
      </Button>
      <p className="basis-full text-xs text-muted-foreground">Used on lists without their own discount, and on new lists from this supplier.</p>
    </div>
  );
};

const SellingCard: React.FC<{
  workspaceId: string; companyId: string; data: FactoryPricing; onSaved: Saved; onApplied: () => Promise<void>;
}> = ({ workspaceId, companyId, data, onSaved, onApplied }) => {
  const uid = useId();
  const { toast } = useToast();
  const [basis, setBasis] = useState(data.retail_basis);
  const [markup, setMarkup] = useState(data.markup_pct == null ? '' : String(data.markup_pct));
  const [label, setLabel] = useState(data.price_label ?? ANY);
  const { busy, run } = useSaver(onSaved);
  const [progress, setProgress] = useState<string | null>(null);
  const [preview, setPreview] = useState<AppliedPrice[] | null>(null);

  const markupPct = markup.trim() ? parseDecimal(markup) : null;
  const badMarkup = (markup.trim() !== '' && (markupPct == null || markupPct < 0)) || (basis === 'markup' && markupPct == null);
  const savedMarkup = data.markup_pct == null ? null : Number(data.markup_pct);
  const dirty = basis !== data.retail_basis || markupPct !== savedMarkup || label !== (data.price_label ?? ANY);
  const labels = [...new Set(data.lists.flatMap((l) => l.labels))].filter(Boolean).sort();

  const go = async (dryRun: boolean) => {
    setProgress('0%');
    try {
      const rows = await priceTermsService.apply(workspaceId, companyId, {
        dryRun, onProgress: (done, total) => setProgress(`${Math.round((done / Math.max(total, 1)) * 100)}%`),
      });
      if (dryRun) { setPreview(rows); return; }
      setPreview(null);
      const n = rows.filter((r) => r.status === 'new' || r.status === 'change').length;
      toast({ title: `${n} product ${n === 1 ? 'price' : 'prices'} saved` });
      await onApplied();
    } catch (e) {
      toast({ title: dryRun ? 'The check did not finish' : 'Not every price was saved', description: errorText(e), variant: 'destructive' });
    } finally { setProgress(null); }
  };

  const count = (...s: AppliedPrice['status'][]) => preview?.filter((r) => s.includes(r.status)).length ?? 0;
  const ready = count('new', 'change');
  const noRetail = savedMarkup == null && !!preview?.some((r) => (r.status === 'new' || r.status === 'change') && r.retail == null);

  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3">
        <CardTitle className="text-base">Our Selling Price</CardTitle>
        <p className="text-xs text-muted-foreground">
          {data.priced} of {data.products} products from this factory have a price. Customer discounts come off this retail price.
        </p>
      </CardHeader>
      <CardContent className="space-y-4 p-5">
        <FormGrid cols={3}>
          <FormField label="Retail Price Is" htmlFor={`${uid}-basis`}>
            <Select value={basis} onValueChange={(v) => setBasis(v as FactoryPricing['retail_basis'])}>
              <SelectTrigger id={`${uid}-basis`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="list_price">The Factory List Price</SelectItem>
                <SelectItem value="markup">Our Cost Plus a Margin</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={basis === 'markup' ? 'Margin on Cost %' : 'Margin on Cost % (optional)'} htmlFor={`${uid}-markup`}
            hint={basis === 'markup' ? undefined : 'Used only where the factory prints no list price.'}>
            <Input id={`${uid}-markup`} inputMode="decimal" value={markup} placeholder="e.g. 40" onChange={(e) => setMarkup(e.target.value)} />
          </FormField>
          <FormField label="Price Level We Buy At" htmlFor={`${uid}-label`}
            hint="For lists that print several prices for one item, such as pallet and picking.">
            <Select value={label} onValueChange={setLabel}>
              <SelectTrigger id={`${uid}-label`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any</SelectItem>
                {labels.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        </FormGrid>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!dirty || badMarkup || busy}
            onClick={() => void run('Selling price rule saved', () => priceTermsService.saveFactoryTerms(workspaceId, companyId, {
              retailBasis: basis, markupPct, priceLabel: label === ANY ? null : label,
              suppliers: data.linked_by_hand ? data.suppliers : null,
            }))}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
          </Button>
          <Button size="sm" variant="outline" disabled={dirty || !!progress} onClick={() => void go(true)}>
            {progress ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />{progress}</> : 'Check product prices'}
          </Button>
        </div>

        {preview && (
          <section className="rounded-md border border-hairline">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2">
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{ready} ready to save.</span>{' '}
                {count('same')} already correct, {count('choose')} with several possible prices, {count('typed')} typed by hand and kept,{' '}
                {count('none')} not in the list.
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setPreview(null)}><X />Close</Button>
                <Button size="sm" variant="secondary" disabled={!ready || !!progress} onClick={() => void go(false)}>
                  Save {ready} {ready === 1 ? 'price' : 'prices'}
                </Button>
              </div>
            </div>
            {noRetail && (
              <p className="border-b border-hairline px-3 py-2 text-xs font-medium">
                Some products have no list price and no margin is set, so they get a cost but no selling price.
              </p>
            )}
            <PreviewTable rows={preview.filter((r) => r.status !== 'same' && r.status !== 'none')} />
          </section>
        )}
      </CardContent>
    </Card>
  );
};

const STATUS: Record<AppliedPrice['status'], { label: string; variant: 'success' | 'info' | 'warning' | 'neutral' }> = {
  new: { label: 'New', variant: 'success' },
  change: { label: 'Change', variant: 'info' },
  choose: { label: 'Choose by Hand', variant: 'warning' },
  typed: { label: 'Typed, Kept', variant: 'neutral' },
  same: { label: 'Correct', variant: 'neutral' },
  none: { label: 'Not in List', variant: 'neutral' },
};

const money = (v: number | null | undefined, currency = 'EUR') => (v == null ? '—' : formatMoney(v, currency));

const PreviewTable: React.FC<{ rows: AppliedPrice[] }> = ({ rows }) => {
  const [page, setPage] = useState(1);
  if (rows.length === 0) return null;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Price List Item</TableHead>
            <TableHead className="text-right">Our Cost</TableHead>
            <TableHead className="text-right">Retail</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice((page - 1) * PAGE, page * PAGE).map((r) => (
            <TableRow key={`${r.product_id}|${r.variant}`}>
              <TableCell className="font-medium">
                {r.name}{r.variant && <span className="text-muted-foreground"> {r.variant.split('=')[1]}</span>}
              </TableCell>
              <TableCell><Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge></TableCell>
              <TableCell className="min-w-[14rem] text-xs text-muted-foreground">
                {r.options ? r.options.map((o) => `${o.item} (${money(o.list ?? o.cost, r.currency)})`).join('; ') : r.item}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {money(r.status === 'typed' ? r.old_cost : r.cost, r.currency)}
                {r.status === 'change' && r.old_cost != null && (
                  <div className="text-xs text-muted-foreground">was {money(r.old_cost, r.currency)}</div>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{money(r.status === 'typed' ? r.old_retail : r.retail, r.currency)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <TablePagination page={page} pageSize={PAGE} total={rows.length} onPageChange={setPage} label="products" />
    </>
  );
};

const PricesCard: React.FC<{ workspaceId: string; data: FactoryPricing }> = ({ workspaceId, data }) => {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [doc, setDoc] = useState(ANY);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ total: number; rows: FactoryPriceRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    let live = true;
    setFailed(false);
    priceTermsService.search(workspaceId, data.suppliers, {
      docId: doc === ANY ? null : doc, search: query, limit: PAGE, offset: (page - 1) * PAGE,
    }).then((r) => { if (live) setResult(r); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [workspaceId, data, doc, query, page, attempt]);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 border-b border-hairline px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="text-base">Factory Prices</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Input className="h-8 w-56" value={search} placeholder="Search item, code or size" aria-label="Search the price lists"
            onChange={(e) => setSearch(e.target.value)} />
          {data.lists.length > 1 && (
            <Select value={doc} onValueChange={(v) => { setDoc(v); setPage(1); }}>
              <SelectTrigger className="h-8 w-56" aria-label="Price list"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>All Price Lists</SelectItem>
                {data.lists.map((l) => <SelectItem key={l.doc_id} value={l.doc_id}>{listName(l.title)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {failed ? (
          <HubEmptyState variant="error" title="The prices could not be read"
            action={<Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}><RefreshCw />Try again</Button>} />
        ) : !result ? (
          <div className="flex justify-center py-8"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : result.rows.length === 0 ? (
          <HubEmptyState variant="filtered" title="No price matches"
            action={<Button size="sm" variant="outline" onClick={() => { setSearch(''); setDoc(ANY); }}><FilterX />Clear filters</Button>} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Price Level</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">List Price</TableHead>
                  <TableHead className="text-right">Discount</TableHead>
                  <TableHead className="text-right">Our Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((r) => (
                  <TableRow key={r.row_id}>
                    <TableCell className="min-w-[16rem] text-xs font-medium">
                      {r.item_text} {r.grade !== 'standard' && <Badge variant="warning">Second Quality</Badge>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.price_label ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.unit ?? 'Not stated'}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.list_price, r.currency)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.discounts.length ? formatDiscounts(r.discounts) : '—'}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{money(r.net_cost, r.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination page={page} pageSize={PAGE} total={result.total} onPageChange={setPage} label="prices" />
          </>
        )}
      </CardContent>
    </Card>
  );
};

/** For a factory whose lists come from a supplier with another name, such as an agent. */
const LinkPriceLists: React.FC<{ workspaceId: string; companyId: string; data: FactoryPricing; onSaved: Saved }> = ({
  workspaceId, companyId, data, onSaved,
}) => {
  const { toast } = useToast();
  const [all, setAll] = useState<PriceSupplier[] | null>(null);
  const [search, setSearch] = useState('');
  const { busy, run } = useSaver(onSaved);

  const open = () => priceTermsService.suppliers(workspaceId).then(setAll)
    .catch((e) => toast({ title: 'The suppliers could not be read', description: errorText(e), variant: 'destructive' }));
  const toggle = (s: string) => {
    const next = data.suppliers.includes(s) ? data.suppliers.filter((x) => x !== s) : [...data.suppliers, s];
    void run('Linked price lists updated', () => priceTermsService.saveFactoryTerms(workspaceId, companyId, {
      retailBasis: data.retail_basis, markupPct: data.markup_pct, priceLabel: data.price_label, suppliers: next.length ? next : null,
    }));
  };

  if (!all) {
    if (data.lists.length) return <Button size="sm" variant="outline" onClick={() => void open()}>Change linked price lists</Button>;
    return (
      <HubEmptyState icon={FileText} title="No price list is linked to this factory"
        description="If its prices come from an agent or another company, choose that price list here."
        action={<Button size="sm" variant="outline" onClick={() => void open()}>Choose a price list</Button>} />
    );
  }
  const words = search.trim().toLowerCase();
  const shown = all.filter((s) => data.suppliers.includes(s.supplier) || (words && s.supplier.toLowerCase().includes(words))).slice(0, 12);
  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3"><CardTitle className="text-base">Linked Price Lists</CardTitle></CardHeader>
      <CardContent className="space-y-2 p-5">
        <Input value={search} placeholder="Search the supplier of the price list" aria-label="Search suppliers with a price list"
          onChange={(e) => setSearch(e.target.value)} />
        {shown.map((s) => (
          <div key={s.supplier} className="flex items-center justify-between gap-2 border-b border-hairline py-1.5 text-sm last:border-0">
            <span>{s.supplier} <span className="text-xs text-muted-foreground">{s.prices} prices</span></span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => toggle(s.supplier)}>
              {data.suppliers.includes(s.supplier) ? 'Unlink' : 'Link'}
            </Button>
          </div>
        ))}
        {words && shown.length === 0 && <p className="text-xs text-muted-foreground">No supplier with a price list has that name.</p>}
      </CardContent>
    </Card>
  );
};

export default FactoryPricePanel;
