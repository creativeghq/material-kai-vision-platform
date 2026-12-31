/**
 * The platform's one activity surface: a section titled Activity, an inline composer with
 * type chips over a textarea, and a vertical-rule feed. CRM records and quotes render these
 * same pieces; a record never draws its own activity UI.
 */
import { NoneYet } from '@/components/core/hub/NoneYet';
import React from 'react';
import { Activity, Check, Loader2 } from 'lucide-react';
import { HubSection } from '@/components/core/hub/HubSection';
import { Button } from '@/components/core/ui/button';
import { Textarea } from '@/components/core/ui/textarea';
import { formatDate } from '@/utils/datetime';

export const activityRelativeTime = (iso: string): string => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24); if (d < 30) return `${d}d ago`;
  return formatDate(iso);
};

export const ActivityCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <HubSection icon={Activity} title="Activity">
    <div className="space-y-5">{children}</div>
  </HubSection>
);

export interface ActivityComposerType<K extends string> {
  key: K;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const chipClass = (on: boolean) => [
  'inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-sm font-medium transition-colors',
  on ? 'bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
].join(' ');

/** A chip in the composer's type row that runs an action instead of switching type (e.g. Email). */
export const ActivityComposerAction: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  title?: string;
  onClick: () => void;
}> = ({ icon: Icon, label, title, onClick }) => (
  <button type="button" onClick={onClick} className={chipClass(false)} title={title}>
    <Icon className="h-3.5 w-3.5" /> {label}
  </button>
);

interface ComposerProps<K extends string> {
  types: ActivityComposerType<K>[];
  type: K;
  onTypeChange: (k: K) => void;
  /** Extra chips after the type chips (e.g. Email). */
  actions?: React.ReactNode;
  /** Type-specific fields between the chips and the textarea (attendees, a date…). */
  fields?: React.ReactNode;
  draft: string;
  onDraftChange: (v: string) => void;
  placeholder: string;
  submitLabel: string;
  canSubmit: boolean;
  saving: boolean;
  onSubmit: () => void;
}

export function ActivityComposer<K extends string>({
  types, type, onTypeChange, actions, fields, draft, onDraftChange, placeholder, submitLabel, canSubmit, saving, onSubmit,
}: ComposerProps<K>) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); onSubmit(); }
  };
  return (
    <div className="rounded-[var(--radius-panel)] border border-hairline bg-card p-1.5 transition-colors focus-within:border-primary focus-within:ring-1 focus-within:ring-primary/25">
      <div className="flex flex-wrap items-center gap-1 px-2 pt-2">
        {types.map((c) => (
          <button key={c.key} type="button" onClick={() => onTypeChange(c.key)} className={chipClass(c.key === type)}>
            <c.icon className="h-3.5 w-3.5" /> {c.label}
          </button>
        ))}
        {actions}
      </div>
      {fields}
      <Textarea
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={onKeyDown}
        rows={2}
        placeholder={placeholder}
        className="min-h-[2.75rem] border-0 bg-transparent shadow-none focus-visible:ring-0"
      />
      <div className="flex items-center justify-between gap-2 px-2.5 pb-2">
        <span className="text-xs text-muted-foreground">⌘/Ctrl + Enter to save</span>
        <Button size="sm" onClick={onSubmit} disabled={saving || !canSubmit}>
          {saving && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
          {!saving && <Check />}{submitLabel}
        </Button>
      </div>
    </div>
  );
}

export interface ActivityFeedEntry {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Tint classes for the icon disc; defaults to muted. */
  tone?: string;
  title: React.ReactNode;
  /** Right-aligned beside the title (an amount, a status tag). */
  aside?: React.ReactNode;
  description?: React.ReactNode;
  /** Written text (a note body) reads in the foreground; a system description stays muted. */
  descriptionIsText?: boolean;
  meta: React.ReactNode;
  /** An action under the meta line (e.g. Mark done). */
  footer?: React.ReactNode;
}

export const ActivityFeedList: React.FC<{
  entries: ActivityFeedEntry[];
  loading: boolean;
  error?: string | null;
  empty: React.ReactNode;
}> = ({ entries, loading, error, empty }) => {
  if (loading) {
    return (
      <div className="flex items-center gap-2 py-3 text-muted-foreground text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (error) return <p className="text-sm text-destructive py-2">Could not load the activity feed — {error}</p>;
  if (entries.length === 0) return <p className="text-sm text-muted-foreground py-2"><NoneYet>{empty}</NoneYet></p>;
  return (
    <div className="space-y-0">
      {entries.map((a, i) => (
        <div key={a.id} className="flex gap-3">
          <div className="flex flex-col items-center">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${a.tone ?? 'bg-tile text-foreground'}`}>
              <a.icon className="h-4 w-4" />
            </span>
            {i < entries.length - 1 && <span className="w-px flex-1 my-1 bg-[hsl(var(--hairline))]" />}
          </div>
          <div className="pb-4 min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3 text-base">
              <span className="min-w-0">{a.title}</span>
              {a.aside != null && <span className="shrink-0 tabular-nums">{a.aside}</span>}
            </div>
            {a.description && (
              <div className={`text-sm mt-0.5 ${a.descriptionIsText ? 'text-foreground whitespace-pre-wrap' : 'text-muted-foreground'}`}>
                {a.description}
              </div>
            )}
            <div className="text-xs text-muted-foreground mt-0.5">{a.meta}</div>
            {a.footer}
          </div>
        </div>
      ))}
    </div>
  );
};
