// Quote activity on the shared activity surface (the same card, composer and feed as CRM records).
// A Follow-up entry carries a date; the daily cron pings the quote owner when it is due.
import React, { useEffect, useState } from 'react';
import {
  Phone,
  Mail,
  CalendarClock,
  CalendarDays,
  StickyNote,
  Send,
  MessageSquare,
  Bell,
  Eye,
  ArrowRightCircle,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import {
  ActivityCard,
  ActivityComposer,
  ActivityFeedList,
  activityRelativeTime,
  type ActivityComposerType,
  type ActivityFeedEntry,
} from '@/components/core/activity/ActivityFeed';
import {
  financeService,
  type QuoteActivity,
  type QuoteActivityKind,
} from '@/modules/finance/services/financeService';

const KIND_ICON: Record<QuoteActivityKind, React.ComponentType<{ className?: string }>> = {
  note: StickyNote,
  call: Phone,
  email: Mail,
  sms: MessageSquare,
  meeting: CalendarClock,
  follow_up_scheduled: Bell,
  status_change: ArrowRightCircle,
  viewed: Eye,
  sent: Send,
  reminder_dispatched: Bell,
};

const KIND_LABEL: Record<QuoteActivityKind, string> = {
  note: 'Note',
  call: 'Call',
  email: 'Email',
  sms: 'SMS',
  meeting: 'Meeting',
  follow_up_scheduled: 'Follow-Up',
  status_change: 'Status Change',
  viewed: 'Viewed',
  sent: 'Sent',
  reminder_dispatched: 'Reminder',
};

const TONES: Partial<Record<QuoteActivityKind, string>> = {
  note: 'bg-[hsl(var(--accent-soft))] text-primary',
  viewed: 'bg-tile text-muted-foreground',
};

type ComposerKind = 'note' | 'call' | 'email' | 'sms' | 'meeting' | 'follow_up_scheduled';

const COMPOSER: Array<ActivityComposerType<ComposerKind> & { placeholder: string; submit: string }> = [
  { key: 'note', label: 'Note', icon: StickyNote, placeholder: 'Write an internal note — visible to your team…', submit: 'Add note' },
  { key: 'call', label: 'Call', icon: Phone, placeholder: 'Log a call — who, and what was discussed…', submit: 'Log call' },
  { key: 'email', label: 'Email', icon: Mail, placeholder: 'Log an email you sent or received…', submit: 'Log email' },
  { key: 'sms', label: 'SMS', icon: MessageSquare, placeholder: 'Log a text message…', submit: 'Log SMS' },
  { key: 'meeting', label: 'Meeting', icon: CalendarClock, placeholder: 'Log a meeting…', submit: 'Log meeting' },
  { key: 'follow_up_scheduled', label: 'Follow-Up', icon: Bell, placeholder: 'What to follow up on (optional)…', submit: 'Schedule follow-up' },
];

interface Props {
  quoteId: string;
}

export const QuoteActivityPanel: React.FC<Props> = ({ quoteId }) => {
  const { toast } = useToast();
  const [activities, setActivities] = useState<QuoteActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [kind, setKind] = useState<ComposerKind>('note');
  const [draft, setDraft] = useState('');
  const [dueAt, setDueAt] = useState('');

  const load = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      setActivities(await financeService.listQuoteActivities(quoteId));
    } catch (err) {
      setActivities([]);
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [quoteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const isFollowUp = kind === 'follow_up_scheduled';
  const canSubmit = isFollowUp ? !!dueAt : !!draft.trim();
  const current = COMPOSER.find((c) => c.key === kind)!;

  const handleSubmit = async () => {
    if (!canSubmit || saving) return;
    try {
      setSaving(true);
      await financeService.createQuoteActivity({
        quoteId,
        kind,
        body: draft.trim() || undefined,
        scheduledFor: isFollowUp ? new Date(dueAt).toISOString() : null,
      });
      setDraft('');
      setDueAt('');
      await load();
    } catch (err) {
      toast({ title: 'Could not save', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async (id: string) => {
    try {
      await financeService.completeQuoteActivity(id);
      await load();
    } catch (err) {
      toast({ title: 'Could not update', description: (err as Error).message, variant: 'destructive' });
    }
  };

  const entries: ActivityFeedEntry[] = activities.map((a) => {
    const overdue = !!a.scheduled_for && !a.completed_at && new Date(a.scheduled_for).getTime() < Date.now();
    const scheduled = !!a.scheduled_for;
    return {
      id: a.id,
      icon: KIND_ICON[a.kind] ?? StickyNote,
      tone: overdue ? 'bg-destructive/15 text-destructive' : TONES[a.kind],
      title: a.kind === 'note' ? <span className="font-medium">Note</span> : KIND_LABEL[a.kind] ?? a.kind,
      aside: scheduled ? (
        <Badge variant={a.completed_at ? 'success' : overdue ? 'error' : 'info'}>
          {a.completed_at ? 'Done' : overdue ? 'Overdue' : 'Due'} {formatDate(a.scheduled_for!, { withTime: true })}
        </Badge>
      ) : undefined,
      description: a.body ?? undefined,
      descriptionIsText: true,
      meta: activityRelativeTime(a.created_at),
      footer: scheduled && !a.completed_at ? (
        <Button size="sm" variant="ghost" className="-ml-2 mt-1 h-7 px-2 text-xs" onClick={() => void handleComplete(a.id)}>
          Mark done
        </Button>
      ) : undefined,
    };
  });

  return (
    <ActivityCard>
      <ActivityComposer<ComposerKind>
        types={COMPOSER}
        type={kind}
        onTypeChange={setKind}
        fields={isFollowUp ? (
          <div className="flex items-center gap-2 px-2.5 pt-2">
            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <Input
              type="datetime-local"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="h-8 w-auto max-w-[15rem] text-xs"
              aria-label="Follow-up date & time"
            />
            <span className="text-xs text-muted-foreground">The quote owner is reminded when it is due.</span>
          </div>
        ) : undefined}
        draft={draft}
        onDraftChange={setDraft}
        placeholder={current.placeholder}
        submitLabel={current.submit}
        canSubmit={canSubmit}
        saving={saving}
        onSubmit={() => void handleSubmit()}
      />
      <ActivityFeedList
        entries={entries}
        loading={loading}
        error={loadError}
        empty="No activity yet. Notes, calls, emails and follow-ups you log show up here, alongside when the quote was sent, viewed and changed status."
      />
    </ActivityCard>
  );
};
