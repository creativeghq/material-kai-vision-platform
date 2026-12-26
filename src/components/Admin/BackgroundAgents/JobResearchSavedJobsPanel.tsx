/** Saved/applied job-listing triage for a single job-research agent. */

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Bookmark, CheckCircle2, X, Briefcase, List, TriangleAlert } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
} from '@/components/core/ui/tabs';
import { Skeleton } from '@/components/core/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import {
  jobResearchService, type JobListing, type JobUserAction,
} from '@/services/jobResearchService';
import { formatDistanceToNow } from 'date-fns';
import { statusTone } from '@/utils/statusTone';
import { formatNumber } from '@/utils/decimal';

interface JobResearchSavedJobsPanelProps {
  /** The `tracked_job_id` carried in the background_agents.config blob. */
  trackedJobId: string;
}

const FILTERS = [
  { key: 'saved' as const,    label: 'Saved' },
  { key: 'applied' as const,  label: 'Applied' },
  { key: 'interested' as const, label: 'Interested' },
  { key: 'all' as const,      label: 'All Matches' },
];
type Filter = (typeof FILTERS)[number]['key'];

export function JobResearchSavedJobsPanel({ trackedJobId }: JobResearchSavedJobsPanelProps) {
  const { toast } = useToast();
  const [filter, setFilter] = useState<Filter>('saved');
  const [listings, setListings] = useState<JobListing[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = async () => {
    setLoading(true);
    try {
      const { listings } = await jobResearchService.listListings(trackedJobId, {
        relevance: 'match', days: 90, limit: 200,
      });
      setListings(listings);
    } catch (e: unknown) {
      toast({ title: 'Failed to load saved jobs', description: String(e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (trackedJobId) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedJobId]);

  const filtered = useMemo(() => {
    if (filter === 'all') return listings;
    return listings.filter(l => l.user_action === filter);
  }, [listings, filter]);

  const counts = useMemo(() => ({
    saved:      listings.filter(l => l.user_action === 'saved').length,
    applied:    listings.filter(l => l.user_action === 'applied').length,
    interested: listings.filter(l => l.user_action === 'interested').length,
    all:        listings.length,
  }), [listings]);

  const onMark = async (l: JobListing, action: JobUserAction | null) => {
    try {
      if (action) {
        const updated = await jobResearchService.markListing(l.id, action);
        setListings(prev => prev.map(x => x.id === updated.id ? updated : x));
      } else {
        // Clear: backend doesn't have an unset endpoint today. Re-using markListing with
        // 'dismissed' as a workaround so the row leaves the saved/applied filter.
        const updated = await jobResearchService.markListing(l.id, 'dismissed');
        setListings(prev => prev.map(x => x.id === updated.id ? updated : x));
      }
    } catch (e: unknown) {
      toast({ title: 'Action failed', description: String(e), variant: 'destructive' });
    }
  };

  const onWrongMatch = async (l: JobListing) => {
    const reason = window.prompt(`Why is "${l.title || 'this listing'}" a wrong match?`, '');
    if (reason === null) return;
    try {
      await jobResearchService.correctMatch(l.id, 'mismatch', reason || undefined);
      setListings(prev => prev.filter(x => x.id !== l.id));  // It'll now be filtered out
      toast({ title: 'Recorded. The next refresh takes it into account.' });
    } catch (e: unknown) {
      toast({ title: 'Failed', description: String(e), variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Briefcase className="h-4 w-4 text-[hsl(var(--accent-text))]" aria-hidden="true" />
        Saved and Applied Jobs, Last 90 Days
      </h3>

      <Tabs value={filter} onValueChange={v => setFilter(v as Filter)}>
        <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
          {FILTERS.map(f => (
            <TabsTrigger
              key={f.key}
              value={f.key}
              className="flex items-center gap-2"
            >
              {f.label}
              <span className="tabular-nums opacity-70">{counts[f.key]}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={filter} className="mt-3">
          {filtered.length === 0 ? (
            <HubEmptyState
              icon={Briefcase}
              variant={filter === 'all' ? 'empty' : 'filtered'}
              title={filter === 'all' ? 'No matches in this search yet' : `No jobs marked as ${filter} yet`}
              description={filter === 'all' ? 'Jobs appear here after the search runs.' : 'Mark a job from the list or from the findings in the chat.'}
              action={filter === 'all' || counts.all === 0 ? undefined : <Button size="sm" variant="outline" onClick={() => setFilter('all')}><List className="h-4 w-4" />Show all jobs</Button>}
            />
          ) : (
            <div className="max-h-[420px] overflow-y-auto pr-1">
              {filtered.map(l => (
                <div key={l.id} className="border-b border-hairline py-3">
                  <div className="flex items-start justify-between gap-2">
                    <a
                      href={l.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium hover:underline inline-flex items-start gap-1 min-w-0 flex-1"
                    >
                      <span className="line-clamp-1">{l.title || 'Untitled'}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 mt-0.5 text-muted-foreground" />
                    </a>
                    {l.user_action && (
                      <span className={`text-xs capitalize shrink-0 ${statusTone(l.user_action)}`}>
                        {l.user_action}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>{l.company || '—'}</span>
                    {l.location && <span>· {l.location}</span>}
                    {l.is_remote && <span className="text-foreground">· Remote</span>}
                    {l.salary_annual_min_usd && (
                      <span>· ${formatNumber(l.salary_annual_min_usd)}{l.salary_annual_max_usd ? `–$${formatNumber(l.salary_annual_max_usd)}` : '+'} /yr</span>
                    )}
                    {l.user_action_at && (
                      <span>· marked {formatDistanceToNow(new Date(l.user_action_at), { addSuffix: true })}</span>
                    )}
                  </div>
                  {l.user_notes && (
                    <p className="text-xs text-muted-foreground italic mt-1">{l.user_notes}</p>
                  )}
                  <div className="flex items-center gap-1 mt-2">
                    <Button
                      size="sm"
                      variant="ghost" aria-pressed={l.user_action === 'saved'}
                      className={`${l.user_action === 'saved' ? 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : ''}`}
                      onClick={() => onMark(l, 'saved')}
                    >
                      <Bookmark className="h-3 w-3 mr-1" />Save
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost" aria-pressed={l.user_action === 'applied'}
                      className={`${l.user_action === 'applied' ? 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : ''}`}
                      onClick={() => onMark(l, 'applied')}
                    >
                      <CheckCircle2 className="h-3 w-3 mr-1" />Applied
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"

                      onClick={() => onMark(l, null)}
                      title="Dismiss / Clear status"
                    >
                      <X className="h-3 w-3 mr-1" />Dismiss
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto text-muted-foreground hover:text-[hsl(var(--text-failed))]"
                      onClick={() => onWrongMatch(l)}
                      title="Tell the classifier this was wrong"
                    >
                      <TriangleAlert className="h-3 w-3 mr-1" />Wrong match
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
