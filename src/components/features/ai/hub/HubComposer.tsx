import React from 'react';
import { Sparkles, Pin, X, Layers } from 'lucide-react';
import { TooltipProvider } from '@/components/core/ui/tooltip';
import { cn } from '@/lib/utils';
import { TOOLKITS } from '@/components/features/ai/agentToolsCatalog';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { HubAttachments } from '@/components/features/ai/hub/HubAttachments';
import { HubAgentRow } from '@/components/features/ai/hub/HubAgentRow';
import { HubInputRow } from '@/components/features/ai/hub/HubInputRow';

/** Everything under the conversation. */
export const HubComposer: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    selectedAgent, setInput, setShowToolkitPicker, activeToolkits, updateActiveToolkits,
    fileInputRef, pinnedMaterials, setPinnedMaterials, handleUnpinMaterial, isRecording,
    interimTranscript, handleImageUpload,
  } = h;
  return (
    <div className="px-3 pb-4 pt-2 sm:px-5 sm:pb-5">
      {/* Voice Recording Indicator */}
      {isRecording && interimTranscript && (
        <div className="pb-2">
          <div className="p-2 border rounded-lg" style={{ background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.3)' }}>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse"></div>
              <span className="text-sm text-red-700">Listening: {interimTranscript}</span>
            </div>
          </div>
        </div>
      )}

      <HubAttachments h={h} />

      {/* Pinned Materials Tray (Interior Designer only) */}
      {selectedAgent === 'interior-designer' && pinnedMaterials.length > 0 && (
        <div className="px-4 pt-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground font-medium flex items-center gap-1">
              <Pin className="h-3 w-3" /> Pinned materials ({pinnedMaterials.length}/14)
            </span>
            {pinnedMaterials.map(m => (
              <div key={m.id} className="relative group flex items-center gap-1 border border-hairline bg-card rounded-sm pl-1 pr-2 py-0.5">
                {m.imageUrl && (
                  <img src={m.imageUrl} alt={m.name} className="w-5 h-5 rounded-full object-cover flex-shrink-0" />
                )}
                <span className="text-xs text-foreground max-w-[80px] truncate">{m.name}</span>
                <button
                  onClick={() => handleUnpinMaterial(m.id)}
                  className="ml-0.5 text-muted-foreground hover:text-foreground"
                  title="Unpin"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            <button
              onClick={() => setPinnedMaterials([])}
              className="text-xs text-muted-foreground hover:text-destructive underline"
            >
              Clear all
            </button>
          </div>
          {/* Generate with pinned materials action */}
          <div className="flex gap-2 mt-2">
            <button
              onClick={() => setInput('Generate an interior design incorporating my pinned materials. Use their exact colors, textures, and finishes for the walls, floors, and surfaces.')}
              className="flex items-center gap-1 px-2.5 py-1 border border-hairline bg-card hover:bg-accent text-xs font-medium text-foreground transition-colors"
              title="Generate a design using all pinned catalog materials"
            >
              <Sparkles className="w-3 h-3" />
              Generate with these materials
            </button>
            <button
              onClick={() => setInput('Create a materials selection board showcasing all my pinned materials in a professional layout.')}
              className="flex items-center gap-1 px-2.5 py-1 border border-hairline bg-card hover:bg-accent text-xs font-medium text-foreground transition-colors"
              title="Create a professional materials board from pinned catalog materials"
            >
              <Layers className="w-3 h-3" />
              Materials Board
            </button>
          </div>
        </div>
      )}


      {/* Input Controls */}
      <div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf,.xml,.csv,text/xml,application/xml,text/csv"
          multiple
          className="hidden"
          onChange={handleImageUpload}
        />

        {/* Unified input container */}
        <TooltipProvider delayDuration={200}>
        <div className="border border-input rounded-xl bg-background shadow-sm">

          {/* Agent row — dropdown selector. JARVIS (orchestrator) is the
              default and auto-routes to the right specialist; the rest are
              pickable directly. */}
            <HubAgentRow h={h} />

          {/* Main input row */}
          <HubInputRow h={h} />
        </div>
        </TooltipProvider>

        <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap">
          {/* Keyboard hint is desktop-only — it costs a whole line on a phone
              and there is no "/" affordance worth teaching on touch. */}
          <div className="hidden text-xs text-muted-foreground sm:block">
            Type <kbd className="px-1 py-0.5 rounded bg-muted/50 text-[10px]">/</kbd> to launch a workflow or invoke a specific tool
          </div>
          {/* Active toolkit chips — always visible above the chat. The Core
              toolkit is rendered as a quiet badge; user-enabled toolkits as
              removable chips. Click "+" to open the picker. */}
          <div className="flex items-center gap-1 flex-wrap">
            {activeToolkits
              .map((id) => TOOLKITS.find((t) => t.id === id))
              .filter((tk): tk is NonNullable<typeof tk> => !!tk)
              .sort((a, b) => Number(!!b.alwaysOn) - Number(!!a.alwaysOn))
              .map((tk) => {
                const removable = !tk.alwaysOn;
                return (
                  <span
                    key={tk.id}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] border',
                      tk.alwaysOn
                        ? 'border-border/60 bg-muted/30 text-muted-foreground'
                        : 'border-primary/40 bg-primary/10 text-primary',
                    )}
                    title={tk.description}
                  >
                    <Layers className="h-2.5 w-2.5" />
                    {tk.name}
                    {removable && (
                      <button
                        onClick={() => updateActiveToolkits(activeToolkits.filter((id) => id !== tk.id))}
                        className="hover:text-destructive transition"
                        title="Remove"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </span>
                );
              })}
            <button
              onClick={() => setShowToolkitPicker(true)}
              className="inline-flex items-center gap-0.5 border border-dashed border-border/60 hover:border-primary/40 hover:text-primary transition px-2 py-0.5 text-[10px] text-muted-foreground"
            >
              <Layers className="h-2.5 w-2.5" /> + Toolkit
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
