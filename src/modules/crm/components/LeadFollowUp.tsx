import React, { useState } from 'react';
import { AlarmClock, X, Save } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { formatDate, fromLocalISODate, localISODateOffset, toLocalISODate, todayLocalISO } from '@/utils/datetime';

export const LEAD_FOLLOW_UP_PRESETS: ReadonlyArray<{ label: string; days: number }> = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 Days', days: 3 },
  { label: 'In a Week', days: 7 },
  { label: 'In 2 Weeks', days: 14 },
];

export function followUpPresetDate(days: number): string {
  const d = fromLocalISODate(localISODateOffset(days));
  const dow = d.getDay();
  if (dow === 6) d.setDate(d.getDate() + 2);
  if (dow === 0) d.setDate(d.getDate() + 1);
  return toLocalISODate(d);
}

export type FollowUpState = 'none' | 'overdue' | 'today' | 'upcoming';

export function leadFollowUpState(on: string | null, open: boolean): FollowUpState {
  if (!on || !open) return 'none';
  const today = todayLocalISO();
  return on < today ? 'overdue' : on === today ? 'today' : 'upcoming';
}

export const LeadFollowUpControl: React.FC<{
  on: string | null;
  note: string | null;
  open: boolean;
  disabled?: boolean;
  onSave: (on: string | null, note: string | null) => Promise<void>;
}> = ({ on, note, open, disabled, onSave }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(on ?? '');
  const [text, setText] = useState(note ?? '');
  const state = leadFollowUpState(on, open);

  const openChange = (o: boolean) => {
    if (o) { setDate(on ?? ''); setText(note ?? ''); }
    setIsOpen(o);
  };

  const save = async (nextOn: string | null, nextNote: string | null) => {
    setBusy(true);
    try { await onSave(nextOn, nextNote); setIsOpen(false); } catch { /* the caller reported it */ } finally { setBusy(false); }
  };

  const tone = state === 'overdue' ? 'text-[hsl(var(--error))]' : state === 'today' ? 'text-[hsl(var(--warning))]' : undefined;

  return (
    <Popover open={isOpen} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} className="mt-0.5 inline-flex items-center gap-1.5 text-left text-sm hover:underline disabled:opacity-60">
          <AlarmClock className="h-3.5 w-3.5 text-muted-foreground" />
          {on ? (
            <span className={tone}>
              {formatDate(fromLocalISODate(on))}
              {state === 'overdue' ? ' · overdue' : state === 'today' ? ' · today' : ''}
            </span>
          ) : <span className="text-muted-foreground">Set a follow-up</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3">
        <div className="text-sm font-semibold">Follow Up</div>
        <div className="grid grid-cols-2 gap-1.5">
          {LEAD_FOLLOW_UP_PRESETS.map((p) => (
            <Button key={p.days} size="sm" variant="outline" disabled={busy}
              onClick={() => void save(followUpPresetDate(p.days), text.trim() || null)}>
              {p.label}
            </Button>
          ))}
        </div>
        <div className="space-y-1">
          <Label htmlFor="lead-follow-up-date">On a Date</Label>
          <Input id="lead-follow-up-date" type="date" value={date} min={todayLocalISO()} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lead-follow-up-note">Note to Yourself (optional)</Label>
          <Textarea id="lead-follow-up-note" rows={2} value={text} onChange={(e) => setText(e.target.value)}
            placeholder="e.g. Send the revised quote" />
        </div>
        <p className="text-xs text-muted-foreground">You get a reminder at 09:00 on the day, unless the lead is converted or lost by then.</p>
        <div className="flex items-center justify-between gap-2">
          {on ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(null, null)}><X className="mr-1 h-3.5 w-3.5" />Clear</Button>
          ) : <span />}
          <Button size="sm" disabled={busy || !date} onClick={() => void save(date, text.trim() || null)}><Save />Save</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};
