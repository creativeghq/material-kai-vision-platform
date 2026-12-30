import React from 'react';
import { X } from 'lucide-react';
import { JobSitesFormModal } from '@/components/features/ai/JobSitesFormModal';
import { TechRadarReviewModal } from '@/components/features/ai/TechRadarReviewModal';
import { ToolkitFormModal } from '@/components/features/ai/ToolkitFormModal';
import { VirtualStagingModal } from '@/components/features/ai/VirtualStagingModal';
import { InspirationUrlModal } from '@/components/features/ai/InspirationUrlModal';
import { ToolkitPickerModal } from '@/components/features/ai/ToolkitPickerModal';
import { CABINET_HARDWARE_OPTIONS } from '@/config/cabinetHardware';
import { AGENT_MAX_IMAGES } from '@/config/agentAttachmentLimits';
import { CreditTopUpDialog } from '@/components/core/CreditTopUpDialog';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { HubImageDialogs } from '@/components/features/ai/hub/HubImageDialogs';

/** The pop-ups the chat can open. */
export const HubDialogs: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    userRole, toast, topUpRequest, setTopUpRequest, selectedAgent, jobSitesFormState,
    setJobSitesFormState, techRadarFormState, setTechRadarFormState, toolkitFormState,
    setToolkitFormState, pendingDirectRunRef, input, setInput, attachedImages, setAttachedImages,
    setSelectedGenerationMode, setShowGeminiEditModal, setGeminiEditRoomType, setGeminiEditStyle,
    showInspirationModal, setShowInspirationModal, showNewDesignModal, setShowNewDesignModal,
    showToolkitPicker, setShowToolkitPicker, activeToolkits, handleQuickStart, updateActiveToolkits,
    enabledModulesArray, setVirtualStagingImageUrl, lightboxImage,
    setLightboxImage, queueSend,
  } = h;
  return (
    <>
      {/* Toolkit Picker Modal — the SINGLE tool surface: toggle clusters AND
          launch each toolkit's guided processes (quick-starts). Replaces the
          old separate ✨ prompts modal. */}
      <ToolkitPickerModal
        open={showToolkitPicker}
        onClose={() => setShowToolkitPicker(false)}
        role={userRole}
        enabledModules={enabledModulesArray}
        activeToolkitIds={activeToolkits}
        onChange={updateActiveToolkits}
        currentAgentId={selectedAgent}
        onLaunchQuickStart={(qs, tk) => {
          setShowToolkitPicker(false);
          handleQuickStart(qs, tk);
        }}
      />


      {/* Inspiration URL Modal */}
      {showInspirationModal && (
        <InspirationUrlModal
          onSubmit={(url, focus) => {
            const focusSuffix = focus !== 'all' ? ` (focus on ${focus} surfaces)` : '';
            setInput(`Find materials matching this design inspiration: ${url}${focusSuffix}`);
            setShowInspirationModal(false);
          }}
          onClose={() => setShowInspirationModal(false)}
        />
      )}

      {/* New Design — upfront room/style/details collection for from-scratch 3D
          designs. Reuses VirtualStagingModal (variant="design"): same room/style
          pickers, optional step 3. Composes a complete prompt and auto-sends so the
          agent calls generate_3d immediately without a second-turn question. */}
      {showNewDesignModal && (
        <VirtualStagingModal
          isOpen={showNewDesignModal}
          onClose={() => setShowNewDesignModal(false)}
          variant="design"
          initialDetails={input}
          hasReferenceImage={attachedImages.length > 0}
          onGenerate={({ room, style, furnitureItems, cabinetHardware }) => {
            setShowNewDesignModal(false);
            setSelectedGenerationMode(null);
            const base = `Generate a ${style.toLowerCase()} ${room.toLowerCase()} interior design.`;
            const extra = furnitureItems.trim();
            const refNote = attachedImages.length > 0
              ? ' Use my uploaded image as the reference room to redesign.'
              : '';
            const hardwareNote = cabinetHardware
              ? ` Cabinet hardware: ${CABINET_HARDWARE_OPTIONS[cabinetHardware].label} (cabinetHardware=${cabinetHardware}) on every door and drawer.`
              : '';
            const composedPrompt = (extra ? `${base} Include: ${extra}.` : base) + hardwareNote + refNote;
            setInput(composedPrompt);
            queueSend();
          }}
        />
      )}

      <HubImageDialogs h={h} />

      {/* Job-sites modal — triggered by the manage_job_sites agent tool when user is vague */}
      <ToolkitFormModal
        state={toolkitFormState}
        onClose={() => setToolkitFormState(null)}
        onSubmit={(renderedPrompt) => {
          // Collected the fields — inject the complete message and auto-send it.
          setInput(renderedPrompt);
          setToolkitFormState(null);
          queueSend();
        }}
        onRunTool={({ toolName, toolInput, renderedPrompt, toolkit, quickStart }) => {
          // Deterministic run — stash the payload and fire the same send pipeline
          // in mode:'direct_tool'. The agent switch (if any) already happened when
          // the quick-start opened the form, so selectedAgent is correct here.
          // The bubble says what was collected ("How many "oak 20mm" do we have
          // in stock?"), not the form's title.
          pendingDirectRunRef.current = {
            toolName,
            toolInput,
            say: renderedPrompt || quickStart.prompt || quickStart.label,
            done: quickStart.done ?? '',
            toolkitId: toolkit.id,
            quickStartLabel: quickStart.label,
          };
          setToolkitFormState(null);
          queueSend();
        }}
        onGenerate={({ images, mode, opensModal, renderedPrompt }) => {
          // Interior image flow: the form already captured the photo(s) + creative
          // inputs. Attach the photo(s), then either open a guided builder seeded
          // with it (staging wizard / gemini-edit canvas) or force the generation
          // pipeline + auto-send the rendered prompt as ONE complete message.
          setToolkitFormState(null);
          if (images.length > 0) setAttachedImages(images.slice(0, AGENT_MAX_IMAGES));
          if (opensModal === 'virtual-staging') {
            if (images[0]) setVirtualStagingImageUrl(images[0]);
            return;
          }
          if (opensModal === 'gemini-edit') {
            setGeminiEditRoomType(null);
            setGeminiEditStyle(null);
            setShowGeminiEditModal(true);
            return;
          }
          if (mode) setSelectedGenerationMode(mode);
          setInput(renderedPrompt);
          // Let setState commit (attached images + mode) before the send reads them.
          queueSend();
        }}
      />

      <JobSitesFormModal
        state={jobSitesFormState}
        onClose={() => setJobSitesFormState(null)}
        onSubmit={(followupMessage) => {
          setInput(followupMessage);
          toast({
            title: 'Form ready',
            description: 'Review the message in the input box and hit Send to apply.',
          });
        }}
      />

      {/* Tech Radar setup modal — triggered by Pepper's tech_radar_form_open chunk */}
      <TechRadarReviewModal
        state={techRadarFormState}
        onClose={() => setTechRadarFormState(null)}
        onSubmit={(followupMessage) => {
          setInput(followupMessage);
          setTechRadarFormState(null);
          queueSend();
        }}
      />

      {/* Image Lightbox — full-size view of generated images */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-sm"
          role="dialog"
          aria-label={lightboxImage.name || 'Image preview'}
        >
          {/* Click-to-dismiss backdrop. It sits BEHIND the content as its own presentational
              layer rather than being an onClick on the dialog itself - a dialog is not a button,
              and keyboard dismissal is Escape (useEscapeKey above) plus the close button. */}
          <div
            role="presentation"
            className="absolute inset-0"
            onClick={() => setLightboxImage(null)}
          />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setLightboxImage(null); }}
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white transition hover:bg-white/20"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            role="presentation"
            src={lightboxImage.url}
            alt={lightboxImage.name || 'Generated image'}
            className="max-h-[92vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          {lightboxImage.name && (
            <div className="absolute bottom-6 left-1/2 max-w-[80vw] -translate-x-1/2 rounded-full bg-black/60 px-4 py-2 text-sm text-white">
              {lightboxImage.name}
            </div>
          )}
        </div>
      )}

      <CreditTopUpDialog
        open={!!topUpRequest}
        request={topUpRequest ?? undefined}
        onClose={() => setTopUpRequest(null)}
      />
    </>
  );
};
