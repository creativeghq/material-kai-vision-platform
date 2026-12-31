/**
 * Public Moodboard View
 * Read-only view of a shared moodboard. No auth required.
 * Route: /board/:id
 */

import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Skeleton } from '@/components/core/ui/skeleton';
import { HubMaterialImage } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Palette, ExternalLink, Lock, ArrowRight, FileText, Loader2, Check } from 'lucide-react';
import { HubPhoneOpening } from '@/components/core/hub/HubPhoneOpening';
import { useToast } from '@/hooks/use-toast';
import { moodboardAPI } from '@/services/moodboardAPI';

interface PublicBoard {
  id: string;
  title: string;
  description: string | null;
  is_public: boolean;
  created_at: string;
  /** Derived in SQL from the caller's JWT — the owner's id is not disclosed to a viewer. */
  viewer_is_owner: boolean;
}

interface PublicItem {
  id: string;
  notes: string | null;
  media_url: string | null;
  media_type: string | null;
  material_id: string | null;
  material?: {
    name: string;
    description: string | null;
    thumbnail_url: string | null;
    category: string | null;
    manufacturer: string | null;
  } | null;
}

export default function PublicMoodBoardPage() {
  // The route param is the board's ADDRESS: its share token, or -- only for a board that was
  // never given one -- its id. Reading by id regardless is what made a sent link permanent.
  const { id: shareKey } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [board, setBoard] = useState<PublicBoard | null>(null);
  const [items, setItems] = useState<PublicItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    if (!shareKey) return;
    (async () => {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      setUserId(user?.id ?? null);
      // One DEFINER read. A direct select cannot work here: `moodboards` has no anon SELECT
      // policy, so every visitor who is not the owner saw "not found" on a shared board.
      try {
        const res = await moodboardAPI.getPublicMoodBoard(shareKey);
        if (!res?.board) { setNotFound(true); setLoading(false); return; }
        setBoard(res.board as PublicBoard);
        setItems((res.items as unknown as PublicItem[]) ?? []);
      } catch {
        setNotFound(true);
      }
      setLoading(false);
    })();
  }, [shareKey]);

  const handleRequestQuote = async () => {
    if (!board) return;
    if (!userId) {
      navigate(`/auth?redirect=/board/${shareKey ?? board.id}`);
      return;
    }
    setRequesting(true);
    try {
      await moodboardAPI.requestQuoteFromMoodboard(shareKey ?? board.id);
      setRequested(true);
      toast({
        title: 'Quote requested',
        description: 'The creator has been notified and will follow up with you.',
      });
    } catch (e) {
      toast({
        title: 'Could not request a quote',
        description: e instanceof Error ? e.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setRequesting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background p-6 space-y-4">
        <Skeleton className="h-64 w-full rounded-[var(--radius-panel)]" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {[...Array(8)].map((_, i) => <Skeleton key={i} className="h-48 rounded-[var(--radius-panel)]" />)}
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center space-y-4 p-8">
          <Lock className="h-12 w-12 text-muted-foreground mx-auto" />
          <h1 className="text-primary text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">Board not available</h1>
          <p className="text-muted-foreground text-sm max-w-sm">
            This moodboard is private or doesn't exist. Ask the owner to make it public and share the link again.
          </p>
          <Button className="gap-2" onClick={() => navigate('/')}>
            Go to Dashboard
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  const materialItems = items.filter((i) => i.material_id && i.material);
  const mediaItems = items.filter((i) => i.media_url && !i.material_id);
  const isOwner = board!.viewer_is_owner;
  const heroImage = materialItems.find((i) => i.material?.thumbnail_url)?.material?.thumbnail_url ?? mediaItems.find((i) => i.media_type !== 'video')?.media_url;
  const canRequestQuote = (materialItems.length > 0 || mediaItems.length > 0) && !isOwner;

  const RequestQuoteButton = ({ className = '' }: { className?: string }) => (
    <Button
      className={`gap-2 ${className}`}
      onClick={handleRequestQuote}
      disabled={requesting || requested}
    >
      {requested ? (
        <Check className="h-4 w-4" />
      ) : requesting ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <FileText className="h-4 w-4" />
      )}
      {requested ? 'Quote Requested' : userId ? 'Request a Quote' : 'Sign in to Request a Quote'}
    </Button>
  );

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-[1380px] space-y-7 px-4 pb-7 pt-3 sm:space-y-9 sm:px-6 sm:pt-7">
        <header>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-base text-muted-foreground"><Palette className="h-[18px] w-[18px] text-primary" /> Materials Hub</span>
            <Button variant="outline" size="sm" onClick={() => navigate('/auth')}><ExternalLink className="h-4 w-4" /> Create Your Own</Button>
          </div>
          <div className="mt-3 sm:hidden">
            <HubPhoneOpening icon={Palette} image={heroImage} title={board!.title} meta={[`${items.length} item${items.length !== 1 ? 's' : ''}`]} />
          </div>
          <h1 className="mt-4 hidden sm:block text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{board!.title}</h1>
          {board!.description && <p className="mt-3 max-w-[38em] text-base">{board!.description}</p>}
          <p className="mt-2 hidden text-sm text-muted-foreground sm:block">{items.length} item{items.length !== 1 ? 's' : ''}</p>
          {canRequestQuote && <RequestQuoteButton className="mt-5" />}
        </header>

        {materialItems.length > 0 && (
          <section>
            <h2 className="mb-4 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Materials <span className="text-muted-foreground">{materialItems.length}</span></h2>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
              {materialItems.map((item, i) => (
                <li key={item.id} className={`min-w-0 ${i === 0 && materialItems.length > 3 ? 'col-span-2 row-span-2' : ''}`}>
                  <HubMaterialImage src={item.material?.thumbnail_url ?? null} className="aspect-square w-full rounded-xs" />
                  <p className="mt-3 line-clamp-2 text-base font-medium leading-snug">{item.material!.name}</p>
                  {item.material?.category && <p className="text-sm text-muted-foreground">{item.material.category}</p>}
                  {item.notes && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.notes}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {mediaItems.length > 0 && (
          <section>
            <h2 className="mb-4 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">
              Media <span className="text-muted-foreground">{mediaItems.length}</span>
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {mediaItems.map((item) => (
                <div key={item.id} className="min-w-0">
                  {item.media_type === 'video' ? (
                    <video src={item.media_url!} controls className="aspect-[4/3] w-full rounded-xs object-cover" />
                  ) : (
                    <img src={item.media_url!} alt="Media" className="aspect-[4/3] w-full rounded-xs object-cover" loading="lazy" />
                  )}
                  {item.notes && (
                    <p className="pt-2 text-sm text-muted-foreground">{item.notes}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {items.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">
            This moodboard is empty.
          </div>
        )}

        {/* Footer CTA */}
        <div className="text-center py-8 border-t border-hairline space-y-3">
          {canRequestQuote && (
            <div className="pb-4">
              <p className="text-sm text-muted-foreground mb-3">
                Like these materials? Request a quote from the creator.
              </p>
              <RequestQuoteButton />
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            Create your own moodboards and discover materials on Materials Hub
          </p>
          <Button variant="outline" className="gap-2" onClick={() => navigate('/auth')}>
            <Palette className="h-4 w-4" />
            Get Started Free
          </Button>
        </div>
      </div>
    </div>
  );
}
