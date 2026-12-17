import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Play, Square } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubStatGrid, HubStatTile } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { timeAgo } from '@/utils/datetime';
import { pageFamiliesService, type PageCheckState } from '@/services/seo/pageFamiliesService';

/**
 * Website → Check pages: whether each listed URL still answers, redirects or is gone, and what it
 * declares itself to be. Runs only when pressed (or on the owner's own schedule), in batches while the page is open.
 */
export const PageCheckCard: React.FC<{ websiteId: string; onChecked?: () => void }> = ({ websiteId, onChecked }) => {
  const { toast } = useToast();
  const [state, setState] = useState<PageCheckState | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; remaining: number | null } | null>(null);
  const stop = useRef(false);

  const load = useCallback(async () => {
    try { setState(await pageFamiliesService.pageCheck(websiteId)); } catch { setState(null); }
  }, [websiteId]);
  useEffect(() => { void load(); }, [load]);

  const run = async () => {
    stop.current = false;
    setRunning(true);
    const since = new Date().toISOString();
    let done = 0;
    try {
      for (;;) {
        const r = await pageFamiliesService.runPageCheck(websiteId, since);
        done += r.checked;
        setProgress({ done, remaining: r.remaining });
        if (stop.current || r.checked === 0 || !r.remaining) break;
      }
      toast({ title: stop.current ? 'Page check paused' : 'Page check finished', description: `${done.toLocaleString()} pages checked.` });
    } catch (e: any) {
      toast({ title: 'Page check stopped', description: e.message, variant: 'destructive' });
    } finally {
      setRunning(false);
      await load();
      onChecked?.();
    }
  };

  const unchecked = state ? Math.max(state.listed - state.checked, 0) : null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Page Check</CardTitle>
          <CardDescription>
            Asks every page in the sitemap whether it still answers, redirects or is gone, and reads what it declares itself to be (product, collection, article).
            No credits — it reads the pages straight from the site. Runs only when you press it, or on the schedule you set under Reports → Schedules.
            {state?.last_checked_at ? ` Last check ${timeAgo(state.last_checked_at)}.` : ' Never run.'}
            {state?.listed_at ? ` Sitemap last read ${timeAgo(state.listed_at)}.` : ''}
          </CardDescription>
        </div>
        {running ? (
          <Button size="sm" variant="outline" onClick={() => { stop.current = true; }}>
            <Square className="mr-1 h-4 w-4" /> Stop
          </Button>
        ) : (
          <Button size="sm" onClick={run}><Play className="mr-1 h-4 w-4" /> Check pages</Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {running && progress && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {progress.done.toLocaleString()} checked{progress.remaining != null ? `, ${progress.remaining.toLocaleString()} to go` : ''} — keep this page open.
          </p>
        )}
        {state && (
          <HubStatGrid>
            <HubStatTile label="Listed in Sitemap" help="Pages the site's sitemap listed at its latest read. The note counts those Page Check has never visited." value={state.listed.toLocaleString()} note={unchecked ? `${unchecked.toLocaleString()} never checked` : undefined} />
            <HubStatTile label="Live" help="Known pages that answered normally at their last Page Check, whether or not the sitemap still lists them." value={state.live.toLocaleString()} />
            <HubStatTile label="Redirected" help="Known pages that redirected elsewhere at their last Page Check. They are not counted as pages of the site." value={state.redirected.toLocaleString()} note={state.listed_redirected ? `${state.listed_redirected.toLocaleString()} still listed in the sitemap` : state.redirected ? 'Not counted as pages' : undefined} />
            <HubStatTile label="Gone" help="Known pages that no longer exist (not found or removed) at their last Page Check." value={state.gone.toLocaleString()} note={state.listed_gone ? `${state.listed_gone.toLocaleString()} still listed in the sitemap` : undefined} />
            <HubStatTile label="Page Type Read" help="Pages whose structured data declared what they are (product, collection, article), read during Page Check." value={state.typed.toLocaleString()} />
          </HubStatGrid>
        )}
        {state && state.listed_redirected + state.listed_gone > 0 && (
          <p className="text-sm text-amber-800 dark:text-amber-300">
            The sitemap lists {(state.listed_redirected + state.listed_gone).toLocaleString()} URLs that redirect or no longer exist. A sitemap should list only pages that answer — remove them on the site.
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default PageCheckCard;
