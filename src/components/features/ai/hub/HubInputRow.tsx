import React from 'react';
import { Send, Mic, Paperclip, Layers, Globe, Loader2 } from 'lucide-react';
import { Textarea } from '@/components/core/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/core/ui/tooltip';
import { cn } from '@/lib/utils';
import { ALWAYS_ON_TOOLKIT_IDS } from '@/components/features/ai/agentToolsCatalog';
import { CommandPalette } from '@/components/features/ai/workflows/CommandPalette';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

/** The text box, voice, attach and send. */
export const HubInputRow: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    userRole, selectedAgent, setToolkitFormState, input, setInput, isLoading, attachedImages,
    attachedCatalogPdfs, attachedDocuments, setShowInspirationModal, setShowToolkitPicker,
    activeToolkits, bootWorkflowLocally, paletteOpen, setPaletteOpen, paletteQuery, setPaletteQuery,
    enabledModulesArray, fileInputRef, uploadingCatalogPdf, handleSendMessage, handleComposerPaste,
    transcribingVoice, voiceAvailable, voiceActive, handleVoiceInput,
  } = h;
  return (
    <div className="flex items-stretch">

      {/* Left panel: attach, voice, prompt library */}
      {/* On a phone a 4-high icon column forced the whole composer to
          ~120px tall; a 2×2 grid halves that without hiding tools. */}
      <div className="grid shrink-0 grid-cols-2 content-center items-center justify-items-center gap-0.5 border-r border-input px-1 py-2 sm:flex sm:flex-col sm:justify-around sm:gap-1 sm:px-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <button aria-label="Attach a file"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingCatalogPdf}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors disabled:opacity-50"
            >
              {uploadingCatalogPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
            </button>
          </TooltipTrigger>
          <TooltipContent side="left"><p>Attach images or a catalog PDF (extract products)</p></TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <button aria-label="Record"
              onClick={handleVoiceInput}
              disabled={!voiceAvailable || transcribingVoice}
              className={cn(
                'p-1.5 rounded-lg transition-colors',
                voiceActive
                  ? 'bg-red-500 text-white animate-pulse'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/60',
                !voiceAvailable && 'opacity-40 cursor-not-allowed',
              )}
            >
              {transcribingVoice ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">
            <p>{voiceActive ? 'Stop recording' : transcribingVoice ? 'Transcribing…' : !voiceAvailable ? 'Voice not supported' : 'Voice input'}</p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <button aria-label="Design inspiration from a web address"
              onClick={() => setShowInspirationModal(true)}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            >
              <Globe className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left"><p>Design inspiration from URL</p></TooltipContent>
        </Tooltip>

        {/* ✨ Prompt Builder button removed. Starter
             processes now live inside the Toolkits picker (below),
             each launchable as a guided process. One surface. */}

        {/* Toolkits — primary picker. Visual cards, no checkboxes. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button aria-label="Toolkits"
              onClick={() => setShowToolkitPicker(true)}
              className={cn(
                'p-1.5 rounded-lg transition-colors relative',
                activeToolkits.filter((id) => !ALWAYS_ON_TOOLKIT_IDS.includes(id)).length > 0
                  ? 'text-primary bg-primary/10 hover:bg-primary/20'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/60',
              )}
            >
              <Layers className="h-4 w-4" />
              {activeToolkits.filter((id) => !ALWAYS_ON_TOOLKIT_IDS.includes(id)).length > 0 && (
                <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-medium flex items-center justify-center">
                  {activeToolkits.filter((id) => !ALWAYS_ON_TOOLKIT_IDS.includes(id)).length}
                </span>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">
            <p>
              {activeToolkits.filter((id) => !ALWAYS_ON_TOOLKIT_IDS.includes(id)).length > 0
                ? `${activeToolkits.filter((id) => !ALWAYS_ON_TOOLKIT_IDS.includes(id)).length} toolkit${activeToolkits.filter((id) => !ALWAYS_ON_TOOLKIT_IDS.includes(id)).length === 1 ? '' : 's'} loaded — click to manage`
                : 'Toolkits — enable clusters of related tools'}
            </p>
          </TooltipContent>
        </Tooltip>

      </div>

      {/* Textarea — resizable, with slash-command palette */}
      <div className="relative min-w-0 flex-1">
        <CommandPalette
          open={paletteOpen}
          onClose={() => { setPaletteOpen(false); setPaletteQuery(''); }}
          query={paletteQuery}
          agentId={selectedAgent}
          role={userRole}
          enabledModules={enabledModulesArray}
          onLaunchWorkflow={(wf) => {
            // Boot the visual wizard locally so the user gets the
            // step-by-step UI immediately (no LLM round-trip). The
            // agent only sees the next-step continuation messages.
            // For workflows that don't have a wizard-friendly first
            // step (no input_schema), fall back to a generic prompt.
            const firstStep = wf.steps[0];
            if (firstStep?.input_schema?.length) {
              bootWorkflowLocally(wf.id);
            } else {
              setInput(wf.examples?.[0] || `Run the "${wf.name}" workflow.`);
            }
          }}
          onUseExample={(prompt) => setInput(prompt)}
          onLaunchForm={(qs, tk) => {
            // Form-bearing quick-start picked from the slash palette —
            // collect fields first, then auto-send (same flow as cards).
            setPaletteOpen(false);
            setPaletteQuery('');
            setToolkitFormState({ quickStart: qs, toolkit: tk });
          }}
        />
        <Textarea
          value={input}
          onChange={(e) => {
            const v = e.target.value;
            setInput(v);
            // Slash-trigger: opens when input starts with '/'. Query = chars after '/'.
            if (v.startsWith('/')) {
              setPaletteOpen(true);
              setPaletteQuery(v.slice(1));
            } else if (paletteOpen) {
              setPaletteOpen(false);
              setPaletteQuery('');
            }
          }}
          onKeyDown={(e) => {
            if (paletteOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter' || e.key === 'Escape')) {
              // Let the palette handle navigation keys
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSendMessage();
            }
          }}
          onPaste={handleComposerPaste}
          placeholder="Type your message... (Shift+Enter for new line, / for tools)"
          className="min-h-[56px] sm:min-h-[80px] max-h-[400px] !resize-y border-0 rounded-none shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 p-3 text-sm bg-transparent w-full"
        />
      </div>

      {/* Right panel: send button — full height */}
      <button aria-label="Send"
        onClick={handleSendMessage}
        disabled={isLoading || (!input.trim() && attachedImages.length === 0 && attachedCatalogPdfs.length === 0 && attachedDocuments.length === 0)}
        className={cn(
          'flex shrink-0 items-center justify-center px-3.5 sm:px-4 border-l border-input rounded-r-xl transition-colors',
          isLoading || (!input.trim() && attachedImages.length === 0 && attachedCatalogPdfs.length === 0 && attachedDocuments.length === 0)
            ? 'text-muted-foreground/40 bg-muted/20 cursor-not-allowed'
            : 'bg-primary text-primary-foreground hover:bg-primary/90',
        )}
      >
        <Send className="h-4 w-4" />
      </button>

    </div>
  );
};
