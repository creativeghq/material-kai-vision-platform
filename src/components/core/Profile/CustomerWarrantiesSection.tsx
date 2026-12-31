import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, Download, Loader2, MessageSquareWarning, ShieldCheck, Wrench, X, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { TablePagination, TABLE_PAGE_SIZE } from '@/components/core/ui/table-pagination';
import { Textarea } from '@/components/core/ui/textarea';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import {
  customerDocumentsService, type CustomerCoverStatus, type CustomerProblemReport, type CustomerUnit,
} from '@/services/customerDocumentsService';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

const MAX_PHOTOS = 6;
const MIN_TEXT = 10;
const MAX_TEXT = 2000;

const COVER_STATUS: Record<CustomerCoverStatus | 'none', { label: string; variant: 'success' | 'warning' | 'neutral' | 'info' }> = {
  active: { label: 'Covered', variant: 'success' },
  expiring: { label: 'Ends Soon', variant: 'warning' },
  expired: { label: 'Ended', variant: 'neutral' },
  provisional: { label: 'Starts on Delivery', variant: 'info' },
  upcoming: { label: 'Not Started Yet', variant: 'info' },
  none: { label: 'No Warranty Recorded', variant: 'neutral' },
};
const COVER_KIND: Record<string, string> = {
  manufacturer: 'Manufacturer Warranty', extended: 'Extended Warranty', installer: 'Installer Warranty', insurance: 'Insurance',
};
const REPORT_STATUS: Record<CustomerProblemReport['status'], { label: string; variant: 'success' | 'warning' | 'neutral' | 'info' }> = {
  reported: { label: 'Received', variant: 'info' },
  assigned: { label: 'Being Looked At', variant: 'warning' },
  scheduled: { label: 'Visit Planned', variant: 'warning' },
  resolved: { label: 'Solved', variant: 'success' },
  rejected: { label: 'Closed Without Repair', variant: 'neutral' },
};

const messageOf = (err: unknown) => (getErrorMessage(err));

interface Props {
  workspaceId: string | null;
  /** Null when only one supplier is on screen, so its name is not repeated on every row. */
  supplierName: (workspaceId: string) => string | null;
}

export const CustomerWarrantiesSection: React.FC<Props> = ({ workspaceId, supplierName }) => {
  const { toast } = useToast();
  const [units, setUnits] = useState<CustomerUnit[]>([]);
  const [reports, setReports] = useState<CustomerProblemReport[]>([]);
  const [totals, setTotals] = useState({ units: 0, reports: 0 });
  const [unitPage, setUnitPage] = useState(1);
  const [reportPage, setReportPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [reporting, setReporting] = useState<CustomerUnit | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const run = ++latest.current;
    try {
      const data = await customerDocumentsService.listMyWarranties({
        limit: TABLE_PAGE_SIZE,
        unitsOffset: (unitPage - 1) * TABLE_PAGE_SIZE,
        reportsOffset: (reportPage - 1) * TABLE_PAGE_SIZE,
        workspaceId,
      });
      if (run !== latest.current) return;
      setUnits(data.units); setReports(data.reports); setTotals(data.totals); setError(null);
    } catch (err) {
      if (run === latest.current) setError(messageOf(err));
    } finally {
      if (run === latest.current) setLoading(false);
    }
  }, [unitPage, reportPage, workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const openCertificate = async (warrantyId: string) => {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setOpening(warrantyId);
    try {
      const url = await customerDocumentsService.warrantyCertificateUrl(warrantyId);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (err) {
      tab?.close();
      toast({ title: 'Could not open the certificate', description: messageOf(err), variant: 'destructive' });
    } finally {
      setOpening(null);
    }
  };

  return (
    <div className="space-y-2">
      <h3 className="text-base font-semibold">Warranties</h3>

      {loading ? (
        <Card className="dashboard-card p-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></Card>
      ) : error ? (
        <Card className="dashboard-card p-6 text-center space-y-2">
          <AlertTriangle className="h-6 w-6 text-destructive mx-auto" />
          <p className="text-sm font-medium">Your warranties could not be loaded</p>
          <p className="text-xs text-muted-foreground">{error} This does not mean you have none.</p>
          <Button size="sm" variant="outline" onClick={() => { setLoading(true); void load(); }}><RefreshCw />Retry</Button>
        </Card>
      ) : totals.units === 0 ? (
        <Card className="dashboard-card p-6 text-center space-y-1">
          <ShieldCheck className="h-6 w-6 text-muted-foreground/40 mx-auto" />
          <p className="text-sm text-muted-foreground"><NoneYet>No units registered yet.</NoneYet></p>
          <p className="text-xs text-muted-foreground">Equipment you buy with a warranty appears here once the business registers it.</p>
        </Card>
      ) : (
        <>
          <div className="space-y-2">
            {units.map((u) => (
              <Card key={u.id} className="dashboard-card p-3 space-y-3">
                <div className="flex flex-wrap items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-4 w-4 text-primary shrink-0" />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="text-sm font-medium break-words">{u.name}{u.quantity > 1 ? ` × ${u.quantity}` : ''}</div>
                    <div className="text-xs text-muted-foreground break-words">
                      {[
                        [u.brand, u.model].filter(Boolean).join(' '),
                        u.serial_number && `S/N ${u.serial_number}`,
                        u.delivered_on ? `delivered ${formatDate(u.delivered_on)}` : u.installed_on && `installed ${formatDate(u.installed_on)}`,
                        u.order_number && `order ${u.order_number}`,
                        supplierName(u.workspace_id),
                      ].filter(Boolean).join(' · ')}
                    </div>
                    {u.next_service_on && (
                      <div className="mt-1 flex items-center gap-1.5 text-xs">
                        <Wrench className="h-3.5 w-3.5 text-muted-foreground" />
                        Next service {formatDate(u.next_service_on)}{u.next_service_title ? `: ${u.next_service_title}` : ''}
                      </div>
                    )}
                  </div>
                  <Badge variant={COVER_STATUS[u.status].variant}>{COVER_STATUS[u.status].label}</Badge>
                  <Button size="sm" variant="outline" className="h-8 w-full sm:w-auto" onClick={() => setReporting(u)}>
                    <MessageSquareWarning className="h-3.5 w-3.5" /> Report a problem
                  </Button>
                </div>
                {u.covers.length > 0 && (
                  <ul className="divide-y divide-hairline border-t border-hairline">
                    {u.covers.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-xs">
                        <span className="font-medium">{COVER_KIND[c.kind] ?? 'Warranty'}{c.provider ? ` · ${c.provider}` : ''}</span>
                        <span className="tabular-nums text-muted-foreground">{formatDate(c.starts_on)} to {formatDate(c.ends_on)}</span>
                        {u.covers.length > 1 && <Badge variant={COVER_STATUS[c.status].variant}>{COVER_STATUS[c.status].label}</Badge>}
                        {c.has_certificate && (
                          <Button size="sm" variant="ghost" className="ml-auto h-7 gap-1" disabled={opening !== null} onClick={() => void openCertificate(c.id)}>
                            {opening === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Certificate
                          </Button>
                        )}
                        {c.coverage_notes && <p className="w-full whitespace-pre-line text-muted-foreground">{c.coverage_notes}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ))}
          </div>
          <TablePagination page={unitPage} total={totals.units} onPageChange={setUnitPage} label="units" />
        </>
      )}

      {!loading && !error && totals.reports > 0 && (
        <div className="space-y-2 pt-2">
          <h4 className="text-sm font-semibold">Problems You Reported</h4>
          {reports.map((r) => (
            <Card key={r.id} className="dashboard-card p-3 flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1 basis-48">
                <div className="text-sm font-medium break-words">{r.unit_name ?? 'Unit no longer listed'}</div>
                <p className="line-clamp-3 text-xs text-muted-foreground break-words">{r.description}</p>
                <div className="text-xs text-muted-foreground">
                  {formatDate(r.reported_on)}{r.photo_count > 0 ? ` · ${r.photo_count} photo${r.photo_count === 1 ? '' : 's'}` : ''}
                  {supplierName(r.workspace_id) ? ` · ${supplierName(r.workspace_id)}` : ''}
                </div>
              </div>
              <Badge variant={REPORT_STATUS[r.status].variant}>{REPORT_STATUS[r.status].label}</Badge>
            </Card>
          ))}
          <TablePagination page={reportPage} total={totals.reports} onPageChange={setReportPage} label="reports" />
        </div>
      )}

      {reporting && (
        <ReportProblemDialog
          key={reporting.id}
          unit={reporting}
          onClose={(sent) => { setReporting(null); if (sent) { setReportPage(1); void load(); } }}
        />
      )}
    </div>
  );
};

const ReportProblemDialog: React.FC<{ unit: CustomerUnit; onClose: (sent: boolean) => void }> = ({ unit, onClose }) => {
  const { toast } = useToast();
  const [token] = useState(() => crypto.randomUUID());
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<Array<{ token: string; file: File }>>([]);
  const [claimId, setClaimId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const tooShort = text.trim().length < MIN_TEXT;

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true); setProblem(null);
    let id = claimId;
    let left = photos;
    try {
      if (!id) {
        id = await customerDocumentsService.reportProblem({ assetId: unit.id, description: text.trim(), clientToken: token });
        setClaimId(id);
      }
      for (const p of photos) {
        await customerDocumentsService.addReportPhoto({ claimId: id, photoToken: p.token, file: p.file });
        left = left.filter((x) => x.token !== p.token);
        setPhotos(left);
      }
      toast({ title: 'Report sent', description: 'The business has your report. Its status shows under Problems You Reported.' });
      onClose(true);
    } catch (err) {
      setProblem(id
        ? `Your report was sent, but ${left.length === 1 ? 'one photo was' : `${left.length} photos were`} not added: ${messageOf(err)}`
        : messageOf(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const addFiles = (files: File[]) => {
    const room = MAX_PHOTOS - photos.length;
    if (files.length > room) toast({ title: `Up to ${MAX_PHOTOS} photos`, description: 'The extra photos were left out.' });
    setPhotos([...photos, ...files.slice(0, room).map((file) => ({ token: crypto.randomUUID(), file }))]);
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(claimId !== null); }}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Report a Problem</DialogTitle>
          <DialogDescription>{unit.name}{unit.serial_number ? ` · S/N ${unit.serial_number}` : ''}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormField label="What Is Wrong" htmlFor="rp-text" hint={`At least ${MIN_TEXT} characters. Say what happens and since when.`}>
            <Textarea id="rp-text" rows={5} maxLength={MAX_TEXT} value={text} disabled={busy || claimId !== null}
              onChange={(e) => setText(e.target.value)} />
          </FormField>
          <FormField label="Photos" optional>
            <div className="flex flex-wrap items-center gap-2">
              {photos.map((p) => (
                <span key={p.token} className="flex max-w-full items-center gap-1 rounded-sm border border-hairline px-2 py-1 text-xs">
                  <span className="max-w-40 truncate">{p.file.name}</span>
                  <button type="button" disabled={busy} aria-label={`Remove ${p.file.name}`} onClick={() => setPhotos(photos.filter((x) => x.token !== p.token))}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
              <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" aria-label="Photos of the problem"
                onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
              {photos.length < MAX_PHOTOS && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
                  <Camera className="h-3.5 w-3.5" /> Add photos
                </Button>
              )}
            </div>
          </FormField>
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onClose(claimId !== null)}>{claimId ? 'Close' : 'Cancel'}</Button>
          <Button disabled={busy || tooShort || (claimId !== null && photos.length === 0)} onClick={() => void send()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}{claimId ? 'Send the photos again' : 'Send report'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
