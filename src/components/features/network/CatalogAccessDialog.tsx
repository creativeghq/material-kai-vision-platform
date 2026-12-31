/** Set what one account may see: everything, chosen brands and categories, or only its own products. */
import React, { useEffect, useId, useState } from 'react';
import { Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Label } from '@/components/core/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/core/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  catalogAccessService, type CatalogAccess, type CatalogAccessOptions, type CatalogRule,
} from '@/services/catalogAccessService';

type Choice = 'full' | 'chosen' | 'own';

const CHOICES: Array<{ value: Choice; label: string; hint: string }> = [
  { value: 'full', label: 'Full Catalog', hint: 'Every product you can see yourself.' },
  { value: 'chosen', label: 'Chosen Brands and Categories', hint: 'Only the lines below, plus their own products.' },
  { value: 'own', label: 'Own Products Only', hint: 'Nothing of yours.' },
];

const ANY = '__any__';
const EMPTY: CatalogRule = { factory_name: null, category_id: null };

const choiceOf = (a: CatalogAccess): Choice =>
  a.catalog_access === 'operator_catalog' ? 'full' : a.rules.length ? 'chosen' : 'own';

export const CatalogAccessDialog: React.FC<{
  access: CatalogAccess;
  onClose: () => void;
  onSaved: () => void;
}> = ({ access, onClose, onSaved }) => {
  const uid = useId();
  const { toast } = useToast();
  const [choice, setChoice] = useState<Choice>(choiceOf(access));
  const [rules, setRules] = useState<CatalogRule[]>(access.rules.length ? access.rules : [EMPTY]);
  const [options, setOptions] = useState<CatalogAccessOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    catalogAccessService.options(access.workspace_id)
      .then((o) => { if (live) setOptions(o); })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'The brands could not be loaded.'); });
    return () => { live = false; };
  }, [access.workspace_id]);

  const complete = rules.filter((r) => r.factory_name || r.category_id);
  const patch = (i: number, p: Partial<CatalogRule>) =>
    setRules((prev) => prev.map((r, n) => (n === i ? { ...r, ...p } : r)));

  // A line saved earlier stays readable even when its brand has no product today.
  const brands = [...new Set([...(options?.brands ?? []), ...rules.flatMap((r) => r.factory_name ?? [])])]
    .sort((a, b) => a.localeCompare(b));
  const categories = [...(options?.categories ?? [])];
  for (const r of access.rules) {
    if (r.category_id && !categories.some((c) => c.id === r.category_id)) {
      categories.push({ id: r.category_id, name: r.category_name ?? 'Category' });
    }
  }

  const save = async () => {
    setSaving(true);
    try {
      await catalogAccessService.set(
        access.workspace_id,
        choice === 'full' ? 'operator_catalog' : 'own_products_only',
        choice === 'chosen' ? complete : [],
      );
      toast({ title: `Catalog access updated for ${access.workspace_name}` });
      onSaved();
    } catch (e: unknown) {
      toast({ title: 'Save failed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Catalog Access: {access.workspace_name}</DialogTitle>
          <DialogDescription>
            Used by the assistant, Discover, product pages and Compare. Accounts below this one can never see more.
          </DialogDescription>
        </DialogHeader>

        <RadioGroup value={choice} onValueChange={(v) => setChoice(v as Choice)} aria-label="Catalog access">
          {CHOICES.map((c) => (
            <div key={c.value} className="flex items-start gap-2">
              <RadioGroupItem value={c.value} id={`${uid}-${c.value}`} className="mt-0.5" />
              <Label htmlFor={`${uid}-${c.value}`} className="space-y-0.5">
                <span className="block text-sm font-medium text-foreground">{c.label}</span>
                <span className="block font-normal text-muted-foreground">{c.hint}</span>
              </Label>
            </div>
          ))}
        </RadioGroup>

        {choice === 'chosen' && (
          <div className="space-y-2">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {!options && !error && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            {options && rules.map((rule, i) => (
              <div key={i} className="flex items-center gap-2">
                <Select value={rule.factory_name ?? ANY} onValueChange={(v) => patch(i, { factory_name: v === ANY ? null : v })}>
                  <SelectTrigger aria-label={`Brand, line ${i + 1}`} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY}>Any Brand</SelectItem>
                    {brands.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={rule.category_id ?? ANY} onValueChange={(v) => patch(i, { category_id: v === ANY ? null : v })}>
                  <SelectTrigger aria-label={`Category, line ${i + 1}`} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY}>Any Category</SelectItem>
                    {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button
                  type="button" variant="ghost" size="icon" aria-label={`Remove line ${i + 1}`}
                  disabled={rules.length === 1} onClick={() => setRules((prev) => prev.filter((_, n) => n !== i))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {options && (
              <Button type="button" size="sm" variant="outline" onClick={() => setRules((prev) => [...prev, EMPTY])}>
                <Plus className="h-4 w-4" />Add Line
              </Button>
            )}
            {options && complete.length < rules.length && (
              <p className="text-xs text-muted-foreground">Choose a brand or a category on every line.</p>
            )}
          </div>
        )}

        {access.limited_by.length > 0 && (
          <p className="text-xs text-muted-foreground">Also limited by {access.limited_by.join(', ')}, above this account.</p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={save} disabled={saving || (choice === 'chosen' && (complete.length === 0 || complete.length < rules.length))}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
