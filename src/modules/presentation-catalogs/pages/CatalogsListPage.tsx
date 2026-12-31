import React, { useCallback, useEffect, useState } from 'react';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Plus, Loader2, Eye, Trash2, Upload, ExternalLink, MessageSquare } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { HubEmptyState } from '@/components/core/hub';
import { Card, CardContent } from '@/components/core/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Input } from '@/components/core/ui/input';
import { catalogsService, type PresentationCatalog } from '@/services/catalogsService';
import { normalizeWorkspaceHandle } from '@/config/catalogPublicUrl';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { CreateCatalogModal } from '../../../components/business/catalogs/CreateCatalogModal';
import { humanizeLabel } from '@/utils/humanize';
import { statusTone } from '@/utils/statusTone';
import { formatDate } from '@/utils/datetime';

export const CatalogsListPage: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [catalogs, setCatalogs] = useState<PresentationCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [handle, setHandle] = useState<string | null>(null);
  const [savingHandle, setSavingHandle] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const rows = await catalogsService.list();
      setCatalogs(rows);
      setHandle(activeWorkspaceId ? await catalogsService.publicHandle(activeWorkspaceId) : null);
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to load catalogs', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast, activeWorkspaceId]);

  useEffect(() => { load(); }, [load]);

  const handleDelete = useCallback(async (catalogId: string) => {
    if (!window.confirm('Delete this catalog? This cannot be undone.')) return;
    try {
      await catalogsService.remove(catalogId);
      toast({ title: 'Deleted' });
      load();
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Delete failed', variant: 'destructive' });
    }
  }, [load, toast]);

  const handleSaveHandle = useCallback(async (raw: string) => {
    const next = normalizeWorkspaceHandle(raw);
    if (!activeWorkspaceId || !next || next === handle) return;
    setSavingHandle(true);
    try {
      setHandle(await catalogsService.setPublicHandle(activeWorkspaceId, next));
      toast({ title: 'Public address updated', description: `Catalogs now publish under /c/${next}/…` });
    } catch (err) {
      toast({ title: 'Could not save', description: err instanceof Error ? err.message : 'Failed', variant: 'destructive' });
    } finally {
      setSavingHandle(false);
    }
  }, [handle, toast, activeWorkspaceId]);

  const handleOpenAgent = useCallback((catalog: PresentationCatalog) => {
    const seed = `Continue building catalog ${catalog.id} (\"${catalog.title}\"). Use the catalog tools to extract sections, add materials, find images, and generate the PDF when ready.`;
    navigate(`/agent-hub?agent=kai&q=${encodeURIComponent(seed)}`);
  }, [navigate]);

  return (
    <div>
      <PageHeader
        title="Presentation Catalogs"
        subtitle="Turn manufacturer PDFs into your own catalogs, as a web page or a PDF"
        icon={BookOpen}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/catalogs/sources')}>
              <Upload className="mr-2 h-4 w-4" /> Source PDFs
            </Button>
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="mr-2 h-4 w-4" /> New Catalog
            </Button>
          </div>
        }
      />

      <div className="px-4 sm:px-6 py-4 sm:py-8 space-y-6">
      {/* The first segment of every public catalog URL this workspace owns. It lives here rather
          than in a settings screen nobody visits: this is the only page where it has consequences,
          and a catalog cannot be published without one. */}
      <Card>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">Public address</div>
            <p className="text-xs text-muted-foreground">
              Customers see this in every catalog link you share.
            </p>
          </div>
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            <span className="tabular-nums">/c/</span>
            <Input
              key={handle ?? 'unset'}
              defaultValue={handle ?? ''}
              disabled={savingHandle}
              aria-label="Workspace public handle"
              placeholder="your-brand"
              className="h-9 w-56"
              onBlur={(e) => handleSaveHandle(e.target.value)}
            />
            <span>/catalog-name</span>
          </div>
          {!handle && (
            <span className="text-xs text-destructive">
              Set one before publishing — a catalog has no public URL without it.
            </span>
          )}
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center gap-2 py-12 justify-center text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading catalogs…
        </div>
      ) : catalogs.length === 0 ? (
        <HubEmptyState
          icon={BookOpen}
          title="No Catalogs Yet"
          description="Upload manufacturer PDFs first, then start a new catalog and let the KAI agent build it for you."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={() => setShowCreate(true)}><Plus className="h-4 w-4" />New Catalog</Button>
              <Button variant="outline" onClick={() => navigate('/catalogs/sources')}><Upload className="h-4 w-4" />Upload Source PDFs</Button>
            </div>
          }
        />
      ) : (
        <>
        <div className="dashboard-card !p-0 divide-y divide-hairline overflow-hidden">
          {paginate(catalogs, clampPage(page, catalogs.length)).map((c) => {
            const sectionsCount = c.body_data?.sections?.length || 0;
            const materialsCount = (c.body_data?.sections || []).reduce((acc, s) => acc + (s.materials?.length || 0), 0);
            return (
              <div key={c.id} className="flex items-center gap-4 px-5 py-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-medium text-base truncate">{c.title}</h3>
                      <span className={`text-xs capitalize ${statusTone(c.status)}`}>{humanizeLabel(c.status)}</span>
                      {c.slug && <span className="text-xs text-muted-foreground">/c/{c.slug}</span>}
                    </div>
                    {c.subtitle && <p className="text-sm text-muted-foreground truncate">{c.subtitle}</p>}
                    <div className="flex gap-3 text-xs text-muted-foreground mt-1">
                      <span>{sectionsCount} {sectionsCount === 1 ? 'section' : 'sections'}</span>
                      <span>{materialsCount} {materialsCount === 1 ? 'material' : 'materials'}</span>
                      <span>{c.view_count} {c.view_count === 1 ? 'view' : 'views'}</span>
                      <span>updated {formatDate(c.updated_at)}</span>
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <Button size="sm" variant="outline" onClick={() => navigate(`/catalogs/${c.id}`)}>
                      <Eye className="h-4 w-4" />Open
                    </Button>
                    <HubMoreMenu compact label="More Actions">
                      <DropdownMenuItem onSelect={() => void handleOpenAgent(c)}><MessageSquare />Work on It with the Agent</DropdownMenuItem>
                      {c.status === 'published' && catalogsService.publicPathFor(c.public_handle ?? null, c.slug) && (
                        <DropdownMenuItem onSelect={() => window.open(catalogsService.publicPathFor(c.public_handle ?? null, c.slug)!, '_blank')}><ExternalLink />Open Public Page</DropdownMenuItem>
                      )}
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void handleDelete(c.id)}><Trash2 />Delete</DropdownMenuItem>
                    </HubMoreMenu>
                  </div>
              </div>
            );
          })}
        </div>
        <TablePagination page={clampPage(page, catalogs.length)} total={catalogs.length} onPageChange={setPage} label="catalogs" className="border-t-0 px-0" />
        </>
      )}

      {showCreate && (
        <CreateCatalogModal
          open={showCreate}
          onClose={() => setShowCreate(false)}
          onCreated={(catalog) => {
            setShowCreate(false);
            navigate(`/catalogs/${catalog.id}`);
          }}
        />
      )}
      </div>
    </div>
  );
};
