import React, { useEffect, useId, useState } from 'react';
import { Loader2, X, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/modules/finance/services/financeService';
import { financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { parseDecimal } from '@/utils/decimal';

export interface MoneyToIncomeInput { amount: number; categoryId: string | null; notes: string | null }

/** One line of the figures the decision rests on. */
export const FigureLine: React.FC<{ label: string; value: number; currency: string; minus?: boolean }> = ({ label, value, currency, minus }) => (
  <div className="flex items-center justify-between">
    <span className="text-muted-foreground">{label}</span>
    <span className="tabular-nums">{minus ? '−' : ''}{formatMoney(value, currency)}</span>
  </div>
);

export const FigureTotal: React.FC<{ label: string; value: number; currency: string }> = ({ label, value, currency }) => (
  <div className="flex items-center justify-between border-t border-hairline pt-1 font-semibold">
    <span>{label}</span>
    <span className="tabular-nums text-foreground">{formatMoney(value, currency)}</span>
  </div>
);

/** What allocating profit does and does not do. Shared by the order and the party dialog. */
export const ProfitFootnote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <>
    <p className="text-xs text-muted-foreground">{children}</p>
    <p className="text-xs text-muted-foreground">
      To take it out of the bank, record a money-out payment in the <strong>Profit split</strong>{' '}
      category. Reports then show what you have claimed against what you have actually drawn.
    </p>
  </>
);

/**
 * Move an amount, up to a ceiling, into an income category: allocate profit, or release a credit.
 * `onSave` does the write and returns the toast; the server re-reads the real ceiling.
 */
export const MoneyToIncomeDialog: React.FC<{
  workspaceId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: React.ReactNode;
  available: number;
  loading?: boolean;
  loadError?: string | null;
  figures: React.ReactNode;
  footnote: React.ReactNode;
  amountLabel?: string;
  amountHint: string;
  categoryLabel?: string;
  categoryHint?: string;
  notePlaceholder: string;
  overLimit: { title: string; description: string };
  failureTitle: string;
  confirmLabel: (amount: number | null) => string;
  confirmIcon: LucideIcon;
  onSave: (input: MoneyToIncomeInput) => Promise<{ title: string; description?: string }>;
  onDone: () => void;
}> = ({
  workspaceId, open, onOpenChange, title, description, available, loading = false, loadError = null,
  figures, footnote, amountLabel = 'Amount', amountHint, categoryLabel = 'Category', categoryHint, notePlaceholder,
  overLimit, failureTitle, confirmLabel, confirmIcon: ConfirmIcon, onSave, onDone,
}) => {
  const uid = useId();
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setAmount(available > 0 ? available.toFixed(2) : '');
  }, [open, available]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setNotes('');
    setCategoriesFailed(false);
    financeCategoriesService.list(workspaceId)
      .then((all) => {
        if (cancelled) return;
        const income = all.filter((c) => c.kind === 'income' || c.kind === 'both');
        setCategories(income);
        setCategoryId((cur) => (income.some((c) => c.id === cur) ? cur : income[0]?.id ?? ''));
      })
      .catch(() => {
        if (cancelled) return;
        setCategories([]);
        setCategoryId('');
        setCategoriesFailed(true);
      });
    return () => { cancelled = true; };
  }, [open, workspaceId]);

  const parsed = parseDecimal(amount);

  const save = async () => {
    if (parsed == null || parsed <= 0) { toast({ title: 'Enter an amount', variant: 'destructive' }); return; }
    if (parsed > available + 0.005) { toast({ ...overLimit, variant: 'destructive' }); return; }
    setBusy(true);
    try {
      toast(await onSave({ amount: parsed, categoryId: categoryId || null, notes: notes.trim() || null }));
      onDone();
      onOpenChange(false);
    } catch (err: unknown) {
      toast({ title: failureTitle, description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-8 text-center"><Loader2 className="h-4 w-4 animate-spin inline" /></div>
        ) : loadError ? (
          <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary">
            {loadError}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-md border border-hairline bg-tile px-3 py-2 text-sm space-y-1">{figures}</div>

            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-amount`} className="text-xs">{amountLabel}</Label>
              <Input id={`${uid}-amount`} type="text" inputMode="decimal" value={amount} placeholder="0.00"
                onChange={(e) => setAmount(e.target.value)} className="text-right tabular-nums" />
              <p className="text-xs text-muted-foreground">{amountHint}</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-category-id`} className="text-xs">{categoryLabel}</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger id={`${uid}-category-id`}>
                  <SelectValue placeholder={categoriesFailed ? 'Could not load the categories' : categories.length ? 'Pick a category' : 'No income categories'} />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {categoryHint && <p className="text-xs text-muted-foreground">{categoryHint}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-notes`} className="text-xs">Note (optional)</Label>
              <Textarea id={`${uid}-notes`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={notePlaceholder} />
            </div>

            {footnote}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}><X />Cancel</Button>
          <Button onClick={save} disabled={busy || loading || !!loadError || available <= 0.005}>
            {busy ? <Loader2 className="animate-spin" /> : <ConfirmIcon />}
            {confirmLabel(parsed)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
