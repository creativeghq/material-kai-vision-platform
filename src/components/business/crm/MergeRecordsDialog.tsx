import React, { useEffect, useState } from 'react';
import { Loader2, Merge, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { Alert, AlertDescription } from '@/components/core/ui/alert';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Label } from '@/components/core/ui/label';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { crmMergeService, mergeFieldLabel, type DuplicatePair, type DuplicateParty, summarizeMoves, type MergeRecordType, type MergeResult } from '@/services/crmMergeService';

import { CompanySearchDropdown } from './CompanySearchDropdown';
import { ContactSearchDropdown } from './ContactSearchDropdown';

interface PartySummary { id: string; name: string; email: string | null; phone: string | null; vat_number: string | null; city: string | null }

async function loadSummary(recordType: MergeRecordType, id: string): Promise<PartySummary | null> {
  const table = recordType === 'contact' ? 'crm_contacts' : 'crm_companies';
  const { data } = await supabase.from(table).select('id, name, email, phone, vat_number, city').eq('id', id).maybeSingle();
  return (data as PartySummary | null) ?? null;
}

const PartyCard: React.FC<{ party: PartySummary; kept: boolean; onPick: () => void }> = ({ party, kept, onPick }) => (
  <button type="button" onClick={onPick} aria-pressed={kept}
    className={`w-full rounded-sm border p-3 text-left transition-colors ${kept ? 'border-primary bg-primary/[0.06]' : 'border-hairline hover:border-primary/50'}`}>
    <div className="flex items-center justify-between gap-2">
      <span className="truncate font-medium text-sm">{party.name || 'Unnamed'}</span>
      <span className={`shrink-0 text-[11px] ${kept ? 'text-primary' : 'text-muted-foreground'}`}>{kept ? 'Keep' : 'Merge away'}</span>
    </div>
    <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
      <div className="truncate">{party.email || '—'}</div>
      <div className="truncate">{[party.phone, party.vat_number && `VAT ${party.vat_number}`, party.city].filter(Boolean).join(' · ') || '—'}</div>
    </div>
  </button>
);

/** Merges a duplicate into one record: every link moves to the kept record, nothing is retyped. */
export const MergeRecordsDialog: React.FC<{
  recordType: MergeRecordType;
  current: { id: string; name: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialOtherId?: string;
  /** Without it, the dialog opens the kept record. */
  onMerged?: (survivorId: string) => void;
}> = ({ recordType, current, open, onOpenChange, initialOtherId, onMerged }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [otherId, setOtherId] = useState<string | null>(initialOtherId ?? null);
  const [parties, setParties] = useState<{ current: PartySummary | null; other: PartySummary | null }>({ current: null, other: null });
  const [keepCurrent, setKeepCurrent] = useState(true);
  const [preview, setPreview] = useState<MergeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [merging, setMerging] = useState(false);
  const [suggested, setSuggested] = useState<Array<{ party: DuplicateParty; reasons: string[] }>>([]);
  const { activeWorkspaceId } = useWorkspace();
  const noun = recordType === 'contact' ? 'contact' : 'company';

  useEffect(() => {
    if (!open) return;
    setOtherId(initialOtherId ?? null);
    setPreview(null);
    setKeepCurrent(true);
    void loadSummary(recordType, current.id).then((p) => setParties((s) => ({ ...s, current: p })));
    setSuggested([]);
    if (!activeWorkspaceId) return;
    crmMergeService.candidates(activeWorkspaceId, recordType, current.id, 6)
      .then((pairs) => setSuggested(pairs.map((p) => ({ party: p.a.id === current.id ? p.b : p.a, reasons: p.reasons }))))
      .catch(() => setSuggested([]));
  }, [open, recordType, current.id, initialOtherId, activeWorkspaceId]);

  useEffect(() => {
    if (!otherId) { setParties((s) => ({ ...s, other: null })); return; }
    void loadSummary(recordType, otherId).then((p) => setParties((s) => ({ ...s, other: p })));
  }, [recordType, otherId]);

  const survivorId = keepCurrent ? current.id : otherId;
  const mergedId = keepCurrent ? otherId : current.id;

  useEffect(() => {
    if (!open || !survivorId || !mergedId) { setPreview(null); return; }
    let cancelled = false;
    setLoading(true);
    crmMergeService.preview(recordType, survivorId, mergedId)
      .then((r) => { if (!cancelled) setPreview(r); })
      .catch((e: Error) => { if (!cancelled) setPreview({ blocked: e.message }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, recordType, survivorId, mergedId]);

  const runMerge = async () => {
    if (!survivorId || !mergedId || merging) return;
    setMerging(true);
    try {
      const r = await crmMergeService.merge(recordType, survivorId, mergedId);
      toast({ title: 'Records merged', description: `"${r.merged_name || 'The duplicate'}" is now part of this ${noun}.` });
      onOpenChange(false);
      if (onMerged) onMerged(survivorId);
      else navigate(`/crm/${recordType === 'contact' ? 'contacts' : 'companies'}/${survivorId}`, { replace: true });
    } catch (e) {
      toast({ title: 'Merge failed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setMerging(false);
    }
  };

  const moves = summarizeMoves(preview?.moved);
  const dropped = summarizeMoves(preview?.dropped);
  const survivorName = (keepCurrent ? parties.current?.name : parties.other?.name) || 'the kept record';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Merge {noun === 'contact' ? 'Contacts' : 'Companies'}</DialogTitle>
          <DialogDescription>
            Combine a duplicate into one record. Everything linked to the duplicate moves to the record you keep, and the duplicate is removed.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Duplicate of {current.name || `this ${noun}`}</Label>
            {recordType === 'contact' ? (
              <ContactSearchDropdown onSelect={(id) => setOtherId(id)} selectedContactId={otherId} excludeContactIds={[current.id]}
                placeholder="Search for the duplicate contact…" />
            ) : (
              <CompanySearchDropdown onSelect={(id) => setOtherId(id)} selectedCompanyId={otherId} excludeCompanyIds={[current.id]}
                placeholder="Search for the duplicate company…" />
            )}
          </div>

          {!otherId && suggested.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-sm font-semibold leading-none text-foreground">Possible Duplicates</span>
              <div className="divide-y divide-hairline rounded-sm border border-hairline">
                {suggested.map(({ party, reasons }) => (
                  <button key={party.id} type="button" onClick={() => setOtherId(party.id)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-sunken">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{party.name || 'Unnamed'}</span>
                      <span className="block truncate text-xs text-muted-foreground">{[party.email, party.phone, party.city].filter(Boolean).join(' · ') || '—'}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{reasons.join(', ')}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {parties.current && parties.other && (
            <div className="space-y-1.5">
              <span className="text-sm font-semibold leading-none text-foreground">Which Record to Keep</span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <PartyCard party={parties.current} kept={keepCurrent} onPick={() => setKeepCurrent(true)} />
                <PartyCard party={parties.other} kept={!keepCurrent} onPick={() => setKeepCurrent(false)} />
              </div>
              <p className="text-xs text-muted-foreground">The kept record&apos;s values win. Its empty fields are filled from the duplicate.</p>
            </div>
          )}

          {loading && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking what would move…</div>}

          {!loading && preview?.blocked && (
            <Alert variant="destructive"><AlertDescription>{preview.blocked}</AlertDescription></Alert>
          )}

          {!loading && preview && !preview.blocked && (
            <div className="space-y-3 rounded-sm border border-hairline bg-surface-sunken p-3 text-sm">
              <div>
                <div className="text-xs font-semibold">Moves to {survivorName}</div>
                {moves.length ? (
                  <ul className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
                    {moves.map((m) => (
                      <li key={m.label} className="flex justify-between gap-2"><span className="truncate">{m.label}</span><span className="tabular-nums">{m.rows}</span></li>
                    ))}
                  </ul>
                ) : <div className="mt-1 text-xs text-muted-foreground">Nothing is linked to the duplicate.</div>}
              </div>
              {dropped.length > 0 && (
                <div>
                  <div className="text-xs font-semibold">Already on the kept record (duplicate links removed)</div>
                  <div className="mt-1 text-xs text-muted-foreground">{dropped.map((d) => `${d.label} (${d.rows})`).join(', ')}</div>
                </div>
              )}
              {(preview.filled?.length ?? 0) > 0 && (
                <div>
                  <div className="text-xs font-semibold">Filled from the duplicate</div>
                  <div className="mt-1 text-xs text-muted-foreground">{preview.filled!.map(mergeFieldLabel).join(', ')}</div>
                </div>
              )}
              {(preview.phones_added?.length ?? 0) > 0 && (
                <div>
                  <div className="text-xs font-semibold">Kept as extra phones</div>
                  <div className="mt-1 text-xs text-muted-foreground">{preview.phones_added!.join(', ')}</div>
                </div>
              )}
              {(preview.not_kept?.length ?? 0) > 0 && (
                <div>
                  <div className="text-xs font-semibold">Different on the duplicate, saved as a note</div>
                  <div className="mt-1 text-xs text-muted-foreground">{preview.not_kept!.join('; ')}</div>
                </div>
              )}
              {(preview.not_carried?.length ?? 0) > 0 && (
                <div className="text-xs text-[hsl(var(--accent-text))]">
                  Commercial terms ({preview.not_carried!.map(mergeFieldLabel).join(', ')}) need an owner or admin and are not carried over.
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={merging}><X />Cancel</Button>
          <Button variant="destructive" onClick={runMerge} disabled={!preview || !!preview.blocked || loading || merging}>
            {merging ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Merge className="mr-2 h-4 w-4" />}
            Merge into {survivorName}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** The list's bulk bar: exactly two selected rows can be merged. */
export const MergeSelectedButton: React.FC<{
  recordType: MergeRecordType;
  rows: Array<{ id: string; name?: string | null }>;
  onMerged: () => void;
}> = ({ recordType, rows, onMerged }) => {
  const [open, setOpen] = useState(false);
  if (rows.length !== 2) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Merge className="mr-1.5 h-3.5 w-3.5" /> Merge
      </Button>
      <MergeRecordsDialog recordType={recordType} current={{ id: rows[0].id, name: rows[0].name ?? '' }} initialOtherId={rows[1].id}
        open={open} onOpenChange={setOpen} onMerged={() => onMerged()} />
    </>
  );
};

/** Every likely twin in the workspace, each one a click away from the merge preview. */
export const FindDuplicatesButton: React.FC<{ recordType: MergeRecordType; onMerged: () => void }> = ({ recordType, onMerged }) => {
  const { activeWorkspaceId } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [pairs, setPairs] = useState<DuplicatePair[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<DuplicatePair | null>(null);
  const noun = recordType === 'contact' ? 'contacts' : 'companies';

  const load = () => {
    if (!activeWorkspaceId) return;
    setPairs(null); setError(null);
    crmMergeService.candidates(activeWorkspaceId, recordType, undefined, 100)
      .then(setPairs).catch((e: Error) => { setError(e.message); setPairs([]); });
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setOpen(true); load(); }}>
        <Merge className="h-4 w-4 mr-2" /> Find Duplicates
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Possible Duplicate {recordType === 'contact' ? 'Contacts' : 'Companies'}</DialogTitle>
            <DialogDescription>
              {`${noun.charAt(0).toUpperCase()}${noun.slice(1)} sharing a name or VAT number, or an email or phone where the names also match. Records with two different VAT numbers are never listed.`}
            </DialogDescription>
          </DialogHeader>
          {pairs === null ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Looking for duplicates…</div>
          ) : error ? (
            <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
          ) : pairs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground"><NoneYet>No likely duplicates among your {noun}.</NoneYet></p>
          ) : (
            <div className="max-h-[60vh] divide-y divide-hairline overflow-y-auto rounded-sm border border-hairline">
              {pairs.map((p) => (
                <div key={`${p.a.id}:${p.b.id}`} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <div className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-2">
                    {[p.a, p.b].map((party) => (
                      <div key={party.id} className="min-w-0">
                        <div className="truncate font-medium">{party.name || 'Unnamed'}</div>
                        <div className="truncate text-xs text-muted-foreground">{[party.email, party.phone, party.vat_number && `VAT ${party.vat_number}`].filter(Boolean).join(' · ') || '—'}</div>
                      </div>
                    ))}
                  </div>
                  <span className="hidden shrink-0 text-[11px] text-muted-foreground md:block">{p.reasons.join(', ')}</span>
                  <Button size="sm" variant="outline" onClick={() => setReviewing(p)}>Review</Button>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
      {reviewing && (
        <MergeRecordsDialog recordType={recordType} current={{ id: reviewing.a.id, name: reviewing.a.name }} initialOtherId={reviewing.b.id}
          open onOpenChange={(o) => { if (!o) setReviewing(null); }}
          onMerged={() => { setReviewing(null); load(); onMerged(); }} />
      )}
    </>
  );
};

export default MergeRecordsDialog;
