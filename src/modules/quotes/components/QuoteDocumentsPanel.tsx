import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Download, ExternalLink, FileText, Loader2, Trash2, Upload } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { Badge } from '@/components/core/ui/badge';
import { Switch } from '@/components/core/ui/switch';
import { Input } from '@/components/core/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { formatDate } from '@/utils/datetime';

import { QuoteDocumentsService, type LinkableKbDoc, type QuoteDocument } from '../services/QuoteDocumentsService';
import { getErrorMessage } from '@/utils/errorText';

interface Props {
  quoteId: string;
  workspaceId: string;
  readOnly?: boolean;
}

const SOURCE_LABEL: Record<QuoteDocument['source'], { label: string; variant: 'info' | 'neutral' | 'secondary' }> = {
  default: { label: 'Every Quote', variant: 'info' },
  linked: { label: 'Knowledge Base', variant: 'secondary' },
  upload: { label: 'Uploaded', variant: 'neutral' },
  warranty: { label: 'Product Warranty', variant: 'info' },
};

function formatSize(bytes: number | null): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const QuoteDocumentsPanel: React.FC<Props> = ({ quoteId, workspaceId, readOnly = false }) => {
  const { toast } = useToast();
  const { can } = usePermissions();
  const canSetDefaults = !readOnly && can('workspace.manage');
  const [docs, setDocs] = useState<QuoteDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const defaultInput = useRef<HTMLInputElement>(null);

  const fail = useCallback((title: string, e: unknown) => {
    toast({ title, description: getErrorMessage(e), variant: 'destructive' });
  }, [toast]);

  const load = useCallback(async () => {
    try {
      setDocs(await QuoteDocumentsService.list(quoteId));
    } catch (e) {
      fail('Could not load documents', e);
    } finally {
      setLoading(false);
    }
  }, [quoteId, fail]);

  useEffect(() => { void load(); }, [load]);

  const run = async (key: string, title: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); await load(); } catch (e) { fail(title, e); } finally { setBusy(null); }
  };

  const open = async (doc: QuoteDocument, download: boolean) => {
    const key = `${download ? 'dl' : 'open'}-${doc.quote_document_id ?? doc.kb_doc_id ?? doc.warranty_program_id ?? doc.storage_object_path}`;
    setBusy(key);
    try {
      const url = await QuoteDocumentsService.openUrl(quoteId, workspaceId, doc, download);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      fail('Could not open the document', e);
    } finally {
      setBusy(null);
    }
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    void run('upload', 'Upload failed', () => QuoteDocumentsService.upload(quoteId, workspaceId, file));
    if (fileInput.current) fileInput.current.value = '';
  };

  const onDefaultFile = (file: File | undefined) => {
    if (!file) return;
    void run('upload-default', 'Upload failed', () => QuoteDocumentsService.uploadWorkspaceDefault(workspaceId, file));
    if (defaultInput.current) defaultInput.current.value = '';
  };

  const actions = readOnly ? undefined : (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" className="gap-2" onClick={() => setPickerOpen(true)}>
        <BookOpen className="h-4 w-4" /> Link from Knowledge Base
      </Button>
      <Button size="sm" variant="outline" className="gap-2" disabled={busy === 'upload'} onClick={() => fileInput.current?.click()}>
        {busy === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload File
      </Button>
      <input ref={fileInput} type="file" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      {canSetDefaults && (
        <>
          <Button size="sm" variant="outline" className="gap-2" disabled={busy === 'upload-default'} onClick={() => defaultInput.current?.click()}>
            {busy === 'upload-default' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload for Every Quote
          </Button>
          <input ref={defaultInput} type="file" className="hidden" onChange={(e) => onDefaultFile(e.target.files?.[0])} />
        </>
      )}
    </div>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle>Documents</CardTitle>
          <CardDescription>
            Shown on the customer's quote page and attached when the quote is emailed. Knowledge base documents are linked, never copied, and print in your PDF template. A product with a warranty program brings its terms by itself.
          </CardDescription>
        </div>
        {actions}
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : docs.length === 0 ? (
          <HubEmptyState
            icon={FileText}
            title="No documents on this quote"
            description={readOnly
              ? 'Agreements and files the seller adds to this quote appear here.'
              : "Link an agreement or terms document from the knowledge base, or upload a file only this quote's customer will see."}
            action={actions}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Visible to Customer</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead className="text-right">Added</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.map((d) => {
                const id = d.quote_document_id ?? d.kb_doc_id ?? d.warranty_program_id ?? d.storage_object_path ?? d.title;
                const src = SOURCE_LABEL[d.source];
                return (
                  <TableRow key={`${d.source}-${id}`}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{d.title}</span>
                      </div>
                    </TableCell>
                    <TableCell><Badge variant={src.variant}>{src.label}</Badge></TableCell>
                    <TableCell>
                      {!d.quote_document_id || readOnly ? (
                        <span className="text-xs text-muted-foreground">{d.client_visible ? (d.quote_document_id ? 'Yes' : 'Always') : 'No'}</span>
                      ) : (
                        <Switch
                          checked={d.client_visible}
                          disabled={busy === `vis-${id}`}
                          aria-label="Visible to customer"
                          onCheckedChange={(v) => void run(`vis-${id}`, 'Could not change visibility', () => QuoteDocumentsService.setClientVisible(d, v))}
                        />
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{d.kb_doc_id || d.warranty_program_id ? 'PDF' : formatSize(d.size_bytes)}</TableCell>
                    <TableCell className="text-right tabular-nums">{d.created_at ? formatDate(d.created_at) : '—'}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void open(d, false)}>
                          {busy === `open-${id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}Open
                        </Button>
                        <HubMoreMenu compact label="More Actions" busy={!!busy && busy !== `open-${id}` && busy.endsWith(`-${id}`)}>
                          <DropdownMenuItem disabled={!!busy} onSelect={() => void open(d, true)}><Download />Download</DropdownMenuItem>
                          {d.kb_slug && (
                            <DropdownMenuItem onSelect={() => window.open(`/knowledge-base/${encodeURIComponent(d.kb_slug!)}`, '_blank', 'noopener')}>
                              <BookOpen />{d.kb_public ? 'Open the Knowledge Base Page' : 'Open the Knowledge Base Page (Not Public)'}
                            </DropdownMenuItem>
                          )}
                          {d.kb_doc_id && canSetDefaults && (
                            <DropdownMenuItem
                              disabled={!!busy}
                              onSelect={() => void run(`def-${id}`, 'Could not change the workspace default', () =>
                                QuoteDocumentsService.setWorkspaceDefault(workspaceId, d.kb_doc_id!, d.source !== 'default'))}
                            >
                              <FileText />{d.source === 'default' ? 'Stop Adding to Every Quote' : 'Add to Every Quote'}
                            </DropdownMenuItem>
                          )}
                          {d.source === 'default' && !d.kb_doc_id && d.storage_object_path && canSetDefaults && (
                            <DropdownMenuItem
                              disabled={!!busy}
                              onSelect={() => void run(`def-${id}`, 'Could not change the workspace default', () =>
                                QuoteDocumentsService.removeWorkspaceDefaultFile(workspaceId, d.storage_object_path))}
                            >
                              <FileText />Stop Adding to Every Quote
                            </DropdownMenuItem>
                          )}
                          {d.quote_document_id && !readOnly && (
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive" disabled={!!busy}
                              onSelect={() => { if (confirm('Remove this document from the quote?')) void run(`rm-${id}`, 'Could not remove the document', () => QuoteDocumentsService.remove(d)); }}
                            >
                              <Trash2 />Remove from This Quote
                            </DropdownMenuItem>
                          )}
                        </HubMoreMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <KbDocPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        workspaceId={workspaceId}
        exclude={new Set(docs.map((d) => d.kb_doc_id).filter((x): x is string => !!x))}
        onPick={(doc) => {
          setPickerOpen(false);
          void run('link', 'Could not link the document', () => QuoteDocumentsService.linkKbDoc(quoteId, workspaceId, doc));
        }}
      />
    </Card>
  );
};

const KbDocPicker: React.FC<{
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workspaceId: string;
  exclude: Set<string>;
  onPick: (doc: LinkableKbDoc) => void;
}> = ({ open, onOpenChange, workspaceId, exclude, onPick }) => {
  const [all, setAll] = useState<LinkableKbDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!open || all) return;
    QuoteDocumentsService.linkableKbDocs(workspaceId).then(setAll).catch((e) => setError(getErrorMessage(e)));
  }, [open, all, workspaceId]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (all ?? []).filter((d) => !exclude.has(d.id) && (!needle || `${d.title} ${d.category ?? ''}`.toLowerCase().includes(needle)));
  }, [all, q, exclude]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Link from Knowledge Base</DialogTitle>
          <DialogDescription>The quote links the document itself, so an edit in the knowledge base reaches every quote that carries it.</DialogDescription>
        </DialogHeader>
        <Input autoFocus placeholder="Search documents" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="max-h-80 overflow-y-auto rounded-sm border border-hairline divide-y divide-hairline">
          {error ? (
            <p className="p-4 text-sm text-destructive">{error}</p>
          ) : !all ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : shown.length === 0 ? (
            <HubEmptyState
              variant={q.trim() ? 'filtered' : 'empty'}
              title={q.trim() ? 'No document matches' : 'No documents to link'}
              description={q.trim() ? 'Try another word.' : 'Published knowledge base documents appear here.'}
              action={q.trim() ? <Button size="sm" variant="outline" onClick={() => setQ('')}>Clear Search</Button> : undefined}
            />
          ) : shown.map((d) => (
            <button key={d.id} type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-surface-sunken" onClick={() => onPick(d)}>
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="flex-1 min-w-0 truncate">{d.title}</span>
              {d.category && <span className="text-xs text-muted-foreground">{d.category}</span>}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
};
