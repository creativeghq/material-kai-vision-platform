/**
 * Create a delivery note, or edit a DRAFT one (`noteId`). Pick a customer (optional), add
 * warehouse items as lines, save as draft or issue. Issuing decrements stock for each
 * warehouse-linked line. A supplier return keeps its party, purpose and lines.
 */
import React, { useEffect, useRef, useState } from 'react';
import { CompanySearchDropdown } from '@/components/business/crm/CompanySearchDropdown';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { FormField, FormGrid, FormSection, OptionalTag } from '@/components/core/ui/form-layout';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Loader2, Package, Trash2, Truck } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { deliveryNotesService, type WarehousePick, type DeliveryLineInput } from '@/modules/finance/services/deliveryNotesService';
import {
  SELECTABLE_MOVE_PURPOSES,
  MYDATA_PACKAGING_TYPES,
  MYDATA_PACKAGING_TYPE_OTHER,
  MYDATA_RECEIVING_NOTE_PURPOSE_OTHER,
  selectableReceivingNotePurposes,
} from '@/services/fiscal/fiscalVocabulary';
import { invoicingSetupService, type FinanceBranch } from '@/services/invoicingSetupService';
import { AddressUnitSelect } from '@/modules/crm/components/AddressUnitSelect';
import { ShipAddressFields } from '@/modules/finance/components/ShipAddressFields';
import { issuedToast, transmitAfterIssue } from '@/modules/finance/services/fiscalAutoSend';

/** A sales order to ship: its customer and the lines that have not left yet. */
export interface DeliveryNoteOrder {
  id: string;
  customer_company_id: string | null;
  customer_contact_id: string | null;
  lines: { product_id: string | null; description: string; quantity: number }[];
}

export const NewDeliveryNoteDialog: React.FC<{
  workspaceId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: (id: string) => void;
  initialKind?: string;
  /** Edit this draft instead of creating a note. */
  noteId?: string | null;
  order?: DeliveryNoteOrder | null;
}> = ({ workspaceId, open, onOpenChange, onCreated, initialKind, noteId, order }) => {
  const { toast } = useToast();
  const [warehouse, setWarehouse] = useState<WarehousePick[]>([]);
  const [kind, setKind] = useState<'dispatch' | 'receipt'>('dispatch');
  const [customer, setCustomer] = useState<string>('');
  const [branches, setBranches] = useState<FinanceBranch[]>([]);
  const [branchCode, setBranchCode] = useState<string>('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<(DeliveryLineInput & { source_line_number?: number | null })[]>([]);
  const editing = !!noteId;
  const [isReturn, setIsReturn] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Set while a stored note is being loaded, so the customer effect keeps its stored address. */
  const hydrating = useRef(false);
  // Transport details
  const [transportDate, setTransportDate] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [transportedBy, setTransportedBy] = useState<'own' | 'carrier'>('own');
  const [movePurpose, setMovePurpose] = useState('1');
  // Structured from/to addresses (myDATA 9.3). Loading prefills from your business,
  // delivery prefills from the selected customer; both editable per note.
  const emptyAddr = { street: '', number: '', postal: '', city: '' };
  const [fromAddr, setFromAddr] = useState({ ...emptyAddr });
  const [toAddr, setToAddr] = useState({ ...emptyAddr });
  // Chosen customer sub-unit as the delivery point (null = main address).
  const [toUnitId, setToUnitId] = useState<string | null>(null);
  // myDATA v2.0.2. A goods receipt is a Δελτίο Ποσοτικής Παραλαβής. Only the NON-correlated
  // note (10.2) is offered: 10.1 requires the MARK of the document it correlates to, and a
  // delivery note carries no correlation yet — offering it would build a document AADE refuses.
  const receiptType = '10.2' as const;
  const [receivingPurpose, setReceivingPurpose] = useState('');
  const [receivingPurposeTitle, setReceivingPurposeTitle] = useState('');
  const [nonObligatedRecipient, setNonObligatedRecipient] = useState(false);
  const [withoutDigitalTracking, setWithoutDigitalTracking] = useState(false);
  const [toWeigh, setToWeigh] = useState(false);
  const [packagings, setPackagings] = useState<{ packagingType: number; quantity: number; otherPackagingTypeTitle?: string }[]>([]);
  const [busy, setBusy] = useState(false);

  // Code 5 (ΠΟΣΟΤΙΚΟΣ ΕΛΕΓΧΟΣ) is accepted on 10.1 only, so the picker for a 10.2 never shows it.
  const receivingPurposeOptions = selectableReceivingNotePurposes(receiptType);

  useEffect(() => {
    if (!open) return;
    setKind(initialKind === 'receipt' ? 'receipt' : 'dispatch'); setCustomer(''); setNotes(''); setLines([]); setBranchCode('0');
    setTransportDate(''); setVehicleNumber(''); setTransportedBy('own'); setMovePurpose('1');
    setFromAddr({ ...emptyAddr }); setToAddr({ ...emptyAddr }); setToUnitId(null);
    setReceivingPurpose(''); setReceivingPurposeTitle('');
    setNonObligatedRecipient(false); setWithoutDigitalTracking(false); setToWeigh(false);
    setPackagings([]);
    setIsReturn(false); setLoadFailed(false);
    (async () => {
      const [wh, { data: fs }, br, note] = await Promise.all([
        deliveryNotesService.listWarehouse(workspaceId).catch(() => [] as WarehousePick[]),
        supabase.from('finance_settings').select('business_address, business_street_number, business_postal_code, business_city').eq('workspace_id', workspaceId).maybeSingle(),
        invoicingSetupService.listBranches(workspaceId).catch(() => [] as FinanceBranch[]),
        noteId ? deliveryNotesService.get(noteId).catch(() => null) : Promise.resolve(null),
      ]);
      setWarehouse(wh);
      setBranches(br);
      // Loading address defaults to your premises.
      if (fs) setFromAddr({ street: fs.business_address ?? '', number: fs.business_street_number ?? '', postal: fs.business_postal_code ?? '', city: fs.business_city ?? '' });
      if (!noteId && order) {
        setCustomer(order.customer_company_id ?? '');
        setLines(order.lines.map((l) => {
          const w = l.product_id ? wh.find((x) => x.product_id === l.product_id) : undefined;
          return { warehouse_item_id: w?.id ?? null, product_id: l.product_id, description: l.description, sku: w?.sku ?? null, quantity: l.quantity, unit: w?.unit ?? null };
        }));
      }
      if (!noteId) return;
      if (!note || note.status !== 'draft') { setLoadFailed(true); return; }
      const storedTo = !!(note.ship_to_street || note.ship_to_city);
      // Only when the customer effect will fire, and only to keep a stored address.
      hydrating.current = !!note.customer_company_id && storedTo;
      setKind(note.kind);
      setCustomer(note.customer_company_id ?? '');
      setIsReturn(!!note.return_of_inbound_document_id);
      setBranchCode(String(note.branch_code ?? 0));
      setNotes(note.notes ?? '');
      setTransportDate(note.transport_date ?? '');
      setVehicleNumber(note.vehicle_number ?? '');
      setTransportedBy(note.transported_by === 'carrier' ? 'carrier' : 'own');
      if (note.move_purpose) setMovePurpose(String(note.move_purpose));
      // An empty stored address keeps the default, which is what the myDATA builder falls back to.
      if (note.ship_from_street || note.ship_from_city) {
        setFromAddr({ street: note.ship_from_street ?? '', number: note.ship_from_number ?? '', postal: note.ship_from_postal ?? '', city: note.ship_from_city ?? '' });
      }
      if (storedTo) {
        setToAddr({ street: note.ship_to_street ?? '', number: note.ship_to_number ?? '', postal: note.ship_to_postal ?? '', city: note.ship_to_city ?? '' });
        setToUnitId(note.ship_to_address_unit_id ?? null);
      }
      setReceivingPurpose(note.receiving_note_purpose != null ? String(note.receiving_note_purpose) : '');
      setReceivingPurposeTitle(note.other_receiving_note_purpose_title ?? '');
      setNonObligatedRecipient(!!note.non_obligated_recipient);
      setWithoutDigitalTracking(!!note.without_digital_transport_tracking);
      setToWeigh(!!note.to_weigh);
      setPackagings(note.packagings ?? []);
      setLines(note.items.map((it) => ({
        warehouse_item_id: it.warehouse_item_id, product_id: it.product_id, description: it.description,
        sku: it.sku, quantity: Number(it.quantity), unit: it.unit, source_line_number: it.source_line_number,
      })));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspaceId, noteId]);

  // Prefill the delivery address from the selected customer's main CRM address, and reset
  // any previously-chosen sub-unit (the picker re-adopts the new customer's default).
  useEffect(() => {
    if (hydrating.current) { hydrating.current = false; return; }
    setToUnitId(null);
    if (!open || !customer) return;
    (async () => {
      const { data: c } = await supabase
        .from('crm_companies').select('address, street, street_number, postal_code, city')
        .eq('id', customer).maybeSingle();
      if (c) setToAddr({ street: (c as any).street ?? (c as any).address ?? '', number: (c as any).street_number ?? '', postal: (c as any).postal_code ?? '', city: (c as any).city ?? '' });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer, open]);

  // myDATA 9.3 needs a complete delivery address. Warn before issuing a dispatch note.
  const toIncomplete = kind === 'dispatch' && (!toAddr.street.trim() || !toAddr.postal.trim() || !toAddr.city.trim());

  const addItem = (id: string) => {
    const w = warehouse.find((x) => x.id === id);
    if (!w) return;
    // Picking an item already on the note adds to its line; the note says one total per item.
    if (lines.some((l) => l.warehouse_item_id === w.id)) {
      setLines((ls) => ls.map((l) => (l.warehouse_item_id === w.id ? { ...l, quantity: Number(l.quantity) + 1 } : l)));
      return;
    }
    setLines((ls) => [...ls, { warehouse_item_id: w.id, product_id: w.product_id, description: w.name, sku: w.sku, quantity: 1, unit: w.unit }]);
  };
  /** Declared once: it is both the toolbar control and the empty state's way out. */
  const addItemSelect = (
    <SearchableSelect
      value="" onChange={addItem} className="h-8 w-64 text-xs" aria-label="Add warehouse item"
      placeholder="Add warehouse item" searchPlaceholder="Search name or SKU…" emptyText="Nothing in the warehouse"
      options={warehouse.map((w) => ({
        value: w.id, label: w.name,
        hint: [w.sku, w.qty_on_hand != null ? `${w.qty_on_hand}${w.unit ? ` ${w.unit}` : ''} on hand` : null].filter(Boolean).join(' · '),
      }))}
    />
  );
  const setQty = (i: number, q: number) => setLines((ls) => ls.map((l, idx) => idx === i ? { ...l, quantity: q } : l));
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, idx) => idx !== i));

  const submit = async (issue: boolean) => {
    if (lines.length === 0) { toast({ title: 'Add at least one item', variant: 'destructive' }); return; }
    // myDATA v2.0.2 requires the reason on a ΔΠΠ. Caught here so the operator fixes it in the
    // form rather than reading the connector refusal back off a failed transmission.
    if (kind === 'receipt' && !receivingPurpose) {
      toast({ title: 'Pick an issuance reason', description: 'myDATA requires a reason on a goods-receipt note.', variant: 'destructive' });
      return;
    }
    if (kind === 'receipt' && Number(receivingPurpose) === MYDATA_RECEIVING_NOTE_PURPOSE_OTHER && !receivingPurposeTitle.trim()) {
      toast({ title: 'Name the reason', description: 'Reason 7 (Other cases) has to say what it is.', variant: 'destructive' });
      return;
    }
    const untitledPackaging = packagings.some((p) => p.packagingType === MYDATA_PACKAGING_TYPE_OTHER && !p.otherPackagingTypeTitle?.trim());
    if (untitledPackaging) {
      toast({ title: 'Name the packaging', description: 'Packaging type 6 (Other) has to say what it is.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      let id: string;
      if (noteId) {
        id = noteId;
        await deliveryNotesService.updateDraft(noteId, {
          customer_company_id: customer || null,
          branch_code: parseInt(branchCode, 10) || 0,
          notes, transport_date: transportDate, vehicle_number: vehicleNumber, transported_by: transportedBy,
          move_purpose: kind === 'dispatch' ? movePurpose : null,
          receiving_note_purpose: kind === 'receipt' ? Number(receivingPurpose) : null,
          other_receiving_note_purpose_title: kind === 'receipt' ? receivingPurposeTitle.trim() || null : null,
          non_obligated_recipient: kind === 'dispatch' ? nonObligatedRecipient : false,
          without_digital_transport_tracking: kind === 'dispatch' ? withoutDigitalTracking : false,
          to_weigh: kind === 'dispatch' ? toWeigh : false,
          packagings: kind === 'dispatch' ? packagings.filter((x) => x.quantity > 0) : [],
          ship_from: [fromAddr.street, fromAddr.number].filter(Boolean).join(' '),
          ship_to: [toAddr.street, toAddr.number].filter(Boolean).join(' '),
          ship_from_street: fromAddr.street, ship_from_number: fromAddr.number, ship_from_postal: fromAddr.postal, ship_from_city: fromAddr.city,
          ship_to_street: toAddr.street, ship_to_number: toAddr.number, ship_to_postal: toAddr.postal, ship_to_city: toAddr.city,
          ship_to_address_unit_id: toUnitId,
        }, lines);
      } else id = await deliveryNotesService.create(workspaceId, {
        kind, customerCompanyId: customer || null,
        customerContactId: customer ? null : order?.customer_contact_id ?? null, orderId: order?.id ?? null, branchCode: parseInt(branchCode, 10) || 0, notes, lines,
        transportDate, vehicleNumber, transportedBy,
        // A receipt note states `receivingNotePurpose`; only a dispatch carries a move purpose.
        movePurpose: kind === 'dispatch' ? movePurpose : undefined,
        mydataDocumentType: kind === 'receipt' ? receiptType : null,
        receivingNotePurpose: kind === 'receipt' ? Number(receivingPurpose) : null,
        otherReceivingNotePurposeTitle: kind === 'receipt' ? receivingPurposeTitle.trim() || null : null,
        // A receiving note states its purpose and nothing about transport — AADE refuses
        // packages, the two tracking flags and the weigh indication on one (205).
        nonObligatedRecipient: kind === 'dispatch' ? nonObligatedRecipient : false,
        withoutDigitalTransportTracking: kind === 'dispatch' ? withoutDigitalTracking : false,
        toWeigh: kind === 'dispatch' ? toWeigh : false,
        packagings: kind === 'dispatch' ? packagings.filter((p) => p.quantity > 0) : [],
        shipFrom: [fromAddr.street, fromAddr.number].filter(Boolean).join(' ') || undefined,
        shipTo: [toAddr.street, toAddr.number].filter(Boolean).join(' ') || undefined,
        shipFromStreet: fromAddr.street || undefined, shipFromNumber: fromAddr.number || undefined,
        shipFromPostal: fromAddr.postal || undefined, shipFromCity: fromAddr.city || undefined,
        shipToStreet: toAddr.street || undefined, shipToNumber: toAddr.number || undefined,
        shipToPostal: toAddr.postal || undefined, shipToCity: toAddr.city || undefined,
        shipToAddressUnitId: toUnitId,
      });
      if (issue) {
        try {
          await deliveryNotesService.issue(id);
        } catch (issErr: any) {
          /** The draft EXISTS (#351 C4). */
          onCreated(id);
          onOpenChange(false);
          toast({
            title: 'Saved as a draft — NOT issued',
            description: `${issErr?.message ?? 'The note could not be issued.'} It is in the list as a draft; issue it from there once the problem is fixed.`,
            variant: 'destructive',
          });
          return;
        }
        toast(issuedToast('Delivery note', await transmitAfterIssue('delivery_note', id, workspaceId)));
        onCreated(id);
        onOpenChange(false);
        return;
      }
      toast({ title: editing ? 'Changes saved' : 'Draft saved' });
      onCreated(id);
      onOpenChange(false);
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Truck className="h-4 w-4" /> {editing ? 'Edit' : 'New'} {isReturn ? 'return to supplier' : kind === 'receipt' ? 'goods-receipt note' : 'delivery note'}</DialogTitle><DialogDescription className="sr-only">Create or edit a delivery note or goods-receipt note.</DialogDescription></DialogHeader>
        {loadFailed ? (
          <p className="py-6 text-sm text-destructive">This note could not be loaded, or it is no longer a draft — only a draft can be edited.</p>
        ) : (
        <div className="space-y-5">
          {isReturn && (
            <p className="rounded-sm border border-hairline bg-surface-sunken px-3 py-2 text-xs text-muted-foreground">
              Return to supplier: the supplier, the purpose (5 — Return) and the lines come from their invoice. You can change
              quantities, remove lines, and edit transport and addresses.
            </p>
          )}
          <FormSection title="Document">
          <FormField label="Type">
            <Select value={kind} onValueChange={(v: any) => setKind(v)} disabled={editing || !!order}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="dispatch">Delivery Note (Dispatch · Stock Out)</SelectItem>
                <SelectItem value="receipt">Goods-Receipt Note (Receive · Stock In)</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormGrid>
            <FormField label={kind === 'receipt' ? 'Supplier' : 'Customer'} optional>
              <CompanySearchDropdown selectedCompanyId={customer || null} onSelect={setCustomer} disabled={isReturn} />
              {/* Deliver to one of the customer's additional addresses (prefills the address below). */}
              {customer && !isReturn && (
                <AddressUnitSelect
                  companyId={customer}
                  value={toUnitId}
                  label="Deliver to"
                  onChange={(id, unit) => {
                    setToUnitId(id);
                    if (unit) {
                      setToAddr({
                        street: unit.street ?? unit.address ?? '',
                        number: unit.street_number ?? '',
                        postal: unit.postal_code ?? '',
                        city: unit.city ?? '',
                      });
                    }
                  }}
                />
              )}
            </FormField>
            {branches.length > 1 && (
              <FormField label="Establishment">
                <Select value={branchCode} onValueChange={setBranchCode}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={String(b.branch_code)}>#{b.branch_code} {b.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
            )}
          </FormGrid>
          </FormSection>

          <FormSection title="Transport">
          {/* Transport details */}
          <FormGrid cols={3}>
            <FormField label="Transport Date">
              <Input type="date" className="h-8 text-xs" value={transportDate} onChange={(e) => setTransportDate(e.target.value)} />
            </FormField>
            <FormField label="Vehicle no.">
              <Input className="h-8 text-xs" value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="ABC-1234" />
            </FormField>
            {kind === 'dispatch' && (
              <FormField label="Transported By" hint={transportedBy === 'carrier' ? 'The carrier records loading and delivery with AADE.' : 'Your driver scans at loading and at delivery.'}>
                <Select value={transportedBy} onValueChange={(v) => setTransportedBy(v as 'own' | 'carrier')}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="own">Own Vehicle</SelectItem>
                    <SelectItem value="carrier">Carrier</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            )}
            {kind === 'dispatch' ? (
              <FormField label="Purpose">
                <Select value={movePurpose} onValueChange={setMovePurpose} disabled={isReturn}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SELECTABLE_MOVE_PURPOSES.map((p) => (
                      <SelectItem key={p.code} value={String(p.code)}>{p.code} — {p.en}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            ) : null}
          </FormGrid>

          {/* myDATA v2.0.2: a ΔΠΠ must state its issuance reason — AADE rejects one without. */}
          {kind === 'receipt' ? (
            <FormGrid>
              <FormField label="Issuance Reason" hint="Required by myDATA.">
                <Select value={receivingPurpose} onValueChange={setReceivingPurpose}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Choose a reason…" /></SelectTrigger>
                  <SelectContent>
                    {receivingPurposeOptions.map((p) => (
                      <SelectItem key={p.code} value={String(p.code)}>{p.code} — {p.en}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              {Number(receivingPurpose) === MYDATA_RECEIVING_NOTE_PURPOSE_OTHER ? (
                <FormField label="Name the reason">
                  <Input
                    className="h-8 text-xs"
                    maxLength={150}
                    value={receivingPurposeTitle}
                    onChange={(e) => setReceivingPurposeTitle(e.target.value)}
                    placeholder="What the table cannot express"
                  />
                </FormField>
              ) : null}
            </FormGrid>
          ) : null}

          {/* AADE PackingsDeclaration — a COUNT of packages, never a price. A ΔΠΠ records what
              QUANTITY arrived, not how it travelled, so AADE refuses packages on one (205). */}
          {kind === 'dispatch' ? (
          <div className="space-y-2 rounded-md border border-hairline p-3">
            <div className="flex items-center justify-between">
              <span className="text-foreground text-xs font-medium">Packaging<OptionalTag /></span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setPackagings((ps) => [...ps, { packagingType: 1, quantity: 1 }])}
              >
                Add Packaging
              </Button>
            </div>
            {/* No empty-state copy: "Add packaging" sits in the header above and is the only
                way out of empty, so a second line saying nothing is declared adds no exit. */}
            {packagings.map((p, i) => (
                <div key={i} className="grid gap-2 md:grid-cols-[1fr_5rem_1fr_2rem] items-end">
                  <Select
                    value={String(p.packagingType)}
                    onValueChange={(v) => setPackagings((ps) => ps.map((x, idx) => idx === i ? { ...x, packagingType: Number(v) } : x))}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MYDATA_PACKAGING_TYPES.map((t) => (
                        <SelectItem key={t.code} value={String(t.code)}>{t.code} — {t.en}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="number" min={1} step={1} className="h-8 text-xs"
                    value={p.quantity}
                    onChange={(e) => setPackagings((ps) => ps.map((x, idx) => idx === i
                      ? { ...x, quantity: Math.max(1, Math.trunc(Number(e.target.value) || 1)) } : x))}
                  />
                  {p.packagingType === MYDATA_PACKAGING_TYPE_OTHER ? (
                    <Input
                      className="h-8 text-xs" maxLength={150}
                      placeholder="Name the packaging"
                      value={p.otherPackagingTypeTitle ?? ''}
                      onChange={(e) => setPackagings((ps) => ps.map((x, idx) => idx === i ? { ...x, otherPackagingTypeTitle: e.target.value } : x))}
                    />
                  ) : <span />}
                  <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setPackagings((ps) => ps.filter((_, idx) => idx !== i))}>×</Button>
                </div>
            ))}
          </div>
          ) : null}

          {/* myDATA v2.0.2 movement indications — all three are transport facts, and AADE
              refuses every one of them on a receiving note. */}
          {kind === 'dispatch' ? (
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={toWeigh} onCheckedChange={(v) => setToWeigh(v === true)} />
              To be weighed
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={nonObligatedRecipient} onCheckedChange={(v) => setNonObligatedRecipient(v === true)} />
              Recipient not myDATA-obliged
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={withoutDigitalTracking} onCheckedChange={(v) => setWithoutDigitalTracking(v === true)} />
              Without digital transport tracking
            </label>
          </div>
          ) : null}
          </FormSection>

          <FormSection title="Addresses">
          {/* Structured from/to addresses (myDATA 9.3) */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1 rounded-md border border-hairline p-3">
              <span className="text-foreground text-xs font-medium">Loading Place (From)</span>
              <ShipAddressFields value={fromAddr} onChange={setFromAddr} />
            </div>
            <div className="space-y-1 rounded-md border border-hairline p-3">
              <span className="text-foreground text-xs font-medium">Delivery Place (To)</span>
              <ShipAddressFields value={toAddr} onChange={setToAddr} />
            </div>
          </div>
          {toIncomplete && (
            <p className="text-xs text-primary">
              Delivery address looks incomplete (street, postal code and city are needed). myDATA may reject this 9.3 note until it’s filled.
            </p>
          )}
          </FormSection>

          <FormSection title="Items">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold leading-none text-foreground">Items</span>
              {!isReturn && addItemSelect}
            </div>
            {lines.length === 0 ? (
              // The picker IS the way out of empty, so the empty state carries the same one
              // rather than naming a control the reader then has to go and find.
              <HubEmptyState
                icon={Package}
                title="No items yet"
                description="Pick a warehouse item to put on this note."
                action={addItemSelect}
              />
            ) : (
              <div className="space-y-1">
                {lines.map((l, i) => (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <div className="flex-1 min-w-0 truncate">{l.description}{l.unit ? <span className="text-muted-foreground"> /{l.unit}</span> : ''}</div>
                    {/* `delivery_note_items.quantity` is numeric — 17.92 m² of tile is a real
                        delivery line, so this must not be an integer stepper. */}
                    <MoneyInput displayDecimals={null} className="h-8 w-20 text-xs" value={l.quantity}
                      onValueChange={(v) => setQty(i, v || 1)} />
                    <button aria-label="Delete" type="button" className="text-muted-foreground hover:text-destructive" onClick={() => removeLine(i)}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <FormField label="Notes" optional>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shipping reference, vehicle, etc." />
          </FormField>
          </FormSection>
        </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => submit(false)} disabled={busy || loadFailed}>{editing ? 'Save Changes' : 'Save Draft'}</Button>
          <Button onClick={() => submit(true)} disabled={busy || loadFailed}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null} {editing ? 'Save, Issue & Send' : 'Issue & Send'} to myDATA
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

