import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, BookmarkCheck, KeyRound, Loader2, Search, Telescope } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import {
  socialResearchService, SocialResearchError, type ResearchPost, type ResearchThresholds,
} from '../socialResearchService';
import { RESEARCH_PLATFORMS, RESEARCH_PLATFORM_LABELS, type ResearchPlatform } from '../socialResearchVocabulary';
import { ResearchPostDialog } from './ResearchPostDialog';

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const figure = (n: number | null) => (n === null ? '—' : compact.format(n));

export const KeyNeededState: React.FC = () => (
  <HubEmptyState
    icon={KeyRound}
    title="Connect your ScrapeCreators key"
    description="Social Research reads public posts through your own ScrapeCreators account. There is no shared key."
    action={<Button asChild size="sm"><Link to="/profile?tab=keys&section=social">Connect the key</Link></Button>}
  />
);

export const SocialResearchPanel: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [connected, setConnected] = useState<boolean | null>(null);
  const [posts, setPosts] = useState<ResearchPost[] | null>(null);
  const [thresholds, setThresholds] = useState<ResearchThresholds | null>(null);
  const [platform, setPlatform] = useState<ResearchPlatform>('tiktok');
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
      toast({ title: 'Could not load the posts', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
      setPosts([]);
    }
  }, [activeWorkspaceId, savedOnly, toast]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    void socialResearchService.credential(activeWorkspaceId).then((c) => setConnected(!!c?.enabled)).catch(() => setConnected(false));
    void load();
  }, [activeWorkspaceId, load]);

  const search = async () => {
    if (!activeWorkspaceId || !query.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const isUrl = /^https?:\/\//i.test(query.trim());
      if (isUrl) {
        const r = await socialResearchService.lookup(activeWorkspaceId, query.trim());
        await load();
        setOpenId(r.post_id);
      } else {
        const r = await socialResearchService.search(activeWorkspaceId, platform, query.trim());
        setNote(r.kept === 0
          ? `${r.found} posts found for "${query.trim()}", none above the view and comment minimums.`
          : `${r.kept} of ${r.found} posts kept${r.views_unknown ? `; ${r.views_unknown} have no view count from ${RESEARCH_PLATFORM_LABELS[platform]}` : ''}. ${r.provider_credits_used} ScrapeCreators ${r.provider_credits_used === 1 ? 'credit' : 'credits'} used.`);
        await load();
      }
    } catch (e) {
      if (e instanceof SocialResearchError && e.code === 'key_not_configured') setConnected(false);
      toast({ title: 'The search failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const toggleSaved = async (p: ResearchPost) => {
    try {
      await socialResearchService.save(p.id, !p.saved);
      await load();
    } catch (e) {
      toast({ title: 'Not saved', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  };

  const open = useMemo(() => posts?.find((p) => p.id === openId) ?? null, [posts, openId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Telescope className="h-4 w-4 text-primary" /> Research</CardTitle>
        <CardDescription>
          Find public videos that already perform for a keyword, or paste a post link to study one.
          {thresholds && ` Viral means ${figure(thresholds.viral_views)} views or more; an outlier beats its creator's median by ${thresholds.outlier_multiple}x.`}
        </CardDescription>
        {connected && (
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Select value={platform} onValueChange={(v) => setPlatform(v as ResearchPlatform)}>
              <SelectTrigger className="w-36" aria-label="Platform"><SelectValue /></SelectTrigger>
              <SelectContent>
                {RESEARCH_PLATFORMS.map((p) => <SelectItem key={p} value={p}>{RESEARCH_PLATFORM_LABELS[p]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input
              id="social-research-query" className="min-w-0 flex-1" aria-label="Keyword or post link" placeholder="Keyword, #hashtag or a post link"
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
        {note && <p className="pt-1 text-xs text-muted-foreground">{note}</p>}
      </CardHeader>
      <CardContent>
        {connected === null || posts === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : !connected && posts.length === 0 ? (
          <KeyNeededState />
        ) : posts.length === 0 ? (
          savedOnly
            ? <HubEmptyState variant="filtered" title="No saved posts" description="Save a post from a search to keep it here." action={<Button size="sm" variant="outline" onClick={() => setSavedOnly(false)}>Show all posts</Button>} />
            : <HubEmptyState icon={Telescope} title="No research yet" description="Search a keyword to see what already works for it." action={<Button size="sm" onClick={() => document.getElementById('social-research-query')?.focus()}>Search a keyword</Button>} />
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
                        ? <img src={p.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-12 w-9 shrink-0 rounded-sm object-cover" />
                        : <span className="h-12 w-9 shrink-0 rounded-sm bg-surface-sunken" />}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{p.author_handle ? `@${p.author_handle}` : 'Unknown creator'} · {RESEARCH_PLATFORM_LABELS[p.platform]}</span>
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
                      {p.views === null && <Badge variant="neutral">Views Unknown</Badge>}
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
      </CardContent>
      <ResearchPostDialog post={open} onClose={() => setOpenId(null)} onChanged={load} />
    </Card>
  );
};
