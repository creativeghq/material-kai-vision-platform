import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Loader2, Pencil, Plus, TextCursorInput } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Checkbox } from '@/components/core/ui/checkbox';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { TemplateDialog } from '@/components/shared/messageTemplates/TemplateDialog';
import { filterTemplates, messageTemplates, type MessageTemplate, type MessageTemplateInput } from '@/services/messageTemplates';
import { quickFill, type KbHit } from '@/services/quickFill';
import { bestFillLines, fillTemplateBlanks, foldText, searchWords, templateBlanks, toFillLines, type FillLine } from '@/utils/quickFillText';
import { usePageField } from './usePageField';

const LAST = 'quickFill:last';
const KEEP_OPEN = 'quickFill:keepOpen';
const KEEP_MS = 15 * 60_000;
const MAX_LINES = 400;

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
const lastQuery = () => {
  try {
    const last = JSON.parse(read(LAST) ?? 'null') as { query: string; at: number } | null;
    return last && Date.now() - last.at < KEEP_MS ? last.query : '';
  } catch { return ''; }
};

const Marked: React.FC<{ text: string; terms: string[] }> = ({ text, terms }) => (
  <>
    {terms.length === 0 ? text : text.split(/([^\p{L}\p{N}]+)/u).map((w, i) => (
      terms.some((t) => foldText(w).includes(t)) ? <mark key={i} className="rounded-sm bg-primary/20 text-inherit">{w}</mark> : w
    ))}
  </>
);

const Line: React.FC<{ line: FillLine; terms: string[]; onUse: (text: string) => void }> = ({ line, terms, onUse }) => {
  if (line.kind === 'heading') return <p className="px-3 pt-3 pb-1 text-xs font-semibold">{line.text}</p>;
  if (line.kind === 'head') return <p className="px-3 pt-2 text-xs text-muted-foreground">{line.text}</p>;
  return (
    <div className="flex flex-wrap items-baseline gap-x-1 px-2 py-0.5 text-sm">
      {line.parts.map((p, i) => (
        <React.Fragment key={i}>
          {p.label && <span className="pl-1 text-xs text-muted-foreground"><Marked text={p.label} terms={terms} /></span>}
          <button type="button" title="Fill this" className="max-w-full rounded-sm px-1 py-0.5 text-left break-words hover:bg-surface-hover"
            onClick={() => { if (!String(getSelection())) onUse(p.text); }}>
            <Marked text={p.text} terms={terms} />
          </button>
        </React.Fragment>
      ))}
      {(line.parts.length > 1 || line.parts[0].label) && (
        <button type="button" title="Fill the whole line" className="ml-auto px-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => onUse(line.text)}>All</button>
      )}
    </div>
  );
};

const Document: React.FC<{ workspaceId: string; id: string; query: string; onUse: (text: string) => void; onBack: () => void }> = ({ workspaceId, id, query, onUse, onBack }) => {
  const [doc, setDoc] = useState<{ title: string; body: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    quickFill.document(workspaceId, id).then((d) => { if (live) setDoc(d); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [workspaceId, id]);
  useEffect(() => { if (doc) first.current?.querySelector('mark')?.scrollIntoView({ block: 'center' }); }, [doc]);

  const lines = useMemo(() => toFillLines(doc?.body ?? ''), [doc]);
  const finding = searchWords(find);
  const shown = finding.length ? lines.filter((l) => { const t = foldText(l.text); return finding.every((w) => t.includes(w)); }) : lines;
  return (
    <>
      <Header title={doc?.title ?? 'Opening…'} onBack={onBack} />
      <div className="p-2 border-b border-hairline">
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find in this document" aria-label="Find in this document" className="h-8 text-sm" />
      </div>
      <div ref={first} className="flex-1 overflow-y-auto pb-8">
        {error && <p className="p-3 text-sm text-destructive">{error}</p>}
        {!doc && !error && <Loader2 className="m-3 w-4 h-4 animate-spin text-muted-foreground" />}
        {shown.slice(0, MAX_LINES).map((l, i) => <Line key={i} line={l} terms={finding.length ? finding : searchWords(query)} onUse={onUse} />)}
        {doc && shown.length === 0 && <HubEmptyState variant="filtered" title="No line matches that" action={<Button variant="outline" size="sm" onClick={() => setFind('')}>Clear search</Button>} />}
        {shown.length > MAX_LINES && <p className="p-3 text-xs text-muted-foreground">{shown.length - MAX_LINES} more lines. Search above to narrow them.</p>}
      </div>
    </>
  );
};

const Header: React.FC<{ title: string; onBack: () => void }> = ({ title, onBack }) => (
  <div className="flex items-center gap-1 p-2 border-b border-hairline">
    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" title="Back" aria-label="Back" onClick={onBack}><ChevronLeft className="w-4 h-4" /></Button>
    <p className="min-w-0 truncate text-sm font-semibold">{title}</p>
  </div>
);

const Blanks: React.FC<{ template: MessageTemplate; onUse: (text: string) => void; onBack: () => void }> = ({ template, onUse, onBack }) => {
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <>
      <Header title={template.name} onBack={onBack} />
      <form className="p-3 space-y-3" onSubmit={(e) => { e.preventDefault(); onUse(fillTemplateBlanks(template.body, values)); }}>
        <FormGrid cols={1}>
          {templateBlanks(template.body).map((name, i) => (
            <FormField key={name} label={name.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')} htmlFor={`blank-${name}`}>
              <Input id={`blank-${name}`} autoFocus={i === 0} value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
            </FormField>
          ))}
        </FormGrid>
        <Button type="submit" size="sm">Fill</Button>
      </form>
    </>
  );
};

/** The small window the bookmark opens: search, click, and the text lands in the field on the page behind it. */
export const QuickFillWindow: React.FC = () => {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const { field, fill } = usePageField();
  const [query, setQuery] = useState(lastQuery);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [hits, setHits] = useState<KbHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [asking, setAsking] = useState<MessageTemplate | null>(null);
  const [editing, setEditing] = useState<Partial<MessageTemplateInput> | null>(null);
  const [keepOpen, setKeepOpen] = useState(() => read(KEEP_OPEN) === '1');

  const loadTemplates = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try { setTemplates(await messageTemplates.list(activeWorkspaceId)); } catch (e) { setError(`Templates could not be loaded: ${(e as Error).message}`); }
  }, [activeWorkspaceId]);
  useEffect(() => { void loadTemplates(); }, [loadTemplates]);
  useEffect(() => { setMessage(null); }, [field]);

  const q = query.trim();
  useEffect(() => {
    write(LAST, JSON.stringify({ query: q, at: Date.now() }));
    setError(null);
    if (!activeWorkspaceId || q.length < 2) { setHits([]); setSearching(false); return; }
    setSearching(true);
    const run = new AbortController();
    const timer = setTimeout(() => {
      quickFill.search(activeWorkspaceId, q, run.signal)
        .then((rows) => { if (!run.signal.aborted) setHits(rows); })
        .catch((e: Error) => { if (!run.signal.aborted) { setHits([]); setError(e.message); } })
        .finally(() => { if (!run.signal.aborted) setSearching(false); });
    }, 180);
    return () => { clearTimeout(timer); run.abort(); };
  }, [q, activeWorkspaceId]);

  const send = async (text: string, template?: MessageTemplate) => {
    const counted = template ? messageTemplates.countUse(template.id) : null;
    if (field?.editable && await fill(text)) {
      await counted;
      if (keepOpen) { setMessage('Filled. Click another field on the page.'); setAsking(null); } else window.close();
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setMessage(field?.editable ? 'That field refused the text. It is copied: paste it there.' : 'Copied. Paste it where you need it.');
    } catch { setMessage('Could not fill or copy the text.'); }
  };
  const pick = (t: MessageTemplate) => { if (templateBlanks(t.body).length) setAsking(t); else void send(t.body, t); };

  const terms = searchWords(q);
  const found = filterTemplates(templates, q).slice(0, q ? 5 : 50);
  const where = message ?? (field?.editable
    ? `Fills: ${field.name || 'the field you clicked'} on ${field.site}`
    : field?.embedded ? 'That form belongs to another site. Clicking copies the text.' : 'No field selected. Clicking copies the text.');

  const home = (
    <>
      <div className="flex gap-1 p-2 border-b border-hairline">
        <Input type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search knowledge base and templates" aria-label="Search" className="h-9 text-sm" />
        <Button variant="ghost" size="sm" className="h-9 w-9 p-0 shrink-0" title="New template" aria-label="New template" onClick={() => setEditing({ body: field?.selection ?? '' })}><Plus className="w-4 h-4" /></Button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {found.length > 0 && <p className="px-3 pt-3 pb-1 text-xs font-semibold text-muted-foreground">Templates</p>}
        {found.map((t) => (
          <div key={t.id} className="flex items-start border-b border-hairline hover:bg-surface-hover">
            <button type="button" className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => pick(t)}>
              <span className="flex items-baseline gap-2"><span className="truncate text-sm">{t.name}</span>{t.shared && <span className="text-xs text-muted-foreground">Team</span>}</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">{t.body}</span>
            </button>
            {t.created_by === user?.id && (
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0 mt-1" title="Edit template" aria-label="Edit template" onClick={() => setEditing(t)}><Pencil className="w-3.5 h-3.5" /></Button>
            )}
          </div>
        ))}
        {q.length >= 2 && <p className="px-3 pt-3 pb-1 text-xs font-semibold text-muted-foreground">Knowledge Base</p>}
        {error && <p className="px-3 py-2 text-sm text-destructive">{error}</p>}
        {hits.map((r) => (
          <section key={r.doc_id} className="py-2 border-b border-hairline">
            <button type="button" title="Open the document" className="flex w-full items-baseline gap-2 px-3 text-left hover:underline" onClick={() => setDocId(r.doc_id)}>
              <span className="truncate text-sm font-semibold">{r.title}</span>
              {r.category_name && <span className="shrink-0 text-xs text-muted-foreground">{r.category_name}</span>}
            </button>
            {bestFillLines(r.passage, q).map((l, i) => <Line key={i} line={l} terms={terms} onUse={(text) => { void send(text); }} />)}
          </section>
        ))}
        {q.length >= 2 && !error && hits.length === 0 && (searching
          ? <p className="px-3 py-2 text-sm text-muted-foreground">Searching…</p>
          : <HubEmptyState variant="filtered" title="Nothing found" description="Try fewer or different words." action={<Button variant="outline" size="sm" onClick={() => setQuery('')}>Clear search</Button>} />)}
        {q.length < 2 && found.length === 0 && (
          <HubEmptyState icon={TextCursorInput} title="Search, then click" description="Type to search your knowledge base, then click any line to fill it into the page. Texts you write often can be saved as templates."
            action={<Button variant="outline" size="sm" onClick={() => setEditing({ body: field?.selection ?? '' })}>New template</Button>} />
        )}
      </div>
    </>
  );

  return (
    <div className="flex flex-col h-dvh bg-background">
      {docId && activeWorkspaceId
        ? <Document workspaceId={activeWorkspaceId} id={docId} query={q} onUse={(text) => { void send(text); }} onBack={() => setDocId(null)} />
        : asking ? <Blanks key={asking.id} template={asking} onUse={(text) => { void send(text, asking); }} onBack={() => setAsking(null)} /> : home}
      <div className="flex items-center gap-3 px-3 py-2 border-t border-hairline bg-surface-sunken text-xs text-muted-foreground">
        <span role="status" className="min-w-0 flex-1 truncate" title={where}>{where}</span>
        {field && (
          <label className="flex shrink-0 items-center gap-1.5 cursor-pointer">
            <Checkbox checked={keepOpen} onCheckedChange={(v) => { setKeepOpen(v === true); write(KEEP_OPEN, v === true ? '1' : '0'); }} />Keep open
          </label>
        )}
      </div>
      {editing && activeWorkspaceId && <TemplateDialog workspaceId={activeWorkspaceId} initial={editing} onClose={() => setEditing(null)} onSaved={() => { void loadTemplates(); }} />}
    </div>
  );
};
