import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Upload } from 'lucide-react';
import { CompanySearchDropdown } from '@/components/business/crm/CompanySearchDropdown';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  warrantyProgramsService, type ProgramInput, type WarrantyProgram, type WarrantyProgramField,
} from '@/services/warrantyProgramsService';
import { getErrorMessage } from '@/utils/errorText';

const message = (e: unknown) => (getErrorMessage(e));

/** Where a detail the text asks for belongs on the form; the last group takes whatever is left. */
const GROUPS: Array<{ title: string; match: (key: string) => boolean; description: string }> = [
  { title: 'Product Details', match: (k) => k.startsWith('product.') || k === 'cover_parts', description: 'Printed on the document for this model.' },
  { title: 'Limits in the Terms', match: (k) => k.startsWith('limit.'), description: "Figures from the maker's manual that the clauses quote." },
  { title: 'Guarantor', match: (k) => k.startsWith('guarantor.'), description: 'Read from the CRM record. Type here only to print something else.' },
  { title: 'Seller', match: (k) => k.startsWith('seller.'), description: 'Read from Business Identity. Type here only to print something else.' },
  { title: 'Other Details', match: () => true, description: 'Asked for by this text.' },
];

const LogoField: React.FC<{ id: string; label: string; stored: boolean; hint: string; file: File | null; onFile: (f: File | null) => void }> = ({
  id, label, stored, hint, file, onFile,
}) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <FormField label={label} htmlFor={id} optional hint={file?.name ?? (stored ? 'A logo is stored. Choose a file to replace it.' : hint)}>
      <div>
        <input ref={input} id={id} type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          <Upload className="mr-1 h-3.5 w-3.5" /> Choose PNG or JPEG
        </Button>
      </div>
    </FormField>
  );
};

export const WarrantyProgramDialog: React.FC<{
  workspaceId: string; program: WarrantyProgram | null; company?: { id: string; brand: string; coverMonths: number | null };
  onClose: () => void; onSaved: () => Promise<void>;
}> = ({ workspaceId, program, company, onClose, onSaved }) => {
  const { toast } = useToast();
  const [texts, setTexts] = useState<Array<{ id: string; title: string; status: string }> | null>(null);
  const [fields, setFields] = useState<WarrantyProgramField[]>([]);
  const [savedId, setSavedId] = useState(program?.id);
  const [saving, setSaving] = useState(false);
  const [logos, setLogos] = useState<{ brand: File | null; seller: File | null }>({ brand: null, seller: null });
  const [form, setForm] = useState({
    name: program?.name ?? '',
    brand: program?.brand ?? company?.brand ?? '',
    models: (program?.model_terms ?? []).join(', '),
    kb_doc_id: program?.kb_doc_id ?? '',
    guarantor_company_id: program?.guarantor_company_id ?? company?.id ?? null,
    brand_company_id: program ? program.brand_company_id : company?.brand ? company.id : null,
    cover_months: program ? String(program.cover_months) : company?.coverMonths ? String(company.coverMonths) : '',
    service_interval_months: program?.service_interval_months ? String(program.service_interval_months) : '',
    service_title: program?.service_title ?? '',
    is_active: program?.is_active ?? false,
    attach_to_quotes: program?.attach_to_quotes ?? true,
    values: { ...(program?.field_values ?? {}) } as Record<string, string>,
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    let live = true;
    warrantyProgramsService.texts(workspaceId)
      .then((t) => { if (live) setTexts(t); })
      .catch((e) => {
        if (!live) return;
        setTexts([]);
        toast({ title: 'The warranty texts could not be read', description: message(e), variant: 'destructive' });
      });
    return () => { live = false; };
  }, [workspaceId, toast]);

  useEffect(() => {
    if (program || company?.coverMonths) return;
    let live = true;
    warrantyProgramsService.coverMonthsFor(workspaceId)
      .then((m) => { if (live && m) setForm((f) => (f.cover_months ? f : { ...f, cover_months: String(m) })); })
      .catch(() => { /* the field stays empty and is asked for */ });
    return () => { live = false; };
  }, [workspaceId, program, company?.coverMonths]);

  useEffect(() => {
    if (!form.kb_doc_id) { setFields([]); return; }
    let live = true;
    warrantyProgramsService.fields(workspaceId, { kb_doc_id: form.kb_doc_id, guarantor_company_id: form.guarantor_company_id })
      .then((r) => { if (live) setFields(r.fields); })
      .catch((e) => { if (live) toast({ title: 'The details of this text could not be read', description: message(e), variant: 'destructive' }); });
    return () => { live = false; };
  }, [workspaceId, form.kb_doc_id, form.guarantor_company_id, toast]);

  const months = Number(form.cover_months);
  const interval = form.service_interval_months.trim() ? Number(form.service_interval_months) : null;
  const ready = !!form.name.trim() && !!form.brand.trim() && !!form.kb_doc_id && Number.isInteger(months) && months > 0
    && (interval === null || (Number.isInteger(interval) && interval > 0 && !!form.service_title.trim()));

  const save = async () => {
    setSaving(true);
    const input: ProgramInput = {
      name: form.name.trim(),
      brand: form.brand.trim(),
      model_terms: form.models.split(',').map((m) => m.trim()).filter(Boolean),
      kb_doc_id: form.kb_doc_id,
      guarantor_company_id: form.guarantor_company_id,
      brand_company_id: form.brand_company_id,
      cover_months: months,
      service_interval_months: interval,
      service_title: interval ? form.service_title.trim() : null,
      field_values: Object.fromEntries(Object.entries(form.values).filter(([, v]) => v.trim())),
      is_active: form.is_active,
      attach_to_quotes: form.attach_to_quotes,
    };
    try {
      const saved = await warrantyProgramsService.save(workspaceId, input, savedId);
      // A logo upload can fail after the program exists; the next press must update it, not add a twin.
      setSavedId(saved.id);
      if (logos.brand) await warrantyProgramsService.uploadLogo(workspaceId, saved.id, 'brand', logos.brand);
      if (logos.seller) await warrantyProgramsService.uploadLogo(workspaceId, saved.id, 'seller', logos.seller);
      toast({ title: 'Warranty program saved' });
      await onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Could not save everything', description: message(e), variant: 'destructive' });
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  const grouped = GROUPS
    .map((g, i) => ({ ...g, fields: fields.filter((f) => GROUPS.findIndex((x) => x.match(f.key)) === i) }))
    .filter((g) => g.fields.length > 0);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{program ? 'Edit Warranty Program' : 'New Warranty Program'}</DialogTitle>
          <DialogDescription>The text stays in the knowledge base. What you fill in here is printed inside it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <FormSection title="Program">
            <FormGrid>
              <FormField label="Name" htmlFor="wp-name" hint="The title of the document on a quote.">
                <Input id="wp-name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
              </FormField>
              <FormField label="Warranty Text" htmlFor="wp-text" hint={<Link className="underline" to="/knowledge-base">Open the knowledge base</Link>}>
                <Select value={form.kb_doc_id} onValueChange={(v) => set({ kb_doc_id: v })}>
                  <SelectTrigger id="wp-text"><SelectValue placeholder={texts?.length === 0 ? 'No warranty text yet' : 'Choose a text'} /></SelectTrigger>
                  <SelectContent>
                    {(texts ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.title}{t.status === 'published' ? '' : ' (draft)'}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Brand" htmlFor="wp-brand" hint="Looked for in the product name.">
                <Input id="wp-brand" value={form.brand} onChange={(e) => set({ brand: e.target.value })} />
              </FormField>
              <FormField label="Models" htmlFor="wp-models" optional hint="Separate with commas. Empty means every product of the brand.">
                <Input id="wp-models" value={form.models} onChange={(e) => set({ models: e.target.value })} />
              </FormField>
              <FormField label="Cover (Months)" htmlFor="wp-months" hint="120 months is 10 years.">
                <Input id="wp-months" type="number" min={1} step={1} value={form.cover_months} onChange={(e) => set({ cover_months: e.target.value })} />
              </FormField>
              <FormField label="Guaranteed By" htmlFor="wp-guarantor" hint="The factory or its representative, from your CRM.">
                <CompanySearchDropdown id="wp-guarantor" selectedCompanyId={form.guarantor_company_id} onSelect={(id) => set({ guarantor_company_id: id })} />
              </FormField>
              <FormField label="Brand in Your CRM" htmlFor="wp-brand-company" optional hint="The logo on this company's profile is printed.">
                <CompanySearchDropdown id="wp-brand-company" selectedCompanyId={form.brand_company_id} onSelect={(id) => set({ brand_company_id: id })} />
              </FormField>
              <LogoField id="wp-logo-brand" label="Other Brand Logo" stored={!!program?.logo_path} hint="Only for a brand that is not in your CRM."
                file={logos.brand} onFile={(brand) => setLogos((l) => ({ ...l, brand }))} />
              <LogoField id="wp-logo-seller" label="Our Logo" stored={!!program?.seller_logo_path} hint="Without one, the logo in Business Identity is used."
                file={logos.seller} onFile={(seller) => setLogos((l) => ({ ...l, seller }))} />
            </FormGrid>
          </FormSection>
          <FormSection title="Recurring Check" description="Scheduled on the customer's unit when the certificate is issued.">
            <FormGrid>
              <FormField label="Every (Months)" htmlFor="wp-interval" optional>
                <Input id="wp-interval" type="number" min={1} step={1} value={form.service_interval_months} onChange={(e) => set({ service_interval_months: e.target.value })} />
              </FormField>
              <FormField label="Name of the Check" htmlFor="wp-service" optional={!interval}>
                <Input id="wp-service" value={form.service_title} onChange={(e) => set({ service_title: e.target.value })} />
              </FormField>
            </FormGrid>
          </FormSection>
          {grouped.map((g) => (
            <FormSection key={g.title} title={g.title} description={g.description}>
              <FormGrid>
                {g.fields.map((f) => {
                  const long = f.key === 'cover_parts' || (program?.field_values[f.key] ?? '').length > 60;
                  const control = {
                    id: `wp-${f.key}`,
                    value: form.values[f.key] ?? '',
                    placeholder: f.derived ?? undefined,
                    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                      const value = e.target.value;
                      setForm((s) => ({ ...s, values: { ...s.values, [f.key]: value } }));
                    },
                  };
                  return (
                    <FormField key={f.key} label={f.label} htmlFor={control.id} optional={f.optional || !!f.derived} className={long ? 'sm:col-span-2' : undefined}>
                      {long ? <Textarea rows={2} {...control} /> : <Input {...control} />}
                    </FormField>
                  );
                })}
              </FormGrid>
            </FormSection>
          ))}
          <FormSection title="Use">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Switch id="wp-quotes" checked={form.attach_to_quotes} onCheckedChange={(v) => set({ attach_to_quotes: v })} />
                <Label htmlFor="wp-quotes">Add the terms to quotes with a matching product</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="wp-active" checked={form.is_active} onCheckedChange={(v) => set({ is_active: v })} />
                <Label htmlFor="wp-active">Active</Label>
              </div>
            </div>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={saving || !ready} onClick={() => void save()}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save program
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
