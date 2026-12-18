import React, { useState } from 'react';
import { FileText, Loader2, Pencil, Plus, RefreshCw, Save } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { filterTemplates, messageTemplates, type MessageTemplate, type MessageTemplateInput } from '@/services/messageTemplates';
import { mergeFields } from '@/pages/Inbox/meetingSlots';
import { TemplateDialog } from './TemplateDialog';

/** The one template picker for every message box: search, click to insert, add, edit. */
export const TemplatePicker: React.FC<{
  workspaceId: string | null;
  onInsert: (text: string) => void;
  /** What is in the message box now; offered as a new template. */
  currentText?: string;
  recipient?: { name?: string | null; email?: string | null };
  disabled?: boolean;
  align?: 'start' | 'end';
}> = ({ workspaceId, onInsert, currentText = '', recipient, disabled, align = 'start' }) => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<MessageTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Partial<MessageTemplateInput> | null>(null);

  const load = async () => {
    if (!workspaceId) return;
    setError(null);
    try { setRows(await messageTemplates.list(workspaceId)); } catch (e) { setError((e as Error).message); }
  };

  const insert = (t: MessageTemplate) => {
    onInsert(mergeFields(t.body, recipient ?? {}));
    setOpen(false);
    void messageTemplates.countUse(t.id);
  };

  const edit = (t: Partial<MessageTemplateInput>) => { setOpen(false); setEditing(t); };
  const shown = filterTemplates(rows ?? [], query);

  if (!workspaceId) return null;
  return (
    <>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setQuery(''); void load(); } }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs gap-1" disabled={disabled} title="Insert a saved template">
            <FileText className="w-3.5 h-3.5" />Templates
          </Button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-80 max-w-[calc(100vw-2rem)] p-0">
          <div className="p-2 border-b border-hairline">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search templates" aria-label="Search templates" className="h-8 text-sm" autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter' && shown.length) { e.preventDefault(); insert(shown[0]); } }} />
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-hairline">
            {error ? (
              <div className="p-3 space-y-2 text-xs">
                <p className="text-destructive">Templates could not be loaded: {error}</p>
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => { void load(); }}><RefreshCw className="w-3 h-3" />Try again</Button>
              </div>
            ) : rows === null ? (
              <div className="p-3"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
            ) : shown.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">{rows.length ? 'No template matches that.' : 'Save the texts you write often and insert them here with one click.'}</p>
            ) : shown.map((t) => (
              <div key={t.id} className="flex items-start gap-1 hover:bg-surface-hover">
                <button type="button" className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => insert(t)}>
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-sm">{t.name}</span>
                    {t.shared && <span className="shrink-0 text-[10px] text-muted-foreground">Team</span>}
                  </div>
                  <div className="line-clamp-2 text-[11px] text-muted-foreground">{t.body}</div>
                </button>
                {t.created_by === user?.id && (
                  <button type="button" className="p-2 mt-0.5 text-muted-foreground hover:text-foreground" title="Edit template" onClick={() => edit(t)}><Pencil className="w-3.5 h-3.5" /></button>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 p-1.5 border-t border-hairline bg-surface-sunken">
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1" onClick={() => edit({})}><Plus className="w-3.5 h-3.5" />New template</Button>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1" disabled={!currentText.trim()} onClick={() => edit({ body: currentText })}><Save className="w-3.5 h-3.5" />Save this message</Button>
          </div>
        </PopoverContent>
      </Popover>
      {editing && <TemplateDialog workspaceId={workspaceId} initial={editing} onClose={() => setEditing(null)} onSaved={() => { void load(); }} />}
    </>
  );
};
