import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CopyMinus, FilePlus2, FileWarning, FileX2, PenLine, RefreshCw, ScanSearch, Target, TrendingUp, Wrench, type LucideIcon } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubIconTile } from '@/components/core/hub/HubIconTile';
import { HubSection } from '@/components/core/hub/HubSection';
import { supabase } from '@/integrations/supabase/client';
import { formatNumber } from '@/utils/decimal';
import { useLaunchQuickStart } from './dashboardPrimitives';
import { KeywordActions } from './KeywordActions';

export interface WebsiteOpportunity {
  kind: string;
  subject: string;
  subject_kind: string;
  affected: number;
  reason: string;
  evidence: Record<string, unknown>;
  score: number;
  status: string;
}

const KIND_LABEL: Record<string, string> = {
  quick_win: 'Quick Win',
  refresh: 'Refresh',
  consolidate: 'Consolidate',
  new_page: 'New page',
  not_crawled: 'Not crawled',
  crawled_not_indexed: 'Crawled, not indexed',
  fix_page: 'Fix Page',
};

const KIND_ICON: Record<string, LucideIcon> = {
  quick_win: TrendingUp, refresh: RefreshCw, consolidate: CopyMinus, new_page: FilePlus2,
  not_crawled: ScanSearch, crawled_not_indexed: FileX2, fix_page: FileWarning,
};

/** Which dashboard tab acts on each kind. */
export const OPPORTUNITY_TAB: Record<string, string> = {
  quick_win: 'gsc',
  refresh: 'articles',
  consolidate: 'gsc/cannibalisation',
  new_page: 'articles',
  not_crawled: 'health/crawl',
  crawled_not_indexed: 'health/crawl',
  fix_page: 'health/pages',
};

const ACTION_LABEL: Record<string, string> = {
  quick_win: 'Search Console',
  refresh: 'Articles',
  consolidate: 'Cannibalisation',
  new_page: 'Write it',
  not_crawled: 'Crawl',
  crawled_not_indexed: 'Crawl',
  fix_page: 'Pages',
};

/** Websites → Overview: the top of get_website_opportunities, one action per row. */
export const WebsiteOpportunitiesCard: React.FC<{ websiteId: string; onOpenTab?: (tab: string) => void }> = ({ websiteId, onOpenTab }) => {
  const launchQuickStart = useLaunchQuickStart();
  const [rows, setRows] = useState<WebsiteOpportunity[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const { data, error: rpcErr } = await supabase.rpc('get_website_opportunities' as never, { p_website_id: websiteId } as never);
    if (rpcErr) { setError(rpcErr.message); setRows([]); return; }
    setRows((data ?? []) as WebsiteOpportunity[]);
  }, [websiteId]);

  useEffect(() => { void load(); }, [load]);

  const actionable = (rows ?? []).filter((r) => r.status === 'ok').slice(0, 10);
  const unavailable = (rows ?? []).filter((r) => r.status !== 'ok');

  return (
    <HubSection icon={Wrench} title="What to Do Next">
      <p className="-mt-2 mb-2 text-sm text-muted-foreground">
        Ranked from Search Console, the crawl, your articles and your competitors. Each row says why it is here.
      </p>
      {rows === null ? (
        <div className="h-56 animate-pulse rounded-xl bg-card" />
      ) : error ? (
        <p className="py-4 text-base text-muted-foreground">Could not rank the opportunities: {error}</p>
      ) : actionable.length === 0 ? (
        <p className="py-4 text-base text-muted-foreground">
          Nothing actionable from the data collected so far{unavailable.length ? '. The notes below say what is missing' : ''}.
        </p>
      ) : actionable.map((o, i) => (
        <div key={`${o.kind}-${o.subject}-${i}`} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b sm:max-xl:flex-nowrap 2xl:flex-nowrap border-hairline py-3">
          <HubIconTile icon={KIND_ICON[o.kind] ?? Target} />
          <div className="min-w-0 flex-[1_1_16rem]">
            <div className="break-words text-base leading-snug">
              {o.subject}
              {o.affected > 1 && <span className="ml-1.5 text-sm text-muted-foreground tabular-nums">×{formatNumber(o.affected)}</span>}
            </div>
            <p className="text-sm text-muted-foreground"><Badge variant="neutral" className="mr-2">{KIND_LABEL[o.kind] ?? o.kind}</Badge>{o.reason}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:pl-[52px]">
          {o.subject_kind === 'query' && <KeywordActions websiteId={websiteId} keyword={o.subject} />}
          {o.kind === 'new_page' ? (
            <Button size="sm" variant="outline" className="shrink-0"
              onClick={() => launchQuickStart('seo-article', 'Generate full article', websiteId, o.subject)}>
              <PenLine className="h-4 w-4" />{ACTION_LABEL.new_page}
            </Button>
          ) : onOpenTab && OPPORTUNITY_TAB[o.kind] && (
            <Button size="sm" variant="outline" className="shrink-0" onClick={() => onOpenTab(OPPORTUNITY_TAB[o.kind])}>
              <ArrowRight className="h-4 w-4" />{ACTION_LABEL[o.kind]}
            </Button>
          )}
          </div>
        </div>
      ))}
      {unavailable.length > 0 && (
        <div className="space-y-1 pt-4 text-sm text-muted-foreground">
          {unavailable.map((u, i) => (
            <div key={`${u.kind}-${i}`}>
              <span className="font-medium text-foreground">{KIND_LABEL[u.kind] ?? u.kind}:</span> {u.reason}
            </div>
          ))}
        </div>
      )}
    </HubSection>
  );
};
