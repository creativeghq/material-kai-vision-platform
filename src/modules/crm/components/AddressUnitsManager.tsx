import React, { useCallback, useEffect, useState } from 'react';
import { MapPin, Plus, Pencil, Trash2, Star, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Switch } from '@/components/core/ui/switch';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import {
  addressUnitsAPI, formatAddressLine, type AddressUnit, type AddressUnitInput,
} from '@/services/crm.service';
import { HubEmptyState } from '@/components/core/hub';
import { AddressMapLink } from '@/components/business/crm/AddressMapLink';

interface Props {
  /** Exactly one of companyId / contactId identifies the parent party. */
  companyId?: string;
  contactId?: string;
  /** Hide add/edit/delete controls (read-only view). */
  readOnly?: boolean;
}

const EMPTY: AddressUnitInput = {
  label: '', branch_number: null, street: '', street_number: '',
  postal_code: '', city: '', state: '', country: '', is_default: false,
};

/**
 * Manage the secondary "sub-unit" addresses (branches / establishments / warehouses)
 * of a CRM company or contact. The party's main address lives on the party row itself;
 * these are additional named units that invoices / quotes / projects / delivery notes
 * can be addressed to instead of the main address.
 */
export const AddressUnitsManager: React.FC<Props> = ({ companyId, contactId, readOnly }) => {
  const { toast } = useToast();
  const [units, setUnits] = useState<AddressUnit[]>([]);
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AddressUnitInput>(EMPTY);
  const [saving, setSaving] = useState(false);

  const parent = companyId ? { companyId } : { contactId: contactId! };
  const hasParent = !!companyId || !!contactId;

  const load = useCallback(async () => {
    if (!hasParent) return;
    setLoading(true);
    try {
      setUnits(await addressUnitsAPI.list(parent));
    } catch (e) {
      console.error('Failed to load address units', e);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, contactId]);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setEditingId(null); setForm(EMPTY); setDialogOpen(true); };
  const openEdit = (u: AddressUnit) => {
    setEditingId(u.id);
    setForm({
      label: u.label, branch_number: u.branch_number, street: u.street, street_number: u.street_number,
      postal_code: u.postal_code, city: u.city, state: u.state, country: u.country,
      country_code: u.country_code, is_default: u.is_default,
    });
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.label || form.label.trim() === '') {
      toast({ title: 'Name required', description: 'Give this address a name (e.g. "Warehouse").', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await addressUnitsAPI.update(editingId, form);
      } else {
        await addressUnitsAPI.create(parent, form);
      }
      setDialogOpen(false);
      await load();
      toast({ title: 'Saved', description: 'Address saved.' });
    } catch (e) {
      toast({ title: 'Error', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (u: AddressUnit) => {
    if (!confirm(`Delete address "${u.label}"?`)) return;
    try {
      await addressUnitsAPI.remove(u.id);
      await load();
    } catch (e) {
      toast({ title: 'Error', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const setField = (k: keyof AddressUnitInput, v: unknown) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-muted-foreground" /> Additional addresses
            {units.length > 0 && <Badge variant="secondary">{units.length}</Badge>}
          </CardTitle>
          <CardDescription>
            A warehouse, a branch, a site office — each with its own name. A quote, invoice,
            project or delivery note can be addressed to any of them.
          </CardDescription>
        </div>
        {!readOnly && hasParent && (
          <Button size="sm" variant="outline" onClick={openCreate} className="shrink-0">
            <Plus className="h-4 w-4 mr-2" /> Add address
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {!hasParent && (
          <p className="text-sm text-muted-foreground">Save this record first to add addresses.</p>
        )}
        {hasParent && !loading && units.length === 0 && (
          <HubEmptyState
            icon={MapPin}
            title="No additional addresses yet"
            description="Beyond the main address — a warehouse, a branch, a site office. A quote, invoice, project or delivery note can then be addressed to any of them."
            action={!readOnly ? <Button size="sm" onClick={openCreate}><Plus /> Add address</Button> : undefined}
          />
        )}
        {units.map((u) => (
          <div key={u.id} className="flex items-start justify-between gap-3 border-b border-hairline pb-2.5 pt-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium truncate">{u.label}</span>
                {u.is_default && (
                  <Badge variant="secondary" className="gap-1"><Star className="h-3 w-3" /> Default</Badge>
                )}
                {u.branch_number != null && (
                  <Badge variant="outline">Branch #{u.branch_number}</Badge>
                )}
              </div>
              <div className="text-sm text-muted-foreground truncate">
                {formatAddressLine(u) || '—'}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {/* The map link is NOT gated on `readOnly` — looking a unit up on a map is a read. */}
              <AddressMapLink address={u} />
              {!readOnly && (
                <>
                  <Button size="icon" variant="ghost" onClick={() => openEdit(u)} aria-label="Edit address">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => remove(u)} aria-label="Delete address">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit address' : 'Add address'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-5 py-2">
            <FormSection title="Unit">
              <FormGrid>
                <FormField label="Name" htmlFor="su-label">
                  <Input id="su-label" value={form.label || ''} onChange={(e) => setField('label', e.target.value)} placeholder="Warehouse / Branch A" />
                </FormField>
                <FormField label="ΑΑΔΕ Branch #" htmlFor="su-branch" optional>
                  <Input
                    id="su-branch" type="number" inputMode="numeric"
                    value={form.branch_number ?? ''}
                    onChange={(e) => setField('branch_number', e.target.value === '' ? null : Number(e.target.value))}
                    placeholder="e.g. 1 (myDATA establishment)"
                  />
                </FormField>
                <div className="flex items-center gap-2 sm:col-span-2">
                  <Switch id="su-default" checked={!!form.is_default} onCheckedChange={(v) => setField('is_default', v)} />
                  <Label htmlFor="su-default">Pre-select this address on new documents for this party</Label>
                </div>
              </FormGrid>
            </FormSection>
            <FormSection title="Address">
              <FormGrid cols={3}>
                <FormField label="Street" htmlFor="su-street" className="sm:col-span-2">
                  <Input id="su-street" value={form.street || ''} onChange={(e) => setField('street', e.target.value)} />
                </FormField>
                <FormField label="Number" htmlFor="su-num">
                  <Input id="su-num" value={form.street_number || ''} onChange={(e) => setField('street_number', e.target.value)} />
                </FormField>
                <FormField label="Postal Code" htmlFor="su-postal">
                  <Input id="su-postal" value={form.postal_code || ''} onChange={(e) => setField('postal_code', e.target.value)} />
                </FormField>
                <FormField label="City" htmlFor="su-city" className="sm:col-span-2">
                  <Input id="su-city" value={form.city || ''} onChange={(e) => setField('city', e.target.value)} />
                </FormField>
                <FormField label="State/Region" htmlFor="su-state">
                  <Input id="su-state" value={form.state || ''} onChange={(e) => setField('state', e.target.value)} />
                </FormField>
                <FormField label="Country" htmlFor="su-country" className="sm:col-span-2">
                  <Input id="su-country" value={form.country || ''} onChange={(e) => setField('country', e.target.value)} />
                </FormField>
              </FormGrid>
            </FormSection>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}><X />Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default AddressUnitsManager;
