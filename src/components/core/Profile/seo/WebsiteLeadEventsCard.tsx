import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Save } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { pageFamiliesService, type LeadEventsState } from '@/services/seo/pageFamiliesService';

/** Which of the site's own GA4 events count as leads — chosen here, suggested until then. */
export const WebsiteLeadEventsCard: React.FC<{ websiteId: string }> = ({ websiteId }) => {
  const { toast } = useToast();
  const [state, setState] = useState<LeadEventsState | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await pageFamiliesService.leadEvents(websiteId);
      setState(s);
      setPicked(new Set(s.counting));
    } catch (e: any) {
      toast({ title: 'Could not load the lead events', description: e.message, variant: 'destructive' });
    }
  }, [websiteId, toast]);

  useEffect(() => { void load(); }, [load]);

  if (!state) return null;

  const toggle = (name: string) => setPicked((p) => {
    const next = new Set(p);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });
  const save = async () => {
    setSaving(true);
    try {
      await pageFamiliesService.setLeadEvents(websiteId, [...picked]);
      toast({ title: 'Lead events saved', description: 'The next Analytics sync (hourly) counts them across the whole window.' });
      await load();
    } catch (e: any) {
      toast({ title: 'Not saved', description: e.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const rows = showAll ? state.events : state.events.filter((e) => e.suggested || e.chosen || picked.has(e.event_name));
  const hidden = state.events.length - rows.length;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Lead Events</CardTitle>
          <CardDescription>
            The Google Analytics events that mean someone got in touch — a call, a WhatsApp tap, a form sent. Read from what this site actually fires
            {state.window?.start ? ` (${formatDate(state.window.start)} – ${formatDate(state.window.end ?? state.window.start)})` : ''}.
            {state.confirmed
              ? ' You chose these; new events are listed here but never counted until you tick them.'
              : ' Until you save a choice, the suggested ones are counted, and a new event that looks like an action is picked up by itself.'}
          </CardDescription>
        </div>
        <Badge variant={state.confirmed ? 'success' : 'warning'}>{state.confirmed ? 'Chosen' : 'Suggested'}</Badge>
      </CardHeader>
      <CardContent className="space-y-3 p-0">
        {state.events.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-muted-foreground"><NoneYet>No Analytics events yet. Connect Google Analytics on this site, or wait for its first sync.</NoneYet></p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10"><span className="sr-only">Counts as a lead</span></TableHead>
                <TableHead>Event</TableHead>
                <TableHead className="text-right">Events</TableHead>
                <TableHead className="text-right">Share of Sessions</TableHead>
                <TableHead>Why</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.event_name}>
                  <TableCell>
                    <Checkbox checked={picked.has(e.event_name)} onCheckedChange={() => toggle(e.event_name)} aria-label={`Count ${e.event_name} as a lead`} />
                  </TableCell>
                  <TableCell><code className="text-xs">{e.event_name}</code>{e.key_events > 0 && <Badge variant="info" className="ml-2">GA4 Key Event</Badge>}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.event_count.toLocaleString()}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.session_share == null ? '—' : `${(e.session_share * 100).toFixed(1)}%`}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{e.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="flex flex-wrap items-center gap-2 px-6 pb-6">
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />} Save lead events
          </Button>
          {hidden > 0 && <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>Show all {state.events.length} events</Button>}
        </div>
      </CardContent>
    </Card>
  );
};

export default WebsiteLeadEventsCard;
