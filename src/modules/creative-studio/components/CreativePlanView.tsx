import React from 'react';
import { Link } from 'react-router-dom';
import { Captions, Image as ImageIcon, Palette, PencilLine, Video } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { PlatformIcon, platformLabel } from '@/components/core/icons/PlatformIcon';
import { formatNumber } from '@/utils/decimal';
import {
  CREATIVE_ASPECT_LABELS, CREATIVE_ASSET_STATUS_LABELS, CREATIVE_KIND_LABELS, CREATIVE_PLAN_STATUS_LABELS, CREATIVE_REVIEW_LABELS,
  type CreativeAspectRatio, type CreativeReviewCode, type CreativeAssetKind, type CreativeAssetStatus, type CreativeCopyField, type CreativePlanStatus,
} from '../creativeVocabulary';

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
  layout?: Partial<Record<CreativeCopyField | 'preset' | 'template' | 'clip_url', string>> & { model?: unknown };
  reference_image_urls?: string[];
  estimated_credits: number;
  status: CreativeAssetStatus;
  post_id: string | null;
  output_url: string | null;
  output_text: string | null;
  credits_used: number | null;
  error: string | null;
  compliance?: ComplianceReview | null;
}

export interface CreativePlanViewModel {
  id: string;
  title: string;
  status: CreativePlanStatus;
  brief?: Record<string, unknown> | null;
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

const credits = (n: number | null | undefined) => formatNumber(n == null ? null : Number(n));

function AssetResult({ asset, onEdit }: { asset: CreativeAssetView; onEdit?: (asset: CreativeAssetView) => void }) {
  const edit = onEdit && (asset.kind === 'creative' || Boolean(asset.layout?.template)) && asset.status !== 'running' && asset.status !== 'rendering' && (
    <Button variant="outline" size="sm" className="mt-1" onClick={() => onEdit(asset)}><PencilLine className="mr-1 h-3.5 w-3.5" />{asset.kind === 'video' ? 'Edit video' : 'Edit overlay'}</Button>
  );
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
    return (
      <div className="flex flex-col items-start">
        <video src={asset.output_url} className="h-28 w-24 rounded-sm border border-hairline object-cover" controls preload="metadata" />
        {edit}
      </div>
    );
  }
  if (asset.kind === 'caption' && asset.output_text) {
    return <p className="line-clamp-3 max-w-[22rem] whitespace-pre-line text-xs">{asset.output_text}</p>;
  }
  return <div><span className="text-xs text-muted-foreground">{asset.status === 'rendering' ? 'Rendering…' : '—'}</span>{edit}</div>;
}

export const CreativePlanView: React.FC<{
  plan: CreativePlanViewModel;
  showHeader?: boolean;
  onEditCreative?: (asset: CreativeAssetView) => void;
}> = ({ plan, showHeader = true, onEditCreative }) => {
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
                    <span className="line-clamp-3">{a.layout?.headline ? a.layout.headline : a.prompt}</span>
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={ASSET_STATUS_VARIANT[a.status] ?? 'neutral'}>{CREATIVE_ASSET_STATUS_LABELS[a.status] ?? a.status}</Badge>
                  </td>
                  <td className="px-3 py-2"><AssetResult asset={a} onEdit={onEditCreative} /></td>
                  <td className="px-3 py-2 text-right tabular-nums text-xs">
                    {a.credits_used != null ? credits(a.credits_used) : `~${credits(a.estimated_credits)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {posts.length > 0 && (
        <div className="border-t border-hairline px-3 py-2 text-xs text-muted-foreground">
          {posts.length} draft post{posts.length === 1 ? '' : 's'} ready. Nothing is published until you ask the agent to publish or schedule it
          {' '}(<Link className="text-primary underline" to="/profile?tab=social-accounts&section=analytics">Social Accounts</Link>).
        </div>
      )}
    </div>
  );
};
