/** ToolkitFormModal — generic "collect-then-send" form for toolkit quick-starts. */
import React, { useEffect, useMemo, useState } from 'react';
import { loadVocabulary, type VocabularyTerm } from '@/services/vocabularies';
import { userWebsitesService, type UserWebsite } from '@/services/userWebsitesService';
import { useClipPicker } from '@/modules/creative-studio/components/useClipPicker';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Check, ChevronsUpDown, ImagePlus, Loader2, Upload, X } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/core/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { cn } from '@/lib/utils';
import {
  renderPromptTemplate, buildToolInput,
  type ToolkitQuickStart, type ToolkitDefinition, type ToolkitFormField,
} from './agentToolsCatalog';
import { deriveAutoFields, deriveCoercions } from './toolAutoFields';
import { GENERATION_MODEL_IDS, selectableModels } from '@/config/generationModels.generated';

const SELECTABLE_MODEL_IDS = new Set(selectableModels().map((m) => m.id));
/** A generation model the registry says cannot run is not offered; any other option always is. */
const isOfferable = (value: string) => !GENERATION_MODEL_IDS.has(value) || SELECTABLE_MODEL_IDS.has(value);

export type ToolkitFormModalState = {
  quickStart: ToolkitQuickStart;
  toolkit: ToolkitDefinition;
  /**
   * Per-field seed values applied over the field defaults when the modal opens.
   * Used to pre-fill an `image` field with a photo the user already attached, so
   * an interior quick-start launched from the composer doesn't ask for it twice.
   */
  prefill?: Record<string, string>;
} | null;

interface Props {
  state: ToolkitFormModalState;
  onClose: () => void;
  /** Called with the fully-rendered prompt. The parent injects + auto-sends it. */
  onSubmit: (renderedPrompt: string) => void;
  /**
   * Called for quick-starts that carry a `run` descriptor — the parent fires a
   * deterministic tool run (mode:'direct_tool') instead of sending a prompt.
   * When omitted, run-enabled quick-starts gracefully fall back to onSubmit.
   */
  onRunTool?: (args: {
    toolName: string;
    toolInput: Record<string, unknown>;
    /**
     * The quick-start's prompt with the collected values filled in — what the
     * user would have typed. A direct run never sends it to a model, but the
     * chat still needs a human sentence for the user's own bubble; the UI label
     * ("Check an item") is a button caption, not a sentence.
     */
    renderedPrompt: string;
    toolkit: ToolkitDefinition;
    quickStart: ToolkitQuickStart;
  }) => void;
  /**
   * Called for quick-starts that carry a `generation` descriptor (interior image
   * flows). The parent attaches the captured photo(s), forces the generation
   * pipeline (`mode`) or opens a guided builder (`opensModal`), and auto-sends
   * the rendered prompt. Falls back to onSubmit when the parent doesn't provide it.
   */
  onGenerate?: (args: {
    images: string[];
    mode?: string;
    opensModal?: 'virtual-staging' | 'gemini-edit';
    renderedPrompt: string;
    toolkit: ToolkitDefinition;
    quickStart: ToolkitQuickStart;
  }) => void;
}

/** Market lists come from `reference_vocabularies` (issue #370), not from constants here. */
function useVocabulary(key: string): { terms: VocabularyTerm[]; loading: boolean; failed: boolean } {
  const [terms, setTerms] = useState<VocabularyTerm[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    loadVocabulary(key)
      .then((t) => { if (alive) { setTerms(t); setLoading(false); } })
      .catch(() => { if (alive) { setFailed(true); setLoading(false); } });
    return () => { alive = false; };
  }, [key]);

  return { terms, loading, failed };
}

export function ToolkitFormModal({ state, onClose, onSubmit, onRunTool, onGenerate }: Props) {
  const open = !!state;
  const [values, setValues] = useState<Record<string, string>>({});

  // A quick-start with `autoFields` gets its fields from the target tool's own
  // schema (see toolAutoFields), so a tool's z.enum options can never be invisible
  // here. Everything else returns its hand-written `form` unchanged.
  const fields = useMemo(() => (state ? deriveAutoFields(state.quickStart) : []), [state]);
  const imageFieldKeys = useMemo(() => fields.filter((f) => f.kind === 'image').map((f) => f.key), [fields]);

  // Reset to per-field defaults whenever a new quick-start opens.
  useEffect(() => {
    if (!state) return;
    const init: Record<string, string> = {};
    for (const f of fields) init[f.key] = state.prefill?.[f.key] ?? f.default ?? '';
    setValues(init);
  }, [state, fields]);

  const set = (k: string, v: string) => setValues((p) => ({ ...p, [k]: v }));

  const missingRequired = useMemo(
    () => fields
      .filter((f) => f.required && !(values[f.key] ?? '').trim())
      .map((f) => f.label),
    [fields, values],
  );

  if (!state) return null;

  const handleSubmit = () => {
    if (missingRequired.length > 0) return;
    // Image-generation handoff (interior flows): split the captured photo(s) from
    // the text fields, render the prompt from text only (image data URLs must
    // never leak into the prompt), and let the parent attach + send / open the
    // guided builder.
    if (state.quickStart.generation && onGenerate) {
      const gen = state.quickStart.generation;
      const images = (gen.imageKeys ?? imageFieldKeys)
        .map((k) => (values[k] ?? '').trim())
        .filter(Boolean);
      const textValues: Record<string, string> = { ...values };
      for (const k of imageFieldKeys) delete textValues[k];
      const template = state.quickStart.promptTemplate || state.quickStart.prompt;
      onGenerate({
        images,
        mode: gen.mode,
        opensModal: gen.opensModal,
        renderedPrompt: renderPromptTemplate(template, textValues),
        toolkit: state.toolkit,
        quickStart: state.quickStart,
      });
      onClose();
      return;
    }
    // Deterministic run: map collected values → structured tool args and fire a
    // direct tool invocation (no LLM). Falls back to prompt-injection if the
    // parent didn't provide onRunTool.
    if (state.quickStart.run && onRunTool) {
      const run = state.quickStart.run;
      // Image fields hold data URLs — never let one leak into the sentence.
      const textValues: Record<string, string> = { ...values };
      for (const k of imageFieldKeys) delete textValues[k];
      onRunTool({
        toolName: run.tool,
        // Coercions derive from the schema (number / boolean / array) so a derived
        // field never hands a z.number() the string "8". The quick-start's own
        // `coerce` still wins per-arg.
        toolInput: buildToolInput({ ...run, coerce: deriveCoercions(run) }, values),
        renderedPrompt: renderPromptTemplate(
          state.quickStart.promptTemplate || state.quickStart.prompt,
          textValues,
        ),
        toolkit: state.toolkit,
        quickStart: state.quickStart,
      });
      onClose();
      return;
    }
    const template = state.quickStart.promptTemplate || state.quickStart.prompt;
    onSubmit(renderPromptTemplate(template, values));
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{state.quickStart.label}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground -mt-2">{state.quickStart.description}</p>

        <div className="space-y-3 mt-1">
          {fields.map((f) => (
            <div key={f.key}>
              <Label className="text-xs">
                {f.label}{f.required ? ' *' : ''}
              </Label>
              <FieldInput field={f} value={values[f.key] ?? ''} onChange={(v) => set(f.key, v)} />
              {f.help && <p className="text-[11px] text-muted-foreground mt-1">{f.help}</p>}
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={missingRequired.length > 0}>
            {state.quickStart.submitLabel ?? (state.quickStart.generation ? 'Generate' : 'Run')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A `<Select>` whose options ARE the vocabulary — never a copy of it. On a failed fetch it renders
 * disabled and says so, because silently falling back to a built-in list is how the picker came to
 * offer markets the search tool had never heard of.
 */
const VocabularySelect: React.FC<{
  vocabularyKey: string;
  field: ToolkitFormField;
  value: string;
  onChange: (v: string) => void;
}> = ({ vocabularyKey, field, value, onChange }) => {
  const { terms, loading, failed } = useVocabulary(vocabularyKey);
  const [open, setOpen] = useState(false);
  const placeholder = failed
    ? 'Markets unavailable — try again'
    : loading
      ? 'Loading markets…'
      : (field.placeholder || 'Select a market…');
  const selected = terms.find((t) => t.value === value);

  // A searchable combobox, not a plain Select: `sourcing_markets` is 30 entries and
  // `seo_markets` is longer still, so picking "Greece" meant scrolling a list with no way
  // to type. The search matches the LABEL and the stored VALUE both — the SEO markets emit
  // ISO codes, so someone who knows "GR" should not have to hunt for "Greece".
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={loading || failed}
          className="w-full justify-between font-normal"
        >
          {selected
            ? <span className="truncate">{selected.label}</span>
            : <span className="truncate text-muted-foreground">{placeholder}</span>}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search markets…" />
          <CommandList>
            <CommandEmpty><NoneYet>No market found.</NoneYet></CommandEmpty>
            <CommandGroup>
              {terms.map((t) => (
                <CommandItem
                  key={t.value}
                  value={`${t.label} ${t.value}`}
                  onSelect={() => { onChange(t.value); setOpen(false); }}
                >
                  <Check className={cn('mr-2 h-4 w-4 shrink-0', value === t.value ? 'opacity-100' : 'opacity-0')} />
                  <span className="flex-1 truncate">{t.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};

const DEFAULT_WEBSITE = '__default';

const WebsiteSelect: React.FC<{
  field: ToolkitFormField;
  value: string;
  onChange: (v: string) => void;
}> = ({ field, value, onChange }) => {
  const { activeWorkspaceId } = useWorkspace();
  const [sites, setSites] = useState<UserWebsite[] | null>(null);

  useEffect(() => {
    let alive = true;
    setSites(null);
    userWebsitesService.list(activeWorkspaceId)
      .then((s) => { if (alive) setSites(s); })
      .catch(() => { if (alive) setSites([]); });
    return () => { alive = false; };
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (sites && value && !sites.some((s) => s.id === value)) onChange('');
  }, [sites, value, onChange]);

  return (
    <Select
      value={value || DEFAULT_WEBSITE}
      onValueChange={(v) => onChange(v === DEFAULT_WEBSITE ? '' : v)}
      disabled={!sites}
    >
      <SelectTrigger><SelectValue placeholder={field.placeholder || 'Default Website'} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT_WEBSITE}>Default Website</SelectItem>
        {(sites ?? []).map((s) => (
          <SelectItem key={s.id} value={s.id}>{s.display_name || s.url}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const ClipInput: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const { activeWorkspaceId } = useWorkspace();
  const { pick, busy, input } = useClipPicker(activeWorkspaceId, onChange);
  return (
    <div className="mt-1 space-y-2">
      {value && <video src={value} controls className="max-h-40 rounded-sm border border-hairline" />}
      {input}
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={pick}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{value ? 'Choose another clip' : 'Choose a clip'}
      </Button>
    </div>
  );
};

/**
 * Exported so the canvas clarify card (ClarifyCard) renders the SAME inputs as a quick-start form
 * — including the vocabulary-backed market selects. A second set of renderers would drift from
 * this one the way the country lists did.
 */
export const FieldInput: React.FC<{
  field: ToolkitFormField;
  value: string;
  onChange: (v: string) => void;
}> = ({ field, value, onChange }) => {
  switch (field.kind) {
    case 'image':
      return (
        <div className="mt-1">
          {value ? (
            <div className="relative inline-block">
              <img src={value} alt={field.label} className="max-h-40 rounded-md border border-border object-contain" />
              <button
                type="button"
                onClick={() => onChange('')}
                className="absolute -right-2 -top-2 rounded-full bg-background border border-border p-1 text-muted-foreground shadow hover:text-destructive"
                aria-label="Remove image"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground transition-colors hover:bg-muted/50">
              <ImagePlus className="h-5 w-5" />
              <span>{field.placeholder || 'Click to upload a photo'}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => onChange(typeof reader.result === 'string' ? reader.result : '');
                  reader.readAsDataURL(file);
                }}
              />
            </label>
          )}
        </div>
      );
    case 'clip':
      return <ClipInput value={value} onChange={onChange} />;
    case 'textarea':
    case 'tags':
      return (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          rows={3}
          className={field.kind === 'tags' ? 'font-mono text-xs' : undefined}
        />
      );
    case 'number':
      return (
        <Input
          type="number"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
        />
      );
    case 'select':
      return (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger><SelectValue placeholder={field.placeholder || 'Select…'} /></SelectTrigger>
          <SelectContent>
            {(field.options ?? []).filter((o) => isOfferable(o.value)).map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case 'country':
      // The 30 sourcing markets the B2B search actually sweeps.
      return <VocabularySelect vocabularyKey="sourcing_markets" field={field} value={value} onChange={onChange} />;
    case 'country_code':
      // Shows readable market names, emits the ISO alpha-2 code the SEO tools want.
      return <VocabularySelect vocabularyKey="seo_markets" field={field} value={value} onChange={onChange} />;
    case 'website':
      return <WebsiteSelect field={field} value={value} onChange={onChange} />;
    case 'text':
    default:
      return (
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
        />
      );
  }
};

export default ToolkitFormModal;
