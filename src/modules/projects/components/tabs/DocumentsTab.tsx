/** Drawings / documents register (WS6 #285). */
import React, { useId, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { projectSectionPath } from '../../projectSections';
import {
  Loader2, Plus, FileStack, Download, Trash2, Eye, EyeOff, Upload, History, FileText, ScanLine,
  PenLine, Pencil, X,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Badge } from '@/components/core/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import {
  projectDocumentsService,
  type ProjectDocumentWithRevisions, type ProjectDocumentRevision,
} from '../../services/projectDocumentsService';
import { HubEmptyState } from '@/components/core/hub';
import { DrawingMarkupDialog } from '../DrawingMarkupDialog';
import { humanizeLabel } from '@/utils/humanize';
import {
  DOCUMENT_KINDS, DISCIPLINES, DRAWING_PURPOSES, BUILDABLE_PURPOSES,
  type DocumentKind, type DrawingPurpose,
} from '../../drawingVocabulary';

export const DocumentsTab: React.FC<{ projectId: string; isOwner: boolean }> = ({ projectId, isOwner }) => {
  const { toast } = useToast();
  const [docs, setDocs] = useState<ProjectDocumentWithRevisions[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [uploadFor, setUploadFor] = useState<ProjectDocumentWithRevisions | null>(null);
  // #419: the register fields were fixed at upload with no way to correct a typo -- the
  // service method existed and nothing called it.
  const [editing, setEditing] = useState<ProjectDocumentWithRevisions | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try { setLoading(true); setDocs(await projectDocumentsService.list(projectId)); }
    catch (err: any) { toast({ title: 'Failed to load documents', description: err?.message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [projectId, toast]);
  useEffect(() => { void load(); }, [load]);

  /**
   * The revision open in the markup viewer, with the signed URL it was opened with.
   *
   * The URL is minted here and held in state rather than stored on the row: signed URLs expire,
   * and a persisted one is a link that works today and 404s in a week (storage convention 7).
   */
  const [markup, setMarkup] = useState<{
    rev: ProjectDocumentRevision; url: string; label: string;
  } | null>(null);

  const navigate = useNavigate();

  const openMarkup = async (doc: ProjectDocumentWithRevisions, rev: ProjectDocumentRevision) => {
    try {
      const url = await projectDocumentsService.downloadUrl(rev);
      setMarkup({ rev, url, label: doc.drawing_number || doc.title });
    } catch (err: any) {
      toast({ title: 'Could not open the drawing', description: err?.message, variant: 'destructive' });
    }
  };

  const open = async (rev: ProjectDocumentRevision) => {
    try {
      const url = await projectDocumentsService.downloadUrl(rev);
      window.open(url, '_blank', 'noopener');
    } catch (err: any) {
      toast({ title: 'Could not open', description: err?.message, variant: 'destructive' });
    }
  };

  const toggleVisible = async (doc: ProjectDocumentWithRevisions) => {
    const next = !doc.client_visible;
    setDocs((list) => list.map((d) => (d.id === doc.id ? { ...d, client_visible: next } : d)));
    try { await projectDocumentsService.setClientVisible(doc.id, next); }
    catch (err: any) {
      toast({ title: 'Failed to update', description: err?.message, variant: 'destructive' });
      void load();
    }
  };

  const makeCurrent = async (rev: ProjectDocumentRevision) => {
    try { await projectDocumentsService.makeCurrent(rev.id); await load(); toast({ title: `Rev ${rev.rev_label} is now current` }); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const remove = async (doc: ProjectDocumentWithRevisions) => {
    if (!confirm(`Delete "${doc.title}" and all ${doc.revisions.length} ${doc.revisions.length === 1 ? 'revision' : 'revisions'}?`)) return;
    try { await projectDocumentsService.deleteDocument(doc.id); await load(); }
    catch (err: any) { toast({ title: 'Failed to delete', description: err?.message, variant: 'destructive' }); }
  };

  const toggleExpand = (id: string) =>
    setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3 flex-row items-center justify-between space-y-0 gap-3 flex-wrap">
        <div>
          <CardTitle className="flex items-center gap-2">
            <FileStack className="h-4 w-4 text-primary" /> Drawings &amp; documents
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Clients always see the current revision — never an older one.
          </p>
        </div>
        {isOwner && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus /> New document
          </Button>
        )}
      </CardHeader>
      <CardContent className="p-0">
        {docs.length === 0 ? (
          <HubEmptyState
            icon={FileText}
            title="No documents yet"
            description="Create the document first, then upload revisions against it. Clients always see the current revision, never an older one."
            action={isOwner ? <Button size="sm" onClick={() => setCreating(true)}><Plus /> New document</Button> : undefined}
          />
        ) : (
          <div className="divide-y divide-hairline">
            {docs.map((d) => (
              <div key={d.id} className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.drawing_number && (
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">{d.drawing_number}</span>
                      )}
                      <p className="font-medium">{d.title}</p>
                      {d.discipline && <span className="text-xs text-muted-foreground">· {humanizeLabel(d.discipline)}</span>}
                      {d.current
                        ? <span className="text-xs text-primary">Rev {d.current.rev_label}</span>
                        : <span className="text-xs text-primary">No revision uploaded</span>}
                      {d.current?.purpose && (
                        <Badge variant={BUILDABLE_PURPOSES.includes(d.current.purpose) ? 'success' : 'warning'}>
                          {humanizeLabel(d.current.purpose)}
                        </Badge>
                      )}
                    </div>
                    {(d.current?.issued_at || d.scale) && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {d.current?.issued_at && <>Issued {formatDate(d.current.issued_at)}</>}
                        {d.current?.issued_at && d.scale && ' · '}
                        {d.scale}
                        {d.sheet_size && ` · ${d.sheet_size}`}
                      </p>
                    )}
                    {d.current?.notes && <p className="mt-1 text-sm text-muted-foreground">{d.current.notes}</p>}
                    {d.revisions.length > 1 && (
                      <button
                        type="button"
                        className="mt-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => toggleExpand(d.id)}
                      >
                        <History className="h-3 w-3" />
                        {expanded.has(d.id) ? 'Hide' : 'Show'} {d.revisions.length - 1} earlier {(d.revisions.length - 1) === 1 ? 'revision' : 'revisions'}
                      </button>
                    )}
                    {expanded.has(d.id) && (
                      <div className="mt-2 rounded-md border border-hairline divide-y divide-hairline">
                        {d.revisions.filter((r) => !r.is_current).map((r) => (
                          <div key={r.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                            <span className="w-14 shrink-0 text-xs text-muted-foreground">Rev {r.rev_label}</span>
                            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                              {/* The issue date when the sheet carries one — `created_at` is when
                                  it was uploaded here, which is a different fact and usually later. */}
                              {formatDate(r.issued_at ?? r.created_at)}
                              {r.purpose ? ` · ${humanizeLabel(r.purpose)}` : ''}
                              {r.superseded_at ? ` · superseded ${formatDate(r.superseded_at)}` : ''}
                              {r.notes ? ` · ${r.notes}` : ''}
                            </span>
                            <button type="button" className="text-muted-foreground hover:text-foreground" title="Open" onClick={() => open(r)}>
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            {isOwner && (
                              <button type="button" className="text-xs text-muted-foreground hover:text-primary" onClick={() => makeCurrent(r)}>
                                Make current
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {d.current && (
                      <Button size="sm" variant="outline" onClick={() => open(d.current!)}>
                        <Download className="h-3.5 w-3.5 mr-1" /> Open
                      </Button>
                    )}
                    {/* Markup is offered on DRAWINGS only. A cloud round a paragraph of a
                        specification is a comment on a document, and the measuring half of this
                        viewer means nothing there. */}
                    {d.current && d.kind === 'drawing' && (
                      <Button
                        size="sm" variant="ghost" title="Mark up"
                        onClick={() => void openMarkup(d, d.current!)}
                      >
                        <PenLine className="h-4 w-4" />
                      </Button>
                    )}
                    {isOwner && d.current && d.kind === 'drawing' && (
                      <Button
                        size="sm" variant="ghost" title="Open in Takeoff"
                        onClick={() => navigate(projectSectionPath(projectId, 'takeoff', { revision: d.current!.id }))}
                      >
                        <ScanLine className="h-4 w-4" />
                      </Button>
                    )}
                    {isOwner && (
                      <>
                        <Button size="sm" variant="ghost" title="Edit details" onClick={() => setEditing(d)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="sm" variant="ghost" title="Upload revision" onClick={() => setUploadFor(d)}>
                          <Upload className="h-4 w-4" />
                        </Button>
                        <button
                          type="button"
                          title={d.client_visible ? 'Visible to the client' : 'Internal only'}
                          className={d.client_visible ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}
                          onClick={() => toggleVisible(d)}
                        >
                          {d.client_visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                        </button>
                        <button aria-label="Delete" type="button" className="text-muted-foreground hover:text-destructive" onClick={() => remove(d)}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      {creating && (
        <NewDocumentDialog
          projectId={projectId}
          onClose={() => setCreating(false)}
          onSaved={() => { setCreating(false); void load(); }}
        />
      )}
      {markup && (
        <DrawingMarkupDialog
          revisionId={markup.rev.id}
          fileUrl={markup.url}
          drawingLabel={markup.label}
          revLabel={markup.rev.rev_label}
          isOwner={isOwner}
          onClose={() => setMarkup(null)}
          onRfiRaised={() => { void load(); }}
        />
      )}

      {uploadFor && (
        <UploadRevisionDialog
          doc={uploadFor}
          projectId={projectId}
          onClose={() => setUploadFor(null)}
          onSaved={() => { setUploadFor(null); void load(); }}
        />
      )}
      {editing && (
        <EditDocumentDialog
          doc={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void load(); }}
        />
      )}
    </Card>
  );
};


const NewDocumentDialog: React.FC<{ projectId: string; onClose: () => void; onSaved: () => void }> = ({
  projectId, onClose, onSaved,
}) => {
  const uid = useId();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [drawingNumber, setDrawingNumber] = useState('');
  const [kind, setKind] = useState<DocumentKind>('drawing');
  const [discipline, setDiscipline] = useState('');
  const [scale, setScale] = useState('');
  const [sheetSize, setSheetSize] = useState('');
  const [clientVisible, setClientVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  /**
   * The sheet the operator scanned. It used to be dropped the moment the title block was read —
   * `e.target.value = ''` and nothing held the File — while the help text beneath promised it
   * would be uploaded as the first revision. Kept here so Create can keep that promise, whether
   * or not the title block was readable.
   */
  const [scannedFile, setScannedFile] = useState<File | null>(null);
  /**
   * Create is two legs — the register entry, then the revision upload — and the second can fail
   * after the first committed. Remembering the entry makes a retry resume at the upload instead
   * of creating a second entry (anti-regression rule 4: resumable, and honest about which half
   * failed).
   */
  const createdRef = useRef<{ id: string } | null>(null);

  /**
   * Read a sheet's title block and prefill the form. Nothing is written, and a field the sheet
   * does not state leaves whatever is already typed rather than blanking it.
   */
  const scan = async (file: File) => {
    // Held before the read, not after: an unreadable title block is still the sheet to file.
    setScannedFile(file);
    setScanning(true);
    try {
      const res = await projectDocumentsService.scanTitleBlock(projectId, file);
      if (res.status === 'unreadable') {
        toast({
          title: 'Could not read the title block',
          description: 'Try a sharper scan, or fill the fields in by hand.',
          variant: 'destructive',
        });
        return;
      }
      const f = res.fields;
      if (f.drawing_number) setDrawingNumber(f.drawing_number);
      if (f.title) setTitle(f.title);
      if (f.discipline) setDiscipline(f.discipline);
      if (f.scale) setScale(f.scale);
      if (f.sheet_size) setSheetSize(f.sheet_size);

      // What the sheet said that the controlled lists could not accept. Told to the operator
      // rather than dropped: a silent blank looks like a title block that omitted the field.
      const unmapped = Object.entries(res.unmapped ?? {});
      toast({
        title: 'Title block read',
        description: unmapped.length
          ? `Check the fields. The sheet says ${unmapped.map(([k, v]) => `${k} "${v}"`).join(', ')}, which is not one of the options.`
          : 'Check the fields before creating the entry.',
      });
    } catch (err: any) {
      toast({ title: 'Scan failed', description: err?.message, variant: 'destructive' });
    } finally {
      setScanning(false);
    }
  };

  const save = async () => {
    if (!title.trim()) { toast({ title: 'Title required', variant: 'destructive' }); return; }
    setSaving(true);
    // Leg 1 — the register entry. Skipped on a retry that already has one, so a failed upload
    // below never turns into a second entry (or a "drawing number is taken" error against the
    // entry this same click created).
    if (!createdRef.current) {
      try {
        createdRef.current = await projectDocumentsService.createDocument(projectId, {
          title: title.trim(),
          drawing_number: drawingNumber,
          kind,
          discipline: discipline || null,
          scale,
          sheet_size: sheetSize,
          client_visible: clientVisible,
        });
      } catch (err: any) {
        const dup = /already uses that drawing number|duplicate key|unique/i.test(err?.message ?? '');
        toast({
          title: dup ? 'That drawing number is taken' : 'Failed to create',
          description: dup ? 'Another document in this project already uses it.' : err?.message,
          variant: 'destructive',
        });
        setSaving(false);
        return;
      }
    }
    // Leg 2 — the scanned sheet as revision A, which the help text above has promised since the
    // scan shipped and nothing delivered. 'A' is the register's own first-revision default (see
    // the upload dialog's suggestion logic). Named as the half that failed if it fails: the entry
    // exists, and Create again resumes here.
    if (scannedFile) {
      try {
        await projectDocumentsService.uploadRevision(createdRef.current.id, projectId, 'A', scannedFile);
      } catch (err: any) {
        toast({
          title: 'Entry created — sheet NOT attached',
          description: `The register entry exists, but uploading the scanned sheet failed: ${err?.message ?? 'upload failed'}. Press Create again to retry the upload only.`,
          variant: 'destructive',
        });
        setSaving(false);
        return;
      }
    }
    onSaved();
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New document</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="rounded-sm border border-hairline bg-surface-sunken p-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4 text-primary" />}
              <span>{scanning ? 'Reading the title block…' : 'Read the title block from a sheet'}</span>
              <input
                type="file" className="hidden" accept="application/pdf,image/*" disabled={scanning}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void scan(f); e.target.value = ''; }}
              />
            </label>
            <p className="mt-1 text-xs text-muted-foreground">
              Fills the fields below so you can check them. Nothing is saved until you press Create,
              and the file is still uploaded as the first revision afterwards.
            </p>
            {scannedFile && (
              <p className="mt-1 flex items-center gap-2 text-xs">
                <span className="truncate">Will be filed as the first revision: <span className="font-medium">{scannedFile.name}</span></span>
                <button type="button" className="ml-auto shrink-0 text-muted-foreground underline"
                  onClick={() => setScannedFile(null)} disabled={saving}>
                  Don&apos;t attach
                </button>
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-drawing-number`} className="text-xs">Number</Label>
              <Input id={`${uid}-drawing-number`} value={drawingNumber} onChange={(e) => setDrawingNumber(e.target.value)} placeholder="A-101" />
            </div>
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`${uid}-title`} className="text-xs">Title</Label>
              <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ground Floor Plan" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-kind`} className="text-xs">Kind</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as DocumentKind)}>
                <SelectTrigger id={`${uid}-kind`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DOCUMENT_KINDS.map((k) => <SelectItem key={k} value={k}>{humanizeLabel(k)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-discipline`} className="text-xs">Discipline</Label>
              <Select value={discipline || 'none'} onValueChange={(v) => setDiscipline(v === 'none' ? '' : v)}>
                <SelectTrigger id={`${uid}-discipline`}><SelectValue placeholder="Not stated" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not stated</SelectItem>
                  {DISCIPLINES.map((d) => <SelectItem key={d} value={d}>{humanizeLabel(d)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-scale`} className="text-xs">Scale</Label>
              <Input id={`${uid}-scale`} value={scale} onChange={(e) => setScale(e.target.value)} placeholder="1:50 (optional)" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-sheet-size`} className="text-xs">Sheet Size</Label>
              <Input id={`${uid}-sheet-size`} value={sheetSize} onChange={(e) => setSheetSize(e.target.value)} placeholder="A1 (optional)" />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={clientVisible} onCheckedChange={(v) => setClientVisible(!!v)} />
            Show the current revision to the client
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Create'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export const UploadRevisionDialog: React.FC<{
  doc: Pick<ProjectDocumentWithRevisions, 'id' | 'title'> & { current: { rev_label: string } | null; revisions: readonly unknown[] };
  projectId: string; onClose: () => void; onSaved: (revisionId: string) => void; pdfOnly?: boolean;
}> = ({ doc, projectId, onClose, onSaved, pdfOnly = false }) => {
  const { toast } = useToast();
  // Suggest the next letter after the current rev, which is how drawing revs are usually labelled.
  const suggested = (() => {
    const cur = doc.current?.rev_label ?? '';
    if (/^[A-Za-z]$/.test(cur)) return String.fromCharCode(cur.toUpperCase().charCodeAt(0) + 1);
    if (/^\d+$/.test(cur)) return String(Number(cur) + 1);
    return doc.revisions.length === 0 ? 'A' : '';
  })();

  const [rev, setRev] = useState(suggested);
  const [notes, setNotes] = useState('');
  const [issuedAt, setIssuedAt] = useState('');
  const [purpose, setPurpose] = useState<DrawingPurpose | ''>('');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!rev.trim()) { toast({ title: 'Revision label required', variant: 'destructive' }); return; }
    if (!file) { toast({ title: 'Choose a file', variant: 'destructive' }); return; }
    if (pdfOnly && !/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      toast({ title: 'PDF only', description: 'Export the drawing to PDF and upload that.', variant: 'destructive' }); return;
    }
    setSaving(true);
    try {
      const saved = await projectDocumentsService.uploadRevision(doc.id, projectId, rev.trim(), file, {
        notes: notes.trim() || null,
        // Deliberately not defaulted to today: an issue date nobody typed must stay blank, or the
        // register shows a drawing issued late as issued on time.
        issued_at: issuedAt || null,
        purpose: purpose || null,
      });
      onSaved(saved.id);
    } catch (err: any) {
      // The unique (document_id, rev_label) constraint is the likely cause; say so plainly.
      const dup = /duplicate key|unique/i.test(err?.message ?? '');
      toast({
        title: dup ? `Revision ${rev} already exists` : 'Upload failed',
        description: dup ? 'Use a different revision label.' : err?.message,
        variant: 'destructive',
      });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="truncate">New revision — {doc.title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <FormField label="Revision" htmlFor="rev-label">
            <Input id="rev-label" value={rev} onChange={(e) => setRev(e.target.value)} placeholder="A, B, C… or 1, 2, 3" />
          </FormField>
          <FormField label="File" htmlFor="rev-file">
            <input id="rev-file" type="file" className="text-xs" accept={pdfOnly ? 'application/pdf,.pdf' : undefined} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </FormField>
          <FormGrid>
            <FormField label="Issued On" htmlFor="rev-issued" hint="The date printed on the sheet.">
              <Input id="rev-issued" type="date" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} />
            </FormField>
            <FormField label="Issued For" htmlFor="rev-purpose">
              <Select value={purpose || 'none'} onValueChange={(v) => setPurpose(v === 'none' ? '' : v as DrawingPurpose)}>
                <SelectTrigger id="rev-purpose"><SelectValue placeholder="Not stated" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not stated</SelectItem>
                  {DRAWING_PURPOSES.map((pp) => <SelectItem key={pp} value={pp}>{humanizeLabel(pp)}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </FormGrid>
          <FormField label="What changed" htmlFor="rev-notes" optional>
            <Input id="rev-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Door widths revised" />
          </FormField>
          <p className="text-xs text-muted-foreground">
            This becomes the current revision. The previous one is kept and stays viewable.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Upload'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DocumentsTab;

/**
 * Correct the REGISTER fields on an existing entry. Storage and revisions are untouched: a
 * mistyped drawing number is a metadata mistake, not a reason to re-upload the sheet.
 */
const EditDocumentDialog: React.FC<{
  doc: ProjectDocumentWithRevisions; onClose: () => void; onSaved: () => void;
}> = ({ doc, onClose, onSaved }) => {
  const uid = useId();
  const { toast } = useToast();
  const [title, setTitle] = useState(doc.title ?? '');
  const [drawingNumber, setDrawingNumber] = useState(doc.drawing_number ?? '');
  const [kind, setKind] = useState<DocumentKind>((doc.kind as DocumentKind) ?? 'drawing');
  const [discipline, setDiscipline] = useState(doc.discipline ?? '');
  const [scale, setScale] = useState(doc.scale ?? '');
  const [sheetSize, setSheetSize] = useState(doc.sheet_size ?? '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!title.trim()) { toast({ title: 'Title required', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      await projectDocumentsService.updateDocument(doc.id, {
        title, drawing_number: drawingNumber, kind,
        discipline: discipline || null, scale, sheet_size: sheetSize,
      });
      onSaved();
    } catch (err: any) {
      const dup = /already uses that drawing number|duplicate key|unique/i.test(err?.message ?? '');
      toast({
        title: dup ? 'That drawing number is taken' : 'Could not save',
        description: dup ? 'Another document in this project already uses it.' : err?.message,
        variant: 'destructive',
      });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Edit document details</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-drawing-number`} className="text-xs">Number</Label>
              <Input id={`${uid}-drawing-number`} value={drawingNumber} onChange={(e) => setDrawingNumber(e.target.value)} placeholder="A-101" />
            </div>
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`${uid}-title`} className="text-xs">Title</Label>
              <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ground Floor Plan" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-kind`} className="text-xs">Kind</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as DocumentKind)}>
                <SelectTrigger id={`${uid}-kind`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DOCUMENT_KINDS.map((k) => <SelectItem key={k} value={k}>{humanizeLabel(k)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-discipline`} className="text-xs">Discipline</Label>
              <Select value={discipline || 'none'} onValueChange={(v) => setDiscipline(v === 'none' ? '' : v)}>
                <SelectTrigger id={`${uid}-discipline`}><SelectValue placeholder="Not stated" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not stated</SelectItem>
                  {DISCIPLINES.map((d) => <SelectItem key={d} value={d}>{humanizeLabel(d)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-scale`} className="text-xs">Scale</Label>
              <Input id={`${uid}-scale`} value={scale} onChange={(e) => setScale(e.target.value)} placeholder="1:50 (optional)" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-sheet-size`} className="text-xs">Sheet Size</Label>
              <Input id={`${uid}-sheet-size`} value={sheetSize} onChange={(e) => setSheetSize(e.target.value)} placeholder="A1 (optional)" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}><X />Cancel</Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
