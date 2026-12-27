import React, { useEffect, useState } from 'react';
import { FileCheck2, Loader2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { warrantyProgramsService, type CertificateDraft, type WarrantyProgram } from '@/services/warrantyProgramsService';
import { formatDate, todayLocalISO } from '@/utils/datetime';

/** Check the facts of one sold unit, then make its signed-by-hand warranty certificate. */
export const WarrantyCertificateDialog: React.FC<{
  workspaceId: string;
  assetId: string;
  onClose: () => void;
  onIssued: () => void | Promise<void>;
}> = ({ workspaceId, assetId, onClose, onIssued }) => {
  const { toast } = useToast();
  const [draft, setDraft] = useState<CertificateDraft | null>(null);
  const [programs, setPrograms] = useState<WarrantyProgram[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ program_id: '', purchased_on: '', issued_on: todayLocalISO(), serial_number: '', customer_address: '' });

  useEffect(() => {
    let live = true;
    Promise.all([warrantyProgramsService.prepareCertificate(workspaceId, assetId), warrantyProgramsService.list(workspaceId)])
      .then(([d, all]) => {
        if (!live) return;
        const usable = all.filter((p) => p.is_active);
        setDraft(d);
        setPrograms(usable);
        setForm((f) => ({
          ...f,
          program_id: d.program_id ?? (usable.length === 1 ? usable[0].id : ''),
          purchased_on: d.purchased_on ?? '',
          serial_number: d.serial_number ?? '',
          customer_address: d.customer_address ?? '',
        }));
      })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : 'Unknown error'); });
    return () => { live = false; };
  }, [workspaceId, assetId]);

  const program = programs.find((p) => p.id === form.program_id) ?? null;

  const issue = async () => {
    setSaving(true);
    try {
      const r = await warrantyProgramsService.issueCertificate(workspaceId, {
        asset_id: assetId,
        program_id: form.program_id,
        purchased_on: form.purchased_on,
        issued_on: form.issued_on,
        serial_number: form.serial_number.trim() || null,
        customer_address: form.customer_address.trim() || null,
      });
      toast({ title: 'Certificate issued', description: `Covered until ${formatDate(r.ends_on)}. The customer sees it in their account.` });
      if (r.url) window.open(r.url, '_blank', 'noopener,noreferrer');
      await onIssued();
      onClose();
    } catch (e) {
      toast({ title: 'Could not issue the certificate', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Warranty Certificate</DialogTitle>
          <DialogDescription>
            {draft ? `${draft.unit} · ${draft.customer_name ?? 'no customer name'}${draft.customer_vat ? ` · VAT ${draft.customer_vat}` : ''}` : 'Reading the unit and its customer.'}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <HubEmptyState variant="error" title="The unit could not be read" description={error} action={<Button size="sm" variant="outline" onClick={onClose}><X />Close</Button>} />
        ) : !draft ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : programs.length === 0 ? (
          <HubEmptyState
            icon={FileCheck2}
            title="No active warranty program"
            description="A program holds what a brand promises: the text, the years, who guarantees it and the logos."
            action={<Button size="sm" asChild><Link to="/finance?tab=settings&section=catalogue&pane=warranties">Set up a program</Link></Button>}
          />
        ) : (
          <>
            <FormGrid>
              <FormField label="Warranty Program" htmlFor="wc-program" className="sm:col-span-2" hint={draft.program_id ? 'Matched from the unit name and brand.' : 'No program matches this unit by name. Choose one.'}>
                <Select value={form.program_id} onValueChange={(v) => setForm({ ...form, program_id: v })}>
                  <SelectTrigger id="wc-program"><SelectValue placeholder="Choose a program" /></SelectTrigger>
                  <SelectContent>{programs.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Purchase Date" htmlFor="wc-purchased" hint="The cover starts on this day.">
                <Input id="wc-purchased" type="date" value={form.purchased_on} onChange={(e) => setForm({ ...form, purchased_on: e.target.value })} />
              </FormField>
              <FormField label="Issue Date" htmlFor="wc-issued">
                <Input id="wc-issued" type="date" value={form.issued_on} onChange={(e) => setForm({ ...form, issued_on: e.target.value })} />
              </FormField>
              <FormField label="Serial Number" htmlFor="wc-serial" optional>
                <Input id="wc-serial" value={form.serial_number} onChange={(e) => setForm({ ...form, serial_number: e.target.value })} />
              </FormField>
              <FormField label="Installation Address" htmlFor="wc-address" optional>
                <Input id="wc-address" value={form.customer_address} onChange={(e) => setForm({ ...form, customer_address: e.target.value })} />
              </FormField>
            </FormGrid>
            <p className="text-xs text-muted-foreground">
              Issuing saves the PDF on the unit and sets its manufacturer cover{program ? ` to ${program.cover_months} months from the purchase date` : ''}.
              {program?.service_interval_months ? ' A unit with no service schedule also gets the recurring check the warranty asks for.' : ''} A certificate issued here before is replaced; a document you uploaded yourself is kept. Nothing is emailed.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}><X />Cancel</Button>
              <Button disabled={saving || !form.program_id || !form.purchased_on || !form.issued_on} onClick={() => void issue()}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Issue certificate
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
