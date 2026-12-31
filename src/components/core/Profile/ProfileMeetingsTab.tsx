/**
 * Profile → Calendar: the meetings the current user has logged across CRM contacts
 * and companies (crm_meetings.owner_user_id = me). Upcoming first, then past. Each
 * row links back to the party and shows its reminder channels.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, Clock, Mail, MessageSquare, Loader2, Check, Trash2, Building2, User } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { statusTone } from '@/utils/statusTone';
import { useToast } from '@/hooks/use-toast';
import { crmMeetingsService, type CrmMeeting } from '@/services/crmMeetingsService';
import { SubjectLinkField, type SubjectValue } from '@/components/business/crm/SubjectLinkField';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getErrorMessage } from '@/core/errors/utils';
import { leadUrl } from '@/modules/crm/routes';

const fmt = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' });

export const ProfileMeetingsTab: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [meetings, setMeetings] = useState<CrmMeeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { activeWorkspaceId } = useWorkspace();

  /**
   * What each meeting is about, resolved to a label for the control (#378 N10).
   *
   * The list read gives ids only, and a picker showing a uuid is a picker nobody uses. Held
   * beside the rows rather than denormalized onto them: a stored label is one more thing to
   * keep in step with a rename.
   */
  const [subjects, setSubjects] = useState<Record<string, SubjectValue | null>>({});


  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await crmMeetingsService.listMine({ limit: 200 });
      setMeetings(rows);
      setSubjects(await crmMeetingsService.resolveSubjects(rows));
    } catch (err) {
      toast({ title: 'Could not load your meetings', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const act = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try { await fn(); await load(); }
    catch (err) { toast({ title: 'Action failed', description: getErrorMessage(err), variant: 'destructive' }); }
    finally { setBusyId(null); }
  };

  const now = Date.now();
  const isUpcoming = (m: CrmMeeting) => m.status === 'scheduled' && new Date(m.meeting_at).getTime() >= now;
  const upcoming = meetings.filter(isUpcoming).sort((a, b) => (a.meeting_at < b.meeting_at ? -1 : 1));
  const past = meetings.filter((m) => !isUpcoming(m)).sort((a, b) => (a.meeting_at < b.meeting_at ? 1 : -1));

  const openParty = (m: CrmMeeting) => {
    if (!m.target_kind || !m.target_id) return;
    navigate(m.target_kind === 'lead' ? leadUrl(m.target_id) : `/crm/${m.target_kind === 'contact' ? 'contacts' : 'companies'}/${m.target_id}`);
  };

  const Row: React.FC<{ m: CrmMeeting; done?: boolean }> = ({ m, done }) => (
    <div className={`flex flex-wrap items-start gap-3 rounded-lg border p-3 ${done ? 'opacity-70' : ''}`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <CalendarDays className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{m.subject || 'Meeting'}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock className="h-3.5 w-3.5" /> {fmt(m.meeting_at)}
        </div>
        {m.notes && <p className="mt-1 text-xs text-muted-foreground whitespace-pre-wrap">{m.notes}</p>}
        {/* What it is ABOUT (#378 N10) — a site visit, a measure-up and a handover are all
            meetings about a job, a deal, a building or an order, and this calendar could say who
            it was WITH and never what it was FOR. Editable in place: the subject is usually known
            after the meeting is booked, not before. */}
        <div className="mt-2 max-w-xs">
          <SubjectLinkField
            workspaceId={activeWorkspaceId}
            value={subjects[m.id] ?? null}
            disabled={busyId === m.id}
            onChange={(next) => act(m.id, async () => {
              await crmMeetingsService.setSubject(m.id, next ? { kind: next.kind, id: next.id } : null);
            })}
          />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {m.party_name && m.target_id && (
            <button type="button" onClick={() => openParty(m)}
              className="inline-flex items-center gap-1 bg-muted px-2 py-0.5 text-xs font-medium text-foreground hover:bg-accent">
              {m.target_kind === 'company' ? <Building2 className="h-3 w-3" /> : <User className="h-3 w-3" />}
              {m.party_name}
            </button>
          )}
          {m.status === 'done' && <span className={`text-xs capitalize ${statusTone(m.status)}`}>Done</span>}
          {isUpcoming(m) && m.remind_email && (
            <Badge variant="outline" className="gap-1 text-xs"><Mail className="h-3 w-3" /> Email{m.reminder_sent_at ? ' · sent' : ''}</Badge>
          )}
          {isUpcoming(m) && m.remind_whatsapp && (
            <Badge variant="outline" className="gap-1 text-xs" title="Delivered as an in-app notification for now — outbound WhatsApp isn't wired yet."><MessageSquare className="h-3 w-3" /> WhatsApp (in-app){m.reminder_sent_at ? ' · sent' : ''}</Badge>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {isUpcoming(m) && (
          <Button size="icon" variant="ghost" className="h-7 w-7" title="Mark done"
            disabled={busyId === m.id} onClick={() => act(m.id, () => crmMeetingsService.setStatus(m.id, 'done'))}>
            {busyId === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          </Button>
        )}
        <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" title="Delete"
          disabled={busyId === m.id} onClick={() => { if (confirm('Delete this meeting?')) act(m.id, () => crmMeetingsService.remove(m.id)); }}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-xs text-muted-foreground">
        {"Meetings you've logged on CRM contacts & companies. Log a meeting from a contact's Activity tab."}
      </p>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-primary" /> Upcoming meetings
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : upcoming.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground"><NoneYet>No upcoming meetings.</NoneYet></p>
          ) : (
            <div className="space-y-2">{upcoming.map((m) => <Row key={m.id} m={m} />)}</div>
          )}
        </CardContent>
      </Card>

      {past.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Clock className="h-4 w-4 text-primary" /> Past &amp; done</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">{past.map((m) => <Row key={m.id} m={m} done />)}</div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default ProfileMeetingsTab;
