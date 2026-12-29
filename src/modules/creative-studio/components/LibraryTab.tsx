import React, { useEffect, useMemo, useState } from 'react';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { Link } from 'react-router-dom';
import { Images, Loader2, List } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState, HubTabNav, type HubTabItem } from '@/components/core/hub';
import { PlatformIcon, platformLabel } from '@/components/core/icons/PlatformIcon';

import { CREATIVE_ASPECT_LABELS, CREATIVE_KIND_LABELS, type CreativeAssetKind } from '../creativeVocabulary';
import { creativeStudioService, type LibraryAsset } from '../services/creativeStudioService';
import { AGENT_PLAN_LINK } from './PlansTab';

type Filter = 'all' | CreativeAssetKind;
const FILTERS: HubTabItem[] = [
  { id: 'all', label: 'All' },
  { id: 'creative', label: 'Branded Creatives' },
  { id: 'image', label: 'Images' },
  { id: 'video', label: 'Videos' },
  { id: 'caption', label: 'Captions' },
];

const FRAME = 'block aspect-square w-full bg-surface-sunken';

function Preview({ asset }: { asset: LibraryAsset }) {
  if ((asset.kind === 'image' || asset.kind === 'creative') && asset.output_url) {
    return <img src={asset.output_url} alt={asset.prompt} className={`${FRAME} object-contain`} loading="lazy" />;
  }
  if (asset.kind === 'video' && asset.output_url) {
    return <video src={asset.output_url} className={`${FRAME} object-contain`} controls muted preload="metadata" />;
  }
  return (
    <div className={`${FRAME} overflow-y-auto p-4`} tabIndex={0} role="region" aria-label={`Caption from ${asset.plan_title}`}>
      <p className="whitespace-pre-line break-words text-sm">{asset.output_text ?? '—'}</p>
    </div>
  );
}

export const LibraryTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const [assets, setAssets] = useState<LibraryAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);

  useEffect(() => {
    let live = true;
    creativeStudioService.listLibrary(workspaceId)
      .then((rows) => { if (live) setAssets(rows); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [workspaceId]);

  const shown = useMemo(() => (assets ?? []).filter((a) => filter === 'all' || a.kind === filter), [assets, filter]);

  return (
    <Card>
      <CardHeader className="space-y-2">
        <div>
          <CardTitle>Library</CardTitle>
          <CardDescription>Every caption, image and video your plans produced.</CardDescription>
        </div>
        <HubTabNav items={FILTERS} activeId={filter} onSelect={(id) => setFilter(id as Filter)} aria-label="Library filter" />
      </CardHeader>
      {error ? (
        <p className="px-6 pb-6 text-sm text-destructive">Could not load the library: {error}</p>
      ) : assets === null ? (
        <div className="flex items-center gap-2 px-6 pb-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading the library</div>
      ) : assets.length === 0 ? (
        <HubEmptyState
          icon={Images}
          title="Nothing generated yet"
          description="Approve a campaign plan and what it makes lands here."
          action={<Button asChild size="sm"><Link to={AGENT_PLAN_LINK}><Images className="h-4 w-4" />Plan a campaign</Link></Button>}
        />
      ) : shown.length === 0 ? (
        <HubEmptyState
          icon={Images}
          variant="filtered"
          title={`No ${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} yet`}
          action={<Button size="sm" variant="outline" onClick={() => setFilter('all')}><List className="h-4 w-4" />Show all</Button>}
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-4 px-6 pb-6 pt-4">
          {paginate(shown, clampPage(page, shown.length, 24), 24).map((a) => (
            <div key={a.id} className="overflow-hidden rounded-md border border-hairline bg-card">
              <Preview asset={a} />
              <div className="space-y-1 border-t border-hairline p-3">
                <p className="truncate text-sm font-medium" title={a.plan_title}>{a.plan_title}</p>
                <div className="flex min-w-0 items-center gap-1.5 text-xs">
                  <PlatformIcon platform={a.channel} className="h-3.5 w-3.5" />
                  <span>{platformLabel(a.channel)}</span>
                  <span className="truncate text-muted-foreground">
                    · {CREATIVE_KIND_LABELS[a.kind]}{a.aspect_ratio ? ` · ${CREATIVE_ASPECT_LABELS[a.aspect_ratio] ?? a.aspect_ratio}` : ''}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {shown.length > 0 && <TablePagination page={clampPage(page, shown.length, 24)} pageSize={24} total={shown.length} onPageChange={setPage} label="assets" />}
    </Card>
  );
};
