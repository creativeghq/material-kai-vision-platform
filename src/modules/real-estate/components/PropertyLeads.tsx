import React, { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Contact, Globe, Loader2, Pencil, Plus, Save, UserPlus, X } from 'lucide-react';

import { HubCellEmpty, HubLead } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import type { LeadListSource, LeadStatusOption, ListedLead } from '@/modules/crm/components/leadListSource';
import { LeadsPanel } from '@/modules/crm/components/LeadsPanel';
import { displayValue } from '@/utils/labelCase';
import { INQUIRY_STATUSES, type InquiryStatus } from '../realEstateVocabulary';
import { realEstateService, type PropertyInquiry } from '../services/realEstateService';
import { PropertySelect } from './PropertySelect';

const VARIANT: Record<InquiryStatus, LeadStatusOption['variant']> = {
  new: 'info', contacted: 'warning', qualified: 'warning', viewing_booked: 'success', closed: 'neutral', spam: 'neutral',
};
const STATUSES: readonly LeadStatusOption[] = INQUIRY_STATUSES.map((s) => ({
  value: s, label: displayValue(s), variant: VARIANT[s], open: s !== 'closed' && s !== 'spam',
}));

type PropertyLead = ListedLead & { inquiry: PropertyInquiry };

const toLead = (ws: string) => (q: PropertyInquiry): PropertyLead => ({
  id: q.id, workspace_id: ws, name: q.name || q.email || 'Anonymous', email: q.email, phone: q.phone, company_name: null,
  source: q.source, title: q.property?.title ?? null, request: q.message, notes: null, estimated_value: null, currency: 'EUR',
  status: q.status, lost_reason: null, follow_up_on: null, follow_up_note: null, owner_user_id: q.assigned_user_id, source_ref: null,
  created_at: q.created_at, updated_at: q.created_at, converted_at: null, converted_contact_id: q.crm_contact_id, converted_deal_id: null,
  capture_flow_id: null, conversation_summary: null, conversation_synced_at: null, auto_tracking: false, inquiry: q,
});
const inquiryOf = (l: ListedLead) => (l as PropertyLead).inquiry;

type Form = { name: string; email: string; phone: string; message: string };
const BLANK: Form = { name: '', email: '', phone: '', message: '' };

const LeadFields: React.FC<{ form: Form; onChange: (f: Form) => void }> = ({ form, onChange }) => {
  const uid = React.useId();
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...form, [k]: e.target.value });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label htmlFor={`${uid}-name`}>Name</Label><Input id={`${uid}-name`} value={form.name} onChange={set('name')} /></div>
      <div><Label htmlFor={`${uid}-email`}>Email</Label><Input id={`${uid}-email`} type="email" value={form.email} onChange={set('email')} /></div>
      <div><Label htmlFor={`${uid}-phone`}>Phone</Label><Input id={`${uid}-phone`} value={form.phone} onChange={set('phone')} /></div>
      <div className="sm:col-span-2"><Label htmlFor={`${uid}-message`}>Notes</Label><Textarea id={`${uid}-message`} rows={3} value={form.message} onChange={set('message')} /></div>
    </div>
  );
};

/** Add a lead (no `inquiry`) or edit one. A new lead always names its property. */
const LeadDialog: React.FC<{ ws: string; property?: string; inquiry?: PropertyInquiry; onClose: () => void; onSaved: () => void }> = ({ ws, property, inquiry, onClose, onSaved }) => {
  const { toast } = useToast();
  const [propertyId, setPropertyId] = useState(property ?? '');
  const [form, setForm] = useState<Form>(inquiry
    ? { name: inquiry.name ?? '', email: inquiry.email ?? '', phone: inquiry.phone ?? '', message: inquiry.message ?? '' }
    : BLANK);
  const [busy, setBusy] = useState(false);
  const ready = inquiry ? true : !!propertyId && !!form.name.trim();
  const save = async () => {
    setBusy(true);
    try {
      if (inquiry) await realEstateService.editInquiry(ws, inquiry.id, form);
      else await realEstateService.createInquiry(ws, { property_id: propertyId, name: form.name.trim(), email: form.email || undefined, phone: form.phone || undefined, message: form.message || undefined });
      toast({ title: inquiry ? 'Lead updated' : 'Lead added' });
      onSaved();
    } catch (e) {
      toast({ title: inquiry ? 'Could not save the lead' : 'Could not add the lead', description: (e as Error).message, variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{inquiry ? 'Edit Lead' : 'Add a Lead'}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {!inquiry && !property && (
            <div><span className="mb-1.5 block text-xs font-medium">Property They’re Interested In</span><PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} /></div>
          )}
          <LeadFields form={form} onChange={setForm} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={() => void save()} disabled={!ready || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : inquiry ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{inquiry ? 'Save' : 'Add lead'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const Summary: React.FC<{ leads: ListedLead[] }> = ({ leads }) => {
  const at = (s: InquiryStatus) => leads.filter((l) => l.status === s).length;
  const open = leads.filter((l) => l.status !== 'closed' && l.status !== 'spam');
  const unowned = open.filter((l) => !l.owner_user_id).length;
  const fresh = at('new');
  return (
    <HubLead
      lead={{ label: 'Open Leads', value: String(open.length), note: `${leads.length} received in total` }}
      figures={[
        { label: 'New', value: fresh, tone: fresh ? 'attention' : 'default', note: fresh ? 'Not contacted yet' : undefined },
        { label: 'Qualified', value: at('qualified') },
        { label: 'Viewing Booked', value: at('viewing_booked') },
        { label: 'Without an Agent', value: unowned, help: 'Open leads no routing rule gave to anyone.' },
        { label: 'Closed', value: at('closed') },
      ]}
    />
  );
};

/** Property enquiries in the CRM's own leads list, with the property as the interest and the listing's own statuses. */
export const PropertyLeads: React.FC<{ ws: string | null; canManage: boolean; propertyId?: string; onChanged?: () => void }> = ({ ws, canManage, propertyId, onChanged }) => {
  const { toast } = useToast();
  const { user } = useAuth();
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<{ inquiry?: PropertyInquiry } | null>(null);
  const [converting, setConverting] = useState<string | null>(null);
  const reload = useCallback(() => { setRevision((n) => n + 1); onChanged?.(); }, [onChanged]);

  const reads = useMemo(() => ({
    revision,
    list: (id: string) => realEstateService.listInquiries(id, propertyId ? { property_id: propertyId } : {}).then((rows) => rows.map(toLead(id))),
  }), [revision, propertyId]);

  const convert = useCallback(async (inquiryId: string) => {
    if (!ws) return;
    setConverting(inquiryId);
    try {
      await realEstateService.convertInquiry(ws, inquiryId);
      toast({ title: 'Added to your contacts' });
      reload();
    } catch (e) {
      toast({ title: 'Could not convert the lead', description: (e as Error).message, variant: 'destructive' });
    } finally { setConverting(null); }
  }, [ws, toast, reload]);

  const source: LeadListSource = {
    key: propertyId ? 'property-record' : 'property',
    statuses: STATUSES,
    canEdit: canManage,
    emptyText: 'Enquiries from your public listing pages land here on their own. You can also add one by hand: a walk-in, a phone call, a referral.',
    list: reads.list,
    setStatus: async (l, to) => { await realEstateService.updateInquiry(l.workspace_id, l.id, to); },
    remove: async (l) => { await realEstateService.deleteInquiry(l.workspace_id, l.id); onChanged?.(); },
    open: (l) => { if (canManage) setDialog({ inquiry: inquiryOf(l) }); },
    interestHeader: 'Property',
    interest: (l) => (
      <div className="min-w-0">
        {l.title
          ? <Link to={`/properties/${inquiryOf(l).property_id}`} onClick={(e) => e.stopPropagation()} className="text-[hsl(var(--cell-link))] hover:underline">{l.title}</Link>
          : <HubCellEmpty />}
        {l.request && <div className="truncate text-sm text-muted-foreground">{l.request}</div>}
      </div>
    ),
    rowActions: (l) => (
      <>
        {l.converted_contact_id ? (
          <Button asChild size="icon" variant="ghost"><Link to={`/crm/contacts/${l.converted_contact_id}`} aria-label={`Open the contact of ${l.name}`} title="Open CRM contact"><Contact className="h-4 w-4" /></Link></Button>
        ) : canManage && (
          <Button size="sm" variant="outline" disabled={converting === l.id} onClick={() => void convert(l.id)}><UserPlus className="h-4 w-4" />Convert</Button>
        )}
        {canManage && <Button size="icon" variant="ghost" aria-label={`Edit ${l.name}`} title="Edit lead" onClick={() => setDialog({ inquiry: inquiryOf(l) })}><Pencil className="h-4 w-4" /></Button>}
      </>
    ),
    toolbar: user?.id ? (
      <Button asChild variant="ghost" size="sm" title="Your public agency page: listings, inquiry form and valuation widget">
        <a href={`/u/${user.id}`} target="_blank" rel="noreferrer"><Globe className="h-4 w-4" />Your public page &amp; inquiry form</a>
      </Button>
    ) : undefined,
    newAction: canManage && ws ? <Button size="sm" variant="outline" onClick={() => setDialog({})}><Plus className="h-4 w-4" />Add lead</Button> : undefined,
    summary: (leads) => <Summary leads={leads} />,
  };

  return (
    <>
      <LeadsPanel workspaceId={ws} source={source} />
      {dialog && ws && <LeadDialog ws={ws} property={propertyId} inquiry={dialog.inquiry} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reload(); }} />}
    </>
  );
};
