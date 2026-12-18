import React, { useId, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Loader2,
  MessageSquare,
  FileDown,
  ExternalLink,
  Globe,
  Archive,
  RefreshCw,
  Trash2,
  Plus,
  BookOpen,
  Eye,
  Activity,
  Send,
  Mail,
  FileText,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { getErrorMessage } from '@/core/errors/utils';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { InfoHint } from '@/components/core/ui/info-hint';
import { statusTone } from '@/utils/statusTone';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Switch } from '@/components/core/ui/switch';
import { isSourcePdfPrice } from '@/modules/presentation-catalogs/sourcePrices';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import {
  catalogsService,
  type PresentationCatalog,
  type CatalogStatus,
  type CatalogEmailGrant,
  type CatalogAccessLogRow,
  type CatalogViewEventRow,
  type CatalogSendBatchSummary,
  type CatalogEmailSendRow,
  type CatalogSection,
  type CatalogAccessMode,
} from '@/services/catalogsService';
import { SendToCustomersModal } from '@/components/business/catalogs/SendToCustomersModal';
import { CatalogSourcesPanel } from '@/components/business/catalogs/CatalogSourcesPanel';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';

/**
 * The three answers to "who can read this", in the order they widen. Written out here rather
 * than assembled from the type so each one can say what it COSTS the reader: the difference
 * between the first two is whether a stranger is refused or recorded, and that is the whole
 * decision. Enforced server-side by `set_catalog_access_mode` + catalog-access; this list only
 * offers them.
 */
const ACCESS_MODES: Array<{ id: CatalogAccessMode; label: string; description: string }> = [
  {
    id: 'allowlist',
    label: 'Known Contacts Only',
    description: 'The reader must already be a workspace member, a CRM contact or company, or on the allowlist below. Anyone else is turned away.',
  },
  {
    id: 'any_email',
    label: 'Any email — captured as a lead',
    description: 'The form still asks, and the address is still recorded, but nobody is refused. Use this when the link is going somewhere you do not control.',
  },
  {
    id: 'open',
    label: 'Open — no email asked',
    description: 'Anyone with the link reads it straight away. Views are still counted, but you will not know who they were.',
  },
];

const STATUS_VARIANT: Record<CatalogStatus, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  draft: 'secondary',
  generating: 'outline',
  ready: 'default',
  published: 'default',
  archived: 'outline',
  failed: 'destructive',
};

export const CatalogBuilderPage: React.FC = () => {
  const uid = useId();
  const { id: catalogId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [catalog, setCatalog] = useState<PresentationCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [grants, setGrants] = useState<CatalogEmailGrant[]>([]);
  const [accessLog, setAccessLog] = useState<CatalogAccessLogRow[]>([]);
  const [viewEvents, setViewEvents] = useState<CatalogViewEventRow[]>([]);
  const [visitorTotals, setVisitorTotals] = useState<Awaited<ReturnType<typeof catalogsService.visitorTotals>> | null>(null);
  const [sendBatches, setSendBatches] = useState<CatalogSendBatchSummary[]>([]);
  const [batchRecipients, setBatchRecipients] = useState<Record<string, CatalogEmailSendRow[]>>({});
  const [expandedBatch, setExpandedBatch] = useState<string | null>(null);
  const [grantEmail, setGrantEmail] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('builder');
  // Fresh signed URL re-derived from pdf_storage_path. The persisted catalog.pdf_url is
  // a 7-day signed URL that 403s once expired — never serve it directly.
  const [pdfSignedUrl, setPdfSignedUrl] = useState<string | null>(null);
  // First segment of the public URL. A catalog with no handle cannot be published, so the
  // publish button says so rather than minting a link with a hole in it.
  const [publicHandle, setPublicHandle] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!catalogId) return;
    try {
      setLoading(true);
      const cat = await catalogsService.get(catalogId);
      setCatalog(cat);
      setPublicHandle(cat?.workspace_id ? await catalogsService.publicHandle(cat.workspace_id) : null);
      const [g, log, ev, batches, totals] = await Promise.all([
        catalogsService.listEmailGrants(catalogId),
        catalogsService.listAccessLog(catalogId),
        catalogsService.listViewEvents({ catalogId, limit: 100 }),
        catalogsService.listSendBatches(catalogId, 50),
        catalogsService.visitorTotals(catalogId),
      ]);
      setGrants(g);
      setAccessLog(log);
      setViewEvents(ev);
      setVisitorTotals(totals);
      setSendBatches(batches);
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to load', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [catalogId, toast]);

  const loadBatchRecipients = useCallback(async (batchId: string) => {
    if (!catalogId || batchRecipients[batchId]) return;
    try {
      const rows = await catalogsService.listSendRecipients(catalogId, batchId);
      setBatchRecipients((prev) => ({ ...prev, [batchId]: rows }));
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    }
  }, [catalogId, batchRecipients, toast]);

  useEffect(() => { load(); }, [load]);

  // Re-sign the catalog PDF whenever the stored object changes, so the iframe/Open
  // button always use a fresh (non-expired) signed URL.
  useEffect(() => {
    if (catalog?.id && catalog?.pdf_storage_path) {
      catalogsService.refreshPdfUrl(catalog.id).then(setPdfSignedUrl).catch(() => setPdfSignedUrl(null));
    } else {
      setPdfSignedUrl(null);
    }
  }, [catalog?.id, catalog?.pdf_storage_path, catalog?.pdf_generated_at]);

  const totalMaterials = useMemo(() => {
    if (!catalog) return 0;
    return (catalog.body_data?.sections || []).reduce((acc, s) => acc + (s.materials?.length || 0), 0);
  }, [catalog]);

  const handleOpenAgent = () => {
    if (!catalog) return;
    const seed = `Continue building catalog ${catalog.id} ("${catalog.title}"). Use the catalog tools to extract sections, add materials, find images, and generate the PDF when ready.`;
    navigate(`/agent-hub?agent=kai&q=${encodeURIComponent(seed)}`);
  };

  const handleGeneratePdf = async () => {
    if (!catalog) return;
    setBusyAction('pdf');
    try {
      const res = await catalogsService.generatePdf(catalog.id, true);
      toast({ title: 'PDF generated', description: `${res.page_count} pages` });
      load();
    } catch (err) {
      toast({ title: 'PDF failed', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setBusyAction(null); }
  };

  const handlePublish = async () => {
    if (!catalog) return;
    setBusyAction('publish');
    try {
      if (!publicHandle) {
        throw new Error('This workspace has no public handle yet — set one at Catalogs → Public address before publishing.');
      }
      // Collision-safe: the slug is unique WITHIN the workspace, so a retry only fires when this
      // workspace already published something under the same title.
      const base = catalog.slug || (await proposeSlug(catalog.title));
      const published = await catalogsService.publish(catalog.id, base);
      toast({
        title: 'Published',
        description: catalogsService.publicPathFor(publicHandle, published.slug) ?? 'Published',
      });
      load();
    } catch (err) {
      toast({ title: 'Publish failed', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setBusyAction(null); }
  };

  const handleUnpublish = async () => {
    if (!catalog) return;
    setBusyAction('unpublish');
    try {
      await catalogsService.update(catalog.id, {
        status: 'archived',
        unpublished_at: new Date().toISOString(),
      } as any);
      toast({ title: 'Archived' });
      load();
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setBusyAction(null); }
  };

  const handleSaveCover = async (patch: Partial<PresentationCatalog>) => {
    if (!catalog) return;
    try {
      const updated = await catalogsService.update(catalog.id, patch);
      setCatalog(updated);
      toast({ title: 'Saved' });
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    }
  };

  const handleSetAccessMode = async (mode: CatalogAccessMode) => {
    if (!catalog || mode === catalog.access_mode) return;
    setBusyAction('access');
    try {
      await catalogsService.setAccessMode(catalog.id, mode);
      setCatalog((prev) => (prev ? { ...prev, access_mode: mode } : prev));
      toast({ title: 'Access updated', description: ACCESS_MODES.find((m) => m.id === mode)?.label });
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setBusyAction(null); }
  };

  const handleSetShowSourcePrices = async (show: boolean) => {
    if (!catalog || show === catalog.show_source_prices) return;
    setBusyAction('source-prices');
    try {
      await catalogsService.setShowSourcePrices(catalog.id, show);
      setCatalog((prev) => (prev ? { ...prev, show_source_prices: show } : prev));
      toast({ title: show ? 'Source PDF prices shown to readers' : 'Source PDF prices hidden from readers' });
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    } finally { setBusyAction(null); }
  };

  const handleAddGrant = async () => {
    if (!catalog || !grantEmail.trim()) return;
    try {
      await catalogsService.addEmailGrant(catalog.id, grantEmail, grantNote || undefined);
      setGrantEmail('');
      setGrantNote('');
      const g = await catalogsService.listEmailGrants(catalog.id);
      setGrants(g);
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    try {
      await catalogsService.revokeEmailGrant(grantId);
      const g = await catalogsService.listEmailGrants(catalog!.id);
      setGrants(g);
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    }
  };

  /**
   * Every body edit returns the WHOLE sections array from the RPC that wrote it, and that array
   * replaces what is on screen. Patching local state optimistically would let the page and the
   * document disagree the first time the KAI agent edited the same catalog from the chat.
   */
  const applySections = (sections: CatalogSection[]) => {
    setCatalog((prev) => (prev ? { ...prev, body_data: { ...prev.body_data, sections } } : prev));
  };

  const runBodyEdit = async (op: () => Promise<CatalogSection[]>, okTitle?: string) => {
    if (!catalog) return;
    try {
      applySections(await op());
      if (okTitle) toast({ title: okTitle });
    } catch (err) {
      toast({ title: 'Error', description: getErrorMessage(err), variant: 'destructive' });
    }
  };

  const handleRemoveMaterial = (sectionId: string, materialId: string) =>
    runBodyEdit(() => catalogsService.removeMaterial(catalog!.id, sectionId, materialId));

  const handleRemoveSection = async (sectionId: string) => {
    if (!catalog) return;
    if (!window.confirm('Remove this section and all its materials?')) return;
    await runBodyEdit(() => catalogsService.removeSection(catalog.id, sectionId));
  };

  /** Saves on blur, and only when the value actually CHANGED — otherwise tabbing through the
   *  form writes the document once per field and each write is a version in its history. */
  const handleSectionField = (sectionId: string, patch: { title?: string; intro?: string | null }) =>
    runBodyEdit(() => catalogsService.updateSection(catalog!.id, sectionId, patch));

  const handleMaterialField = (
    sectionId: string,
    materialId: string,
    patch: { name?: string; description?: string | null; price?: number | null },
  ) => runBodyEdit(() => catalogsService.updateMaterial(catalog!.id, sectionId, materialId, patch));

  const handleAddSection = () =>
    runBodyEdit(() => catalogsService.addSection(catalog!.id, 'New section'), 'Section added');

  const handleAddMaterial = (sectionId: string) =>
    runBodyEdit(() => catalogsService.addMaterial(catalog!.id, sectionId, 'New material'));

  const handleMove = (sectionId: string, materialId: string | null, delta: -1 | 1) =>
    runBodyEdit(() => catalogsService.moveNode(catalog!.id, sectionId, materialId, delta));

  if (loading || !catalog) {
    return (
      <div className="px-3 sm:px-6 py-8">
        <div className="flex items-center gap-2 py-12 justify-center text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading catalog…
        </div>
      </div>
    );
  }

  const publicUrl = catalogsService.publicPathFor(publicHandle, catalog.slug);

  return (
    <div>
      <PageHeader
        recordTitle
        title={catalog.title}
        subtitle={catalog.subtitle || ''}
        icon={BookOpen}
        actions={
          <div className="flex gap-2 flex-wrap items-center">
            <Badge variant={STATUS_VARIANT[catalog.status]}>{catalog.status}</Badge>
            <Button variant="outline" size="sm" onClick={() => navigate('/catalogs')}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Back
            </Button>
            <Button variant="outline" size="sm" onClick={handleOpenAgent}>
              <MessageSquare className="mr-2 h-4 w-4" /> Open in KAI
            </Button>
            <Button variant="outline" size="sm" onClick={handleGeneratePdf} disabled={busyAction === 'pdf' || totalMaterials === 0}>
              {busyAction === 'pdf' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
              Generate PDF
            </Button>
            {catalog.status !== 'published' ? (
              <Button size="sm" onClick={handlePublish} disabled={busyAction === 'publish' || totalMaterials === 0}>
                {busyAction === 'publish' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Globe className="mr-2 h-4 w-4" />}
                Publish
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={handleUnpublish} disabled={busyAction === 'unpublish'}>
                {busyAction === 'unpublish' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Archive className="mr-2 h-4 w-4" />}
                Archive
              </Button>
            )}
            {catalog.status === 'published' && (
              <Button size="sm" onClick={() => setSendModalOpen(true)}>
                <Send className="mr-2 h-4 w-4" /> Send to customers
              </Button>
            )}
            {publicUrl && (
              <Button size="sm" variant="ghost" onClick={() => window.open(publicUrl, '_blank')} title="Open public page">
                <ExternalLink className="h-4 w-4" />
              </Button>
            )}
          </div>
        }
      />

      <div className="px-3 sm:px-6 py-4 sm:py-8 space-y-6">
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
          <TabsTrigger value="builder" className="flex items-center gap-2">Builder</TabsTrigger>
          <TabsTrigger value="sources" className="flex items-center gap-2"><FileText className="h-4 w-4" /> Sources ({(catalog.source_pdf_ids || []).length})</TabsTrigger>
          <TabsTrigger value="cover" className="flex items-center gap-2">Cover & Back</TabsTrigger>
          <TabsTrigger value="access" className="flex items-center gap-2">Access ({grants.length})</TabsTrigger>
          <TabsTrigger value="log" className="flex items-center gap-2">Visitors ({visitorTotals ? visitorTotals.events + visitorTotals.gateGranted + visitorTotals.gateDenied : '—'})</TabsTrigger>
          <TabsTrigger value="sends" className="flex items-center gap-2">Sends ({sendBatches.length})</TabsTrigger>
          <TabsTrigger value="pdf" className="flex items-center gap-2">PDF</TabsTrigger>
        </TabsList>

        <TabsContent value="builder" className="space-y-3 mt-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs text-muted-foreground">
              Every field here saves when you leave it. Changes reach the public page next time you publish.
            </p>
            <Button size="sm" variant="outline" onClick={handleAddSection}>
              <Plus className="mr-2 h-4 w-4" /> Add section
            </Button>
          </div>

          {(catalog.body_data?.sections || []).length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center space-y-2">
                <div className="font-medium">No sections yet</div>
                <p className="text-sm text-muted-foreground">Add one by hand, extract products from a source PDF, or let the KAI agent build it for you.</p>
                <div className="flex gap-2 justify-center pt-1 flex-wrap">
                  <Button onClick={handleAddSection}><Plus className="mr-2 h-4 w-4" /> Add section</Button>
                  <Button variant="outline" onClick={() => setActiveTab('sources')}><FileText className="mr-2 h-4 w-4" /> Go to Sources</Button>
                  <Button variant="outline" onClick={handleOpenAgent}><MessageSquare className="mr-2 h-4 w-4" /> Open in KAI</Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            (catalog.body_data?.sections || []).map((section, sIdx, allSections) => (
              <Card key={section.id} className="dashboard-card">
                <CardHeader className="pb-2 gap-2">
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0 space-y-2">
                      <Input
                        defaultValue={section.title}
                        aria-label="Section title"
                        className="h-9 text-base font-medium"
                        onBlur={(e) => e.target.value.trim() !== section.title
                          && handleSectionField(section.id, { title: e.target.value.trim() })}
                      />
                      <Textarea
                        defaultValue={section.intro || ''}
                        aria-label="Section intro"
                        rows={2}
                        placeholder="Intro paragraph for this section (optional)"
                        onBlur={(e) => (e.target.value.trim() || null) !== (section.intro || null)
                          && handleSectionField(section.id, { intro: e.target.value.trim() || null })}
                      />
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button size="sm" variant="ghost" disabled={sIdx === 0}
                        title="Move section up" onClick={() => handleMove(section.id, null, -1)}>
                        <ChevronUp className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" disabled={sIdx === allSections.length - 1}
                        title="Move section down" onClick={() => handleMove(section.id, null, 1)}>
                        <ChevronDown className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" title="Remove section" onClick={() => handleRemoveSection(section.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                      {section.materials.length} {section.materials.length === 1 ? 'material' : 'materials'}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => handleAddMaterial(section.id)}>
                      <Plus className="mr-1 h-3 w-3" /> Add material
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {section.materials.length === 0 ? (
                    <div className="col-span-full rounded-sm border border-dashed border-hairline p-6 text-center">
                      <p className="text-sm text-muted-foreground">Nothing in this section yet.</p>
                      <Button size="sm" variant="outline" className="mt-2" onClick={() => handleAddMaterial(section.id)}>
                        <Plus className="mr-1 h-3 w-3" /> Add the first material
                      </Button>
                    </div>
                  ) : section.materials.map((m, mIdx) => (
                    <div key={m.id} className="border border-hairline rounded-sm p-3 flex gap-3 items-start">
                      <div className="w-20 h-20 rounded-sm bg-surface-sunken shrink-0 overflow-hidden">
                        {m.image_url ? (
                          <img src={m.image_url} alt={m.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center px-1 text-center text-[10px] text-muted-foreground">
                            no image
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <Input
                          defaultValue={m.name}
                          aria-label="Material name"
                          className="h-8 text-sm font-medium"
                          onBlur={(e) => e.target.value.trim() !== m.name
                            && handleMaterialField(section.id, m.id, { name: e.target.value.trim() })}
                        />
                        <Textarea
                          defaultValue={m.description || ''}
                          aria-label="Material description"
                          rows={2}
                          placeholder="Description"
                          className="text-xs"
                          onBlur={(e) => (e.target.value.trim() || null) !== (m.description || null)
                            && handleMaterialField(section.id, m.id, { description: e.target.value.trim() || null })}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-muted-foreground">{currencySymbol(m.currency)}</span>
                          <Input
                            type="number"
                            step="0.01"
                            inputMode="decimal"
                            defaultValue={m.price ?? ''}
                            aria-label="Price"
                            placeholder="Price"
                            className="h-8 w-28 text-right text-sm tabular-nums"
                            onBlur={(e) => {
                              const raw = e.target.value.trim();
                              const next = raw === '' ? null : Number(raw);
                              if (next !== null && !Number.isFinite(next)) return;
                              if (next !== (m.price ?? null)) handleMaterialField(section.id, m.id, { price: next });
                            }}
                          />
                          {m.price_source && m.price_source !== 'manual' && (
                            <Badge variant="outline" className="text-[10px] py-0">{m.price_source.replace(/_/g, ' ')}</Badge>
                          )}
                          {!catalog.show_source_prices && isSourcePdfPrice(m) && (
                            <Badge variant="warning" className="text-[10px] py-0">Hidden from Readers</Badge>
                          )}
                          {!m.image_url && <Badge variant="outline" className="text-[10px] py-0">needs image</Badge>}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        <Button size="sm" variant="ghost" disabled={mIdx === 0}
                          title="Move up" onClick={() => handleMove(section.id, m.id, -1)}>
                          <ChevronUp className="h-3 w-3" />
                        </Button>
                        <Button size="sm" variant="ghost" disabled={mIdx === section.materials.length - 1}
                          title="Move down" onClick={() => handleMove(section.id, m.id, 1)}>
                          <ChevronDown className="h-3 w-3" />
                        </Button>
                        <Button size="sm" variant="ghost" title="Remove material" onClick={() => handleRemoveMaterial(section.id, m.id)}>
                          <Trash2 className="h-3 w-3 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="sources" className="mt-4">
          <CatalogSourcesPanel catalog={catalog} onChanged={load} />
        </TabsContent>

        <TabsContent value="cover" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle>Cover</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor={`${uid}-title`}>Title</Label>
                <Input id={`${uid}-title`}
                  defaultValue={catalog.title}
                  onBlur={(e) => e.target.value !== catalog.title && handleSaveCover({ title: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${uid}-subtitle`}>Subtitle</Label>
                <Input id={`${uid}-subtitle`}
                  defaultValue={catalog.subtitle || ''}
                  onBlur={(e) => handleSaveCover({ subtitle: e.target.value || null })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${uid}-description`}>Description (Cover Page)</Label>
                <Textarea id={`${uid}-description`}
                  defaultValue={catalog.description || ''}
                  rows={3}
                  onBlur={(e) => handleSaveCover({ description: e.target.value || null })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${uid}-client-name`}>Client Name (Cover Line)</Label>
                <Input id={`${uid}-client-name`}
                  defaultValue={catalog.cover_data?.client_name || ''}
                  onBlur={(e) => handleSaveCover({
                    cover_data: { ...(catalog.cover_data || {}), client_name: e.target.value || null },
                  } as any)}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Back Cover</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor={`${uid}-closing-message`}>Closing Message</Label>
                <Textarea id={`${uid}-closing-message`}
                  defaultValue={catalog.back_cover_data?.closing_message || ''}
                  rows={2}
                  onBlur={(e) => handleSaveCover({
                    back_cover_data: { ...(catalog.back_cover_data || {}), closing_message: e.target.value || null },
                  } as any)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${uid}-contact-line`}>Contact Line</Label>
                <Input id={`${uid}-contact-line`}
                  defaultValue={catalog.back_cover_data?.contact_line || ''}
                  onBlur={(e) => handleSaveCover({
                    back_cover_data: { ...(catalog.back_cover_data || {}), contact_line: e.target.value || null },
                  } as any)}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="access" className="space-y-4 mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Who can read this</CardTitle>
              <CardDescription>Applies the moment you change it, on the already-published page.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {ACCESS_MODES.map((m) => {
                const active = catalog.access_mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={busyAction === 'access'}
                    onClick={() => handleSetAccessMode(m.id)}
                    className={`w-full rounded-sm border p-3 text-left transition-colors ${active
                      ? 'border-primary bg-primary/5'
                      : 'border-hairline hover:bg-surface-sunken'}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{m.label}</span>
                      {active && <Badge variant="secondary" className="text-[10px] py-0">Current</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{m.description}</p>
                  </button>
                );
              })}
              {catalog.access_mode === 'open' && catalog.status === 'published' && (
                <p className="text-xs text-warning-foreground">
                  Anyone with the link can read this catalog and its prices, with no email asked.
                  It stays out of search engines either way.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Prices From Source PDFs</CardTitle>
              <CardDescription>
                Prices read off an uploaded supplier PDF may be what you pay the supplier, not what you sell at.
                They are hidden from readers, on the page and in the PDF, until you switch this on. A price you
                typed yourself is always shown.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-3">
                <Switch
                  id={`${uid}-show-source-prices`}
                  checked={catalog.show_source_prices === true}
                  disabled={busyAction === 'source-prices'}
                  onCheckedChange={(v) => handleSetShowSourcePrices(v === true)}
                />
                <Label htmlFor={`${uid}-show-source-prices`}>Show the prices from the source PDF</Label>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Email Allowlist</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Visitors with these emails get access to the published catalog (in addition to platform users + CRM contacts that match by email automatically).
              </p>
              <div className="flex gap-2">
                <Input value={grantEmail} onChange={(e) => setGrantEmail(e.target.value)} placeholder="email@example.com" />
                <Input value={grantNote} onChange={(e) => setGrantNote(e.target.value)} placeholder="Note (optional)" className="max-w-xs" />
                <Button onClick={handleAddGrant} disabled={!grantEmail.trim()}><Plus className="h-4 w-4" /> Add</Button>
              </div>
              <div className="space-y-1">
                {grants.length === 0 ? (
                  <div className="text-sm text-muted-foreground py-4">No granted emails yet.</div>
                ) : grants.map((g) => (
                  <div key={g.id} className="flex items-center gap-2 text-sm border-b py-2">
                    <span className="font-medium">{g.email}</span>
                    {g.note && <span className="text-muted-foreground text-xs">— {g.note}</span>}
                    {g.revoked_at && <Badge variant="outline">revoked</Badge>}
                    <span className="ml-auto text-xs text-muted-foreground">{formatDate(g.created_at)}</span>
                    {!g.revoked_at && (
                      <Button size="sm" variant="ghost" onClick={() => handleRevokeGrant(g.id)}>Revoke</Button>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="log" className="mt-4 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <MiniStat icon={Eye} label="Page Views" help="Every page view of this catalog ever recorded. The table below lists only the 100 most recent events." value={visitorTotals?.pageViews ?? null} />
            <MiniStat icon={FileDown} label="PDF downloads" help="Every PDF download of this catalog ever recorded. The table below lists only the 100 most recent events." value={visitorTotals?.pdfDownloads ?? null} />
            <MiniStat icon={Activity} label="Gate Granted" help="Every email gate attempt on this catalog that was let in. The table below lists only the 50 most recent attempts." value={visitorTotals?.gateGranted ?? null} />
            <MiniStat icon={Activity} label="Gate Denied" help="Every email gate attempt on this catalog that was refused. The table below lists only the 50 most recent attempts." value={visitorTotals?.gateDenied ?? null} variant={(visitorTotals?.gateDenied ?? 0) > 0 ? 'destructive' : 'default'} />
          </div>

          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <CardTitle>Page Views & Downloads</CardTitle>
              <Button size="sm" variant="ghost" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {viewEvents.length === 0 ? (
                <div className="text-sm text-muted-foreground py-4 px-4">No view events yet.</div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">When</th>
                      <th className="text-left px-3 py-2 font-medium">Event</th>
                      <th className="text-left px-3 py-2 font-medium">Email</th>
                      <th className="text-left px-3 py-2 font-medium">Matched As</th>
                      <th className="text-left px-3 py-2 font-medium">IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewEvents.map((e) => (
                      <tr key={e.id} className="border-t">
                        <td className="px-3 py-2 text-xs whitespace-nowrap">{formatDate(e.created_at, { withTime: true })}</td>
                        <td className="px-3 py-2">
                          <span className="text-[10px] text-muted-foreground capitalize inline-flex items-center">
                            {e.event_type === 'pdf_download' ? <FileDown className="h-3 w-3 mr-1 inline" /> : <Eye className="h-3 w-3 mr-1 inline" />}
                            {e.event_type.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-medium text-sm">{e.email || '—'}</td>
                        <td className="px-3 py-2"><span className="text-[10px] text-muted-foreground capitalize">{e.matched_kind || '—'}</span></td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">{e.ip_address || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle>Email-Gate Attempts</CardTitle></CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {accessLog.length === 0 ? (
                <div className="text-sm text-muted-foreground py-4 px-4">No gate attempts yet.</div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">When</th>
                      <th className="text-left px-3 py-2 font-medium">Email</th>
                      <th className="text-left px-3 py-2 font-medium">Granted</th>
                      <th className="text-left px-3 py-2 font-medium">Matched As</th>
                      <th className="text-left px-3 py-2 font-medium">IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accessLog.map((row) => (
                      <tr key={row.id} className="border-t">
                        <td className="px-3 py-2 text-xs whitespace-nowrap">{formatDate(row.created_at, { withTime: true })}</td>
                        <td className="px-3 py-2 font-medium text-sm">{row.email}</td>
                        <td className="px-3 py-2">
                          <span className={`text-[10px] ${row.granted_access ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
                            {row.granted_access ? 'GRANTED' : 'DENIED'}
                          </span>
                        </td>
                        <td className="px-3 py-2"><span className="text-[10px] text-muted-foreground capitalize">{row.matched_kind}</span></td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">{row.ip_address || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sends" className="mt-4 space-y-3">
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <CardTitle className="flex items-center gap-2">
                <Send className="h-4 w-4" /> Sends
              </CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
                {catalog.status === 'published' && (
                  <Button size="sm" onClick={() => setSendModalOpen(true)}>
                    <Send className="mr-2 h-4 w-4" /> New send
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {sendBatches.length === 0 ? (
                <div className="text-sm text-muted-foreground py-6 px-4 text-center">
                  {catalog.status === 'published'
                    ? 'No sends yet. Click "Send to Customers" to email this catalog to selected CRM categories.'
                    : 'Catalog must be published before sending.'}
                </div>
              ) : (
                <div className="divide-y">
                  {sendBatches.map((batch) => {
                    const expanded = expandedBatch === batch.send_batch_id;
                    return (
                      <div key={batch.send_batch_id}>
                        <button
                          className="w-full px-3 py-2.5 text-left hover:bg-muted/30 flex items-center gap-3"
                          onClick={() => {
                            const next = expanded ? null : batch.send_batch_id;
                            setExpandedBatch(next);
                            if (next) loadBatchRecipients(next);
                          }}
                        >
                          <Mail className="h-4 w-4 text-muted-foreground shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium truncate">{batch.subject || '(no subject)'}</div>
                            <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                              {batch.last_sent_at && <span>{formatDate(batch.last_sent_at, { withTime: true })}</span>}
                              {batch.source_category_slugs.length > 0 && (
                                <span>to: {batch.source_category_slugs.join(', ')}</span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Badge variant="default" className="text-[10px] py-0">{batch.sent_count} sent</Badge>
                            {batch.failed_count > 0 && (
                              <Badge variant="destructive" className="text-[10px] py-0">{batch.failed_count} failed</Badge>
                            )}
                          </div>
                        </button>
                        {expanded && (
                          <div className="bg-muted/20 px-3 py-2 space-y-1">
                            {batchRecipients[batch.send_batch_id] === undefined ? (
                              <div className="text-xs text-muted-foreground py-2 flex items-center gap-2">
                                <Loader2 className="h-3 w-3 animate-spin" /> Loading recipients…
                              </div>
                            ) : batchRecipients[batch.send_batch_id]?.length === 0 ? (
                              <div className="text-xs text-muted-foreground py-2">No recipients found.</div>
                            ) : (
                              <div className="space-y-0.5 max-h-72 overflow-y-auto">
                                {batchRecipients[batch.send_batch_id]?.map((r) => (
                                  <div key={r.id} className="flex items-center gap-2 text-xs py-1 border-b border-border/40 last:border-b-0">
                                    <span className={`text-[10px] capitalize shrink-0 ${statusTone(r.status)}`}>
                                      {r.status}
                                    </span>
                                    <span className="font-mono">{r.recipient_email}</span>
                                    {r.recipient_member_kind && <span className="text-[10px] text-muted-foreground capitalize">{r.recipient_member_kind}</span>}
                                    {r.first_opened_at && <span title={formatDate(r.first_opened_at, { withTime: true })}><Eye className="h-3 w-3 inline" /></span>}
                                    {r.first_downloaded_at && <span title={formatDate(r.first_downloaded_at, { withTime: true })}><FileDown className="h-3 w-3 inline" /></span>}
                                    {r.status_message && <span className="text-muted-foreground italic">{r.status_message}</span>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="pdf" className="mt-4">
          <Card>
            <CardContent className="p-4 space-y-3">
              {(pdfSignedUrl ?? catalog.pdf_url) ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-sm">{catalog.page_count} pages • generated {catalog.pdf_generated_at && formatDate(catalog.pdf_generated_at, { withTime: true })}</span>
                    <Button size="sm" variant="outline" onClick={() => window.open((pdfSignedUrl ?? catalog.pdf_url)!, '_blank')}>
                      <ExternalLink className="mr-2 h-4 w-4" /> Open
                    </Button>
                    <Button size="sm" variant="ghost" onClick={handleGeneratePdf} disabled={busyAction === 'pdf'}>
                      {busyAction === 'pdf' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                      Regenerate
                    </Button>
                  </div>
                  <iframe src={pdfSignedUrl ?? catalog.pdf_url ?? undefined} className="w-full h-[80vh] border rounded" title="Catalog PDF" />
                </>
              ) : (
                <div className="text-sm text-muted-foreground py-4">
                  No PDF generated yet. Click "Generate PDF" in the toolbar.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <SendToCustomersModal
        open={sendModalOpen}
        onClose={() => setSendModalOpen(false)}
        catalog={catalog}
        onSent={() => load()}
      />
      </div>
    </div>
  );
};

const MiniStat: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  help: string;
  value: number | null;
  variant?: 'default' | 'destructive';
}> = ({ icon: Icon, label, help, value, variant }) => (
  <Card className="dashboard-card">
    <CardContent className="p-3 flex flex-col gap-1">
      <div className="text-xs text-muted-foreground flex items-center gap-1"><Icon className="h-3 w-3" /> {label}<InfoHint text={help} label={label} className="ml-auto" /></div>
      <div className={`text-2xl font-light ${variant === 'destructive' ? 'text-destructive' : 'text-foreground'}`}>{value === null ? '—' : formatNumber(value)}</div>
    </CardContent>
  </Card>
);

async function proposeSlug(title: string): Promise<string> {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'catalog';
}

/** Which money the price field is in. The catalog stores a currency per material and the editor
 *  must say which one, or a 129.50 typed into a USD line reads as euros to whoever priced it. */
function currencySymbol(currency: string | null): string {
  if (currency === 'EUR') return '€';
  if (currency === 'USD') return '$';
  if (currency === 'GBP') return '£';
  return currency || '€';
}
