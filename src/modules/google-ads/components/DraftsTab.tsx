import React, { useCallback, useEffect, useState } from 'react';
import { FilePlus, Plus } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';
import { formatDate } from '@/utils/datetime';

import type { GoogleAdsDraftStatus } from '../campaignSpec';
import { errorSentence, googleAdsService, type GoogleAdsDraft } from '../services/googleAdsService';
import { DraftEditor } from './DraftEditor';
import {
  ConfirmDialog, LoadError, LoadingBlock, NotConnected, NUM_CELL, NUM_HEAD, RowActions, isUsable, money,
  type GoogleAdsTabContext,
} from './shared';

const DRAFT_STATUS: Record<GoogleAdsDraftStatus, { label: string; variant: 'neutral' | 'info' | 'success' | 'warning' | 'error' }> = {
  draft: { label: 'Draft', variant: 'neutral' },
  launching: { label: 'Launching', variant: 'info' },
  launched: { label: 'Launched', variant: 'success' },
  launch_unknown: { label: 'Outcome Unknown', variant: 'warning' },
  failed: { label: 'Failed', variant: 'error' },
};

type Editing = { draft: GoogleAdsDraft | null } | null;

export const DraftsTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const usable = isUsable(ctx.connection);
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<GoogleAdsDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<GoogleAdsDraft | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setDrafts(await googleAdsService.listDrafts(ctx.workspaceId));
    } catch (e) {
      setError(errorSentence(e));
    } finally {
      setLoading(false);
    }
  }, [ctx.workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const refreshQuietly = useCallback(() => { void load(true); }, [load]);

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await googleAdsService.deleteDraft(ctx.workspaceId, deleting.id);
      toast({ title: 'Draft deleted' });
      setDeleting(null);
      void load(true);
    } catch (e) {
      toast({ title: 'Could not delete the draft', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (!usable) return <NotConnected ctx={ctx} />;

  if (editing) {
    return (
      <DraftEditor
        key={editing.draft?.id ?? 'new'}
        ctx={ctx}
        draft={editing.draft}
        onClose={() => setEditing(null)}
        onChanged={refreshQuietly}
      />
    );
  }

  const currency = ctx.connection?.currency_code;
  const newButton = <Button onClick={() => setEditing({ draft: null })}><Plus /> New Campaign Draft</Button>;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Campaign Drafts</CardTitle>
          <CardDescription>Search campaigns prepared here. A draft costs nothing and reaches Google only when it is launched, paused.</CardDescription>
        </div>
        {drafts.length > 0 && newButton}
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <LoadingBlock text="Loading drafts" />
        ) : error ? (
          <LoadError what="the drafts" message={error} onRetry={() => { void load(); }} />
        ) : drafts.length === 0 ? (
          <HubEmptyState
            icon={FilePlus}
            title="No campaign drafts yet"
            description="A draft holds a whole Search campaign: budget, bidding, targeting, keywords and ads. Google checks it before anything is created."
            action={newButton}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className={NUM_HEAD}>Daily Budget</TableHead>
                <TableHead className={NUM_HEAD}>Ad Groups</TableHead>
                <TableHead className={NUM_HEAD}>Issues</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {drafts.map((draft) => {
                const status = DRAFT_STATUS[draft.status] ?? DRAFT_STATUS.draft;
                const errors = draft.issues.filter((i) => i.level === 'error').length;
                const editable = draft.status === 'draft' || draft.status === 'failed';
                return (
                  <TableRow key={draft.id}>
                    <TableCell>
                      <button type="button" className="font-medium text-primary hover:underline" onClick={() => setEditing({ draft })}>
                        {draft.name}
                      </button>
                    </TableCell>
                    <TableCell><Badge variant={status.variant}>{status.label}</Badge></TableCell>
                    <TableCell className={NUM_CELL}>{draft.spec.daily_budget > 0 ? money(draft.spec.daily_budget, currency) : '—'}</TableCell>
                    <TableCell className={NUM_CELL}>{draft.spec.ad_groups.length}</TableCell>
                    <TableCell className={NUM_CELL}>
                      {draft.issues.length === 0
                        ? '—'
                        : <Badge variant={errors > 0 ? 'error' : 'warning'}>{draft.issues.length}</Badge>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(draft.updated_at, { withTime: true })}</TableCell>
                    <TableCell>
                      <RowActions
                        label={`Actions for ${draft.name}`}
                        actions={[
                          { label: editable ? 'Edit' : 'Open', onSelect: () => setEditing({ draft }) },
                          ...(draft.status === 'launched' ? [{ label: 'Open Performance', onSelect: () => ctx.goToTab('google') }] : []),
                          ...(editable ? [{ label: 'Delete', onSelect: () => setDeleting(draft), destructive: true }] : []),
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => { if (!open) setDeleting(null); }}
        title="Delete this draft?"
        confirmLabel="Delete Draft"
        destructive
        busy={busy}
        onConfirm={() => { void remove(); }}
      >
        <p>“{deleting?.name}” was never launched, so nothing changes in Google Ads. The draft itself cannot be recovered.</p>
      </ConfirmDialog>
    </Card>
  );
};
