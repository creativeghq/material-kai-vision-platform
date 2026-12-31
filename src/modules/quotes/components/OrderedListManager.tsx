import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Edit2, Loader2, Plus, RefreshCw, Save, Trash2, X, type LucideIcon } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { FormField, FormSwitchRow } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { HubEmptyState } from '@/components/core/hub';
import { getErrorMessage } from '@/utils/errorText';
import { parseDecimal } from '@/utils/decimal';
import type { DisplayOrder } from '../services/QuotesService';

export interface OrderedItem {
  id: string;
  name: string;
  description?: string | null;
  is_active: boolean;
  display_order: number;
}

export interface OrderedItemInput {
  name: string;
  description: string | null;
  is_active: boolean;
  display_order: number;
  /** Set only when the list has a price. */
  price: number | null;
}

interface FormState { name: string; description: string; price: string; isActive: boolean; displayOrder: string }

export interface OrderedListConfig<T extends OrderedItem> {
  /** Lower case, singular: "timeline step". */
  noun: string;
  nounTitle: string;
  icon: LucideIcon;
  sectionTitle: string;
  sectionSubtitle: string;
  emptyDescription: string;
  namePlaceholder: string;
  load: () => Promise<T[]>;
  create: (input: OrderedItemInput) => Promise<unknown>;
  update: (id: string, input: OrderedItemInput) => Promise<unknown>;
  remove: (id: string) => Promise<void>;
  reorder: (order: DisplayOrder[]) => Promise<void>;
  /** Present = the item carries a price in this currency. */
  price?: { currency: string; of: (item: T) => number; format: (value: number) => string };
  /** An extra column on the full page. */
  extraColumn?: { header: string; cell: (item: T) => React.ReactNode };
  deleteWarning?: (item: T) => string | null;
}

/** Plus one past the last: a new item lands at the end, not tied with the first. */
const nextOrder = (items: OrderedItem[]) => String(items.reduce((max, i) => Math.max(max, i.display_order), -1) + 1);

/** Create, edit, switch off, reorder and delete a short ordered list. A full page, or `embedded` in a side panel. */
export function OrderedListManager<T extends OrderedItem>({ config, embedded, canCreate, canEdit }: {
  config: OrderedListConfig<T>;
  embedded: boolean;
  canCreate: boolean;
  /** False for a row the platform owns: the database refuses the write, so it is not offered. */
  canEdit: (item: T) => boolean;
}) {
  const { toast } = useToast();
  const { noun, icon: Icon, price } = config;
  const [items, setItems] = useState<T[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<T | 'new' | null>(null);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [form, setForm] = useState<FormState>({ name: '', description: '', price: '', isActive: true, displayOrder: '0' });
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      setItems([...await config.load()].sort((a, b) => a.display_order - b.display_order));
      setFailed(false);
    } catch (error) {
      console.error(`[OrderedListManager] loading ${noun}s failed:`, error);
      setFailed(true);
    }
  }, [config, noun]);

  useEffect(() => { void reload(); }, [reload]);

  /** Runs a write, reloads the list, and says what happened. False when it failed. */
  const run = async (write: () => Promise<unknown>, done: string | null, failure: string): Promise<boolean> => {
    setBusy(true);
    try {
      await write();
      if (done) toast({ title: done });
      return true;
    } catch (error) {
      toast({ title: failure, description: getErrorMessage(error), variant: 'destructive' });
      return false;
    } finally {
      await reload();
      setBusy(false);
    }
  };

  const rows = items ?? [];

  const openCreate = () => {
    setForm({ name: '', description: '', price: '', isActive: true, displayOrder: nextOrder(rows) });
    setEditing('new');
  };

  const openEdit = (item: T) => {
    setForm({
      name: item.name,
      description: item.description ?? '',
      price: price ? String(price.of(item)) : '',
      isActive: item.is_active,
      displayOrder: String(item.display_order),
    });
    setEditing(item);
  };

  const save = async () => {
    if (!editing) return;
    const amount = price ? parseDecimal(form.price) : null;
    if (price && (amount == null || amount < 0)) {
      toast({ title: 'Enter a valid price', variant: 'destructive' });
      return;
    }
    const input: OrderedItemInput = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      is_active: form.isActive,
      display_order: parseInt(form.displayOrder, 10) || 0,
      price: amount,
    };
    const saved = editing === 'new'
      ? await run(() => config.create(input), `${config.nounTitle} created`, `Could not create the ${noun}`)
      : await run(() => config.update(editing.id, input), `${config.nounTitle} updated`, `Could not update the ${noun}`);
    if (saved) setEditing(null);
  };

  const remove = async () => {
    if (!deleting) return;
    const { id } = deleting;
    setDeleting(null);
    await run(() => config.remove(id), `${config.nounTitle} deleted`, `Could not delete the ${noun}`);
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...rows];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    const order = next.map((item, i) => ({ item, display_order: i }))
      .filter(({ item, display_order }) => canEdit(item) && item.display_order !== display_order)
      .map(({ item, display_order }) => ({ id: item.id, display_order }));
    void run(() => config.reorder(order), null, `Could not reorder the ${noun}s`);
  };

  const warning = deleting ? config.deleteWarning?.(deleting) : null;
  const columns = 3 + (price ? 1 : 0) + (embedded ? 0 : 2 + (config.extraColumn ? 1 : 0));
  const addButton = canCreate ? <Button size="sm" onClick={openCreate}><Plus />Add {noun}</Button> : undefined;

  const table = failed ? (
    <HubEmptyState
      icon={Icon}
      title={`Could not load the ${noun}s`}
      action={<Button size="sm" variant="outline" onClick={() => void reload()}><RefreshCw />Try again</Button>}
    />
  ) : (
    <div className={embedded ? 'border rounded-lg' : 'bg-card rounded-md border border-hairline'}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            {!embedded && <TableHead>Description</TableHead>}
            {price && <TableHead className="text-right">Price</TableHead>}
            <TableHead>Status</TableHead>
            {!embedded && config.extraColumn && <TableHead>{config.extraColumn.header}</TableHead>}
            {!embedded && <TableHead>Display Order</TableHead>}
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns} className="p-0">
                <HubEmptyState icon={Icon} title={`No ${noun}s yet`} description={config.emptyDescription} action={addButton} />
              </TableCell>
            </TableRow>
          ) : rows.map((item, index) => (
            <TableRow key={item.id}>
              <TableCell>
                <div className="flex items-center gap-2">
                  {canEdit(item) && (
                    <div className="flex flex-col gap-0.5">
                      <Button aria-label="Move up" variant="ghost" size="sm" className="h-5 w-5 p-0"
                        disabled={index === 0 || busy} onClick={() => move(index, -1)}>
                        <ArrowUp className="h-3 w-3" />
                      </Button>
                      <Button aria-label="Move down" variant="ghost" size="sm" className="h-5 w-5 p-0"
                        disabled={index === rows.length - 1 || busy} onClick={() => move(index, 1)}>
                        <ArrowDown className="h-3 w-3" />
                      </Button>
                    </div>
                  )}
                  <span className="font-medium">{item.name}</span>
                </div>
              </TableCell>
              {!embedded && (
                <TableCell className="max-w-md truncate">
                  {item.description || <span className="text-muted-foreground">—</span>}
                </TableCell>
              )}
              {price && <TableCell className="text-right tabular-nums">{price.format(price.of(item))}</TableCell>}
              <TableCell>
                <Badge variant={item.is_active ? 'success' : 'neutral'}>{item.is_active ? 'Active' : 'Inactive'}</Badge>
              </TableCell>
              {!embedded && config.extraColumn && <TableCell>{config.extraColumn.cell(item)}</TableCell>}
              {!embedded && <TableCell className="text-muted-foreground tabular-nums">{item.display_order}</TableCell>}
              <TableCell className="text-right">
                {canEdit(item) ? (
                  <div className="flex justify-end gap-2">
                    <Button aria-label="Edit" variant="ghost" size="sm" onClick={() => openEdit(item)}><Edit2 /></Button>
                    <Button aria-label="Delete" variant="ghost" size="sm" disabled={busy} onClick={() => setDeleting(item)}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"><Trash2 /></Button>
                  </div>
                ) : <span className="text-xs text-muted-foreground">Set by the platform</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );

  const body = items === null && !failed ? (
    <div className="flex items-center justify-center h-48"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
  ) : table;

  const dialogs = (
    <>
      <Dialog open={!!editing} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing === 'new' ? 'Create' : 'Edit'} {config.nounTitle}</DialogTitle>
            <DialogDescription>{config.sectionSubtitle}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <FormField label="Name">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={config.namePlaceholder} />
            </FormField>
            <FormField label="Description" optional>
              <Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </FormField>
            {price && (
              <FormField label={`Price (${price.currency})`}>
                <Input type="text" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0.00" />
              </FormField>
            )}
            <FormField label="Display Order" hint="Lower numbers appear first.">
              <Input type="number" min="0" value={form.displayOrder} onChange={(e) => setForm({ ...form, displayOrder: e.target.value })} />
            </FormField>
            <FormSwitchRow label="Active" detail={`An inactive ${noun} stays here and is no longer offered on quotes.`}
              checked={form.isActive} onCheckedChange={(isActive) => setForm({ ...form, isActive })} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}><X />Cancel</Button>
            <Button onClick={() => void save()} disabled={busy || !form.name.trim() || (!!price && !form.price.trim())}>
              {busy ? <Loader2 className="animate-spin" /> : <Save />}Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {config.nounTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &ldquo;{deleting?.name}&rdquo;? This action cannot be undone.
              {warning && <span className="block mt-2 text-primary">{warning}</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <p className="text-sm text-muted-foreground">{items ? `${rows.length} ${noun}${rows.length === 1 ? '' : 's'} defined` : ''}</p>
          {addButton}
        </div>
        {body}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <SectionHeader title={config.sectionTitle} subtitle={config.sectionSubtitle} actions={addButton} />
      {body}
      {dialogs}
    </div>
  );
}
