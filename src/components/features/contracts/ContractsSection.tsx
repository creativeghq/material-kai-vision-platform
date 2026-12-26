// Reusable contracts panel — one component for all three contexts (hr | finance | project).
// Pass a `subject` (e.g. { customer_company_id } or { hr_employee_id } or { project_id }) when
// mounting under a specific entity; omit it for a standalone workspace-wide list (finance).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { hrService, type Employee } from '@/modules/hr/services/hrService';
import { PropertyLinkField } from '@/modules/finance/components/PropertyLinkField';
import { ProjectLinkField } from '@/modules/finance/components/ProjectLinkField';
import { CompanySearchDropdown } from '@/components/business/crm/CompanySearchDropdown';
import { humanizeLabel } from '@/utils/humanize';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Link } from 'react-router-dom';
import { Loader2, FileSignature, Plus, Link2, Ban, CheckCircle2, Send, Download, Layers, FilterX, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { FilterBar, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { HubEmptyState } from '@/components/core/hub';
import { entityTemplatesService } from '@/services/entityTemplatesService';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { contractsService, type Contract, type ContractContext, type ContractStatus } from '@/services/contractsService';
import { formatDate } from '@/utils/datetime';

const STATUS_TONE: Record<ContractStatus, string> = {
  draft: 'text-muted-foreground border-border',
  sent: 'text-[hsl(var(--accent-text))] border-primary/40',
  signed: 'text-foreground border-hairline',
  declined: 'text-destructive border-destructive/40',
  void: 'text-muted-foreground border-border line-through',
  expired: 'text-muted-foreground border-border line-through',
};

const TYPE_OPTIONS: Record<ContractContext, string[]> = {
  hr: ['employment', 'amendment', 'nda', 'termination'],
  finance: ['sales', 'framework', 'service', 'supplier', 'nda'],
  project: ['work_agreement', 'amendment', 'nda'],
  realestate: ['memorandum_of_sale', 'agency_agreement', 'reservation'],
};

/**
 * Every column `contracts_subject_ck` accepts. It is spread straight into both the list filter and
 * the create payload, so widening this type is all a new mount needs.
 *
 * `property_id` was missing until #378 L4 — `contracts-api` had accepted it from the start and the
 * `realestate` context below has had its own type options all along, so a memorandum of sale could
 * be stored against a building and shown nowhere near it.
 */
type Subject = Partial<Pick<Contract,
  'hr_employee_id' | 'customer_company_id' | 'supplier_company_id' | 'order_id' | 'quote_id' | 'project_id' | 'property_id'>>;

const CONTEXT_LABEL: Record<ContractContext, string> = {
  hr: 'HR', finance: 'Finance', project: 'Project', realestate: 'Real Estate',
};

const CONTEXT_BADGE: Record<ContractContext, string> = {
  hr: 'text-muted-foreground border-hairline',
  finance: 'text-muted-foreground border-hairline',
  project: 'text-foreground border-hairline',
  realestate: 'text-foreground border-hairline',
};

export const ContractsSection: React.FC<{
  workspaceId: string;
  /** A specific context, or 'all' for a cross-context read view (create disabled). */
  context: ContractContext | 'all';
  subject?: Subject;
  heading?: string;
  /** Prefill the counterparty from the entity this panel is mounted under (employee / project client
   *  / property buyer) so the signer isn't retyped — and the signing email actually has a recipient. */
  defaultCounterparty?: { name?: string | null; email?: string | null };
  /**
   * Group definitions for the shared filter modal. Only the standalone Contracts page passes
   * these — the entity-scoped mounts (employee dialog, project tab) show a handful of rows and
   * would gain nothing from a filter bar.
   */
  filterGroups?: (rows: Contract[]) => FilterGroupDef[];
  /**
   * Open the create dialog pre-filled from this contract template (#322). Only the standalone
   * Contracts page passes it — it comes from `/contracts?new=contract&template=<id>`, which is
   * where the Template Library sends a contract template. A contract needs a subject
   * (`contracts_subject_ck`), so a template fills this form rather than creating a row of its own.
   */
  openWithTemplateId?: string | null;
  /** List only — no create affordance. For a mount whose parent record the viewer cannot edit. */
  readOnly?: boolean;
}> = ({ workspaceId, context, subject, heading = 'Contracts', defaultCounterparty, filterGroups: buildGroups, openWithTemplateId, readOnly }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState<Map<string, { label: string; href: string | null }>>(new Map());
  const [picked, setPicked] = useState<Subject>({});
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [busy, setBusy] = useState(false);

  // The context used when CREATING. On the standalone 'all' tab the user picks it in the dialog;
  // on a specific tab (or an entity-scoped mount) it's locked to that context.
  const [createContext, setCreateContext] = useState<ContractContext>(context === 'all' ? 'finance' : context);
  // Category picker is only shown on the cross-context 'all' tab — a specific tab IS the category.
  const pickCategory = context === 'all';
  // Create is available by default: entity-scoped mounts link the new row to the employee/project
  // via `subject`; standalone mounts (incl. 'all') create with a free-text counterparty, category
  // chosen by tab or by the in-dialog picker. The backend only requires context + title.
  // `readOnly` is for a mount whose surrounding record is itself read-only to this user — the
  // property workbench shows the transaction file to anyone who may manage the listing, but only
  // an editor may add to it.
  const canCreate = !readOnly;

  const [title, setTitle] = useState('');
  const [type, setType] = useState<string>(TYPE_OPTIONS[context === 'all' ? 'finance' : context][0]);

  // Switching category resets the type list to that category's options.
  const changeCategory = (c: ContractContext) => { setCreateContext(c); setPicked({}); setType(TYPE_OPTIONS[c][0]); };
  const [counterparty, setCounterparty] = useState('');
  const [counterpartyEmail, setCounterpartyEmail] = useState('');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [effective, setEffective] = useState('');
  const [expiry, setExpiry] = useState('');
  const [bodyText, setBodyText] = useState('');

  /** Open the create dialog, prefilling the counterparty from the mounted entity when available. */
  const openCreate = () => {
    if (defaultCounterparty?.name) setCounterparty(defaultCounterparty.name);
    if (defaultCounterparty?.email) setCounterpartyEmail(defaultCounterparty.email);
    setOpen(true);
  };

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const list = await contractsService.list(workspaceId, { ...(context !== 'all' ? { context } : {}), ...(subject ?? {}) });
      setRows(list);
      if (!subject) setNames(await contractsService.subjectNames(list).catch(() => new Map()));
    } catch (err: any) {
      toast({ title: 'Failed to load contracts', description: err?.message, variant: 'destructive' });
    } finally { setLoading(false); }
  }, [workspaceId, context, JSON.stringify(subject), toast]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load]);

  const needsEmployee = open && !subject && createContext === 'hr';
  useEffect(() => {
    if (!needsEmployee || !workspaceId) return;
    let cancelled = false;
    hrService.listEmployees(workspaceId)
      .then((r) => { if (!cancelled) setEmployees(r.employees); })
      .catch((err: any) => toast({ title: 'Could not load employees', description: err?.message, variant: 'destructive' }));
    return () => { cancelled = true; };
  }, [needsEmployee, workspaceId, toast]);

  const groups = useMemo(() => (buildGroups ? buildGroups(rows) : []), [buildGroups, rows]);
  const { values: filterValues, setValues: setFilterValues, reset: resetFilters, filtered, previewCount, activeCount } =
    useFilters<Contract>(rows, groups);

  const resetForm = () => {
    setTitle(''); setType(TYPE_OPTIONS[createContext][0]); setCounterparty(''); setCounterpartyEmail('');
    setValue(''); setCurrency('EUR'); setEffective(''); setExpiry(''); setBodyText(''); setPicked({});
  };

  const create = async () => {
    if (!title.trim()) { toast({ title: 'Title is required', variant: 'destructive' }); return; }
    const target: Subject = subject ?? picked;
    if (createContext === 'hr' && !target.hr_employee_id) { toast({ title: 'Pick the employee', variant: 'destructive' }); return; }
    if (createContext === 'project' && !target.project_id) { toast({ title: 'Pick the project', variant: 'destructive' }); return; }
    if (createContext === 'realestate' && !target.property_id && !counterparty.trim()) { toast({ title: 'Pick the property', variant: 'destructive' }); return; }
    if (createContext === 'finance' && !target.customer_company_id && !target.supplier_company_id && !counterparty.trim()) {
      toast({ title: 'Add a counterparty name', variant: 'destructive' }); return;
    }
    setBusy(true);
    try {
      await contractsService.create(workspaceId, {
        context: createContext, title: title.trim(), contract_type: type,
        counterparty_name: counterparty.trim() || undefined,
        counterparty_email: counterpartyEmail.trim() || undefined,
        value: value.trim() ? Number(value) : undefined,
        currency: value.trim() ? currency : undefined,
        effective_date: effective || undefined,
        expiry_date: expiry || undefined,
        body_markdown: bodyText.trim() || undefined,
        ...target,
      });
      toast({ title: 'Contract created' });
      resetForm(); setOpen(false); await load();
    } catch (err: any) {
      toast({ title: 'Could not create contract', description: err?.message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  // Returns true only if the clipboard write actually succeeded. In a non-secure context or when
  // permission is denied, navigator.clipboard.writeText rejects — the caller must then SHOW the URL,
  // because the signing link is delivered nowhere else.
  const tryCopy = async (text: string): Promise<boolean> => {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  };

  const send = async (c: Contract) => {
    try {
      const { sign_path } = await contractsService.send(workspaceId, c.id);
      const url = `${window.location.origin}${sign_path}`;
      const copied = await tryCopy(url);
      toast(copied
        ? { title: 'Signing link ready', description: 'Copied to clipboard — send it to the signer.' }
        : { title: 'Signing link ready — copy it manually', description: url });
      await load();
    } catch (err: any) {
      toast({ title: 'Could not send', description: err?.message, variant: 'destructive' });
    }
  };

  const copyLink = async (c: Contract) => {
    if (!c.sign_token) return;
    const url = `${window.location.origin}/sign/${c.sign_token}`;
    const copied = await tryCopy(url);
    toast(copied
      ? { title: 'Signing link copied' }
      : { title: 'Copy failed — here is the link', description: url });
  };

  const voidContract = async (c: Contract) => {
    if (!confirm(`Void "${c.title}"? The signing link stops working.`)) return;
    try { await contractsService.void(workspaceId, c.id); await load(); }
    catch (err: any) { toast({ title: 'Could not void', description: err?.message, variant: 'destructive' }); }
  };

  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  /** Reuse boilerplate terms (#322). The picker fills THIS form rather than creating a contract of
   *  its own, because the panel already knows the context and the subject it is mounted under. */
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [saveTemplateFor, setSaveTemplateFor] = useState<Contract | null>(null);

  /** Apply a contract template's terms to this form. Shared by the picker and the deep-link. */
  const applyTemplatePayload = useCallback((payload: unknown, ctxNow: ContractContext) => {
    const p = (payload ?? {}) as { title?: string; contract_type?: string; body_markdown?: string; currency?: string };
    if (p.title) setTitle(p.title);
    if (p.contract_type && TYPE_OPTIONS[ctxNow].includes(p.contract_type)) setType(p.contract_type);
    if (p.body_markdown) setBodyText(p.body_markdown);
    if (p.currency) setCurrency(p.currency);
  }, []);

  /**
   * Deep-link from the Template Library: `/contracts?new=contract&template=<id>` opens this form
   * with the template's terms already in it. Consumed once — a failed load must still leave a
   * usable blank form rather than nothing at all.
   */
  useEffect(() => {
    if (!openWithTemplateId || !canCreate) return;
    let cancelled = false;
    void (async () => {
      try {
        const tpl = await entityTemplatesService.get(openWithTemplateId);
        if (!cancelled && tpl) applyTemplatePayload(tpl.payload, createContext);
      } catch {
        // fall through to a blank form
      } finally {
        if (!cancelled) openCreate();
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openWithTemplateId, canCreate]);
  const downloadPdf = async (c: Contract) => {
    setPdfBusy(c.id);
    try {
      const url = await contractsService.generatePdf(c.id);
      window.open(url, '_blank', 'noopener');
    } catch (err: any) {
      toast({ title: 'Could not generate PDF', description: err?.message, variant: 'destructive' });
    } finally { setPdfBusy(null); }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold flex items-center gap-2"><FileSignature className="h-4 w-4" /> {heading}</h3>
        {canCreate && (
          <Button size="sm" variant="outline" onClick={openCreate}><Plus /> New contract</Button>
        )}
      </div>

      {groups.length > 0 && rows.length > 0 && (
        <FilterBar
          groups={groups}
          values={filterValues}
          onChange={setFilterValues}
          previewCount={previewCount}
          title="Filter contracts"
          searchPlaceholder="Search contracts…"
        />
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground text-sm py-6"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : filtered.length === 0 ? (
        /* Two different kinds of nothing, and they need opposite offers. With filters on, the
           workspace probably has plenty of contracts and the fix is to widen the filter —
           showing "New contract" there invites the user to create a duplicate of something they
           already have. With no filters, the create action is the whole point of the screen. */
        activeCount > 0 ? (
          <HubEmptyState
            variant="filtered"
            icon={FileSignature}
            title="No contracts match your filters"
            description="Widen the search or clear a filter to see the rest."
            action={
              <Button size="sm" variant="outline" onClick={resetFilters}>
                <FilterX />Clear filters
              </Button>
            }
          />
        ) : (
          <HubEmptyState
            icon={FileSignature}
            title="No contracts yet"
            description="Contracts are signable agreements — draft one, send a signing link, and the signed PDF is stored against the record."
            action={canCreate ? <Button size="sm" onClick={openCreate}><Plus /> New contract</Button> : undefined}
          />
        )
      ) : (
        <div className="space-y-2">
          {filtered.map((c) => (
            <div key={c.id} className="border-b border-hairline pb-2.5 pt-0.5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium truncate">{c.title}</span>
                  <span className={`inline-flex items-center rounded-full border px-2 py-0 text-[10px] font-medium ${STATUS_TONE[c.status]}`}>{humanizeLabel(c.status)}</span>
                  {context === 'all' && <span className={`inline-flex items-center rounded-full border px-1.5 py-0 text-[9px] font-medium ${CONTEXT_BADGE[c.context]}`}>{CONTEXT_LABEL[c.context]}</span>}
                  {c.contract_type && <span className="text-[10px] text-muted-foreground capitalize">{c.contract_type.replace(/_/g, ' ')}</span>}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {names.get(c.id) && (
                    <>
                      {names.get(c.id)!.href
                        ? <Link to={names.get(c.id)!.href!} className="text-primary hover:underline">{names.get(c.id)!.label}</Link>
                        : names.get(c.id)!.label}
                      {' · '}
                    </>
                  )}
                  {c.counterparty_name && c.counterparty_name !== names.get(c.id)?.label && <>For {c.counterparty_name} · </>}
                  {c.status === 'signed' && c.signed_at
                    ? <span className="text-foreground inline-flex items-center gap-1"><CheckCircle2 className="h-3 w-3" /> Signed {formatDate(c.signed_at)}</span>
                    : c.expiry_date ? <>Expires {formatDate(c.expiry_date)}</> : <>Created {formatDate(c.created_at)}</>}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(c.status === 'draft') && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => send(c)} title="Generate signing link"><Send className="h-3.5 w-3.5 mr-1" /> Send</Button>
                )}
                {c.status === 'sent' && c.sign_token && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => copyLink(c)} title="Copy signing link"><Link2 className="h-3.5 w-3.5 mr-1" /> Copy link</Button>
                )}
                {c.status === 'signed' && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => downloadPdf(c)} disabled={pdfBusy === c.id} title="Download the signed contract PDF">
                    {pdfBusy === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <><Download className="h-3.5 w-3.5 mr-1" /> PDF</>}
                  </Button>
                )}
                {canCreate && (
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground" onClick={() => setSaveTemplateFor(c)} title="Save these terms as a reusable template"><Layers className="h-3.5 w-3.5" /></Button>
                )}
                {c.status !== 'signed' && c.status !== 'void' && (
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive" onClick={() => voidContract(c)} title="Void"><Ban className="h-3.5 w-3.5" /></Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New {CONTEXT_LABEL[createContext]} Contract</DialogTitle></DialogHeader>
          <div className="space-y-5">
            <Button variant="outline" className="w-full" disabled={busy} onClick={() => setTemplatePickerOpen(true)}>
              <Layers className="h-4 w-4 mr-2" /> Start from a template
            </Button>
            <FormSection title="Contract">
              <FormGrid>
                {pickCategory && (
                  <FormField label="Category" htmlFor="ct-category" className="sm:col-span-2">
                    <Select value={createContext} onValueChange={(v) => changeCategory(v as ContractContext)}>
                      <SelectTrigger id="ct-category"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="finance">Finance</SelectItem>
                        <SelectItem value="hr">HR</SelectItem>
                        <SelectItem value="project">Projects</SelectItem>
                        <SelectItem value="realestate">Real Estate</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>
                )}
                {!subject && createContext === 'hr' && (
                  <FormField label="Employee" htmlFor="ct-employee" className="sm:col-span-2">
                    <SearchableSelect
                      id="ct-employee" value={picked.hr_employee_id ?? ''} placeholder="Select employee" searchPlaceholder="Search employees…"
                      options={employees.map((e) => ({ value: e.id, label: e.contact?.name || 'Unnamed' }))}
                      onChange={(id) => {
                        const e = employees.find((x) => x.id === id);
                        setPicked({ hr_employee_id: id });
                        if (e?.contact?.name && !counterparty.trim()) setCounterparty(e.contact.name);
                        if (e?.contact?.email && !counterpartyEmail.trim()) setCounterpartyEmail(e.contact.email);
                      }}
                    />
                  </FormField>
                )}
                {!subject && createContext === 'project' && (
                  <div className="sm:col-span-2">
                    <ProjectLinkField workspaceId={workspaceId} projectId={picked.project_id ?? null} onChange={(id) => setPicked(id ? { project_id: id } : {})} />
                  </div>
                )}
                {!subject && createContext === 'realestate' && (
                  <div className="sm:col-span-2">
                    <PropertyLinkField workspaceId={workspaceId} propertyId={picked.property_id ?? null} onChange={(id) => setPicked(id ? { property_id: id } : {})} />
                  </div>
                )}
                {!subject && createContext === 'finance' && (
                  <FormField label="Company" optional htmlFor="ct-company" className="sm:col-span-2">
                    <CompanySearchDropdown
                      id="ct-company" selectedCompanyId={picked.customer_company_id ?? picked.supplier_company_id ?? null}
                      onSelect={(id) => setPicked(type === 'supplier' ? { supplier_company_id: id } : { customer_company_id: id })}
                    />
                  </FormField>
                )}
                <FormField label="Title" htmlFor="ct-title" className="sm:col-span-2">
                  <Input id="ct-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Framework supply agreement" />
                </FormField>
                <FormField label="Type" htmlFor="ct-type">
                  <Select
                    value={type}
                    onValueChange={(v) => {
                      setType(v);
                      const company = picked.customer_company_id ?? picked.supplier_company_id;
                      if (company) setPicked(v === 'supplier' ? { supplier_company_id: company } : { customer_company_id: company });
                    }}
                  >
                    <SelectTrigger id="ct-type"><SelectValue /></SelectTrigger>
                    <SelectContent>{TYPE_OPTIONS[createContext].map((t) => <SelectItem key={t} value={t} className="capitalize">{t.replace(/_/g, ' ')}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
              </FormGrid>
            </FormSection>
            <FormSection title="Counterparty">
              <FormGrid>
                <FormField label="Counterparty" optional={!(createContext === 'finance' && !(subject ?? picked).customer_company_id && !(subject ?? picked).supplier_company_id)} htmlFor="ct-counterparty">
                  <Input id="ct-counterparty" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} placeholder="Signer / Company name" />
                </FormField>
                <FormField label="Counterparty Email" htmlFor="ct-email">
                  <Input id="ct-email" type="email" value={counterpartyEmail} onChange={(e) => setCounterpartyEmail(e.target.value)} placeholder="signer@example.com" />
                </FormField>
              </FormGrid>
            </FormSection>
            <FormSection title="Value and Term">
              <FormGrid cols={4}>
                <FormField label="Value" htmlFor="ct-value">
                  <Input id="ct-value" type="number" min={0} value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.00" />
                </FormField>
                <FormField label="Currency" htmlFor="ct-currency">
                  <Input id="ct-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="EUR" />
                </FormField>
                <FormField label="Effective" htmlFor="ct-effective">
                  <Input id="ct-effective" type="date" value={effective} onChange={(e) => setEffective(e.target.value)} />
                </FormField>
                <FormField label="Expires" htmlFor="ct-expires">
                  <Input id="ct-expires" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
                </FormField>
              </FormGrid>
            </FormSection>
            <FormSection title="Terms">
              <FormField label="Terms" htmlFor="ct-terms">
                <Textarea id="ct-terms" rows={6} value={bodyText} onChange={(e) => setBodyText(e.target.value)} placeholder="The agreement text the signer will read and sign…" />
              </FormField>
            </FormSection>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setOpen(false); resetForm(); }} disabled={busy}><X />Cancel</Button>
            <Button onClick={create} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Fills the form above — the counterparty and dates stay this contract's own. */}
      <TemplatePickerDialog
        entityType="contract"
        open={templatePickerOpen}
        onOpenChange={setTemplatePickerOpen}
        onSelect={(tpl) => applyTemplatePayload(tpl.payload, createContext)}
      />

      {saveTemplateFor && (
        <SaveAsTemplateDialog
          entityType="contract"
          sourceId={saveTemplateFor.id}
          open
          onOpenChange={(v) => { if (!v) setSaveTemplateFor(null); }}
          defaultTitle={saveTemplateFor.title}
        />
      )}
    </div>
  );
};

export default ContractsSection;
