import { formatDate } from '@/utils/datetime';
import { useCallback, useEffect, useState } from 'react';
import { FileText, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { todayLocalISO } from '@/utils/datetime';
import {
  type CertificateDraft, draftFromCandidate, emptyDraft, presentValidity,
} from './certificateValidity';
import { ProductCertificateDialog } from './ProductCertificateDialog';

interface CertificateRow {
  id: string;
  standard: string;
  certificate_number: string | null;
  issuer: string | null;
  scope: string | null;
  result: string | null;
  valid_from: string | null;
  valid_until: string | null;
  validity: string | null;
  kb_doc_id: string | null;
  notes: string | null;
}

interface Candidate {
  entity_id: string;
  standard: string;
  certificate_number: string | null;
  issuer: string | null;
  scope: string | null;
  valid_from: string | null;
  valid_until: string | null;
}

type Load =
  | { kind: 'loading' }
  | { kind: 'loaded'; rows: CertificateRow[] }
  | { kind: 'failed'; reason: string };

interface Props {
  productId: string;
  canEdit?: boolean;
  suggestedStandards?: string[];
  /** The attached document backing a certificate: its recorded kb_doc_id, else one that names the standard. */
  findSourceDoc?: (standard: string, kbDocId: string | null) => { id: string; title: string } | null;
  onOpenDoc?: (docId: string) => void;
}

export function ProductCertificates({
  productId, canEdit = false, suggestedStandards = [], findSourceDoc, onOpenDoc,
}: Props) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [draft, setDraft] = useState<CertificateDraft | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  // Remount per open: the dialog seeds its form once, so a reused key shows the last row.
  const [openSeq, setOpenSeq] = useState(0);
  const openDraft = (d: CertificateDraft) => { setDraft(d); setOpenSeq((n) => n + 1); };
  const { toast } = useToast();

  const reload = useCallback(async () => {
    // The operator's calendar day: the DB session is UTC, so current_date is off by one.
    const { data, error } = await supabase
      .rpc('get_product_certificates', { p_product_id: productId, p_today: todayLocalISO() });
    if (error) { setLoad({ kind: 'failed', reason: error.message }); return; }
    setLoad({ kind: 'loaded', rows: (data ?? []) as CertificateRow[] });

    if (!canEdit) { setCandidates([]); return; }
    const { data: cand } = await supabase
      .rpc('get_product_certificate_candidates', { p_product_id: productId });
    setCandidates((cand ?? []) as Candidate[]);
  }, [productId, canEdit]);

  useEffect(() => { void reload(); }, [reload]);

  const remove = async (row: CertificateRow) => {
    if (!confirm('Remove this certificate?')) return;
    const { error } = await supabase.from('product_certificates').delete().eq('id', row.id);
    if (error) {
      toast({ title: 'Certificate not removed', description: error.message, variant: 'destructive' });
      return;
    }
    void reload();
  };

  if (load.kind === 'loading') {
    return <p className="text-sm text-muted-foreground">Loading certificates…</p>;
  }
  if (load.kind === 'failed') {
    return (
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold text-destructive">Certificates could not be loaded</span>
        {' '}— this is not a statement that the product has none. {load.reason}
      </p>
    );
  }
  if (load.rows.length === 0 && !canEdit) return null;

  const recorded = new Set(load.rows.map((r) => r.standard.toLowerCase()));
  const fromDocuments = new Set(candidates.map((c) => c.standard.toLowerCase()));
  const unrecorded = suggestedStandards.filter(
    (s) => s && !recorded.has(s.toLowerCase()) && !fromDocuments.has(s.toLowerCase()),
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <ShieldCheck className="h-4 w-4" />
          Certificates
        </h3>
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => openDraft(emptyDraft())}>
            <Plus className="h-4 w-4" />
            <span className="ml-2">Add Certificate</span>
          </Button>
        )}
      </div>

      {load.rows.length === 0 ? (
        <HubEmptyState
          icon={ShieldCheck}
          title="No certificates recorded"
          description="Record the standard, number, issuer and expiry so this product can be filtered on them and warn before they lapse."
          action={canEdit
            ? (
              <Button variant="outline" size="sm" onClick={() => openDraft(emptyDraft())}>
                <Plus className="h-4 w-4" />
                <span className="ml-2">Add Certificate</span>
              </Button>
            )
            : undefined}
        />
      ) : (
        <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="bg-surface-sunken">
              <tr className="text-left text-xs font-semibold text-muted-foreground">
                <th className="px-3 py-2">Standard</th>
                <th className="hidden sm:table-cell px-3 py-2">Result</th>
                <th className="hidden md:table-cell px-3 py-2">Number</th>
                <th className="hidden md:table-cell px-3 py-2">Issuer</th>
                <th className="px-3 py-2">Valid Until</th>
                <th className="px-3 py-2">Status</th>
                {canEdit && <th className="px-3 py-2"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {load.rows.map((row) => {
                const v = presentValidity(row.validity);
                return (
                  <tr key={row.id} className="border-t border-hairline align-top">
                    <td className="px-3 py-2 font-medium break-words">
                      {row.standard}
                      {row.scope && (
                        <span className="block text-xs text-muted-foreground">{row.scope}</span>
                      )}
                      {(() => {
                        const doc = findSourceDoc?.(row.standard, row.kb_doc_id);
                        if (!doc) return null;
                        return (
                          <button
                            type="button"
                            className="mt-0.5 flex items-center gap-1 text-xs font-normal text-primary hover:underline"
                            onClick={() => onOpenDoc?.(doc.id)}
                          >
                            <FileText className="h-3 w-3" />
                            {doc.title}
                          </button>
                        );
                      })()}
                    </td>
                    <td className="hidden sm:table-cell px-3 py-2">{row.result ?? '—'}</td>
                    <td className="hidden md:table-cell px-3 py-2">{row.certificate_number ?? '—'}</td>
                    <td className="hidden md:table-cell px-3 py-2">{row.issuer ?? '—'}</td>
                    <td className="px-3 py-2 tabular-nums whitespace-nowrap">{formatDate(row.valid_until)}</td>
                    <td className="px-3 py-2">
                      <Badge variant={v.tone === 'success' ? 'success'
                        : v.tone === 'warning' ? 'warning'
                        : v.tone === 'error' ? 'error' : 'neutral'}>
                        {v.label}
                      </Badge>
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost" size="sm" aria-label={`Edit ${row.standard}`}
                            onClick={() => openDraft({
                              id: row.id,
                              standard: row.standard,
                              certificate_number: row.certificate_number ?? '',
                              issuer: row.issuer ?? '',
                              scope: row.scope ?? '',
                              result: row.result ?? '',
                              valid_from: row.valid_from ?? '',
                              valid_until: row.valid_until ?? '',
                              notes: row.notes ?? '',
                            })}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost" size="sm" aria-label={`Remove ${row.standard}`}
                            onClick={() => void remove(row)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && candidates.length > 0 && (
        <div className="space-y-2 border-t border-hairline pt-3">
          <p className="text-xs text-muted-foreground">
            Read out of this product&apos;s documents by the extractor. Check each against the
            certificate before recording it — a date it could not parse is left blank rather
            than guessed.
          </p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((c) => (
              <Button
                key={c.entity_id} variant="outline" size="sm"
                onClick={() => openDraft(draftFromCandidate(c))}
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="ml-1.5">
                  {c.standard}
                  {c.certificate_number ? ` · ${c.certificate_number}` : ''}
                </span>
              </Button>
            ))}
          </div>
        </div>
      )}

      {canEdit && unrecorded.length > 0 && (
        <div className="space-y-2 border-t border-hairline pt-3">
          <p className="text-xs text-muted-foreground">
            Extracted from this product&apos;s text, not yet recorded as certificates —
            each still needs its number, issuer and expiry:
          </p>
          <div className="flex flex-wrap gap-2">
            {unrecorded.map((s) => (
              <Button key={s} variant="outline" size="sm" onClick={() => openDraft(emptyDraft(s))}>
                <Plus className="h-3.5 w-3.5" />
                <span className="ml-1.5">{s}</span>
              </Button>
            ))}
          </div>
        </div>
      )}

      {draft && (
        <ProductCertificateDialog
          key={openSeq}
          productId={productId}
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={() => { void reload(); }}
        />
      )}
    </div>
  );
}
