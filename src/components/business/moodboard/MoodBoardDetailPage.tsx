import React, { useState, useEffect, useMemo } from 'react';
import { humanizeLabel } from '@/utils/humanize';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { getOptimizedImageUrl } from '@/utils/imageUrl';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Trash2,
  Loader2,
  FileText,
  Eye,
  Tag,
  Building2,
  Layers,
  Palette,
  Video,
  Globe,
  Image,
  Link,
  Link2Off,
  LockKeyhole,
  Search,
  CheckCircle2,
  RotateCcw,
  Grid3x3,
  MoreHorizontal,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { Badge } from '@/components/core/ui/badge';
import { PageBreadcrumbs, PageHeader } from '@/components/shared/PageHeader';
import { HubEmptyState, HubMaterialImage, HubOpeningFigures, HubPhoneOpening } from '@/components/core/hub';

import { useToast } from '@/hooks/use-toast';
import { moodboardAPI } from '@/services/moodboardAPI';
import type { MoodBoard, MoodBoardItem } from '@/types/materials';
import { ProductDetailModal } from '@/components/features/products/ProductDetailModal';
import type { Product } from '@/components/features/products/types';
import { PinterestImportModal } from './PinterestImportModal';
import { MoodboardProductSearchModal } from './MoodboardProductSearchModal';
import { RecommendationsService } from '@/services/recommendationsService';
import { createProposalFromMoodboard } from '@/components/business/moodboard/createProposalFromMoodboard';
import { supabase } from '@/integrations/supabase/client';
import { getProductName, getManufacturer } from '@/utils/productMetadata';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { MoodboardSheetsTab } from './MoodboardSheetsTab';
import { MoodboardRoomViewsTab } from './MoodboardRoomViewsTab';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/utils/datetime';
import { PlatformIcon } from '@/components/core/icons/PlatformIcon';
import { getErrorMessage } from '@/utils/errorText';

// ─── Helper: pick the most visually interesting hero image ────────────────────
// Priority: generated images > 3D/VR/video renders > products with rich metadata > first available
function pickHeroImage(items: MoodBoardItem[]): string | null {
  if (items.length === 0) return null;

  // First: prefer generated media images (AI-created, visually rich)
  const generatedImage = items.find((i) => i.media_type === 'image' && i.media_url);
  if (generatedImage?.media_url) return generatedImage.media_url;

  // Second: prefer items whose name/category hints at a 3D or scenic product
  const scenic = items.find((item) => {
    const cat = (item.material?.category || '').toLowerCase();
    const name = (item.material?.name || '').toLowerCase();
    return (
      cat.includes('scene') ||
      cat.includes('interior') ||
      cat.includes('design') ||
      name.includes('3d') ||
      name.includes('render') ||
      name.includes('scene')
    );
  });
  if (scenic?.material?.thumbnail_url) return scenic.material.thumbnail_url;

  // Next: item with notes (curated items tend to be more meaningful)
  const curated = items.find((i) => i.notes && i.material?.thumbnail_url);
  if (curated?.material?.thumbnail_url) return curated.material.thumbnail_url;

  // Fallback: avoid obvious tile-like categories, prefer any other
  const notTile = items.find((i) => {
    const cat = (i.material?.category || '').toLowerCase();
    return (
      i.material?.thumbnail_url &&
      !cat.includes('tile') &&
      !cat.includes('texture')
    );
  });
  if (notTile?.material?.thumbnail_url) return notTile.material.thumbnail_url;

  // Last resort: just take the first one with an image
  return items.find((i) => i.material?.thumbnail_url)?.material?.thumbnail_url ?? null;
}


export const MoodBoardDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') ?? 'products';
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('tab', next);
    if (next !== 'room-views') { p.delete('view'); p.delete('product'); p.delete('new'); }
    setSearchParams(p, { replace: true });
  };

  const [loading, setLoading] = useState(true);
  const [moodboard, setMoodboard] = useState<MoodBoard | null>(null);
  const [items, setItems] = useState<MoodBoardItem[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [creatingProposal, setCreatingProposal] = useState(false);
  const [showPinterestImport, setShowPinterestImport] = useState(false);
  const [showProductSearch, setShowProductSearch] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);

  const [relatedQuotes, setRelatedQuotes] = useState<any[]>([]);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [sharingToggle, setSharingToggle] = useState(false);
  // #410: once a board link goes to a client it is permanent -- forwarded, posted in a group
  // chat, or sent for a project that was cancelled -- and it carries pricing.
  const [rotating, setRotating] = useState(false);

  /** `/board/<address>` — the token when the board has one, its id only while it has not. */
  const shareUrl = (address: string) => `${window.location.origin}/board/${address}`;

  useEffect(() => {
    if (id) loadMoodboardDetails();
  }, [id]);

  const loadMoodboardDetails = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const [boardData, itemsData] = await Promise.all([
        moodboardAPI.getMoodBoard(id),
        moodboardAPI.getMoodBoardItems(id),
      ]);
      setMoodboard(boardData);
      setItems(itemsData);

      // Look up quotes that were created from this moodboard
      if (boardData) {
        try {
          const { data: quotes } = await supabase
            .from('quotes')
            .select('id, quote_number, name, status, created_at')
            .eq('moodboard_id' as any, boardData.id)
            .order('created_at', { ascending: false })
            .limit(20);
          setRelatedQuotes(quotes || []);
        } catch {
          // non-fatal — quotes are optional
        }
      }
    } catch (error) {
      console.error('Error loading moodboard:', error);
      toast({ title: 'Could not load moodboard details', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteMoodboard = async () => {
    if (!moodboard) return;
    if (!confirm(`Delete "${moodboard.title}"? This cannot be undone.`)) return;
    try {
      await moodboardAPI.deleteMoodBoard(moodboard.id);
      toast({ title: 'Deleted', description: `"${moodboard.title}" has been deleted` });
      navigate('/moodboard');
    } catch (error) {
      toast({ title: 'Could not delete moodboard', description: getErrorMessage(error), variant: 'destructive' });
    }
  };

  const handleToggleComplete = async () => {
    if (!moodboard) return;
    const next = moodboard.status === 'completed' ? 'active' : 'completed';
    try {
      await moodboardAPI.setMoodBoardStatus(moodboard.id, next);
      setMoodboard({ ...moodboard, status: next });
      toast({
        title: next === 'completed' ? 'Marked as done' : 'Reopened',
        description: next === 'completed'
          ? 'Generated sheet PDFs will be cleared from storage and rebuilt on demand.'
          : 'Moodboard reopened.',
      });
    } catch (error) {
      toast({ title: 'Could not update status', description: getErrorMessage(error), variant: 'destructive' });
    }
  };

  const handleKeepActive = async () => {
    if (!moodboard) return;
    try {
      await moodboardAPI.keepActive(moodboard.id);
      setMoodboard({ ...moodboard, deletionScheduledAt: null });
      toast({ title: 'Kept active', description: 'This board will no longer be auto-deleted.' });
    } catch (error) {
      toast({ title: 'Could not keep the board active', description: getErrorMessage(error), variant: 'destructive' });
    }
  };

  const handleToggleShare = async () => {
    if (!moodboard) return;
    const newPublic = !moodboard.isPublic;
    setSharingToggle(true);
    try {
      // Through the service, not a direct write: `moodboardAPI.updateMoodBoard` is the ONLY
      // place that emits `moodboard_shared`, so this toggle -- the only way a board is ever made
      // public -- meant the trigger the palette offers could never once fire (#419).
      await moodboardAPI.updateMoodBoard(moodboard.id, { is_public: newPublic });
      let token = moodboard.publicShareToken ?? null;
      if (newPublic) {
        // The board gets an ADDRESS on its first share, so every link ever sent is revocable.
        // Sharing by bare id leaves a permanent one (#410).
        token = await moodboardAPI.ensureShareToken(moodboard.id).catch(() => null);
      }
      setMoodboard({ ...moodboard, isPublic: newPublic, publicShareToken: token });
      if (newPublic) {
        await navigator.clipboard.writeText(shareUrl(token ?? moodboard.id)).catch(() => {});
        toast({ title: 'Board is now public', description: 'Share link copied to clipboard.' });
      } else {
        toast({ title: 'Board is now private' });
      }
    } catch (error) {
      toast({ title: 'Could not update visibility', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setSharingToggle(false);
    }
  };

  const handleCopyShareLink = async () => {
    if (!moodboard) return;
    await navigator.clipboard.writeText(shareUrl(moodboard.publicShareToken ?? moodboard.id)).catch(() => {});
    toast({ title: 'Link copied!' });
  };

  /**
   * Give the board a NEW address. Everything already sent stops working — said plainly before
   * it happens, because it cannot be undone and the old links are out of our hands.
   */
  const handleRotateShareLink = async () => {
    if (!moodboard) return;
    const ok = window.confirm(
      'Issue a new address for this board?\n\n'
      + 'Every link you have already sent stops working immediately — including any a client has '
      + 'forwarded. You will need to send the new link to anyone who should still have access.',
    );
    if (!ok) return;
    setRotating(true);
    try {
      const token = await moodboardAPI.rotatePublicShareToken(moodboard.id);
      setMoodboard({ ...moodboard, publicShareToken: token });
      await navigator.clipboard.writeText(shareUrl(token)).catch(() => {});
      toast({
        title: 'Old links revoked',
        description: 'The board has a new address and it is copied to your clipboard.',
      });
    } catch (e) {
      toast({ title: 'Could not revoke the links', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setRotating(false);
    }
  };

  const handleCreateProposal = async () => {
    if (!moodboard || items.length === 0) {
      toast({ title: 'Error', description: 'Cannot create proposal from an empty moodboard', variant: 'destructive' });
      return;
    }
    setCreatingProposal(true);
    try {
      const { quoteId, itemCount } = await createProposalFromMoodboard(moodboard.id, moodboard.title);
      toast({ title: 'Proposal Created', description: `Quote created with ${itemCount} items` });
      navigate(`/quotes?quote=${quoteId}`);
    } catch (error: any) {
      toast({ title: 'Error', description: error?.message ?? 'Failed to create proposal', variant: 'destructive' });
    } finally {
      setCreatingProposal(false);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    setRemovingId(itemId);
    try {
      await moodboardAPI.removeMoodBoardItem(itemId);
      setItems((prev) => prev.filter((i) => i.id !== itemId));
    } catch (error) {
      toast({ title: 'Could not remove item', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setRemovingId(null);
    }
  };

  const handleProductClick = (item: MoodBoardItem) => {
    if (!item.material) return;
    RecommendationsService.trackClick(item.material.id, { source: 'moodboard', moodboard_id: id });
    const props = item.material.properties as Record<string, any> || {};
    const product: Product = {
      id: item.material.id,
      sku: props.sku || '',
      name: getProductName(item.material),
      description: item.notes || props.description || '',
      category: item.material.category || 'Uncategorized',
      type: props.type || item.material.category || '',
      status: props.status || 'active',
      images: item.material.thumbnail_url
        ? [{ url: item.material.thumbnail_url, alt: item.material.name, isPrimary: true }]
        : [],
      metadata: props,
      properties: props,
      pricing: props.pricing || { retail: 0, wholesale: 0, currency: 'USD' },
      stock: props.stock || { quantity: 0, status: 'unknown', unit: 'unit' },
      tags: props.tags || [],
    };
    setSelectedProduct(product);
    setShowProductModal(true);
  };

  // ─── Computed stats ────────────────────────────────────────────────────────
  const { categories, factories } = useMemo(() => {
    const cats = new Set<string>();
    const facs = new Set<string>();
    for (const item of items) {
      if (item.material?.category) cats.add(item.material.category);
      // Check both properties and metadata, since extraction sources differ
      const mfg =
        getManufacturer((item.material as any)?.metadata) ||
        getManufacturer((item.material as any)?.properties);
      if (mfg) facs.add(mfg);
    }
    return { categories: Array.from(cats), factories: Array.from(facs) };
  }, [items]);

  const materialCount = items.filter((i) => i.material_id).length;
  const heroImage = useMemo(() => pickHeroImage(items), [items]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!moodboard) {
    return (
      <div className="min-h-screen bg-background">
        <PageHeader
          icon={Palette}
          title="Moodboards"
          subtitle="Moodboard not found"
          actions={
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5"
              onClick={() => navigate('/moodboard')}
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Moodboards
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <section className="page-head px-4 pt-3 sm:px-6 sm:pt-7">
        <div className="mb-3 text-sm text-muted-foreground sm:mb-4 sm:text-base">
          <PageBreadcrumbs crumbs={[{ label: 'Moodboards', to: '/moodboard' }, { label: moodboard.title }]} />
        </div>
        {/* An idle board is hard-deleted on a date, so the way to keep it sits above everything. */}
        {moodboard.deletionScheduledAt && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-hairline bg-[hsl(var(--accent-soft))] px-4 py-3 text-sm">
            <p><span className="font-medium">Scheduled for deletion.</span> This board has been idle and will be removed on {formatDate(moodboard.deletionScheduledAt)}.</p>
            <Button size="sm" variant="outline" onClick={handleKeepActive}><CheckCircle2 />Keep Active</Button>
          </div>
        )}
        <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(260px,1fr)_minmax(0,1.6fr)]">
          <HubPhoneOpening icon={Palette}
            title={moodboard.title}
            image={heroImage ? getOptimizedImageUrl(heroImage, 'display') : null}
            meta={[moodboard.isPublic ? 'Public' : 'Private', moodboard.status === 'completed' && 'Done']}
          />
          <HubMaterialImage src={heroImage ? getOptimizedImageUrl(heroImage, 'display') : null}
            className="hidden h-80 w-full rounded-xs sm:grid" iconClassName="h-12 w-12" />
          <div className="flex min-w-0 flex-col">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:hidden">
              <h1 className="min-w-0 break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">{moodboard.title}</h1>
              <Badge variant={moodboard.isPublic ? 'success' : 'neutral'}>{moodboard.isPublic ? 'Public' : 'Private'}</Badge>
              {moodboard.status === 'completed' && <Badge variant="success">Done</Badge>}
            </div>
            {moodboard.description && <p className="mb-4 max-w-[38em] text-base leading-snug sm:mb-0 sm:mt-3 sm:text-lg">{moodboard.description}</p>}
            <div className="flex flex-wrap items-center gap-2 sm:mt-6">
              <Button size="sm" onClick={() => setShowProductSearch(true)}><Search />Add Products</Button>
              {relatedQuotes.length === 0 && (
                <Button size="sm" variant="outline" onClick={handleCreateProposal} disabled={creatingProposal || items.length === 0}>
                  {creatingProposal ? <Loader2 className="animate-spin" /> : <FileText />}Generate Quote
                </Button>
              )}
              {moodboard.isPublic
                ? <Button size="sm" variant="outline" onClick={handleCopyShareLink}><Link />Copy Link</Button>
                : <Button size="sm" variant="outline" onClick={handleToggleShare} disabled={sharingToggle}><Globe />Share</Button>}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" aria-label="More actions"><MoreHorizontal /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setShowPinterestImport(true)}><PlatformIcon platform="pinterest" className="mr-2 h-4 w-4" monochrome />Import from Pinterest</DropdownMenuItem>
                  {moodboard.isPublic && (
                    <DropdownMenuItem disabled={sharingToggle} onSelect={() => void handleToggleShare()}><LockKeyhole className="mr-2 h-4 w-4" />Make Private</DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void handleToggleComplete()}>
                    {moodboard.status === 'completed' ? <RotateCcw className="mr-2 h-4 w-4" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                    <span>
                      <span className="block">{moodboard.status === 'completed' ? 'Reopen' : 'Mark Done'}</span>
                      {moodboard.status !== 'completed' && <span className="block text-xs text-muted-foreground">Sheet PDFs are cleared and rebuild when you open them</span>}
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setSaveTemplateOpen(true)}><Layers className="mr-2 h-4 w-4" />Save as Template</DropdownMenuItem>
                  {/* Offered only once the board has an address to replace. */}
                  {moodboard.isPublic && moodboard.publicShareToken && (
                    <DropdownMenuItem disabled={rotating} onSelect={() => void handleRotateShareLink()}><Link2Off className="mr-2 h-4 w-4" />Revoke Links</DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void handleDeleteMoodboard()}><Trash2 className="mr-2 h-4 w-4" />Delete Moodboard</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <HubOpeningFigures aria-label={`${moodboard.title} in numbers`} className="mt-auto pt-4 sm:pt-6" figures={[
              { label: 'Materials', icon: Layers, value: materialCount },
              ...(items.length > materialCount ? [{ label: 'Media', icon: Image, value: items.length - materialCount }] : []),
              { label: 'Categories', icon: Tag, value: categories.length, note: categories.slice(0, 3).join(', ') + (categories.length > 3 ? ` +${categories.length - 3}` : '') },
              { label: 'Factories', icon: Building2, value: factories.length, note: factories.slice(0, 2).join(', ') + (factories.length > 2 ? ` +${factories.length - 2}` : '') },
              {
                label: 'Quotes', icon: FileText, value: relatedQuotes.length,
                action: relatedQuotes.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" className="-ml-3"><ArrowRight />Open a Quote</Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {relatedQuotes.map((q) => (
                        <DropdownMenuItem key={q.id} onSelect={() => navigate(`/quotes?quote=${q.id}`)}>
                          <span className="min-w-0">
                            <span className="block truncate">{[q.quote_number, q.name].filter(Boolean).join(' · ') || 'Untitled Quote'}</span>
                            <span className="block text-xs text-muted-foreground">{humanizeLabel(q.status)} · {formatDate(q.created_at)}</span>
                          </span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ),
              },
            ]} />
          </div>
        </div>
      </section>

      {/* ── Tabs: Items grid | Tools (presentation-sheet generators) ────────── */}
      <div className="px-4 py-6 sm:px-6">
        <Tabs value={tab} onValueChange={setTab} className="space-y-6">
          <TabsList className="page-tabs">
            <TabsTrigger
              value="products"
              className="flex items-center gap-2"
            >
              <Layers className="h-4 w-4" />
              Items
            </TabsTrigger>
            <TabsTrigger
              value="room-views"
              className="flex items-center gap-2"
            >
              <Grid3x3 className="h-4 w-4" />
              Room Views
            </TabsTrigger>
            <TabsTrigger
              value="sheets"
              className="flex items-center gap-2"
            >
              <FileText className="h-4 w-4" />
              Tools
            </TabsTrigger>
          </TabsList>

          <TabsContent value="products" className="m-0">
            {items.length === 0 ? (
              <HubEmptyState icon={Layers} title="Nothing on this board yet"
                description="Add materials from the catalogue, or bring in a Pinterest board."
                action={<Button onClick={() => setShowProductSearch(true)}><Search />Find Products</Button>} />
            ) : (
              <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {items.map((item) => {
                  const isMedia = !item.material_id && !!item.media_url;
                  const MediaTypeIcon = item.media_type === 'video' ? Video : Image;
                  const name = isMedia ? (item.media_title || 'Generated picture') : (item.material ? getProductName(item.material) : 'Unnamed');
                  const kind = isMedia ? (item.media_type === 'video' ? 'Video' : 'Picture') : item.material?.category;
                  const src = isMedia ? item.media_url : item.material?.thumbnail_url;
                  const picture = isMedia && item.media_type === 'video'
                    ? <video src={item.media_url} className="aspect-square w-full rounded-xs object-cover" muted preload="metadata" />
                    : <HubMaterialImage src={src ? getOptimizedImageUrl(src, 'preview') : null} className="aspect-square w-full rounded-xs" />;
                  return (
                    <li key={item.id} className="min-w-0">
                      {isMedia ? picture : (
                        <button type="button" aria-label={`Open ${name}`} onClick={() => handleProductClick(item)}
                          className="block w-full rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                          {picture}
                        </button>
                      )}
                      <div className="mt-2.5 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="line-clamp-2 break-words text-sm font-medium leading-snug">{name}</p>
                          {kind && (
                            <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                              {isMedia && <MediaTypeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}<span className="truncate">{kind}</span>
                            </p>
                          )}
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Actions for ${name}`} disabled={removingId === item.id}>
                              {removingId === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {!isMedia && <DropdownMenuItem onSelect={() => handleProductClick(item)}><Eye className="mr-2 h-4 w-4" />View Details</DropdownMenuItem>}
                            {!isMedia && item.material_id && user?.id === moodboard.userId && (
                              <DropdownMenuItem onSelect={() => {
                                const p = new URLSearchParams(searchParams);
                                p.set('tab', 'room-views');
                                p.set('product', item.material_id!);
                                p.delete('view');
                                setSearchParams(p, { replace: true });
                              }}><Grid3x3 className="mr-2 h-4 w-4" />See It in a Room</DropdownMenuItem>
                            )}
                            <DropdownMenuItem onSelect={() => void handleRemoveItem(item.id)}><Trash2 className="mr-2 h-4 w-4" />Remove from Moodboard</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="room-views" className="m-0">
            {moodboard && activeWorkspaceId && (
              <MoodboardRoomViewsTab
                key={`${searchParams.get('view') ?? ''}:${searchParams.get('product') ?? ''}:${searchParams.get('new') ?? ''}`}
                workspaceId={activeWorkspaceId}
                moodboardId={moodboard.id}
                moodboardRoomId={moodboard.roomId ?? null}
                productIds={items.map((i) => i.material_id).filter((x): x is string => !!x)}
                canEdit={!!user && user.id === moodboard.userId}
                initialViewId={searchParams.get('view')}
                initialProductId={searchParams.get('product')}
                startNew={searchParams.get('new') === '1'}
                onOpenProduct={(productId) => {
                  const item = items.find((i) => i.material_id === productId);
                  if (item) handleProductClick(item);
                  else toast({ title: 'That product is no longer on this moodboard' });
                }}
              />
            )}
          </TabsContent>

          <TabsContent value="sheets" className="m-0">
            {moodboard && (
              <MoodboardSheetsTab
                moodboardId={moodboard.id}
                moodboardTitle={moodboard.title}
                onOpenRoomViews={() => setTab('room-views')}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* ── Product Detail Modal ──────────────────────────────────────────── */}
      <ProductDetailModal
        product={selectedProduct}
        isOpen={showProductModal}
        onClose={() => { setShowProductModal(false); setSelectedProduct(null); }}
      />

      {/* Pinterest Import Modal */}
      {moodboard && (
        <PinterestImportModal
          isOpen={showPinterestImport}
          onClose={() => setShowPinterestImport(false)}
          moodboardId={moodboard.id}
          moodboardName={moodboard.title}
          onImportComplete={() => { loadMoodboardDetails(); }}
        />
      )}

      {/* Catalog product search → add to this moodboard */}
      {moodboard && (
        <MoodboardProductSearchModal
          open={showProductSearch}
          onClose={() => setShowProductSearch(false)}
          moodboardId={moodboard.id}
          moodboardTitle={moodboard.title}
          existingMaterialIds={items.map((i) => i.material_id).filter((x): x is string => !!x)}
          onAdded={() => { loadMoodboardDetails(); }}
        />
      )}

      {moodboard && (
        <SaveAsTemplateDialog
          entityType="moodboard"
          sourceId={moodboard.id}
          open={saveTemplateOpen}
          onOpenChange={setSaveTemplateOpen}
          defaultTitle={moodboard.title}
        />
      )}
    </div>
  );
};
