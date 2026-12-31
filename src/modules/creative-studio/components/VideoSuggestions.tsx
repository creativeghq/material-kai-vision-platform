import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clapperboard, ImageOff, List } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { usePermissions } from '@/hooks/usePermissions';
import { formatDate } from '@/utils/datetime';
import { buildCreateVideoUrl } from '@/utils/testOnRoom';

import { creativeStudioService, type BrandWebsite, type VideoSuggestion } from '../services/creativeStudioService';
import { brandForAgent } from './BrandPicker';

const FIRST = 4;

/** New products and finished projects with no video yet; hidden when there are none. */
export const VideoSuggestions: React.FC<{ workspaceId: string; site: BrandWebsite | null }> = ({ workspaceId, site }) => {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [rows, setRows] = useState<VideoSuggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let live = true;
    creativeStudioService.videoSuggestions(workspaceId)
      .then((next) => { if (live) setRows(next); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [workspaceId]);

  if (error) return <p className="text-sm text-destructive">Could not read what has no video yet: {error}</p>;
  if (!rows.length || !can('agent.use')) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Waiting for a Video</CardTitle>
        <CardDescription>New products and finished projects from the last 60 days.</CardDescription>
      </CardHeader>
      <ul className="divide-y divide-hairline border-t border-hairline">
        {(all ? rows : rows.slice(0, FIRST)).map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-6 py-2">
            {r.image_url
              ? <img src={r.image_url} alt="" loading="lazy" className="h-10 w-10 rounded-sm border border-hairline object-cover" />
              : <span className="flex h-10 w-10 items-center justify-center rounded-sm bg-surface-sunken"><ImageOff className="h-4 w-4 text-muted-foreground" /></span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{r.name}</span>
              <span className="block text-xs text-muted-foreground">{r.kind === 'product' ? 'New product' : 'Finished project'}, {formatDate(r.since)}</span>
            </span>
            <Button size="sm" variant="outline" onClick={() => navigate(buildCreateVideoUrl(r.kind, r.id, r.name, brandForAgent(site)))}><Clapperboard className="h-4 w-4" />Make a Video</Button>
          </li>
        ))}
      </ul>
      {!all && rows.length > FIRST && (
        <div className="border-t border-hairline px-6 py-2"><Button size="sm" variant="ghost" onClick={() => setAll(true)}><List className="h-4 w-4" />Show All {rows.length}</Button></div>
      )}
    </Card>
  );
};
