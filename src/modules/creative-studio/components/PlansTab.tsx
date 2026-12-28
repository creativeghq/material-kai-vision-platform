import React, { useCallback, useEffect, useState } from 'react';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Sparkles } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState } from '@/components/core/hub';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';

import { CREATIVE_PLAN_STATUS_LABELS, type CreativePlanStatus } from '../creativeVocabulary';
import { creativeStudioService, type PlanSummary } from '../services/creativeStudioService';
import { CreativeOverlayDialog } from './CreativeOverlayDialog';
import { PlanVideoDialog } from './PlanVideoDialog';
import { VideoCoverDialog } from './VideoCoverDialog';
import { VideoShapesDialog } from './VideoShapesDialog';
import { CreativePlanView, PLAN_STATUS_VARIANT, type VideoAction, type CreativeAssetView, type CreativePlanViewModel } from './CreativePlanView';

export const AGENT_PLAN_LINK = '/agent-hub?capability=creative-studio&quickstart=creative-studio:Plan%20a%20campaign';

const credits = (n: number | null) => formatNumber(n == null ? null : Number(n));

export const PlansTab: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [plans, setPlans] = useState<PlanSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<CreativePlanViewModel | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [editing, setEditing] = useState<CreativeAssetView | null>(null);

  const [videoTool, setVideoTool] = useState<{ action: VideoAction; asset: CreativeAssetView } | null>(null);
  const closeEditor = useCallback(() => setEditing(null), []);
  const closeTool = useCallback(() => setVideoTool(null), []);

  const load = useCallback(async () => {
    setError(null);
    try { setPlans(await creativeStudioService.listPlans(workspaceId)); } catch (e) { setError((e as Error).message); }
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const openId = open?.id;
  const rendering = (open?.assets ?? []).filter((a) => a.status === 'rendering' && a.layout?.template).map((a) => a.id).join(',');
  useEffect(() => {
    if (!openId || !rendering) return;
    let live = true;
    const timer = setInterval(() => {
      void Promise.all(rendering.split(',').map((id) => creativeStudioService.videoStatus(id))).then(async (all) => {
        const settled = all.filter((s) => s.status !== 'rendering');
        if (!live || !settled.length) return;
        const problem = settled.find((s) => s.status === 'failed' || s.attach_error);
        if (problem) toast({ title: 'Video not finished', description: problem.error ?? problem.attach_error, variant: 'destructive' });
        const next = await creativeStudioService.getPlan(workspaceId, openId);
        if (live) setOpen(next);
      }).catch(() => undefined);
    }, 5000);
    return () => { live = false; clearInterval(timer); };
  }, [openId, rendering, workspaceId, toast]);

  const openPlan = async (id: string) => {
    setOpening(id);
    try { setOpen(await creativeStudioService.getPlan(workspaceId, id)); } catch (e) { setError((e as Error).message); } finally { setOpening(null); }
  };

  const onVideo = (action: VideoAction, asset: CreativeAssetView) => {
    if (action !== 'use') { setVideoTool({ action, asset }); return; }
    creativeStudioService.useVideoOnPost(asset.id)
      .then(() => toast({ title: 'Draft post changed', description: 'It now carries this shape of the video.' }))
      .catch((e: Error) => toast({ title: 'Draft post not changed', description: e.message, variant: 'destructive' }));
  };

  if (open) {
    const saved = () => openPlan(open.id);
    const groupImage = (asset: CreativeAssetView) => open.assets.find((a) => a.group === asset.group && a.kind === 'image' && a.status === 'done')?.output_url ?? null;
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={() => setOpen(null)}><ArrowLeft className="mr-1 h-4 w-4" />All plans</Button>
        <CreativePlanView plan={open} onEditCreative={setEditing} onVideo={onVideo} />
        {videoTool?.action === 'cover' && <VideoCoverDialog asset={videoTool.asset} onClose={closeTool} onSaved={saved} />}
        {videoTool?.action === 'shapes' && <VideoShapesDialog workspaceId={workspaceId} asset={videoTool.asset} groupImage={groupImage(videoTool.asset)} onClose={closeTool} onSaved={saved} />}
        {editing?.layout?.template && (
          <PlanVideoDialog
            workspaceId={workspaceId} asset={editing} groupImage={groupImage(editing)} onClose={closeEditor} onSaved={saved}
          />
        )}
        <CreativeOverlayDialog asset={editing?.layout?.template ? null : editing} onClose={closeEditor} onSaved={saved} />
        {open.status === 'draft' && (
          <p className="text-xs text-muted-foreground">This plan is waiting for approval. Approve it in the agent conversation that proposed it, or ask the agent to approve plan {open.title}.</p>
        )}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Campaign Plans</CardTitle>
          <CardDescription>Each plan lists what will be generated and its credit estimate. Nothing runs until it is approved.</CardDescription>
        </div>
      </CardHeader>
      {error ? (
        <p className="px-6 pb-6 text-sm text-destructive">Could not load the plans: {error}</p>
      ) : plans === null ? (
        <div className="flex items-center gap-2 px-6 pb-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading plans</div>
      ) : plans.length === 0 ? (
        <HubEmptyState
          icon={Sparkles}
          title="No campaign plans yet"
          description="Give the agent a brief and it proposes the captions, images and videos to make, with the credit estimate."
          action={<Button asChild size="sm"><Link to={AGENT_PLAN_LINK}><Sparkles className="h-4 w-4" />Plan a campaign</Link></Button>}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Plan</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Assets</TableHead>
              <TableHead className="text-right">Done</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead className="text-right">Estimate</TableHead>
              <TableHead className="text-right">Credits Used</TableHead>
              <TableHead>Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginate(plans, clampPage(page, plans.length)).map((p) => {
              const status = (p.status ?? 'draft') as CreativePlanStatus;
              return (
                <TableRow key={p.id ?? ''} className="cursor-pointer" onClick={() => p.id && void openPlan(p.id)}>
                  <TableCell className="font-medium">
                    {opening === p.id && <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />}{p.title}
                  </TableCell>
                  <TableCell><Badge variant={PLAN_STATUS_VARIANT[status] ?? 'neutral'}>{CREATIVE_PLAN_STATUS_LABELS[status] ?? status}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{p.asset_count ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.done_count ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.failed_count ? p.failed_count : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{credits(p.estimated_credits)}</TableCell>
                  <TableCell className="text-right tabular-nums">{credits(p.credits_used)}</TableCell>
                  <TableCell className="text-muted-foreground">{p.created_at ? formatDate(p.created_at) : '—'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {plans && <TablePagination page={clampPage(page, plans.length)} total={plans.length} onPageChange={setPage} label="plans" />}
    </Card>
  );
};
