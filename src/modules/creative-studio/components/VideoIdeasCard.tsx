import React, { useEffect, useState } from 'react';
import { Clapperboard, List, Loader2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';

import { creativeStudioService, type BrandWebsite, type SavedVideoTemplate, type VideoTemplate } from '../services/creativeStudioService';
import { VIDEO_DETAIL_CHARS, videoNeedsClip, type VideoCopy } from '../videoScene';
import { BrandGapNotice } from './BrandGapNotice';
import { BrandPicker, brandForAgent } from './BrandPicker';
import type { VideoBrand } from './VideoScenePreview';
import { useClipPicker } from './useClipPicker';
import { VideoTemplateCard } from './VideoTemplateCard';

const FIRST = 8;

export interface VideoIdeasData {
  subject?: { kind: string | null; name: string; id: string | null; facts: string[]; colour: string | null; price_on_record: string | null };
  ideas?: Array<{ template: string; name: string; photos: string[]; photo_names?: string[]; needs: string[]; ready: boolean }>;
  video_templates?: Array<{ template: string; saved_id?: string; name: string }>;
}
type Row = { template: string; name: string; saved_id?: string; photos?: string[]; photo_names?: string[]; needs?: string[]; ready?: boolean };

/** The words a preview can show truthfully: the record's own, and the sample's only where it has none. */
function previewCopy(t: VideoTemplate, row: Row, subject: NonNullable<VideoIdeasData['subject']>): VideoCopy {
  const { subhead: _s, price: _p, note: _n, ...sample } = t.sample.copy;
  const facts = subject.facts.filter((f) => f.length <= VIDEO_DETAIL_CHARS);
  const own = row.photo_names ?? (t.details_from === 'facts' && facts.length > 1 ? facts : undefined);
  return {
    ...sample, ...(sample.headline && subject.name ? { headline: subject.name.slice(0, 70) } : {}), ...(own ? { details: own } : {}),
    ...(t.required.includes('subhead') ? { subhead: t.sample.copy.subhead } : {}), ...(t.required.includes('note') ? { note: t.sample.copy.note } : {}),
    ...(t.required.includes('price') ? { price: t.sample.copy.price } : {}),
  };
}

/** Video templates in the chat, playing live; with a record, on that record's own photos. */
export const VideoIdeasCard: React.FC<{ workspaceId: string; data: VideoIdeasData; onAsk: (prompt: string) => void }> = ({ workspaceId, data, onAsk }) => {
  const [loaded, setLoaded] = useState<{ templates: VideoTemplate[]; saved: SavedVideoTemplate[]; brand: VideoBrand; photos: Record<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [site, setSite] = useState<BrandWebsite | null>(null);
  const siteId = site?.id;
  const [clipFor, setClipFor] = useState<Row | null>(null);
  const clips = useClipPicker(workspaceId, (url) => { if (clipFor) ask(clipFor, url); });
  const { subject } = data;
  const rows: Row[] = data.ideas ?? data.video_templates ?? [];
  const refs = JSON.stringify(rows.flatMap((r) => r.photos ?? []));

  useEffect(() => {
    let live = true;
    Promise.all([
      creativeStudioService.listVideoTemplates(), creativeStudioService.listSavedVideoTemplates(workspaceId),
      creativeStudioService.getVideoBrand(workspaceId, siteId), creativeStudioService.signVideoPhotos(JSON.parse(refs) as string[]),
    ]).then(([templates, saved, brand, photos]) => { if (live) setLoaded({ templates, saved, brand, photos }); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [workspaceId, refs, siteId]);

  if (error) return <p className="p-4 text-sm text-destructive">Could not load the video templates: {error}</p>;
  if (!loaded) return <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading videos</p>;
  const known = rows.flatMap((row) => {
    const template = loaded.templates.find((t) => t.slug === row.template);
    return template ? [{ row, template, saved: loaded.saved.find((s) => s.id === row.saved_id) ?? null }] : [];
  });
  if (!known.length) {
    return (
      <HubEmptyState
        icon={Clapperboard} title="No video fits yet"
        action={<Button size="sm" variant="outline" onClick={() => onAsk('Show all video templates.')}><List className="h-4 w-4" />Show All Templates</Button>}
      />
    );
  }

  function ask(row: Row, clip?: string) {
    const about = subject?.name ? ` about ${subject.name}${subject.id ? ` (${subject.kind} ${subject.id}${subject.colour ? `, colour ${subject.colour}` : ''})` : ''}` : '';
    const first = row.needs?.length ? ` First ask me for what it still needs: ${row.needs.join('; ')}.` : subject ? '' : ' First ask me what it is about.';
    onAsk(`Make the "${row.name}" video (template ${row.saved_id ?? row.template})${about}.${brandForAgent(site)}${clip ? ` My clip is ${clip}.` : ''}${first} Then propose the plan with its credit estimate and wait for my approval.`);
  }
  const ready = known.filter((k) => k.row.ready).length;
  const visible = all ? known : known.slice(0, FIRST);
  return (
    <div className="space-y-3 p-4">
      <p className="text-sm text-muted-foreground">
        {subject ? `${ready} of ${known.length} videos can be made now${subject.name ? ` for ${subject.name}` : ''}. Words are examples; the plan shows the final ones.` : 'Point at a video to play it.'}
      </p>
      {clips.input}
      {clips.busy && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Uploading your clip</p>}
      <BrandPicker workspaceId={workspaceId} siteId={siteId} onPick={setSite} />
      <BrandGapNotice brand={loaded.brand} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
        {visible.map(({ row, template, saved }) => {
          const photos = (row.photos ?? []).map((p) => loaded.photos[p]).filter(Boolean);
          const own = subject && photos.length > 0 && photos.length >= template.photos_min;
          return (
            <VideoTemplateCard
              key={row.saved_id ?? row.template} item={{ template, saved }} brand={loaded.brand} useLabel="Make this one" onUse={() => { if (videoNeedsClip(template.scene)) { setClipFor(row); clips.pick(); } else ask(row); }}
              subject={own && row.photo_names?.length !== 1 ? { photos, copy: previewCopy(template, row, subject) } : undefined}
              note={row.needs?.length ? `Needs ${row.needs.join('; ')}` : row.ready ? 'Ready to make' : undefined}
            />
          );
        })}
      </div>
      {known.length > FIRST && !all && <Button size="sm" variant="outline" onClick={() => setAll(true)}><List className="h-4 w-4" />Show All {known.length}</Button>}
    </div>
  );
};
