// Create a business from anywhere OUTSIDE the CRM pages — an expense payee, a bill issuer, a
// counterparty on a form — with the same identity lookup the CRM "Add company" flow uses.
import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Building2, X } from 'lucide-react';

import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { companiesAPI, type CreateCompanyError } from '@/services/crm.service';
import {
  CompanyIdentityLookup,
  companyIdentityPayload,
  emptyCompanyIdentity,
  type CompanyIdentityDraft,
} from '@/components/business/crm/CompanyIdentityLookup';
// Cross-alphabet dedupe key (#353 CRM-1).
import { CRM_NAME_COLUMN, foldedName } from '@/services/crmSearch';
// One normalised VAT key (#353 CRM-4).
import { normalizeVat, CRM_VAT_COLUMN, splitPartyQuery } from '@/components/business/crm/companyIdentity';

export interface QuickCreatedCompany { id: string; name: string }

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  /** Seeds the name field — e.g. whatever the operator had typed into the payee search. */
  initialName?: string;
  /** Seeds the VAT field. Pass it whenever the caller already HAS the number — a myDATA issuer,
   *  a scanned invoice — because VAT is the authoritative dedupe key and the registry lookup
   *  runs off it. Seeding the name alone makes the operator retype the one thing we knew. */
  initialVat?: string;
  /** What this business is to us. Both flags are ALWAYS sent: the crm-api POST treats a request
   *  that names neither as "it's a customer", so a supplier would silently become one too. */
  /** Which flags the created (or adopted) company gets. `manufacturer` is the maker/brand case:
   *  it is what makes the BRAND rung of the pricing ladder reachable, and it is deliberately a
   *  role on THIS dialog rather than a silent `resolve_brand_company` insert, so a maker still
   *  goes through the duplicate probe like every other CRM party. */
  role?: 'supplier' | 'customer' | 'both' | 'manufacturer';
  onCreated: (company: QuickCreatedCompany) => void;
  title?: string;
  description?: string;
}

export const QuickAddCompanyDialog: React.FC<Props> = ({
  open,
  onOpenChange,
  workspaceId,
  initialName,
  initialVat,
  role = 'supplier',
  onCreated,
  title = 'New business',
  description = 'Look the VAT / ΑΦΜ up to pull the official name, address and registry details — or just type a name.',
}) => {
  const { toast } = useToast();
  const emailFieldId = useId();
  const [draft, setDraft] = useState<CompanyIdentityDraft>(() => emptyCompanyIdentity());
  // Optional, and the one thing no registry reliably supplies. It matters at the point of
  // creation because the surfaces that create a business here go on to email it — an invoice to
  // a client, a PO to a supplier — and a party with no address on file blocks that silently.
  const [email, setEmail] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  // A business already in this workspace matching the VAT (or the exact name). Offered instead of
  // a create — the duplicate is what makes spend-per-supplier and AP aging wrong later.
  const [duplicate, setDuplicate] = useState<(QuickCreatedCompany & { allowOverride: boolean }) | null>(null);
  // The probe is debounced, so there is a window where the operator has finished typing and the
  // answer is not back yet. Create used to be live in that window and could beat it.
  const [probing, setProbing] = useState(false);

  // Seed on the OPEN TRANSITION only. `initialName` is a live search-box value in both callers,
  // so keying the reset on its identity meant any change to it mid-dialog — including the
  // caller clearing the box as it adopts the result — threw away a completed registry lookup.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      // A search box holding "800370260" is a VAT, not a company called "800370260".
      const typed = splitPartyQuery(initialName);
      const explicitVat = initialVat?.trim() ?? '';
      setDraft(emptyCompanyIdentity(explicitVat
        ? { name: initialName?.trim() ?? '', vatNumber: explicitVat }
        : {
          name: typed.name,
          vatNumber: typed.vatNumber,
          ...(typed.countryCode ? { countryCode: typed.countryCode } : {}),
        }));
      setEmail('');
      setDuplicate(null);
      setSaving(false);
    }
    wasOpen.current = open;
  }, [open, initialName, initialVat]);

  // Dedupe probe. VAT first (authoritative, and matched across every spelling a row might be
  // stored under), name second. Debounced because it runs as you type.
  useEffect(() => {
    if (!open) return;
    const vat = draft.vatNumber.trim();
    const name = draft.name.trim();
    if (!vat && name.length < 2) { setDuplicate(null); setProbing(false); return; }
    let cancelled = false;
    setProbing(true);
    const t = setTimeout(async () => {
      try {
        // ONE normalised key, not a list of guessed spellings (#353 CRM-4). `GR 800 370 260`,
        // `EL800370260` and `800370260` are the same taxpayer and now the same key.
        const vatKey = normalizeVat(vat);
        let q = supabase.from('crm_companies').select('id, name').eq('workspace_id', workspaceId).limit(1);
        q = vatKey ? q.eq(CRM_VAT_COLUMN, vatKey) : q.eq(CRM_NAME_COLUMN, foldedName(name));
        const { data, error } = await q.maybeSingle();
        if (cancelled) return;
        if (error) throw error;
        setDuplicate(data ? { id: (data as any).id, name: (data as any).name ?? name, allowOverride: !vatKey } : null);
      } catch {
        // Still non-blocking, but no longer the whole story: crm-api runs the same folded check
        // immediately before the insert and 409s, so a probe that fails (or that Create outruns)
        // can no longer produce a duplicate. This branch only loses the "Use it" shortcut.
        if (!cancelled) setDuplicate(null);
      } finally {
        if (!cancelled) setProbing(false);
      }
    }, 350);
    return () => { cancelled = true; clearTimeout(t); setProbing(false); };
  }, [open, draft.vatNumber, draft.name, workspaceId]);

  // Adopting the existing row still has to apply the role. A company only ever flagged as a
  // customer that now pays us bills IS a supplier — leave the flag off and it stays invisible to
  // every supplier-scoped picker and report.
  // Named `adopt`, not `use`: a plain async handler that starts with `use` reads as a hook to
  // both eslint (rules-of-hooks fails on it inside the onClick below) and to the next reader.
  const adoptExisting = async () => {
    if (!duplicate) return;
    const flags: Record<string, boolean> = {};
    if (role === 'supplier' || role === 'both') flags.is_supplier = true;
    if (role === 'customer' || role === 'both') flags.is_customer = true;
    if (role === 'manufacturer') { flags.is_manufacturer = true; flags.is_brand = true; }
    try {
      if (Object.keys(flags).length) await companiesAPI.updateCompany(duplicate.id, flags);
    } catch {
      // Non-blocking — the operator picked an existing business; the flag can be set on its record.
    }
    onCreated({ id: duplicate.id, name: duplicate.name });
    onOpenChange(false);
  };

  const handleCreate = async (allowDuplicate = false) => {
    const name = draft.name.trim();
    if (!name) {
      toast({ title: 'Company name required', description: 'Enter a name (or run a VAT lookup to fetch it).', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const payload = companyIdentityPayload(draft, {
        is_supplier: role === 'supplier' || role === 'both',
        is_customer: role === 'customer' || role === 'both',
      });
      if (role === 'manufacturer') { payload.is_manufacturer = true; payload.is_brand = true; }
      // A typed email beats one the web research guessed — same rule as the name.
      if (email.trim()) payload.email = email.trim();
      const { data } = await companiesAPI.createCompany({
        ...payload, workspace_id: workspaceId, ...(allowDuplicate ? { allow_duplicate: true } : {}),
      });
      if (!data?.id) throw new Error('The company was not returned by the server.');
      toast({
        title: `${data.name ?? name} added`,
        description: draft.verified ? 'Identity verified against the registry.' : undefined,
      });
      onCreated({ id: data.id as string, name: (data.name as string) ?? name });
      onOpenChange(false);
    } catch (err: any) {
      // The server ran the same folded-name check and found one the debounced probe missed —
      // either it lost the race or it errored. Surface the row it found so the operator gets the
      // "Use it" shortcut rather than a dead end. (#366 BU-3)
      const dup = err as CreateCompanyError;
      if (dup?.code === 'duplicate_company' && dup.existing) {
        setDuplicate({ id: dup.existing.id, name: dup.existing.name || name, allowOverride: dup.allowOverride === true });
        toast({ title: 'Already in CRM', description: `"${dup.existing.name || name}" exists in this workspace — use it instead of adding a second one.` });
      } else {
        toast({ title: 'Could not create the business', description: err?.message, variant: 'destructive' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) onOpenChange(v); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="h-4 w-4" /> {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <CompanyIdentityLookup
          value={draft}
          onChange={setDraft}
          onBusyChange={setLookupBusy}
          onSubmit={() => { if (!duplicate) void handleCreate(); }}
          disabled={saving}
          autoFocusName={!initialName && !initialVat}
          autoFocusVat={!initialVat && !!splitPartyQuery(initialName).vatNumber}
          namePlaceholder="e.g. Acme Tiles S.A."
        >
          {duplicate && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-hairline bg-[hsl(var(--accent-soft))] p-2 text-xs">
              <span>
                <span className="font-medium text-foreground">{duplicate.name}</span>
                <span className="text-muted-foreground">
                  {duplicate.allowOverride ? ' has the same name.' : ' has this VAT number and is already in CRM.'}
                </span>
              </span>
              <span className="flex shrink-0 gap-1">
                {duplicate.allowOverride && (
                  <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void handleCreate(true)}>
                    Create anyway
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" onClick={() => void adoptExisting()}>Use it</Button>
              </span>
            </div>
          )}
        </CompanyIdentityLookup>

        <div className="space-y-1.5">
          <Label htmlFor={emailFieldId} className="text-xs">Email (optional)</Label>
          <Input
            id={emailFieldId}
            type="email"
            value={email}
            disabled={saving}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={draft.fields.email ? String(draft.fields.email) : 'billing@example.com'}
          />
          {draft.fields.email && !email.trim() && (
            <p className="text-[11px] text-muted-foreground">
              Found by research — leave blank to keep it.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}><X />Cancel</Button>
          {/* `probing` latches Create shut while the dedupe probe is in flight. Without it Create
              could win the debounce race and file the duplicate the probe was about to find. */}
          <Button type="button" onClick={() => void handleCreate()} disabled={saving || lookupBusy || probing || !draft.name.trim()}>
            {(saving || probing) && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Create business
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default QuickAddCompanyDialog;
