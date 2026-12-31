import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bookmark, BookmarkCheck, Instagram, Loader2, Search, Telescope, List } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState, HubSection } from '@/components/core/hub';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import {
  socialResearchService, SocialResearchError, type ResearchPost, type ResearchThresholds,
} from '../socialResearchService';
import { ResearchPostDialog } from './ResearchPostDialog';
import { getErrorMessage } from '@/utils/errorText';

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const figure = (n: number | null) => (n === null ? '—' : compact.format(n));

/** Instagram's picture links expire. */
export const hideBroken = (e: React.SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.visibility = 'hidden'; };

export const needsInstagram = (e: unknown) => e instanceof SocialResearchError && (e.code === 'instagram_not_connected' || e.code === 'facebook_login_needed');

export const InstagramNeededState: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    try {
      window.location.assign(await socialResearchService.connectInstagram(activeWorkspaceId));
    } catch (e) {
      toast({ title: 'Not connected', description: getErrorMessage(e), variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <HubEmptyState
      icon={Instagram}
      title="Connect Instagram through Facebook"
      description="Research reads public posts through your own Instagram business or creator account. It must be linked to a Facebook Page."
      action={<Button size="sm" onClick={() => void connect()} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Instagram className="h-4 w-4" />}Connect Instagram</Button>}
    />
  );
};

export const SocialResearchPanel: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [connected, setConnected] = useState<boolean | null>(null);
  const [posts, setPosts] = useState<ResearchPost[] | null>(null);
  const [thresholds, setThresholds] = useState<ResearchThresholds | null>(null);
  const [query, setQuery] = useState('');
  const [savedOnly, setSavedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const r = await socialResearchService.posts(activeWorkspaceId, savedOnly ? { saved: true } : {});
      setPosts(r.posts);
      setThresholds(r.thresholds);
    } catch (e) {
      toast({ title: 'Could not load the posts', description: getErrorMessage(e), variant: 'destructive' });
      setPosts([]);
    }
  }, [activeWorkspaceId, savedOnly, toast]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    void socialResearchService.instagramConnected(activeWorkspaceId).then(setConnected).catch(() => setConnected(false));
    void load();
  }, [activeWorkspaceId, load]);

  const search = async () => {
    if (!activeWorkspaceId || !query.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await socialResearchService.search(activeWorkspaceId, query.trim());
      const used = r.hashtags_used_7_days !== null && r.hashtags_limit_7_days !== null
        ? ` ${r.hashtags_used_7_days} of ${r.hashtags_limit_7_days} hashtags used in the last 7 days.` : '';
      setNote(`${r.found === 0 ? `Instagram returned no posts for #${r.hashtag}.` : `${r.found} posts for #${r.hashtag}.`}${used}`);
      await load();
    } catch (e) {
      if (needsInstagram(e)) setConnected(false);
      toast({ title: 'The search failed', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const toggleSaved = async (p: ResearchPost) => {
    try {
      await socialResearchService.save(p.id, !p.saved);
      await load();
    } catch (e) {
      toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' });
    }
  };

  const open = useMemo(() => posts?.find((p) => p.id === openId) ?? null, [posts, openId]);

  return (
    <HubSection icon={Telescope} title="Research">
      <div className="-mt-2 mb-6 space-y-4">
        <p className="max-w-[80ch] text-sm text-muted-foreground">
          See the top and newest public Instagram posts for a hashtag. Instagram allows 30 different hashtags in 7 days, and does not say who posted or how many views a post has.
          {thresholds && ` For reels of a creator you follow, Viral means ${figure(thresholds.viral_views)} views or more, and an outlier beats the creator's median by ${thresholds.outlier_multiple}x.`}
        </p>
        {connected && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="social-research-query" className="min-w-0 flex-1 basis-full sm:basis-0" aria-label="Hashtag" placeholder="#bathroomtiles"
              value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void search(); }}
            />
            <Button size="sm" onClick={() => void search()} disabled={busy || !query.trim()}>
              {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Search className="mr-1.5 h-3.5 w-3.5" />} Search
            </Button>
            <Button size="sm" variant={savedOnly ? 'secondary' : 'outline'} onClick={() => setSavedOnly((v) => !v)}>
              <BookmarkCheck className="mr-1.5 h-3.5 w-3.5" /> Saved
            </Button>
          </div>
        )}
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
        {connected === null || posts === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : !connected && posts.length === 0 ? (
          <InstagramNeededState />
        ) : posts.length === 0 ? (
          savedOnly
            ? <HubEmptyState variant="filtered" title="No saved posts" description="Save a post from a search to keep it here." action={<Button size="sm" variant="outline" onClick={() => setSavedOnly(false)}><List className="h-4 w-4" />Show All Posts</Button>} />
            : <HubEmptyState icon={Telescope} title="No research yet" description="Search a hashtag to see what already works for it." action={<Button size="sm" onClick={() => document.getElementById('social-research-query')?.focus()}><Search className="h-4 w-4" />Search a Hashtag</Button>} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Post</TableHead>
                <TableHead className="text-right">Views</TableHead>
                <TableHead className="text-right">Likes</TableHead>
                <TableHead className="text-right">Comments</TableHead>
                <TableHead className="text-right">Engagement</TableHead>
                <TableHead>Verdict</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {posts.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="max-w-md">
                    <button type="button" className="flex w-full items-center gap-3 text-left" onClick={() => setOpenId(p.id)}>
                      {p.thumbnail_url
                        ? <img src={p.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBroken} className="h-12 w-9 shrink-0 rounded-sm object-cover" />
                        : <span className="h-12 w-9 shrink-0 rounded-sm bg-surface-sunken" />}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{p.author_handle ? `@${p.author_handle}` : `#${p.search_query ?? 'instagram'}`}</span>
                        <span className="block truncate text-xs text-muted-foreground">{p.caption ?? 'No caption'}</span>
                      </span>
                    </button>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{figure(p.views)}</TableCell>
                  <TableCell className="text-right tabular-nums">{figure(p.likes)}</TableCell>
                  <TableCell className="text-right tabular-nums">{figure(p.comments)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.engagement_rate === null ? '—' : `${(p.engagement_rate * 100).toFixed(1)}%`}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      {p.is_viral && <Badge variant="success">Viral</Badge>}
                      {p.is_outlier && <Badge variant="info">{p.vs_median}x Median</Badge>}
                      {p.decode_status === 'ok' && <Badge variant="neutral">Decoded</Badge>}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Button size="icon" variant="ghost" aria-label={p.saved ? 'Remove from saved' : 'Save post'} onClick={() => void toggleSaved(p)}>
                      {p.saved ? <BookmarkCheck className="h-4 w-4 text-primary" /> : <Bookmark className="h-4 w-4" />}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      <ResearchPostDialog post={open} onClose={() => setOpenId(null)} onChanged={load} />
    </HubSection>
  );
};
