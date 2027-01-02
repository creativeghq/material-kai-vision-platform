import React from 'react';
import { Link } from 'react-router-dom';
import { Captions, Download, Image as ImageIcon, Eye, MoreHorizontal, Palette, PencilLine, RefreshCw, RectangleVertical, Send, TextQuote, Video, WandSparkles } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { PlatformIcon, platformLabel } from '@/components/core/icons/PlatformIcon';
import { countOf } from '@/utils/countOf';
import { formatNumber } from '@/utils/decimal';
import {
  CREATIVE_ASPECT_LABELS, CREATIVE_ASSET_STATUS_LABELS, CREATIVE_KIND_LABELS, CREATIVE_PLAN_STATUS_LABELS, CREATIVE_REVIEW_LABELS,
  type CreativeAspectRatio, type CreativeReviewCode, type CreativeAssetKind, type CreativeAssetStatus, type CreativeCopyField, type CreativePlanStatus,
} from '../creativeVocabulary';
import { PlanAds } from './PlanAds';
import { asVideoQuality, videoCritiqueState, type VideoQuality, type VideoCritique, type VideoCritiqueField, type VideoOpenings } from '../videoCoach';
import { cleanVideoFilm, VIDEO_COPY_LABELS, VIDEO_STYLE_LABELS, VIDEO_TEMPO_LABELS, type VideoStyle, type VideoTempo } from '../videoScene';

export interface ComplianceReview {
  reviewed_at: string;
  verdict: 'pass' | 'blocked';
  issues: Array<{ code: CreativeReviewCode; detail: string; position?: number }>;
}

export interface CreativeAssetView {
  id: string;
  position: number;
  group: string;
  kind: CreativeAssetKind;
  channel: string;
  aspect_ratio: CreativeAspectRatio | null;
  model: string | null;
  duration_seconds: number | null;
  prompt: string;
  layout?: Partial<Record<CreativeCopyField | 'preset' | 'template' | 'clip_url' | 'clip_of' | 'footage' | 'shape_of' | 'opening_of' | 'voice_text' | 'voice', string>> & { film?: unknown; speech?: unknown; model?: unknown; map?: unknown; focus?: unknown; photos?: string[] };
  reference_image_urls?: string[];
  estimated_credits: number;
  status: CreativeAssetStatus;
  post_id: string | null;
  output_url: string | null;
  output_text: string | null;
  hashtags?: string[];
  credits_used: number | null;
  error: string | null;
  compliance?: ComplianceReview | null;
  product_id?: string | null;
  project_id?: string | null;
  cover_url?: string | null;
  cover_at?: number | null;
  critique?: VideoCritique | null;
  openings?: VideoOpenings | null;
  quality?: VideoQuality | null;
}

export type VideoAction = 'cover' | 'shapes' | 'use' | 'critique' | 'apply' | 'openings' | 'again';

export interface CreativePlanViewModel {
  id: string;
  title: string;
  status: CreativePlanStatus;
  brief?: Record<string, unknown> | null;
  website_id?: string | null;
  estimated_credits: number;
  credits_used: number;
  compliance?: ComplianceReview | null;
  assets: CreativeAssetView[];
}

const KIND_ICON: Record<CreativeAssetKind, React.ComponentType<{ className?: string }>> = {
  caption: Captions,
  image: ImageIcon,
  creative: Palette,
  video: Video,
};

export const PLAN_STATUS_VARIANT: Record<CreativePlanStatus, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  draft: 'warning',
  approved: 'info',
  running: 'info',
  completed: 'success',
  partially_failed: 'error',
  cancelled: 'neutral',
};

const ASSET_STATUS_VARIANT: Record<CreativeAssetStatus, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  planned: 'neutral',
  running: 'info',
  rendering: 'info',
  done: 'success',
  failed: 'error',
  skipped: 'neutral',
  held: 'warning',
};

const CHANGE_LABELS: Record<VideoCritiqueField, string> = { headline: VIDEO_COPY_LABELS.headline, subhead: VIDEO_COPY_LABELS.subhead, cta: VIDEO_COPY_LABELS.cta, tempo: 'Speed', style: 'Style' };

const credits = (n: number | null | undefined) => formatNumber(n == null ? null : Number(n));

type OnVideo = (action: VideoAction, asset: CreativeAssetView) => void;

function VideoMenu({ asset, onVideo }: { asset: CreativeAssetView; onVideo: OnVideo }) {
  const isShape = Boolean(asset.layout?.shape_of);
  const own = asset.layout?.template && !isShape;
  const coached = own && !asset.layout?.film;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button variant="outline" size="icon" className="h-8 w-8" aria-label={`More for video ${asset.position}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {coached && videoCritiqueState(asset.critique ?? null, asset.output_url) === 'none' && <DropdownMenuItem onSelect={() => onVideo('critique', asset)}><Eye className="mr-2 h-4 w-4" />Ask What Would Improve It</DropdownMenuItem>}
        {coached && asset.layout?.headline && <DropdownMenuItem onSelect={() => onVideo('openings', asset)}><TextQuote className="mr-2 h-4 w-4" />Try Other First Lines</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => onVideo('cover', asset)}><ImageIcon className="mr-2 h-4 w-4" />Choose the Cover Picture</DropdownMenuItem>
        {own && <DropdownMenuItem onSelect={() => onVideo('shapes', asset)}><RectangleVertical className="mr-2 h-4 w-4" />Make Other Shapes</DropdownMenuItem>}
        {isShape && <DropdownMenuItem onSelect={() => onVideo('use', asset)}><Send className="mr-2 h-4 w-4" />Use This Shape on the Post</DropdownMenuItem>}
        <DropdownMenuItem asChild><a href={`${asset.output_url}?download`}><Download className="mr-2 h-4 w-4" />Download</a></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CritiqueNote({ asset, onVideo }: { asset: CreativeAssetView; onVideo?: OnVideo }) {
  const note = asset.critique ?? null;
  if (!note || videoCritiqueState(note, asset.output_url) !== 'current') return null;
  return (
    <div className="mt-2 max-w-[18rem] space-y-1 border-t border-hairline pt-2 text-xs">
      <p className="font-medium">{note.keep ? 'The Reviewer Would Publish It' : note.leave_at != null ? `People May Leave at ${note.leave_at}s` : 'What Would Improve It'}</p>
      <p className="text-muted-foreground">{note.note}</p>
      {note.change && <p>{`${CHANGE_LABELS[note.change.field]}: ${note.change.field === 'tempo' ? VIDEO_TEMPO_LABELS[note.change.value as VideoTempo] : note.change.field === 'style' ? VIDEO_STYLE_LABELS[note.change.value as VideoStyle] : `“${note.change.value}”`}`}</p>}
      {note.change && onVideo && (
        <Button variant="outline" size="sm" onClick={() => onVideo('apply', asset)}>
          <WandSparkles className="mr-1 h-3.5 w-3.5" />{`Make This Change${note.apply_credits != null ? ` (${credits(note.apply_credits)} credits)` : ''}`}
        </Button>
      )}
    </div>
  );
}

const qualityOf = (asset: CreativeAssetView) => {
  const q = asVideoQuality(asset.quality);
  return q && q.video_url === asset.output_url ? q : null;
};

function AssetResult({ asset, onEdit, onVideo }: { asset: CreativeAssetView; onEdit?: (asset: CreativeAssetView) => void; onVideo?: OnVideo }) {
  const edit = onEdit && (asset.kind === 'creative' || Boolean(asset.layout?.template)) && asset.status !== 'running' && asset.status !== 'rendering' && (
    <Button variant="outline" size="sm" className="mt-1" onClick={() => onEdit(asset)}><PencilLine className="mr-1 h-3.5 w-3.5" />{asset.layout?.film ? (asset.status === 'planned' ? 'See the Script' : 'Edit Film') : asset.kind === 'video' ? 'Edit Video' : 'Edit Overlay'}</Button>
  );
  if (asset.status === 'held' && asset.kind === 'video' && asset.output_url) {
    return (
      <div className="flex max-w-[18rem] flex-col items-start gap-1">
        <video src={asset.output_url} poster={asset.cover_url ?? undefined} className="h-28 w-24 rounded-sm border border-hairline object-cover" controls preload="metadata" />
        <p className="text-xs text-muted-foreground">{asset.error ?? '—'}</p>
        <div className="flex flex-wrap gap-1">
          {onVideo && <Button variant="outline" size="sm" onClick={() => onVideo('again', asset)}><RefreshCw className="mr-1 h-3.5 w-3.5" />Make It Again</Button>}
          {edit}
          {onVideo && <Button variant="ghost" size="sm" onClick={() => onVideo('use', asset)}><Send className="mr-1 h-3.5 w-3.5" />Use It Anyway</Button>}
        </div>
      </div>
    );
  }
  if (asset.status === 'failed' || asset.status === 'skipped' || asset.status === 'held') {
    return <div><span className="text-xs text-muted-foreground">{asset.error ?? '—'}</span>{edit}</div>;
  }
  if (asset.kind === 'creative' && asset.output_url) {
    return (
      <div className="flex flex-col items-start">
        <a href={asset.output_url} target="_blank" rel="noreferrer">
          <img src={asset.output_url} alt={asset.layout?.headline ?? asset.prompt} className="h-14 w-14 rounded-sm border border-hairline object-cover" />
        </a>
        {edit}
      </div>
    );
  }
  if (asset.kind === 'image' && asset.output_url) {
    return (
      <a href={asset.output_url} target="_blank" rel="noreferrer">
        <img src={asset.output_url} alt={asset.prompt} className="h-14 w-14 rounded-sm border border-hairline object-cover" />
      </a>
    );
  }
  if (asset.kind === 'video' && asset.output_url) {
    const quality = qualityOf(asset);
    return (
      <div className="flex flex-col items-start">
        <video src={asset.output_url} poster={asset.cover_url ?? undefined} className="h-28 w-24 rounded-sm border border-hairline object-cover" controls preload="metadata" />
        <div className="flex items-end gap-1">{edit}{onVideo && <VideoMenu asset={asset} onVideo={onVideo} />}</div>
        {quality?.verdict === 'checking' && <p className="mt-1 max-w-[18rem] text-xs text-muted-foreground" role="status">Checking its quality before it goes on the draft post</p>}
        {(quality?.verdict === 'pass' || quality?.verdict === 'unchecked') && <p className="mt-1 max-w-[18rem] text-xs text-muted-foreground">{quality.verdict === 'pass' ? `Quality check passed, ${quality.score} of 5. ` : ''}{quality.note}</p>}
        <CritiqueNote asset={asset} onVideo={onVideo} />
      </div>
    );
  }
  if (asset.kind === 'caption' && asset.output_text) {
    return (
      <div className="max-w-[22rem] space-y-1 text-xs">
        <p className="line-clamp-3 whitespace-pre-line">{asset.output_text}</p>
        {asset.hashtags && asset.hashtags.length > 0 && <p className="text-muted-foreground">{asset.hashtags.map((t) => `#${t.replace(/^#/, '')}`).join(' ')}</p>}
      </div>
    );
  }
  const lines = onVideo && asset.status === 'planned' && asset.layout?.template && !asset.layout.film && asset.layout.headline && (
    <Button variant="outline" size="sm" className="mt-1" onClick={() => onVideo('openings', asset)}><TextQuote className="mr-1 h-3.5 w-3.5" />Try Other First Lines</Button>
  );
  return <div><span className="text-xs text-muted-foreground">{asset.status === 'rendering' ? 'Rendering…' : '—'}</span>{edit}{lines}</div>;
}

function briefOf(a: CreativeAssetView): string {
  const film = cleanVideoFilm(a.layout?.film);
  if (!film) return a.layout?.headline || a.prompt;
  const filmed = film.shots.filter((s) => s.footage).length;
  return `Premium film, ${countOf(film.shots.length, 'scene')}${filmed ? `, ${filmed} filmed` : ''}: ${film.shots.find((s) => s.copy.headline)?.copy.headline ?? a.prompt}`;
}

export const CreativePlanView: React.FC<{
  plan: CreativePlanViewModel;
  showHeader?: boolean;
  onEditCreative?: (asset: CreativeAssetView) => void;
  onVideo?: OnVideo;
}> = ({ plan, showHeader = true, onEditCreative, onVideo }) => {
  const posts = [...new Set(plan.assets.map((a) => a.post_id).filter(Boolean))];
  return (
    <div className="rounded-md border border-hairline bg-card">
      {showHeader && (
        <div className="flex flex-wrap items-center gap-2 border-b border-hairline px-3 py-2 text-sm">
          <span className="font-medium">{plan.title}</span>
          <Badge variant={PLAN_STATUS_VARIANT[plan.status] ?? 'neutral'}>{CREATIVE_PLAN_STATUS_LABELS[plan.status] ?? plan.status}</Badge>
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
            Estimate {credits(plan.estimated_credits)} credits · Used {credits(plan.credits_used)}
          </span>
        </div>
      )}
      {plan.compliance?.verdict === 'blocked' && (
        <div className="space-y-1 border-b border-hairline px-3 py-2 text-xs">
          <p className="font-medium">The compliance review blocked this plan before anything was generated:</p>
          <ul className="space-y-1">
            {plan.compliance.issues.map((i, n) => (
              <li key={n} className="flex flex-wrap items-center gap-1.5">
                <Badge variant="error">{CREATIVE_REVIEW_LABELS[i.code] ?? i.code}</Badge>
                {i.position != null && <span className="text-muted-foreground">Asset {i.position}</span>}
                <span>{i.detail}</span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">Ask the agent to propose a corrected plan.</p>
        </div>
      )}
      <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="bg-surface-sunken text-[11px] font-semibold text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left">#</th>
              <th className="px-3 py-2 text-left">Post</th>
              <th className="px-3 py-2 text-left">Asset</th>
              <th className="px-3 py-2 text-left">Channel</th>
              <th className="px-3 py-2 text-left">Format</th>
              <th className="px-3 py-2 text-left">Brief</th>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-left">Result</th>
              <th className="px-3 py-2 text-right">Credits</th>
            </tr>
          </thead>
          <tbody>
            {plan.assets.map((a) => {
              const Icon = KIND_ICON[a.kind] ?? ImageIcon;
              return (
                <tr key={a.id} className="border-t border-hairline align-top">
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">{a.position}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{a.group}</td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5"><Icon className="h-3.5 w-3.5" />{CREATIVE_KIND_LABELS[a.kind] ?? a.kind}</span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5"><PlatformIcon platform={a.channel} className="h-3.5 w-3.5" />{platformLabel(a.channel)}</span>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {a.aspect_ratio ? CREATIVE_ASPECT_LABELS[a.aspect_ratio] ?? a.aspect_ratio : '—'}
                    {a.kind === 'video' && a.duration_seconds ? ` · ${a.duration_seconds}s` : ''}
                  </td>
                  <td className="max-w-[18rem] px-3 py-2 text-xs">
                    <span className="line-clamp-3">{briefOf(a)}</span>
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={ASSET_STATUS_VARIANT[a.status] ?? 'neutral'}>{CREATIVE_ASSET_STATUS_LABELS[a.status] ?? a.status}</Badge>
                  </td>
                  <td className="px-3 py-2"><AssetResult asset={a} onEdit={onEditCreative} onVideo={onVideo} /></td>
                  <td className="px-3 py-2 text-right tabular-nums text-xs">
                    {a.credits_used != null ? credits(a.credits_used) : `~${credits(a.estimated_credits)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <PlanAds brief={plan.brief} />
      {posts.length > 0 && (
        <div className="border-t border-hairline px-3 py-2 text-xs text-muted-foreground">
          {posts.length} draft post{posts.length === 1 ? '' : 's'} ready. Nothing is published until you ask the agent to publish or schedule it
          {' '}(<Link className="text-primary underline" to="/profile?tab=social-accounts&section=analytics">Social Accounts</Link>).
        </div>
      )}
    </div>
  );
};
