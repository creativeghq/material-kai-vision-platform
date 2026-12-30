import React from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { VirtualStagingModal } from '@/components/features/ai/VirtualStagingModal';
import { ProgressiveImageGrid } from '@/components/features/ai/ProgressiveImageGrid';
import { imageActions } from '@/components/features/ai/hub/imageActions';
import { SheetWizardModal, type SheetWizardResult } from '@/components/features/sheets/SheetWizardModal';
import { GeminiEditModal } from '@/components/features/ai/GeminiEditModal';
import { RegionEditCanvas, type RegionEditResult } from '@/components/features/ai/RegionEditCanvas';
import { looksInsufficientCredits } from '@/utils/edgeError';
import { AGENT_MAX_IMAGES } from '@/config/agentAttachmentLimits';
import { keepOnlyMarkedArea, REGION_EDIT_CREDITS } from '@/components/features/ai/regionEdit';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

/** The pop-ups that change a picture. */
export const HubImageDialogs: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    toast, setTopUpRequest, selectedAgent, selectedModel, messages, setMessages, setInput,
    attachedImages, setAttachedImages, setSelectedGenerationMode, geminiModalImage, setGeminiModalImage,
    showGeminiEditModal, setShowGeminiEditModal, geminiEditRoomType, geminiEditStyle, regionEditImageUrl,
    setRegionEditImageUrl, sheetWizardOpen, setSheetWizardOpen, sheetWizardType, currentConversationId,
    workspaceId, saveAndLinkMessage, conversationIdRef, virtualStagingImageUrl,
    setVirtualStagingImageUrl, pinnedMaterials, handleGenerateVideo,
    handleGenerateMaterialsBoard, handleGenerateVirtualStaging, can3D, openingIn3D, handleOpenIn3D, queueSend, referenceOnlyRef,
  } = h;
  return (
    <>
      {/* Gemini single-image modal — reuses ProgressiveImageGrid's full modal (Edit Mode, zone select, Products tab, all actions) */}
      {geminiModalImage && (
        <ProgressiveImageGrid
          jobId=""
          modelCount={0}
          models={[]}
          directImage={{
            url: geminiModalImage.url,
            title: geminiModalImage.kind === 'generated' ? 'Generated Design' : 'Your Room Photo',
          }}
          onDirectImageClose={() => setGeminiModalImage(null)}
          workspaceId={workspaceId}
          onOpenIn3D={can3D ? (imageUrl) => void handleOpenIn3D(imageUrl, geminiModalImage.kind === 'uploaded' ? 'photo' : 'render') : undefined}
          openingIn3D={openingIn3D}
          onGenerateVideo={(imageUrl, videoType, vm) => {
            const ownerMsg = messages.find(m => m.geminiImageData?.image_url === imageUrl) ?? messages[messages.length - 1];
            handleGenerateVideo(imageUrl, ownerMsg, videoType, vm);
          }}
          onGenerateMaterialsBoard={(imageUrl, boardMode) => {
            const ownerMsg = messages.find(m => m.geminiImageData?.image_url === imageUrl) ?? messages[messages.length - 1];
            handleGenerateMaterialsBoard(imageUrl, boardMode, ownerMsg);
          }}
          onGenerateVirtualStaging={(imageUrl, params) => handleGenerateVirtualStaging(imageUrl, params)}
          {...imageActions(h)}
        />
      )}

      {/* Virtual Staging Modal — for uploaded images + prompt library trigger */}
      {virtualStagingImageUrl !== null && (
        <VirtualStagingModal
          isOpen={virtualStagingImageUrl !== null}
          onClose={() => setVirtualStagingImageUrl(null)}
          onGenerate={async (params) => {
            const url = virtualStagingImageUrl;
            setVirtualStagingImageUrl(null);
            if (url) {
              await handleGenerateVirtualStaging(url, params);
            } else {
              // No image yet — fall back to pre-filling the textarea so the AI handles it
              setInput(`Stage this ${params.room} in ${params.style} style. Include: ${params.furnitureItems}`);
            }
          }}
        />
      )}

      {/* Gemini Edit Modal — 3-step structured image edit */}
      <SheetWizardModal
        open={sheetWizardOpen}
        onClose={() => setSheetWizardOpen(false)}
        presetType={sheetWizardType as any}
        onCreated={(res: SheetWizardResult) => {
          // Mount the same result card the agent flow uses: interactive →
          // canvas, passive → PDF preview. Persist best-effort if a conversation
          // is open so it survives a reload.
          if (res.is_interactive) {
            const canvasMsg = {
              id: `msg-sheet-canvas-${Date.now()}`,
              role: 'assistant' as const,
              content: 'Sheet ready for editing — use the canvas below to finish it, then click Render PDF.',
              timestamp: new Date(),
              agentId: selectedAgent,
              model: selectedModel,
              sheetCanvasData: {
                sheet_id: res.sheet_id,
                sheet_type: res.sheet_type,
                moodboard_id: res.moodboard_id,
                initial_data: res.initial_data || {},
                title: res.title,
              },
            };
            setMessages((prev) => [...prev, canvasMsg]);
            if (currentConversationId) {
              saveAndLinkMessage(canvasMsg.id, {
                conversationId: currentConversationId, role: 'assistant', content: canvasMsg.content,
                metadata: { agentId: selectedAgent, model: selectedModel, sheetCanvasData: canvasMsg.sheetCanvasData },
              }).catch(() => { /* non-blocking */ });
            }
          } else {
            const pdfMsg = {
              id: `msg-sheet-pdf-${Date.now()}`,
              role: 'assistant' as const,
              content: `${res.title} ready (${res.sheet_type.replace(/_/g, ' ')}).${res.page_count != null ? ` ${res.page_count} page${res.page_count === 1 ? '' : 's'}.` : ''}`,
              timestamp: new Date(),
              agentId: selectedAgent,
              model: selectedModel,
              sheetPdfData: {
                sheet_id: res.sheet_id,
                sheet_type: res.sheet_type,
                title: res.title,
                pdf_url: res.pdf_url,
                page_count: res.page_count,
                credits_used: res.credits_charged,
              },
            };
            setMessages((prev) => [...prev, pdfMsg]);
            if (currentConversationId) {
              saveAndLinkMessage(pdfMsg.id, {
                conversationId: currentConversationId, role: 'assistant', content: pdfMsg.content,
                metadata: { agentId: selectedAgent, model: selectedModel, sheetPdfData: pdfMsg.sheetPdfData },
              }).catch(() => { /* non-blocking */ });
            }
          }
        }}
      />

      <GeminiEditModal
        isOpen={showGeminiEditModal}
        onClose={() => setShowGeminiEditModal(false)}
        roomType={geminiEditRoomType}
        style={geminiEditStyle}
        referenceOptions={pinnedMaterials}
        onApply={(params) => {
          if (params.regionEdit) {
            // The picture Edit was clicked on is attached (behind the reference when there are two).
            const lastGenerated = [...messages].reverse().find(m => m.geminiImageData?.image_url)?.geminiImageData?.image_url ?? null;
            const photos = attachedImages.filter((u) => u !== referenceOnlyRef.current);
            const targetImage = photos[1] ?? photos[0] ?? lastGenerated;
            if (!targetImage) {
              toast({ title: 'No image to edit', description: 'Generate or attach a room image first, then use Region Edit.' });
              return;
            }
            setRegionEditImageUrl(targetImage);
            return;
          }
          // A material photo rides FIRST, as the reference slot, and the room being edited second.
          if (params.referenceImage) {
            const ref = params.referenceImage;
            const lastGenerated = [...messages].reverse().find((m) => m.geminiImageData?.image_url)?.geminiImageData?.image_url ?? null;
            const room = geminiModalImage?.url ?? attachedImages.find((u) => u !== ref) ?? lastGenerated ?? null;
            if (!room) {
              toast({ title: 'No room to edit', description: 'Attach or generate a room photo first; the material photo is the reference, not the room.', variant: 'destructive' });
              return;
            }
            setAttachedImages([ref, room].slice(0, AGENT_MAX_IMAGES));
          }
          // Direct submit: set input + modelTier indicator, then auto-send
          setSelectedGenerationMode('image-edit');
          // Encode model tier as a prefix the agent strips — generation-tools reads forcedMode from UI chip
          const tierPrefix = params.modelTier !== 'fast' ? `[model:${params.modelTier}] ` : '';
          setInput(tierPrefix + params.prompt);
          // Auto-submit after React state settles
          queueSend();
        }}
      />

      {/* Region Edit Canvas — full-screen mask painter */}
      {regionEditImageUrl && (
        <RegionEditCanvas
          imageUrl={regionEditImageUrl}
          onClose={() => setRegionEditImageUrl(null)}
          onApply={async (result: RegionEditResult) => {
            // Canvas stays open (applying=true) until this Promise resolves
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) {
              toast({ title: 'Not authenticated', variant: 'destructive' });
              return;
            }
            const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

            try {
              const res = await fetch(`${supabaseUrl}/functions/v1/generate-region-edit`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({
                  image_url: result.imageUrl,
                  mask_data_url: result.maskDataUrl,
                  prompt: result.prompt,
                  workspace_id: getActiveWorkspaceId(session.user?.id) ?? workspaceId,
                  conversation_id: conversationIdRef.current ?? undefined,
                }),
              });

              const data = await res.json();
              if (!data.success) {
                // Keep canvas open so user can retry or adjust
                if (data.insufficient_credits || looksInsufficientCredits(data.error)) {
                  // Out of credits is an OFFER, not a destructive toast. The canvas stays open
                  // behind the dialog, so buying and then pressing the same button is the whole
                  // recovery — the mask and the prompt are still there.
                  setTopUpRequest({ action: 'edit this area', required: REGION_EDIT_CREDITS, balance: data.balance ?? null });
                  return;
                }
                toast({
                  title: 'Region edit failed',
                  description: data.error ?? 'Unknown error',
                  variant: 'destructive',
                });
                return;
              }

              const editedUrl = await keepOnlyMarkedArea(result, data.image_url, session.user.id);
              // Success — close canvas and emit result into chat
              setRegionEditImageUrl(null);
              const regionGeminiImageData = {
                image_url: editedUrl,
                mode: 'image-edit',
                model: data.model,
                job_id: data.job_id,
                credits_used: data.credits_used,
              };
              const regionContent = 'Region edit applied.';
              const regionMessageId = `msg-${Date.now()}`;
              setMessages((prev) => [
                ...prev,
                {
                  id: regionMessageId,
                  role: 'assistant' as const,
                  content: regionContent,
                  timestamp: new Date(),
                  geminiImageData: regionGeminiImageData,
                },
              ]);
              // Persist it. This branch talks to generate-region-edit directly rather
              // than going through the agent stream, so it never hit the saveMessage
              // calls in the chunk handlers — the result lived in local state only and
              // a 20-credit edit vanished on reload.
              const regionConversationId = conversationIdRef.current;
              if (regionConversationId) {
                await saveAndLinkMessage(regionMessageId, {
                  conversationId: regionConversationId,
                  role: 'assistant',
                  content: regionContent,
                  metadata: { agentId: selectedAgent, model: selectedModel, geminiImageData: regionGeminiImageData },
                });
              }
            } catch (err) {
              toast({ title: 'Region edit failed', description: String(err), variant: 'destructive' });
            }
          }}
        />
      )}
    </>
  );
};
