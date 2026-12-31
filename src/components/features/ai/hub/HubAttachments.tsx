import React from 'react';
import {
  Paperclip, Sparkles, X, LayoutTemplate, Layers, GripVertical, ArrowLeftRight, Pencil, Eraser,
  FileText,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { GENERATION_CREDIT_COSTS } from '@/config/imageGenerationCredits';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

/** What the next message carries. */
export const HubAttachments: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    selectedAgent, setInput, attachedImages, setAttachedImages, attachedCatalogPdfs,
    setAttachedCatalogPdfs, attachedDocuments, setAttachedDocuments, selectedGenerationMode,
    setSelectedGenerationMode, imageDragOverIndex, setImageDragOverIndex, imageDragIndexRef,
    setShowNewDesignModal, launchInteriorQuickStart,
  } = h;
  return (
    <>
      {/* Attached catalog source PDFs — shown as removable chips; the extraction
          instruction is built from these at send-time (no composer text dump). */}
      {attachedCatalogPdfs.length > 0 && (
        <div className="pb-2 flex flex-wrap gap-2">
          {attachedCatalogPdfs.map((pdf) => (
            <div
              key={pdf.id}
              className="flex items-center gap-2 rounded-full border border-input bg-muted/60 pl-2.5 pr-1.5 py-1 text-xs"
              title={pdf.filename}
            >
              <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <span className="max-w-[200px] truncate">{pdf.filename}</span>
              <button
                type="button"
                onClick={() => setAttachedCatalogPdfs((prev) => prev.filter((p) => p.id !== pdf.id))}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                aria-label={`Remove ${pdf.filename}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Attached readable documents (PDFs Claude reads directly) */}
      {attachedDocuments.length > 0 && (
        <div className="pb-2 flex flex-wrap gap-2">
          {attachedDocuments.map((doc, i) => (
            <div
              key={`${doc.name}-${i}`}
              className="flex items-center gap-2 rounded-full border border-primary/40 bg-primary/10 pl-2.5 pr-1.5 py-1 text-xs"
              title={`${doc.name} — Claude will read this document`}
            >
              <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="max-w-[200px] truncate">{doc.name}</span>
              <button
                type="button"
                onClick={() => setAttachedDocuments((prev) => prev.filter((_, idx) => idx !== i))}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                aria-label={`Remove ${doc.name}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Attached Images */}
      {attachedImages.length > 0 && (
        <div className="pb-2 space-y-2">

          {/* 2-image drag-and-drop slots for interior designer */}
          {attachedImages.length >= 2 && selectedAgent === 'interior-designer' ? (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Drag to set the correct role for each image:</p>
              <div className="flex gap-3">
                {[0, 1].map((slotIdx) => {
                  const img = attachedImages[slotIdx];
                  const isDragOver = imageDragOverIndex === slotIdx;
                  const slotLabel = slotIdx === 0 ? 'Inspiration' : 'Your Room';
                  const slotDesc = slotIdx === 0 ? 'Style & colors to copy' : 'Layout to preserve';
                  const slotColor = slotIdx === 0
                    ? 'border-primary bg-accent'
                    : 'border-hairline bg-card';
                  const labelColor = slotIdx === 0
                    ? 'bg-accent text-foreground'
                    : 'bg-muted text-foreground';

                  return (
                    <div
                      key={slotIdx}
                      role="presentation"
                      className="flex flex-col items-center gap-1"
                      onDragOver={(e) => { e.preventDefault(); setImageDragOverIndex(slotIdx); }}
                      onDragLeave={() => setImageDragOverIndex(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = imageDragIndexRef.current;
                        if (from !== null && from !== slotIdx) {
                          setAttachedImages((prev) => {
                            const next = [...prev];
                            [next[from], next[slotIdx]] = [next[slotIdx], next[from]];
                            return next;
                          });
                        }
                        setImageDragOverIndex(null);
                        imageDragIndexRef.current = null;
                      }}
                    >
                      <div
                        role="presentation"
                        draggable
                        onDragStart={() => { imageDragIndexRef.current = slotIdx; }}
                        onDragEnd={() => { imageDragIndexRef.current = null; setImageDragOverIndex(null); }}
                        className={cn(
                          'relative w-28 h-28 rounded-xl overflow-hidden border-2 border-dashed cursor-grab active:cursor-grabbing transition-all duration-150',
                          slotColor,
                          isDragOver && 'scale-105 brightness-95',
                        )}
                      >
                        <img
                          src={img}
                          alt={slotLabel}
                          className="w-full h-full object-cover"
                        />
                        {/* Drag handle overlay */}
                        <div className="absolute inset-0 bg-black/0 hover:bg-black/20 transition-colors flex items-center justify-center">
                          <GripVertical className="w-5 h-5 text-white drop-shadow opacity-0 hover:opacity-100 transition-opacity" />
                        </div>
                        <button
                          aria-label={`Remove ${slotLabel}`}
                          onClick={() => setAttachedImages((prev) => prev.filter((_, i) => i !== slotIdx))}
                          className="absolute top-1 right-1 bg-black/50 hover:bg-destructive text-white rounded-full w-5 h-5 flex items-center justify-center text-xs transition-colors"
                        >
                          ×
                        </button>
                        {/* Keyboard equivalent of the drag-to-swap above. With two slots the
                            reorder IS a swap, so one control covers it. */}
                        {attachedImages.length > 1 && (
                          <button
                            aria-label={`Swap ${slotLabel} with the other slot`}
                            title="Swap the two images"
                            onClick={() => setAttachedImages((prev) => {
                              const next = [...prev];
                              [next[0], next[1]] = [next[1], next[0]];
                              return next;
                            })}
                            className="absolute bottom-1 right-1 bg-black/50 hover:bg-black/70 text-white rounded-full w-5 h-5 flex items-center justify-center transition-colors"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <span className={cn('text-xs font-semibold px-2 py-0.5 rounded-full', labelColor)}>
                        {slotLabel}
                      </span>
                      <span className="text-xs text-muted-foreground/70">{slotDesc}</span>
                    </div>
                  );
                })}

                {/* Extra images beyond slot 2 — plain thumbnails */}
                {attachedImages.slice(2).map((img, i) => (
                  <div key={i + 2} className="relative w-14 h-14 self-start mt-1">
                    <img src={img} alt="Attached" className="w-full h-full object-cover rounded-lg" />
                    <button
                      onClick={() => setAttachedImages((prev) => prev.filter((_, idx) => idx !== i + 2))}
                      className="absolute -top-1.5 -right-1.5 bg-destructive text-destructive-foreground rounded-full w-4 h-4 flex items-center justify-center text-xs"
                    >×</button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* Default: framed attachments section so images read clearly
               against the chat area (header + count + bordered thumbnails). */
            <div className="rounded-xl border border-border/60 bg-muted/30 p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>
                    {attachedImages.length} image{attachedImages.length === 1 ? '' : 's'} attached
                  </span>
                </div>
                <button
                  onClick={() => setAttachedImages([])}
                  className="text-xs text-muted-foreground/70 hover:text-destructive transition-colors"
                >
                  Clear All
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {attachedImages.map((img, idx) => (
                  <div
                    key={img}
                    className="group relative h-20 w-20 overflow-hidden rounded-lg border border-border bg-background shadow-sm ring-1 ring-border/50"
                  >
                    <img src={img} alt={`Attachment ${idx + 1}`} className="h-full w-full object-cover" />
                    <button
                      onClick={() => setAttachedImages((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remove attachment"
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity hover:bg-destructive group-hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* Quick action chips — interior designer only */}
          {selectedAgent === 'interior-designer' && (
            <div className="flex flex-wrap gap-1.5">
              {/* New Design — collects room/style/details upfront in a modal
                  (same pattern as Stage Room / Edit Image) so the agent never
                  has to ask follow-up questions in a second turn. */}
              <button
                onClick={() => setShowNewDesignModal(true)}
                className="flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors bg-primary text-primary-foreground border-primary hover:opacity-90"
                title="Design a room from scratch — pick room type, style, and details upfront"
              >
                <Sparkles className="w-3 h-3" />
                Design a Room
              </button>

              {/* Floor Plan → 3D Render — guided capture (photo-first) */}
              <button
                onClick={() => launchInteriorQuickStart('Floor Plan → 3D')}
                className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${selectedGenerationMode === 'floor-plan-render' ? 'border-primary bg-accent text-foreground' : 'border-hairline bg-card text-foreground hover:bg-accent'}`}
                title="Convert a floor plan to a photorealistic eye-level interior perspective"
              >
                <LayoutTemplate className="w-3 h-3" />
                Floor Plan → 3D Render
              </button>

              {/* Redesign Room (1 image) or Copy Style (2 images) — Flux Depth Pro */}
              <button
                onClick={() => {
                  if (attachedImages.length >= 2) {
                    setSelectedGenerationMode('copy-style');
                    setInput(
                      'I have two images uploaded.\n\n' +
                      'Image 1 (Inspiration): Extract the complete visual design — all floor materials, wall treatments/colors/textures, ceiling finish, furniture style and silhouettes, upholstery fabrics and patterns, hardware and fixture finishes, lighting atmosphere, decorative objects, and full color palette.\n\n' +
                      'Image 2 (My Room): This is the room to redesign.\n\n' +
                      'STRUCTURAL LOCK (never changes): wall positions, room dimensions, door and window openings, camera angle, perspective. These are the only things that are preserved from Image 2.\n\n' +
                      'EVERYTHING ELSE follows Image 1 completely — surfaces, fixtures, furniture, and fittings are ALL determined by Image 1, not by Image 2.\n\n' +
                      'FIXTURE REPLACEMENT RULES:\n' +
                      '- For each element in Image 2, look at what Image 1 shows in the equivalent functional zone.\n' +
                      '- If Image 1 shows the SAME type of element (e.g. both have a bathtub): keep it, but fully restyle its shape, finish, and material to exactly match Image 1.\n' +
                      '- If Image 1 shows a DIFFERENT element in that zone (e.g. Image 2 has bathtub, Image 1 has walk-in shower): completely erase the Image 2 element and replace it with exactly what Image 1 shows — same geometry, proportions, materials, finish. No remnant of the original shape.\n' +
                      '- If Image 1 shows NO element in that zone (e.g. Image 2 has a towel rack but Image 1 has empty wall): remove the element and apply the wall finish from Image 1.\n' +
                      '- Apply this same logic to every element in every room type — fixtures, furniture, fittings, decor, anything.\n\n' +
                      'SURFACE RULES: Every surface — floor, all walls, ceiling, tiles, cladding, niches — must exactly replicate the materials, colors, pattern, and texture from Image 1. No surface from Image 2 survives.\n\n' +
                      'Photorealistic professional render. No partial replacements, no hybrid shapes, no remnants of the original. Every element is either fully replaced by Image 1 or (if Image 1 has no equivalent) rendered in the closest matching style to Image 1.',
                    );
                  } else {
                    // Single-image redesign → guided capture (photo-first + target style).
                    launchInteriorQuickStart('Redesign from a Photo');
                  }
                }}
                className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${(selectedGenerationMode === 'redesign' || selectedGenerationMode === 'copy-style') ? 'border-primary bg-accent text-foreground' : 'border-hairline bg-card text-foreground hover:bg-accent'}`}
                title={attachedImages.length >= 2 ? 'Image 1 = inspiration style, Image 2 = your room (layout preserved)' : 'Redesign room keeping exact layout — uses Flux Depth Pro'}
              >
                <Layers className="w-3 h-3" />
                {attachedImages.length >= 2 ? 'Copy Style' : 'Redesign Room'}
              </button>

              {/* Edit Image — guided capture (photo-first), then the targeted-edit builder */}
              <button
                onClick={() => launchInteriorQuickStart('Edit a photo')}
                className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${selectedGenerationMode === 'image-edit' ? 'border-primary bg-accent text-foreground' : 'border-hairline bg-card text-foreground hover:bg-accent'}`}
                title="Make targeted changes — change floor, lighting, plants, style, and more"
              >
                <Pencil className="w-3 h-3" />
                Edit Image
              </button>

              {/* Empty a Room — the step BEFORE staging. Sits immediately left of Stage
                  Room because that is the order the two are used in: the photo people
                  actually have is furnished, and the stager needs it bare. */}
              <button
                onClick={() => launchInteriorQuickStart('Empty a room')}
                className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${selectedGenerationMode === 'unstage' ? 'border-primary bg-accent text-foreground' : 'border-hairline bg-card text-foreground hover:bg-accent'}`}
                title="Remove all furniture and decor, keeping the room's architecture — do this before staging a furnished photo"
              >
                <Eraser className="w-3 h-3" />
                Empty Room
              </button>

              {/* Virtual Staging — guided capture (photo-first), then the staging wizard */}
              <button
                onClick={() => launchInteriorQuickStart('Stage a room')}
                className="flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors border-hairline bg-card text-foreground hover:bg-accent"
                title={`Virtually stage this room with AI-generated furniture (${GENERATION_CREDIT_COSTS['gemini-nano-banana-3']} credits)`}
              >
                <Sparkles className="w-3 h-3" />
                Stage Room
              </button>
            </div>
          )}
        </div>
      )}

    </>
  );
};
