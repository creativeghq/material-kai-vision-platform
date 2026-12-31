/** One customer's own discounts, per factory and per category. Each comes off our retail price. */
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Loader2, Percent, Trash2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/core/ui/command';
import { FormField } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { financeService } from '@/modules/finance/services/financeService';
import { priceTermsService, type CustomerPriceTerms, type DiscountRoom, type TermsSubject } from '@/services/priceTermsService';
import { parseDecimal } from '@/utils/decimal';
import { cn } from '@/lib/utils';

interface Option { value: string; label: string }

const Picker: React.FC<{ id: string; value: string; options: Option[]; all: string; noun: string; onChange: (v: string) => void }> = ({
  id, value, options, all, noun, onChange,
}) => {
  const [open, setOpen] = useState(false);
  const pick = (v: string) => { onChange(v); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className={cn('truncate', !value && 'text-muted-foreground')}>{options.find((o) => o.value === value)?.label ?? all}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0" align="start">
        <Command>
          <CommandInput placeholder={`Search ${noun}…`} />
          <CommandList>
            <CommandEmpty><NoneYet>Nothing found.</NoneYet></CommandEmpty>
            <CommandGroup>
              {[{ value: '', label: all }, ...options].map((o) => (
                <CommandItem key={o.value || all} value={`${o.label} ${o.value}`} onSelect={() => pick(o.value)}>
                  <Check className={cn('mr-2 h-4 w-4', value === o.value ? 'opacity-100' : 'opacity-0')} />
                  <span className="truncate">{o.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};

export const CustomerPriceTermsCard: React.FC<{ subject: TermsSubject; subjectId: string }> = ({ subject, subjectId }) => {
  const uid = useId();
  const { toast } = useToast();
  const [data, setData] = useState<CustomerPriceTerms | null>(null);
  const [failed, setFailed] = useState(false);
  const [factories, setFactories] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [factory, setFactory] = useState('');
  const [category, setCategory] = useState('');
  const [pct, setPct] = useState('');
  const [room, setRoom] = useState<DiscountRoom | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try { setData(await priceTermsService.customerTerms(subject, subjectId)); } catch { setFailed(true); }
  }, [subject, subjectId]);
  useEffect(() => { setData(null); void load(); }, [load]);

  const workspaceId = data?.workspace_id;
  const canEdit = !!data?.can_edit;
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    void Promise.all([
      supabase.rpc('list_workspace_makers', { p_workspace_id: workspaceId }),
      financeService.listMaterialCategoryTree(workspaceId).catch(() => []),
    ]).then(([makers, cats]) => {
      if (!live) return;
      setFactories(((makers.data ?? []) as Array<{ factory_name: string; brand_company_id: string | null }>)
        .flatMap((m) => (m.brand_company_id ? [{ value: m.brand_company_id, label: m.factory_name }] : [])));
      setCategories(cats.map((c) => ({ value: c.key, label: c.label.replace(/^[\s↳]+/, '') })));
    });
    return () => { live = false; };
  }, [workspaceId]);

  const value = parseDecimal(pct);
  const valid = value != null && value >= 0 && value <= 100;
  useEffect(() => {
    if (!canEdit || !workspaceId || (!factory && !category)) { setRoom(null); return; }
    let live = true;
    const t = setTimeout(() => {
      priceTermsService.discountRoom(workspaceId, factory || null, category || null, valid ? value : null)
        .then((r) => { if (live) setRoom(r); }).catch(() => { if (live) setRoom(null); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [canEdit, workspaceId, factory, category, valid, value]);

  const categoryLabel = useMemo(() => new Map(categories.map((c) => [c.value, c.label])), [categories]);

  const save = async (term: { factoryId: string | null; categoryKey: string | null; pct: number | null }) => {
    setBusy(true);
    try {
      await priceTermsService.setCustomerTerm(subject, subjectId, term);
      if (term.pct != null) { setFactory(''); setCategory(''); setPct(''); }
      await load();
    } catch (e) {
      toast({ title: 'Could not save the discount', description: (e as { message?: string })?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  if (failed) {
    return (
      <HubEmptyState variant="error" title="The discounts could not be read"
        action={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Try Again</Button>} />
    );
  }
  const most = room?.max_pct == null ? null : Math.max(0, Number(room.max_pct));

  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3">
        <CardTitle className="flex items-center gap-2"><Percent className="h-4 w-4" />Discounts by Factory and Category</CardTitle>
        <p className="text-xs text-muted-foreground">
          Taken off our retail price. A factory discount wins over a category one, and both win over the general discount and the pricing level.
        </p>
      </CardHeader>
      <CardContent className="space-y-4 p-5">
        {!data ? (
          <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : data.terms.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Factory</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Discount</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.terms.map((t) => (
                <TableRow key={t.id}>
                  <TableCell>{t.factory ?? 'All Factories'}</TableCell>
                  <TableCell>{t.category_key ? categoryLabel.get(t.category_key) ?? t.category_key.replace(/_/g, ' ') : 'All Categories'}</TableCell>
                  <TableCell className="text-right tabular-nums">{Number(t.discount_pct)}%</TableCell>
                  <TableCell className="text-right">
                    {canEdit && (
                      <Button size="sm" variant="ghost" disabled={busy} aria-label="Remove this discount"
                        onClick={() => void save({ factoryId: t.factory_company_id, categoryKey: t.category_key, pct: null })}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data && !canEdit && data.terms.length === 0 && (
          <p className="text-sm text-muted-foreground">No special discounts. An owner or admin can add them.</p>
        )}
        {canEdit && (
          <div className="space-y-2">
            <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_7rem_auto]">
              <FormField label="Factory" htmlFor={`${uid}-factory`}>
                <Picker id={`${uid}-factory`} value={factory} options={factories} all="All Factories" noun="factories" onChange={setFactory} />
              </FormField>
              <FormField label="Category" htmlFor={`${uid}-category`}>
                <Picker id={`${uid}-category`} value={category} options={categories} all="All Categories" noun="categories" onChange={setCategory} />
              </FormField>
              <FormField label="Discount %" htmlFor={`${uid}-pct`}>
                <Input id={`${uid}-pct`} inputMode="decimal" value={pct} placeholder="e.g. 20" onChange={(e) => setPct(e.target.value)} />
              </FormField>
              <Button variant="secondary" disabled={busy || !valid || (!factory && !category)}
                onClick={() => void save({ factoryId: factory || null, categoryKey: category || null, pct: value })}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Add'}
              </Button>
            </div>
            {room && room.priced > 0 && most != null && (
              <p className={cn('text-xs', room.below_cost > 0 ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                {room.below_cost > 0
                  ? `${room.below_cost} of ${room.priced} prices would fall below our cost. The most you can give on all of them is ${most}%.`
                  : `The most you can give without selling below our cost is ${most}%.`}
              </p>
            )}
            {room?.priced === 0 && (
              <p className="text-xs text-muted-foreground">
                These products have no cost and retail price saved yet, so the discount cannot be checked against our cost.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default CustomerPriceTermsCard;
