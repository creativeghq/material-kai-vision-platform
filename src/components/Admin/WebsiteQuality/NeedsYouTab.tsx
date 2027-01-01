import React, { useCallback, useEffect, useState } from 'react';
import { Check, CheckCheck, HelpCircle, Undo2, X } from 'lucide-react';

import { HubDataTable, HubEmptyState, HubLoadFailed, type HubColumn } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { websiteQualityService, type NeedAnswer, type WebsiteNeed } from '@/services/websiteQualityService';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

const DECISIONS: Record<string, { yes: string; no: string }> = {
  price_move: { yes: 'Use the new price', no: 'Keep the old price' },
  new_colour: { yes: 'Add to the Page', no: 'Not a New Colour' },
  fact_conflict: { yes: 'Use this fact', no: 'Keep the website as it is' },
};
const ANSWER: Record<NeedAnswer, string> = { accept: 'Accepted, Used by the Next Run', reject: 'Refused', done: 'Seen To' };

export const NeedsYouTab: React.FC = () => {
  const { toast } = useToast();
  const [needs, setNeeds] = useState<WebsiteNeed[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    websiteQualityService.needs().then(setNeeds).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  const answer = (n: WebsiteNeed, value: NeedAnswer | null) =>
    websiteQualityService.answerNeed(n.id, value).then(load)
      .catch((e) => toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' }));

  if (failed) return <HubLoadFailed what="Questions" onRetry={load} />;
  const columns: HubColumn<WebsiteNeed>[] = [
    { id: 'title', header: 'Question', cell: (n) => (
      <div className="min-w-0">
        {n.url ? <a className="font-medium underline" href={n.url} target="_blank" rel="noreferrer">{n.title}</a> : <span className="font-medium">{n.title}</span>}
        <div className="text-sm text-muted-foreground">{n.detail}</div>
      </div>
    ) },
    { id: 'since', header: 'Since', hideBelow: 'md', cell: (n) => <span className="whitespace-nowrap">{formatDate(n.first_seen_at)}</span> },
    { id: 'answer', header: 'Your Answer', align: 'right', cell: (n) => {
      if (n.state === 'answered' && n.answer) {
        return (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Badge variant="neutral">{ANSWER[n.answer]}</Badge>
            <Button size="sm" variant="ghost" onClick={() => answer(n, null)}><Undo2 /> Change</Button>
          </div>
        );
      }
      const d = DECISIONS[n.kind];
      return (
        <div className="flex flex-wrap justify-end gap-2">
          {d ? (
            <>
              <Button size="sm" variant="outline" onClick={() => answer(n, 'accept')}><Check /> {d.yes}</Button>
              <Button size="sm" variant="outline" onClick={() => answer(n, 'reject')}><X /> {d.no}</Button>
            </>
          ) : <Button size="sm" variant="outline" onClick={() => answer(n, 'done')}><CheckCheck /> Seen To</Button>}
        </div>
      );
    } },
  ];
  return (
    <HubDataTable rows={needs ?? []} columns={columns} rowId={(n) => n.id} loading={needs === null}
      empty={<HubEmptyState icon={HelpCircle} title="Nothing needs you" description="What an agent cannot decide by itself waits here: a price that moved a lot, a source that is blocked, a fact two readers disagree on, a new series or colour at a maker." />} />
  );
};
