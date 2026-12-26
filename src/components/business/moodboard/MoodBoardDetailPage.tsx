import React, { useState, useEffect, useMemo } from 'react';
import { humanizeLabel } from '@/utils/humanize';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { getOptimizedImageUrl } from '@/utils/imageUrl';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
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
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { Badge } from '@/components/core/ui/badge';
import { PageHeader } from '@/components/shared/PageHeader';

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
      toast({ title: 'Error', description: 'Failed to load moodboard details', variant: 'destructive' });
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
    } catch {
      toast({ title: 'Error', description: 'Failed to delete moodboard', variant: 'destructive' });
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
    } catch {
      toast({ title: 'Error', description: 'Failed to update status', variant: 'destructive' });
    }
  };

  const handleKeepActive = async () => {
    if (!moodboard) return;
    try {
      await moodboardAPI.keepActive(moodboard.id);
      setMoodboard({ ...moodboard, deletionScheduledAt: null });
      toast({ title: 'Kept active', description: 'This board will no longer be auto-deleted.' });
    } catch {
      toast({ title: 'Error', description: 'Could not keep the board active', variant: 'destructive' });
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
    } catch {
      toast({ title: 'Error', description: 'Failed to update visibility', variant: 'destructive' });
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
    } catch {
      toast({ title: 'Error', description: 'Failed to remove item', variant: 'destructive' });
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
              Back to moodboards
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* ── Standard Page Header ──────────────────────────────────────────── */}
      <PageHeader
        icon={Palette}
        title="Moodboards"
        subtitle="Organize and curate your favourite materials"
        actions={
          <>
            {/* Reuse this board's slots on the next client (#322). */}
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setSaveTemplateOpen(true)}
            >
              <Layers className="h-4 w-4" />
              Save as template
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5"
              onClick={() => navigate('/moodboard')}
            >
              <ArrowLeft className="h-4 w-4" />
              All moodboards
            </Button>
          </>
        }
      />

      {/* At-risk banner — a dormant board scheduled for hard-deletion, with an in-app rescue so the
          user isn't silently deleted after missing the email/bell warnings. */}
      {moodboard.deletionScheduledAt && (
        <div className="mt-4 mx-2 sm:mx-4 rounded-xl border border-primary/40 bg-[hsl(var(--accent-soft))] px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-sm">
            <span className="font-medium text-[hsl(var(--accent-text))]">Scheduled for deletion</span>{' '}
            <span className="text-muted-foreground">— this board has been idle and will be removed on {formatDate(moodboard.deletionScheduledAt)}.</span>
          </div>
          <Button size="sm" variant="outline" onClick={handleKeepActive}>Keep active</Button>
        </div>
      )}

      {/* ── Hero Section ─────────────────────────────────────────────────── */}
      {/* Fixed 240px on mobile clipped the title off the top: the bottom-anchored
          content block holds an h1 + 2-line description + a wrapping badge row
          that runs 3-4 rows deep at 390px. Below `sm` the hero grows with its
          content and the copy sits in normal flow under the image instead. */}
      <div className="mt-4 mx-2 sm:mx-4 relative rounded-2xl min-h-[240px] sm:h-[380px] overflow-hidden">
        {/* Background image */}
        {heroImage ? (
          <img
            src={getOptimizedImageUrl(heroImage, 'display')}
            alt={moodboard.title}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0" style={{ background: 'var(--brand-gradient)' }} />
        )}

        {/* Dark gradient overlay — guarantees a contrast floor over any background (image or gradient).
            Bottom scrim for the title/stats, top scrim for the controls, plus a mid-floor so the
            bright middle of the brand gradient can't wash out white text. */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-black/30 to-transparent" />

        {/* Top-right controls */}
        {/* Three labelled pill buttons anchored right grow LEFTWARD — without a
            wrap + width cap they ran off the card edge at 390px. */}
        <div className="absolute top-4 right-4 flex max-w-[calc(100%-2rem)] flex-wrap items-center justify-end gap-2 sm:max-w-none sm:flex-nowrap">
          {/* Share / visibility toggle */}
          <Button
            variant="ghost"
            size="sm"
            className={`gap-1.5 bg-black/35 backdrop-blur-sm ${
              moodboard.isPublic
                ? 'text-white hover:text-white hover:bg-black/50'
                : 'text-white hover:text-white hover:bg-black/50'
            }`}
            onClick={handleToggleShare}
            disabled={sharingToggle}
            title={moodboard.isPublic ? 'Public — click to make private' : 'Private — click to make public'}
          >
            {moodboard.isPublic ? <Globe className="h-3.5 w-3.5" /> : <LockKeyhole className="h-3.5 w-3.5" />}
            {moodboard.isPublic ? 'Public' : 'Private'}
          </Button>

          {/* Copy link (only when public) */}
          {moodboard.isPublic && (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 bg-black/35 text-white hover:text-white hover:bg-black/50 backdrop-blur-sm"
              onClick={handleCopyShareLink}
              title="Copy share link"
            >
              <Link className="h-3.5 w-3.5" />
              Copy link
            </Button>
          )}

          {/* Revoke — offered only once the board HAS an address to replace, so it is a decision
              rather than a guess about what is currently shared. */}
          {moodboard.isPublic && moodboard.publicShareToken && (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 bg-black/35 text-white hover:text-white hover:bg-black/50 backdrop-blur-sm"
              onClick={handleRotateShareLink}
              disabled={rotating}
              title="Issue a new address and revoke every link already sent"
            >
              <Link2Off className="h-3.5 w-3.5" />
              Revoke links
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            className={`gap-1.5 bg-black/35 backdrop-blur-sm ${
              moodboard.status === 'completed'
                ? 'text-white hover:text-white hover:bg-black/50'
                : 'text-white hover:text-white hover:bg-black/50'
            }`}
            onClick={handleToggleComplete}
            title={moodboard.status === 'completed'
              ? 'Completed — click to reopen'
              : 'Mark as done (frees generated sheet PDFs; they rebuild on open)'}
          >
            {moodboard.status === 'completed'
              ? <><RotateCcw className="h-3.5 w-3.5" />Reopen</>
              : <><CheckCircle2 className="h-3.5 w-3.5" />Mark done</>}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 bg-black/35 text-white hover:text-white hover:bg-black/50 backdrop-blur-sm"
            onClick={handleDeleteMoodboard}
            title="Delete this moodboard"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
        </div>

        {/* Hero content — bottom aligned */}
        <div className="relative pt-28 sm:pt-0 sm:absolute sm:bottom-0 sm:left-0 sm:right-0 px-4 sm:px-8 pb-4 sm:pb-7">
          {/* Title + description */}
          <h1 className="text-[length:var(--text-page-title)] font-light text-white mb-1 tracking-tight drop-shadow-lg">
            {moodboard.title}
          </h1>
          {moodboard.description && (
            <p className="text-white/70 text-sm mb-4 max-w-2xl line-clamp-2">
              {moodboard.description}
            </p>
          )}

          {/* Stats row */}
          <div className="flex flex-wrap items-center gap-2 mb-5">
            <Badge className="bg-black/40 text-white border-white/25 backdrop-blur-sm gap-1.5 px-3 py-1">
              <Layers className="h-3 w-3" />
              {items.length} {items.length === 1 ? 'material' : 'materials'}
            </Badge>

            {categories.length > 0 && (
              <Badge className="bg-black/40 text-white border-white/25 backdrop-blur-sm gap-1.5 px-3 py-1">
                <Tag className="h-3 w-3" />
                {categories.slice(0, 3).join(', ')}
                {categories.length > 3 && ` +${categories.length - 3}`}
              </Badge>
            )}

            {factories.length > 0 && (
              <Badge className="bg-black/40 text-white border-white/25 backdrop-blur-sm gap-1.5 px-3 py-1">
                <Building2 className="h-3 w-3" />
                {factories.length} {factories.length === 1 ? 'factory' : 'factories'}
              </Badge>
            )}

            {relatedQuotes.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="flex items-center gap-1.5 px-3 py-1 bg-black/40 text-white border border-white/25 backdrop-blur-sm text-xs font-medium hover:bg-black/55 transition-colors">
                  <FileText className="h-3 w-3" />
                  {relatedQuotes.length} {relatedQuotes.length === 1 ? 'quote' : 'quotes'}
                </DropdownMenuTrigger>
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
            ) : (
              <button
                onClick={handleCreateProposal}
                disabled={creatingProposal || items.length === 0}
                className="flex items-center gap-1.5 px-3 py-1 bg-black/40 text-white border border-white/25 backdrop-blur-sm text-xs font-medium hover:bg-black/55 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {creatingProposal ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <FileText className="h-3 w-3" />
                )}
                Generate Quote
              </button>
            )}

            {/* Add Products (catalog search) */}
            <button
              onClick={() => setShowProductSearch(true)}
              className="flex items-center gap-1.5 px-3 py-1 bg-black/40 text-white border border-white/25 backdrop-blur-sm text-xs font-medium hover:bg-black/55 transition-colors"
            >
              <Search className="h-3 w-3" />
              Add Products
            </button>

            {/* Pinterest Import */}
            <button
              onClick={() => setShowPinterestImport(true)}
              className="flex items-center gap-1.5 px-3 py-1 bg-black/40 text-white border border-white/25 backdrop-blur-sm text-xs font-medium hover:bg-black/55 transition-colors"
            >
              <PlatformIcon platform="pinterest" className="h-3 w-3" monochrome />
              Import from Pinterest
            </button>
          </div>
        </div>
      </div>

      {/* ── Tabs: Items grid | Tools (presentation-sheet generators) ────────── */}
      <div className="px-3 sm:px-6 py-4 sm:py-8">
        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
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
          <div className="dashboard-card rounded-2xl p-12 text-center">
            <p className="text-muted-foreground mb-4">No products in this moodboard yet</p>
            <Button onClick={() => setShowProductSearch(true)}>
              <Search className="h-4 w-4 mr-2" />
              Find products
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {items.map((item) => {
              const isMedia = !item.material_id && !!item.media_url;
              const { media_url: mediaUrl, media_type: mediaType, media_title: mediaTitle } = item;

              const MediaTypeIcon = mediaType === 'video' ? Video : Image;

              return (
                <div key={item.id} className="group relative rounded-xl overflow-hidden bg-muted aspect-square shadow-sm">
                  {/* Thumbnail */}
                  {isMedia ? (
                    mediaType === 'image' && mediaUrl ? (
                      <img
                        src={getOptimizedImageUrl(mediaUrl, 'preview')}
                        alt={mediaTitle || 'Generated image'}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : mediaType === 'video' && mediaUrl ? (
                      <video
                        src={mediaUrl}
                        className="w-full h-full object-cover"
                        muted
                        preload="metadata"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-tile gap-2">
                        <MediaTypeIcon className="h-10 w-10 text-muted-foreground" />
                        <span className="text-xs text-muted-foreground font-medium">No preview</span>
                      </div>
                    )
                  ) : item.material?.thumbnail_url ? (
                    <img
                      src={getOptimizedImageUrl(item.material.thumbnail_url, 'preview')}
                      alt={item.material.name || 'Product'}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-muted">
                      <Layers className="h-8 w-8 text-muted-foreground/40" />
                    </div>
                  )}

                  {/* Media type badge */}
                  {isMedia && mediaType && (
                    <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-medium">
                      <MediaTypeIcon className="h-3 w-3" />
                      {mediaType === 'video' ? 'Video' : 'Image'}
                    </div>
                  )}

                  {/* Name tag at bottom */}
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-2.5 py-2 translate-y-full group-hover:translate-y-0 transition-transform duration-200">
                    <p className="text-white text-xs font-medium line-clamp-1">
                      {isMedia ? (mediaTitle || 'Generated Media') : (item.material ? getProductName(item.material) : 'Unnamed')}
                    </p>
                    {!isMedia && item.material?.category && (
                      <p className="text-white/60 text-[10px] line-clamp-1">{item.material.category}</p>
                    )}
                  </div>

                  {/* Hover action overlay */}
                  <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors duration-200 flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100">
                    {!isMedia && (
                      <button
                        className="w-9 h-9 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow-lg transition-colors"
                        title="View details"
                        onClick={(e) => { e.stopPropagation(); handleProductClick(item); }}
                      >
                        <Eye className="h-4 w-4 text-[hsl(var(--ink))]" />
                      </button>
                    )}
                    {!isMedia && item.material_id && user?.id === moodboard?.userId && (
                      <button
                        className="w-9 h-9 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow-lg transition-colors"
                        title="See it in a room"
                        aria-label="See it in a room"
                        onClick={(e) => {
                          e.stopPropagation();
                          const p = new URLSearchParams(searchParams);
                          p.set('tab', 'room-views');
                          p.set('product', item.material_id!);
                          p.delete('view');
                          setSearchParams(p, { replace: true });
                        }}
                      >
                        <Grid3x3 className="h-4 w-4 text-[hsl(var(--ink))]" />
                      </button>
                    )}
                    <button
                      className="w-9 h-9 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow-lg transition-colors"
                      title="Remove from moodboard"
                      onClick={(e) => { e.stopPropagation(); handleRemoveItem(item.id); }}
                      disabled={removingId === item.id}
                    >
                      {removingId === item.id ? (
                        <Loader2 className="h-4 w-4 text-[hsl(var(--text-failed))] animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4 text-[hsl(var(--text-failed))]" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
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
