/**
 * Project Purchase Items — made-to-order doors / windows (and other custom purchases) with a
 * structured measurement spec and a PDF generator (combined schedule + per-item spec sheets).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import {
  Hammer, Loader2, Plus, Trash2, Pencil, Sparkles, FileDown, Search, X, DoorOpen, Square, Package, ShoppingCart,
} from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useConnectEmailGate } from '@/modules/email/hooks/useConnectEmailGate';
import {
  projectsService,
  purchaseItemSpecSummary,
  PURCHASE_ITEM_TYPES,
  type PurchaseItemType,
  type PurchaseItemDetails,
  type ProjectPurchaseItem,
  type ProjectRoom,
} from '../../services/projectsService';
import { HubEmptyState } from '@/components/core/hub';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Link } from 'react-router-dom';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { humanizeLabel } from '@/utils/humanize';
import { getErrorMessage } from '@/utils/errorText';

const TYPE_LABELS: Record<string, string> = { door: 'Door', window: 'Window', other: 'Other' };
const TYPE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  door: DoorOpen, window: Square, other: Package,
};

const money = (n: number | null | undefined, c: string | null | undefined) => formatMoney(n, c ?? 'EUR');

// The spec summary now lives in the service: the purchase ORDER line needs the same string, and
// a supplier reading "Front door" with no size cannot make anything. Two versions of "how do we
// describe this item" is how the row and the PO come to disagree about what was ordered.
const specSummary = purchaseItemSpecSummary;

export const PurchaseItemsTab: React.FC<{
  projectId: string; workspaceId?: string | null; projectName: string; canFinance?: boolean; onChanged?: () => void;
}> = ({ projectId, workspaceId, projectName, canFinance = false, onChanged }) => {
  const { toast } = useToast();
  const { handleEmailSendError, connectEmailGate } = useConnectEmailGate();
  const [rows, setRows] = useState<ProjectPurchaseItem[]>([]);
  const [rooms, setRooms] = useState<ProjectRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [raising, setRaising] = useState(false);

  /**
   * Raise one purchase order per supplier from the selected items.
   *
   * The result is REPORTED in full, including what was not raised. An item with no supplier or no
   * unit cost is left alone deliberately — reporting "3 ordered" while silently dropping the
   * fourth is how a missing line reaches fitting day.
   */
  const raiseOrders = async () => {
    if (selected.size === 0) return;
    setRaising(true);
    try {
      const res = await projectsService.raisePurchaseOrders(projectId, [...selected]);
      setSelected(new Set());
      await load();
      onChanged?.();
      const made = res.orders.length;
      const lines = res.orders.reduce((n, o) => n + o.itemCount, 0);
      if (made === 0) {
        toast({
          title: 'Nothing could be ordered',
          description: res.skipped.map((k) => `${k.name}: ${k.reason}`).join(' · '),
          variant: 'destructive',
        });
      } else {
        toast({
          title: `${made} purchase order${made === 1 ? '' : 's'} raised`,
          description: [
            `${lines} item${lines === 1 ? '' : 's'} ordered.`,
            res.skipped.length
              ? `Not ordered — ${res.skipped.map((k) => `${k.name} (${k.reason})`).join('; ')}`
              : null,
          ].filter(Boolean).join(' '),
        });
      }
    } catch (err: any) {
      toast({ title: 'Failed to raise the purchase order', description: err?.message, variant: 'destructive' });
    } finally { setRaising(false); }
  };
  const [dialogItem, setDialogItemRaw] = useState<ProjectPurchaseItem | 'new' | null>(null);
  const setDialogItem = (next: ProjectPurchaseItem | 'new' | null) => {
    if (next && !workspaceId) {
      toast({ title: 'This project has no workspace — purchase items need one.', variant: 'destructive' });
      return;
    }
    setDialogItemRaw(next);
  };
  const [sheetMode, setSheetMode] = useState<'both' | 'schedule' | 'per_item' | 'order'>('both');
  const [generatingSheet, setGeneratingSheet] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [items, rm] = await Promise.all([
        projectsService.listPurchaseItems(projectId),
        projectsService.listRooms(projectId),
      ]);
      setRows(items);
      setRooms(rm);
    } catch (error) {
      toast({ title: 'Could not load purchase items', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [projectId, toast]);
  useEffect(() => { load(); }, [load]);

  const genImage = async (item: ProjectPurchaseItem) => {
    setBusy(item.id);
    try {
      const url = await projectsService.generatePurchaseItemImage(item.id);
      setRows(prev => prev.map(r => r.id === item.id ? { ...r, design_image_url: url } : r));
      toast({ title: 'Image generated' });
    } catch (err: any) {
      toast({ title: 'Image generation failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const remove = async (id: string) => {
    if (!confirm('Remove this purchase item?')) return;
    setBusy(id);
    try {
      await projectsService.deletePurchaseItem(id);
      setRows(prev => prev.filter(r => r.id !== id));
      onChanged?.();
    } catch (error) { toast({ title: 'Could not remove', description: getErrorMessage(error), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const generateSheet = async () => {
    if (rows.length === 0) { toast({ title: 'Add at least one item first', variant: 'destructive' }); return; }
    setGeneratingSheet(true);
    try {
      const res = await projectsService.generatePurchaseSheet(projectId, { mode: sheetMode, project_name: projectName });
      toast({ title: `Sheet ready — ${res.page_count} page${res.page_count === 1 ? '' : 's'}` });
      window.open(res.pdf_url, '_blank', 'noopener');
    } catch (err: any) {
      if (await handleEmailSendError(err, { workspaceId, feature: 'purchase order' })) return;
      toast({ title: 'Sheet generation failed', description: err?.message, variant: 'destructive' });
    } finally { setGeneratingSheet(false); }
  };

  const picked = rows.filter((r) => selected.has(r.id));
  const pickedTotals = new Map<string, number>();
  for (const r of picked) if (r.unit_cost != null) pickedTotals.set(r.currency, (pickedTotals.get(r.currency) ?? 0) + r.quantity * r.unit_cost);
  const unpriced = picked.filter((r) => r.unit_cost == null).length;
  const pickedSummary = [
    [...pickedTotals].map(([c, v]) => money(v, c)).join(' + '),
    unpriced ? `${unpriced} without a price` : '',
  ].filter(Boolean).join(' · ');

  if (loading) return <div className="flex items-center justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-medium flex items-center gap-2"><Hammer className="h-4 w-4" /> Made to order</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Made-to-order doors, windows &amp; custom purchases — with a spec sheet for the supplier.</p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={sheetMode} onValueChange={(v) => setSheetMode(v as typeof sheetMode)}>
            <SelectTrigger className="w-64 h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="both">Elevation Schedule + Spec Sheets</SelectItem>
              <SelectItem value="schedule">Elevation Schedule Only</SelectItem>
              <SelectItem value="order">Order Sheet (Per Item)</SelectItem>
              <SelectItem value="per_item">Spec Sheets Only</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={generateSheet} disabled={generatingSheet || rows.length === 0}>
            {generatingSheet ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <FileDown className="h-3.5 w-3.5 mr-1" />}
            Generate Sheet
          </Button>
          {picked.length > 0 && <span className="text-sm tabular-nums">{picked.length} selected · {pickedSummary}</span>}
          {/* The thing the PDF could never be: a row the platform can count as committed cost,
              receive against, three-way match, and hand to the supplier portal (#378 C2). */}
          {canFinance && <Button size="sm" variant="outline" onClick={raiseOrders} disabled={raising || selected.size === 0}
            title={selected.size === 0 ? 'Tick the items to order' : undefined}>
            {raising ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <ShoppingCart className="h-3.5 w-3.5 mr-1" />}
            Raise PO{selected.size > 0 ? ` (${selected.size})` : ''}
          </Button>}
          <Button size="sm" onClick={() => setDialogItem('new')}>
            <Plus /> Add Item
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <Card>
          <HubEmptyState
            icon={Hammer}
            title="No purchase items yet"
            description="Add a door or window with its measurements — link a catalog product for a real photo, or generate one from the spec."
            action={<Button size="sm" onClick={() => setDialogItem('new')}><Plus /> Add Item</Button>}
          />
        </Card>
      ) : (
        <Card><CardContent className="p-0"><div className="divide-y divide-hairline">
          {rows.map((it) => {
            const TypeIcon = TYPE_ICONS[it.item_type] || Package;
            return (
              <div key={it.id} className="p-4 flex items-center gap-3 flex-wrap">
                {/* Only an unordered item can be selected — an item already on a PO would be
                    ordered twice, and the service refuses it anyway. */}
                {canFinance && <Checkbox
                  className="shrink-0"
                  checked={selected.has(it.id)}
                  disabled={!!it.order_id}
                  aria-label={`Select ${it.name}`}
                  onCheckedChange={(v) => setSelected((prev) => {
                    const next = new Set(prev);
                    if (v === true) next.add(it.id); else next.delete(it.id);
                    return next;
                  })}
                />}
                <div className="h-14 w-14 rounded-md overflow-hidden bg-muted/40 border border-white/10 flex items-center justify-center shrink-0">
                  {it.design_image_url
                    ? <img src={it.design_image_url} alt={it.name} className="h-full w-full object-cover" />
                    : <TypeIcon className="h-6 w-6 text-muted-foreground" />}
                </div>
                <div className="flex-1 min-w-[180px]">
                  <div className="flex items-center gap-2">
                    <p className="font-medium truncate">{it.name}</p>
                    <span className="text-xs text-muted-foreground capitalize">{TYPE_LABELS[it.item_type] || it.item_type}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{specSummary(it) || 'No spec yet'}</p>
                  {it.order_id && (
                    <Link to={`${FINANCE_BASE}/orders/${it.order_id}`} className="text-xs text-primary hover:underline">
                      {humanizeLabel(it.status)} on {it.order_number ? `order ${it.order_number}` : 'a purchase order'}
                    </Link>
                  )}
                </div>

                <div className="text-right w-[120px]">
                  <p className="text-xs text-muted-foreground">{canFinance ? 'Qty × Unit' : 'Qty'}</p>
                  <p className="text-sm tabular-nums">{canFinance ? `${it.quantity} × ${money(it.unit_cost, it.currency)}` : it.quantity}</p>
                  {canFinance && it.unit_cost != null && <p className="text-sm font-medium tabular-nums">{money(it.quantity * it.unit_cost, it.currency)}</p>}
                </div>

                <Button size="icon" variant="ghost" className="h-8 w-8" title={it.design_image_url ? 'Regenerate image' : 'Generate image from spec'}
                  onClick={() => genImage(it)} disabled={busy === it.id}>
                  {busy === it.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                </Button>
                <Button aria-label="Edit" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setDialogItem(it)} disabled={busy === it.id}>
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button aria-label="Delete" size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => remove(it.id)} disabled={busy === it.id}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            );
          })}
        </div></CardContent></Card>
      )}

      {dialogItem && workspaceId && (
        <PurchaseItemDialog
          open={!!dialogItem}
          item={dialogItem === 'new' ? null : dialogItem}
          projectId={projectId}
          workspaceId={workspaceId}
          rooms={rooms}
          onClose={() => setDialogItem(null)}
          onSaved={() => { setDialogItem(null); load(); onChanged?.(); }}
        />
      )}
      {connectEmailGate}
    </div>
  );
};


const DOOR_FIELDS: Array<{ key: keyof PurchaseItemDetails; label: string; type?: 'number'; options?: string[] }> = [
  { key: 'width_mm', label: 'Width (mm)', type: 'number' },
  { key: 'height_mm', label: 'Height (mm)', type: 'number' },
  { key: 'thickness_mm', label: 'Thickness (mm)', type: 'number' },
  { key: 'finish', label: 'Finish' },
  { key: 'frame', label: 'Frame' },
  { key: 'hardware', label: 'Hardware' },
  { key: 'opening', label: 'Opening', options: ['inward', 'outward'] },
  { key: 'handing', label: 'Handing', options: ['left', 'right'] },
  { key: 'hinge_side', label: 'Hinge Side' },
];

const WINDOW_FIELDS: Array<{ key: keyof PurchaseItemDetails; label: string; type?: 'number'; options?: string[] }> = [
  { key: 'width_mm', label: 'Width (mm)', type: 'number' },
  { key: 'height_mm', label: 'Height (mm)', type: 'number' },
  { key: 'frame_type', label: 'Frame Type' },
  { key: 'glazing', label: 'Glazing' },
  { key: 'opening_type', label: 'Opening Type', options: ['tilt-turn', 'casement', 'sliding', 'fixed'] },
  { key: 'finish', label: 'Finish' },
];

const OTHER_FIELDS: Array<{ key: keyof PurchaseItemDetails; label: string; type?: 'number'; options?: string[] }> = [
  { key: 'width_mm', label: 'Width (mm)', type: 'number' },
  { key: 'height_mm', label: 'Height (mm)', type: 'number' },
  { key: 'finish', label: 'Finish / Material'},
];

const PurchaseItemDialog: React.FC<{
  open: boolean;
  item: ProjectPurchaseItem | null;
  projectId: string;
  workspaceId: string;
  rooms: ProjectRoom[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ open, item, projectId, workspaceId, rooms, onClose, onSaved }) => {
  const { toast } = useToast();
  const isEdit = !!item;
  const [busy, setBusy] = useState(false);

  const [itemType, setItemType] = useState<PurchaseItemType | string>(item?.item_type || 'door');
  const [name, setName] = useState(item?.name || '');
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1));
  const [unitCost, setUnitCost] = useState(item?.unit_cost != null ? String(item.unit_cost) : '');
  const [currency, setCurrency] = useState(item?.currency || 'EUR');
  const [roomId, setRoomId] = useState(item?.room_id || '');
  const [notes, setNotes] = useState(item?.notes || '');
  const [details, setDetails] = useState<PurchaseItemDetails>(item?.details || {});
  const [imageUrl, setImageUrl] = useState<string | null>(item?.design_image_url || null);

  // catalog link (optional — sets a real photo + name)
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<{ id: string; name: string; sku: string | null }>>([]);
  const [searching, setSearching] = useState(false);

  const fields = itemType === 'window' ? WINDOW_FIELDS : itemType === 'other' ? OTHER_FIELDS : DOOR_FIELDS;

  const setField = (k: keyof PurchaseItemDetails, raw: string, isNumber?: boolean) => {
    setDetails(prev => {
      const next = { ...prev };
      if (raw.trim() === '') delete next[k];
      else next[k] = isNumber ? Number(raw) : raw;
      return next;
    });
  };

  const runSearch = useMemo(() => {
    let t: any;
    return (val: string) => {
      clearTimeout(t);
      t = setTimeout(async () => {
        if (!val.trim()) { setResults([]); return; }
        setSearching(true);
        try { setResults(await projectsService.searchProducts(val)); }
        catch { /* ignore */ }
        finally { setSearching(false); }
      }, 250);
    };
  }, []);

  const pickProduct = async (p: { id: string; name: string; sku: string | null }) => {
    setResults([]); setQuery('');
    if (!name.trim()) setName(p.name);
    try {
      const url = await projectsService.getProductPrimaryImageUrl(p.id);
      if (url) { setImageUrl(url); toast({ title: 'Linked catalog photo' }); }
      else toast({ title: 'Product has no photo — you can generate one from the spec instead' });
    } catch { /* ignore */ }
  };

  const save = async () => {
    if (!name.trim()) { toast({ title: 'Name is required', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      const payload = {
        item_type: itemType,
        name: name.trim(),
        quantity: Number(quantity) || 1,
        unit_cost: unitCost.trim() === '' ? null : Number(unitCost),
        currency,
        room_id: roomId || null,
        notes: notes.trim() || null,
        details,
        design_image_url: imageUrl,
      };
      if (isEdit && item) {
        await projectsService.updatePurchaseItem(item.id, payload);
      } else {
        await projectsService.addPurchaseItem({ project_id: projectId, workspace_id: workspaceId, ...payload });
      }
      toast({ title: isEdit ? 'Item updated' : 'Item added' });
      onSaved();
    } catch (err: any) {
      toast({ title: 'Failed to save', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{isEdit ? 'Edit purchase item' : 'Add purchase item'}</DialogTitle></DialogHeader>

        <div className="space-y-5">
          <FormSection title="Item">
            <FormGrid>
              <FormField label="Type" htmlFor="pi-type">
                <Select value={itemType} onValueChange={(v) => setItemType(v)}>
                  <SelectTrigger id="pi-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PURCHASE_ITEM_TYPES.map(t => <SelectItem key={t} value={t}>{TYPE_LABELS[t]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Room" htmlFor="pi-room" optional>
                <Select value={roomId || '__none'} onValueChange={(v) => setRoomId(v === '__none' ? '' : v)}>
                  <SelectTrigger id="pi-room"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">—</SelectItem>
                    {rooms.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Name" htmlFor="pi-name" className="sm:col-span-2">
                <Input id="pi-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={itemType === 'window' ? 'e.g. Living room tilt-turn window' : 'e.g. Master bedroom door'} />
              </FormField>
            </FormGrid>
          </FormSection>

          <FormSection title="Photo">
            <FormField label="Catalog Product" htmlFor="pi-catalog" optional hint="Link a catalog product for a real photo.">
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input id="pi-catalog" className="pl-8" placeholder="Search catalog products…" value={query}
                  onChange={(e) => { setQuery(e.target.value); runSearch(e.target.value); }} />
              </div>
              {searching && <p className="text-xs text-muted-foreground">Searching…</p>}
              {results.length > 0 && (
                <div className="max-h-40 overflow-auto rounded-md border border-white/10 divide-y divide-hairline">
                  {results.map(p => (
                    <button key={p.id} type="button" className="w-full text-left p-2 hover:bg-muted/40" onClick={() => pickProduct(p)}>
                      <p className="text-sm font-medium truncate">{p.name}</p>
                      {p.sku && <p className="text-xs text-muted-foreground">{p.sku}</p>}
                    </button>
                  ))}
                </div>
              )}
              {imageUrl && (
                <div className="flex items-center gap-2 rounded-md border border-white/10 p-2">
                  <img src={imageUrl} alt="design" className="h-12 w-12 rounded object-cover" />
                  <span className="text-xs text-muted-foreground flex-1 truncate">Image attached (catalog photo or generated)</span>
                  <Button aria-label="Clear" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setImageUrl(null)}><X className="h-4 w-4" /></Button>
                </div>
              )}
              {!imageUrl && (
                <p className="text-xs text-muted-foreground">No photo — after saving, use the ✨ button on the row to generate one from the spec.</p>
              )}
            </FormField>
          </FormSection>

          <FormSection title="Measurements & Spec">
            <FormGrid>
              {fields.map(f => (
                <FormField key={String(f.key)} label={f.label} htmlFor={`pi-spec-${String(f.key)}`}>
                  {f.options ? (
                    <Select value={(details[f.key] as string) || '__none'} onValueChange={(v) => setField(f.key, v === '__none' ? '' : v)}>
                      <SelectTrigger id={`pi-spec-${String(f.key)}`} className="h-9"><SelectValue placeholder="—" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">—</SelectItem>
                        {f.options.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id={`pi-spec-${String(f.key)}`}
                      type={f.type === 'number' ? 'number' : 'text'}
                      value={details[f.key] != null ? String(details[f.key]) : ''}
                      onChange={(e) => setField(f.key, e.target.value, f.type === 'number')}
                    />
                  )}
                </FormField>
              ))}
            </FormGrid>
          </FormSection>

          <FormSection title="Quantity & Cost">
            <FormGrid cols={3}>
              <FormField label="Quantity" htmlFor="pi-qty">
                <Input id="pi-qty" type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </FormField>
              <FormField label="Unit Cost" htmlFor="pi-cost">
                <Input id="pi-cost" type="number" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="—" />
              </FormField>
              <FormField label="Currency" htmlFor="pi-currency">
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger id="pi-currency" className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['EUR', 'USD', 'GBP'].map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Notes" htmlFor="pi-notes" optional className="sm:col-span-3">
                <Textarea id="pi-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </FormField>
            </FormGrid>
          </FormSection>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}><X />Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null} {isEdit ? 'Save' : 'Add'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
