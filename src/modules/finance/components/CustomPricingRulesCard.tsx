/**
 * Layer B custom pricing rules. Applied at quote-time on top of the level discount
 * (multiplicative).
 *   • category_extra — a blanket extra % off a category, any customer
 */
import React, { useId, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Percent, Plus, Trash2, SlidersHorizontal } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { financeService } from '@/modules/finance/services/financeService';
import { parseDecimalOr } from '@/utils/decimal';

interface Rule {
  id: string; rule_type: string; category_key: string | null; params: any;
  discount_pct: number; label: string | null; is_active: boolean; sort_order: number;
}

const TYPE_LABELS: Record<string, string> = {
  category_extra: 'Category Extra Discount',
  date_window: 'Seasonal Window (Per Category)',
  cash_payment: 'Paid Upfront (Cash)',
  payment_terms: 'Agreed Payment Terms',
  first_order: "Customer's first order",
  bundle: 'Bought together (bundle)',
};

/**
 * Which rules apply to a LINE and which to the whole DOCUMENT.
 *
 * A line-level rule multiplies into the price of each matching line; a document-level one comes
 * off the order subtotal. Applying one at both levels would take it twice — the reason
 * `cash_payment` was never folded into the line resolver in phase 1.1.
 */
const LINE_LEVEL = new Set(['category_extra', 'date_window']);
const NEEDS_CATEGORY = LINE_LEVEL;

export const CustomPricingRulesCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const uid = useId();
  const { toast } = useToast();
  const [rules, setRules] = useState<Rule[]>([]);
  const [categories, setCategories] = useState<Array<{ key: string; label: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [type, setType] = useState<'category_extra' | 'date_window' | 'cash_payment' | 'payment_terms' | 'first_order' | 'bundle'>('category_extra');
  // `?rule=` opens on one kind of rule: this card is the last of a long section.
  const linkedRule = useSearchParams()[0].get('rule');
  const cardRef = useRef<HTMLDivElement>(null);
  const pctRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (loading || !linkedRule || !(linkedRule in TYPE_LABELS)) return;
    setType(linkedRule as typeof type);
    cardRef.current?.scrollIntoView({ block: 'center' });
  }, [loading, linkedRule]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [terms, setTerms] = useState('');
  const [bundleCats, setBundleCats] = useState<string[]>([]);
  const [cat, setCat] = useState('');
  const [pct, setPct] = useState('');

  const load = async () => {
    try {
      setLoading(true);
      const [rs, cats] = await Promise.all([
        financeService.listCustomRules(workspaceId),
        financeService.listMaterialCategoryTree(workspaceId).catch(() => []),
      ]);
      setRules(rs.filter((r) => r.rule_type in TYPE_LABELS));
      setCategories(cats);
    } catch (err: any) {
      toast({ title: 'Failed to load rules', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [workspaceId]);

  const add = async () => {
    const p = parseDecimalOr(pct, NaN);
    const needsCategory = NEEDS_CATEGORY.has(type);
    if (needsCategory && !cat) { toast({ title: 'Pick a category', variant: 'destructive' }); return; }
    if (!Number.isFinite(p) || p < 0) { toast({ title: 'Enter a discount %', variant: 'destructive' }); return; }

    const params: any = {};
    if (type === 'date_window') {
      // A window with neither bound is category_extra wearing a different name — the resolver
      // refuses it, so the form refuses it here rather than saving a rule that never fires.
      if (!from && !to) { toast({ title: 'Give the window a start or an end', variant: 'destructive' }); return; }
      if (from) params.from = from;
      if (to) params.to = to;
    }
    if (type === 'payment_terms') {
      if (!/^\d+$/.test(terms.trim())) { toast({ title: 'Enter the payment terms in days', variant: 'destructive' }); return; }
      params.terms = String(Number(terms));
    }
    if (type === 'bundle') {
      const required = bundleCats.filter(Boolean);
      // One category is not a bundle; it is a category discount, which already exists.
      if (required.length < 2) { toast({ title: 'A bundle needs at least two categories', variant: 'destructive' }); return; }
      params.required = required;
    }

    setBusy(true);
    try {
      await financeService.upsertCustomRule({ workspaceId, ruleType: type, categoryKey: needsCategory ? cat : null, params, discountPct: p, sortOrder: rules.length });
      setCat(''); setPct(''); setFrom(''); setTo(''); setTerms(''); setBundleCats([]); await load();
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const remove = async (id: string) => {
    if (!confirm('Delete this pricing rule? Prices that use it change at once.')) return;
    try { await financeService.deleteCustomRule(id); await load(); }
    catch (err: any) { toast({ title: 'Delete failed', description: err?.message, variant: 'destructive' }); }
  };

  const describe = (r: Rule) => {
    if (r.rule_type === 'cash_payment') return `Paid upfront → ${r.discount_pct}% off the whole order`;
    if (r.rule_type === 'payment_terms') return `Customers on ${r.params?.terms ?? 'any'} days to pay → ${r.discount_pct}% off the whole order`;
    if (r.rule_type === 'first_order') return `A customer's first order → ${r.discount_pct}% off the whole order`;
    if (r.rule_type === 'bundle') return `${(r.params?.required ?? []).join(' + ') || '?'} bought together → ${r.discount_pct}% off the whole order`;
    if (r.rule_type === 'date_window') {
      const c = String(r.category_key ?? '').replace(/_/g, ' ');
      const window = [r.params?.from, r.params?.to].filter(Boolean).join(' → ') || 'no window';
      return `${c}: ${r.discount_pct}% off (${window})`;
    }
    const c = String(r.category_key ?? '').replace(/_/g, ' ');
    return `${c}: ${r.discount_pct}% off (all customers)`;
  };

  return (
    <Card ref={cardRef}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><SlidersHorizontal className="h-4 w-4" /> Custom Pricing Rules</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Extra discounts on top of the customer's level discount (all ex-VAT). For customers who pay before delivery, pick Paid Upfront (Cash).
        </p>

        {loading ? (
          <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : rules.length === 0 ? (
          <HubEmptyState
            className="py-6"
            title="No custom rules yet"
            action={(
              <Button size="sm" variant="outline" onClick={() => { setType('cash_payment'); pctRef.current?.focus(); }}>
                <Percent className="mr-1.5 h-4 w-4" />Add a paid upfront discount
              </Button>
            )}
          />
        ) : (
          <div className="space-y-2">
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between border-b border-hairline pb-2.5 pt-0.5 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-xs capitalize">{TYPE_LABELS[r.rule_type] ?? r.rule_type}</span>
                  <span className="truncate capitalize">{describe(r)}</span>
                </div>
                <button aria-label="Delete" type="button" className="text-muted-foreground hover:text-destructive" onClick={() => remove(r.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-[1fr_1fr_auto_auto_auto] sm:items-end">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-type`} className="text-xs">Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as any)}>
              <SelectTrigger id={`${uid}-type`} className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="category_extra">Category Extra</SelectItem>
                <SelectItem value="date_window">Seasonal Window</SelectItem>
                <SelectItem value="payment_terms">Payment Terms</SelectItem>
                <SelectItem value="first_order">First Order</SelectItem>
                <SelectItem value="bundle">Bought Together</SelectItem>
                <SelectItem value="cash_payment">Paid Upfront (Cash)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {NEEDS_CATEGORY.has(type) && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-cat`} className="text-xs">Category</Label>
              <Select value={cat} onValueChange={setCat} disabled={categories.length === 0}>
                <SelectTrigger id={`${uid}-cat`} className="h-8 text-xs">
                  <SelectValue placeholder={categories.length === 0 ? 'No categories' : 'Category'} />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c.key} value={c.key} className="capitalize whitespace-pre">{c.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {type === 'date_window' && (
            <>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-from`} className="text-xs">From</Label>
                <Input id={`${uid}-from`} className="h-8 w-36 text-xs" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${uid}-to`} className="text-xs">To</Label>
                <Input id={`${uid}-to`} className="h-8 w-36 text-xs" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            </>
          )}
          {type === 'payment_terms' && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-terms`} className="text-xs">Terms (Days)</Label>
              <Input id={`${uid}-terms`} className="h-8 w-32 text-xs" value={terms} onChange={(e) => setTerms(e.target.value)} inputMode="numeric" placeholder="7" />
            </div>
          )}
          {type === 'bundle' && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-bought-together`} className="text-xs">Bought Together</Label>
              <Select value="" onValueChange={(v) => setBundleCats((prev) => (prev.includes(v) ? prev : [...prev, v]))}>
                <SelectTrigger id={`${uid}-bought-together`} className="h-8 w-44 text-xs">
                  <SelectValue placeholder={bundleCats.length ? bundleCats.join(' + ') : 'Add categories'} />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c.key} value={c.key} className="capitalize whitespace-pre">{c.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor={`${uid}-pct`} className="text-xs">% off</Label>
            <Input ref={pctRef} id={`${uid}-pct`} className="h-8 w-20 text-xs" type="text" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="0" />
          </div>
          <Button size="sm" variant="outline" onClick={add} disabled={busy || (NEEDS_CATEGORY.has(type) && !cat)}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}Add rule
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
