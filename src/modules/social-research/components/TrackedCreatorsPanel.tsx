import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Trash2, UserPlus, Users } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { socialResearchService, type TrackedCreator } from '../socialResearchService';
import { RESEARCH_PLATFORMS, RESEARCH_PLATFORM_LABELS, type ResearchPlatform } from '../socialResearchVocabulary';
import { figure, KeyNeededState } from './SocialResearchPanel';

export const TrackedCreatorsPanel: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [connected, setConnected] = useState<boolean | null>(null);
  const [creators, setCreators] = useState<TrackedCreator[] | null>(null);
  const [platform, setPlatform] = useState<ResearchPlatform>('tiktok');
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setCreators(await socialResearchService.creators(activeWorkspaceId));
    } catch (e) {
      toast({ title: 'Could not load the creators', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
      setCreators([]);
    }
  }, [activeWorkspaceId, toast]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    void socialResearchService.credential(activeWorkspaceId).then((c) => setConnected(!!c?.enabled)).catch(() => setConnected(false));
    void load();
  }, [activeWorkspaceId, load]);

  const act = async (key: string, work: () => Promise<unknown>, failTitle: string) => {
    setBusy(key);
    try {
      await work();
    } catch (e) {
      toast({ title: failTitle, description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      await load();
      setBusy(null);
    }
  };

  const track = () => {
    if (!activeWorkspaceId || !handle.trim()) return;
    void act('track', async () => {
      await socialResearchService.trackCreator(activeWorkspaceId, platform, handle.trim());
      setHandle('');
    }, 'Creator not tracked');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4 text-primary" /> Creators</CardTitle>
        <CardDescription>
          Follow a competitor or a creator you admire. Their recent posts are read into Research, which is what lets a post be judged against its own creator's median.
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
              id="social-research-handle" className="min-w-0 flex-1" aria-label="Handle or profile link" placeholder="@handle or profile link"
              value={handle} onChange={(e) => setHandle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') track(); }}
            />
            <Button size="sm" onClick={track} disabled={busy !== null || !handle.trim()}>
              {busy === 'track' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <UserPlus className="mr-1.5 h-3.5 w-3.5" />} Track
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {connected === null || creators === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : !connected && creators.length === 0 ? (
          <KeyNeededState />
        ) : creators.length === 0 ? (
          <HubEmptyState
            icon={Users} title="No creators tracked" description="Track a creator to read their recent posts and see which ones beat their usual numbers."
            action={<Button size="sm" onClick={() => document.getElementById('social-research-handle')?.focus()}>Track a creator</Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Creator</TableHead>
                <TableHead>Platform</TableHead>
                <TableHead className="text-right">Followers</TableHead>
                <TableHead className="text-right">Posts</TableHead>
                <TableHead>Last Read</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {creators.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      {c.avatar_url
                        ? <img src={c.avatar_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full object-cover" />
                        : <span className="h-7 w-7 rounded-full bg-surface-sunken" />}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium font-sans">@{c.handle}</span>
                        {c.display_name && <span className="block truncate text-xs text-muted-foreground">{c.display_name}</span>}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>{RESEARCH_PLATFORM_LABELS[c.platform]}</TableCell>
                  <TableCell className="text-right tabular-nums">{figure(c.followers)}</TableCell>
                  <TableCell className="text-right tabular-nums">{figure(c.posts_count)}</TableCell>
                  <TableCell>
                    {c.sync_status === 'failed'
                      ? <Badge variant="error" title={c.sync_error ?? undefined}>Read Failed</Badge>
                      : c.last_synced_at ? formatDate(c.last_synced_at) : <Badge variant="neutral">Not Read Yet</Badge>}
                  </TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" aria-label="Read again" disabled={busy !== null || !connected}
                        onClick={() => void act(c.id, () => socialResearchService.refreshCreator(c.id), 'Creator not refreshed')}>
                        {busy === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                      </Button>
                      <Button size="icon" variant="ghost" aria-label="Stop tracking" disabled={busy !== null}
                        onClick={() => void act(`del-${c.id}`, () => socialResearchService.untrackCreator(c.id), 'Creator not removed')}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};
