import React, { useCallback, useEffect } from 'react';
import { getErrorMessage } from '@/core/errors/utils';
import { useVoiceRecording } from '@/hooks/useVoiceRecording';
import { transcribeRecording } from '@/services/voiceDictationService';
import { TOOLKITS } from '@/components/features/ai/agentToolsCatalog';
import { catalogsService } from '@/services/catalogsService';
import {
  AGENT_MAX_IMAGES, AGENT_MAX_DOCUMENTS, AGENT_MAX_MULTIMODAL_CHARS, attachmentRoom,
  attachmentsWithinBytes,
} from '@/config/agentAttachmentLimits';
import { useHubActions } from '@/components/features/ai/hub/useHubActions';
import { useHubGeneration } from '@/components/features/ai/hub/useHubGeneration';
import { useSendMessage } from '@/components/features/ai/hub/useSendMessage';
import type { HubState } from '@/components/features/ai/hub/useHubState';

// Chunk types that were emitted but rendered as plain text. Routed
// through one generic AgentResultCard (title + structured payload).
/** Catalogue data files the composer accepts besides PDFs. Their MIME is fixed by extension (Windows reports CSV as Excel). */
const DATA_FILE_RE = /\.(xml|csv)$/i;

function withDataFileMime(name: string, dataUrl: string): string {
  const ext = /\.(xml|csv)$/i.exec(name)?.[1]?.toLowerCase();
  if (!ext) return dataUrl;
  const comma = dataUrl.indexOf(',');
  return `data:${ext === 'csv' ? 'text/csv' : 'application/xml'};base64${dataUrl.slice(comma)}`;
}

/** Deep links, attachments and voice: how the composer gets filled. */
export function useHubComposer(h: HubState & ReturnType<typeof useHubActions> & ReturnType<typeof useHubGeneration> & ReturnType<typeof useSendMessage>) {
  const {
    initialPrompt, initialImages, initialGenerationMode, initialQuickStart, initialToolkitId, toast,
    setInput, attachedImages, setAttachedImages, setAttachedCatalogPdfs, attachedDocuments,
    setAttachedDocuments, setSelectedGenerationMode, userId, workspaceId, activeToolkits,
    setJustEnabledToolkitId, ensureAgentAndToolkit, handleQuickStart, setUploadingCatalogPdf,
    handleSendMessageRef, initialPromptSent, isRecording, isVoiceSupported, toggleRecording,
    handleSendMessage, deepLinkSeeded, deepLinkLaunched, toolkitOnboardLaunched, setTranscribingVoice, queueSend, queuedSends,
  } = h;
  // Keep ref in sync so effects can call the latest handleSendMessage without stale closures
  useEffect(() => {
    handleSendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  // Must stay below the ref sync above: effects run in order, and this one needs the copy that sees the new text.
  useEffect(() => {
    if (queuedSends) void handleSendMessageRef.current();
  }, [queuedSends]);

  // Auto-send initialPrompt once userId is available. Skipped when an explicit
  // quickstart deep-link is present (the flow drives the interaction instead).
  useEffect(() => {
    if (initialPrompt && userId && initialPromptSent.current !== initialPrompt && !initialQuickStart) {
      initialPromptSent.current = initialPrompt;
      setInput(initialPrompt);
      setTimeout(queueSend, 300);
    }
  }, [userId, initialPrompt, initialQuickStart]);
  useEffect(() => {
    if (deepLinkSeeded.current || !userId) return;
    if (initialImages?.length) setAttachedImages(initialImages.slice(0, AGENT_MAX_IMAGES));
    if (initialGenerationMode) setSelectedGenerationMode(initialGenerationMode);
    deepLinkSeeded.current = true;
  }, [userId, initialImages, initialGenerationMode]);
  useEffect(() => {
    if (deepLinkLaunched.current || !userId || !initialQuickStart) return;
    if (initialImages?.length && attachedImages.length === 0) return; // wait for the seed
    deepLinkLaunched.current = true;
    const tk = TOOLKITS.find((t) => t.id === initialQuickStart.toolkitId);
    const qs = tk?.quick_starts?.find((q) => q.label.toLowerCase() === initialQuickStart.label.toLowerCase());
    if (tk && qs) {
      const seed: Record<string, string> = {
        ...(initialQuickStart.website ? { website_id: initialQuickStart.website } : {}),
        ...(initialQuickStart.keyword ? { keyword: initialQuickStart.keyword } : {}),
      };
      handleQuickStart(qs, tk, undefined, Object.keys(seed).length ? seed : undefined);
    } else console.warn('[AgentHub] Unknown quickstart deep-link:', initialQuickStart);
  }, [userId, initialQuickStart, initialImages, attachedImages, handleQuickStart]);
  useEffect(() => {
    if (toolkitOnboardLaunched.current || !userId || !initialToolkitId || initialQuickStart) return;
    const tk = TOOLKITS.find((t) => t.id === initialToolkitId);
    if (!tk) return;
    toolkitOnboardLaunched.current = true;
    ensureAgentAndToolkit(tk);       // switch to the owning agent + enable the toolkit
    setJustEnabledToolkitId(tk.id);  // drives the ToolkitOnboardingCard (its quick-starts)
  }, [userId, initialToolkitId, initialQuickStart, ensureAgentAndToolkit]);

  // Clamped at ATTACH time, not at send: agent-chat refuses the whole turn over
  // AGENT_MAX_IMAGES, so clamping later costs the read, the upload and a 413.
  const attachImageFiles = useCallback((files: File[]) => {
    const allImages = files.filter((f) => f.type.startsWith('image/'));
    if (allImages.length === 0) return;
    const { accepted, rejected } = attachmentRoom(attachedImages.length, allImages.length, AGENT_MAX_IMAGES);
    if (rejected > 0) {
      toast({
        title: `${AGENT_MAX_IMAGES} images is the limit`,
        description: accepted > 0
          ? `Attaching ${accepted}; ${rejected} left out. Send these first, then attach the rest.`
          : 'Send the ones you have attached first, then attach the rest.',
        variant: accepted > 0 ? 'default' : 'destructive',
      });
    }
    const imageFiles = allImages.slice(0, accepted);
    if (imageFiles.length === 0) return;

    Promise.all(
      imageFiles.map(
        (file) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (ev) => {
              if (ev.target?.result) resolve(ev.target.result as string);
              else reject(new Error('Failed to read file'));
            };
            reader.onerror = () => reject(new Error('FileReader error'));
            reader.readAsDataURL(file);
          }),
      ),
    ).then((urls) => {
      // `.slice` holds the invariant even if two picks land in one render — the clamp above is
      // what TELLS the user, this is what makes it true.
      setAttachedImages((prev) => [...prev, ...urls].slice(0, AGENT_MAX_IMAGES));
    }).catch((err) => {
      console.error('[AgentHub] Failed to read image(s):', err);
      toast({
        title: 'Image Attach Failed',
        description: 'One or more images could not be read. Please try again.',
        variant: 'destructive',
      });
    });
  }, [attachedImages.length, toast]);

  // Core catalog-PDF ingest — uploads the source PDF, binds the catalog toolkit, and
  // prefills the ask so the agent extracts products. Shared by the dedicated PDF button
  // AND the general paperclip (which now also accepts PDFs), so a user can attach a
  // catalog either way instead of hunting for the right icon.
  const processCatalogPdfFile = useCallback(async (file: File) => {
    if (file.type !== 'application/pdf') {
      toast({ title: 'PDF only', description: 'Attach a PDF file for catalog extraction.', variant: 'destructive' });
      return;
    }
    setUploadingCatalogPdf(true);
    try {
      const source = await catalogsService.uploadSourcePdf(file);
      // Make sure the agent actually has the catalog tools bound (switches to the
      // owning agent + enables the 'catalogs' toolkit) so the prefilled ask works.
      const catalogToolkit = TOOLKITS.find((t) => t.id === 'catalogs');
      if (catalogToolkit) ensureAgentAndToolkit(catalogToolkit);
      // Show it as an attachment chip rather than pasting an instruction into the
      // composer. The user can just hit send (or add their own note first); the
      // agent instruction is built from these chips at send-time.
      setAttachedCatalogPdfs((prev) => [...prev, { id: source.id, filename: source.original_filename }]);
      toast({ title: 'Catalog PDF attached', description: file.name });
    } catch (err) {
      toast({ title: 'Upload failed', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setUploadingCatalogPdf(false);
    }
  }, [toast, ensureAgentAndToolkit]);

  // A `document` block Opus reads natively, distinct from catalog product-extraction.
  // Unclamped, 19 PDFs were read to base64, uploaded, and answered with a 413.
  const attachDocumentFiles = useCallback((files: File[]) => {
    const { accepted, rejected } = attachmentRoom(attachedDocuments.length, files.length, AGENT_MAX_DOCUMENTS);
    if (rejected > 0) {
      toast({
        title: `${AGENT_MAX_DOCUMENTS} documents is the limit`,
        description: accepted > 0
          ? `Attaching ${accepted}; ${rejected} left out. Ask about these first, then attach the rest.`
          : 'Ask about the ones you have attached first, then attach the rest.',
        variant: accepted > 0 ? 'default' : 'destructive',
      });
    }
    const takenFiles = files.slice(0, accepted);
    if (takenFiles.length === 0) return;
    Promise.all(
      takenFiles.map(
        (file) =>
          new Promise<{ name: string; dataUrl: string }>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (ev) => {
              if (ev.target?.result) resolve({ name: file.name, dataUrl: withDataFileMime(file.name, ev.target.result as string) });
              else reject(new Error('Failed to read file'));
            };
            reader.onerror = () => reject(new Error('FileReader error'));
            reader.readAsDataURL(file);
          }),
      ),
    ).then((allDocs) => {
      // The byte ceiling can only be measured once the files are READ — six legal-count PDFs are
      // ~40MB of base64 — so it is applied here rather than above. Still before the send, which is
      // the whole point: without it the turn is refused after the upload.
      const fit = attachmentsWithinBytes(attachedDocuments.map((d) => d.dataUrl), allDocs.map((d) => d.dataUrl));
      const docs = allDocs.slice(0, fit.accepted);
      if (fit.rejected > 0) {
        toast({
          title: 'Too large to attach',
          description: `${allDocs.slice(fit.accepted).map((d) => d.name).join(', ')} — one turn carries about ${Math.round(AGENT_MAX_MULTIMODAL_CHARS / 1024 / 1024)}MB of attachments in total.`,
          variant: 'destructive',
        });
      }
      if (docs.length === 0) return;
      // `.slice` holds the invariant even if two picks land in one render — the clamp above is
      // what TELLS the user, this is what makes it true.
      setAttachedDocuments((prev) => [...prev, ...docs].slice(0, AGENT_MAX_DOCUMENTS));
      toast({ title: docs.length > 1 ? `${docs.length} documents attached` : 'Document attached', description: docs.map((d) => d.name).join(', ') });
    }).catch(() => {
      toast({ title: 'Attach failed', description: 'The file could not be read. Please try again.', variant: 'destructive' });
    });
    // The whole array, not just its length: the byte check reads every attached data URL.
  }, [attachedDocuments, toast]);

  const handleImageUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    e.target.value = ''; // Reset now so the same file can be re-selected later
    // The paperclip accepts images AND PDFs. Images → vision attachment path. A PDF's
    // intent depends on context: while the Catalogs toolkit is active the user is
    // building a catalog, so the PDF is a catalog *source* for product-extraction;
    // otherwise it's a document to READ (quote/invoice/spec) — Claude reads it directly.
    const pdfs = fileArray.filter((f) => f.type === 'application/pdf');
    const images = fileArray.filter((f) => f.type.startsWith('image/'));
    // XML / CSV feeds are data for import_catalog_data, never read as a PDF.
    const dataFiles = fileArray.filter((f) => DATA_FILE_RE.test(f.name));
    if (images.length > 0) attachImageFiles(images);
    if (dataFiles.length > 0) attachDocumentFiles(dataFiles);
    if (pdfs.length > 0) {
      const catalogContext = (activeToolkits || []).includes('catalogs');
      if (catalogContext) {
        if (pdfs.length > 1) {
          toast({ title: 'One catalog PDF at a time', description: 'Attaching the first PDF for extraction.' });
        }
        void processCatalogPdfFile(pdfs[0]);
      } else {
        attachDocumentFiles(pdfs);
      }
    }
  }, [attachImageFiles, processCatalogPdfFile, attachDocumentFiles, activeToolkits, toast]);

  // Paste an image straight from the clipboard into the composer. Fires on the
  // textarea's onPaste; when the clipboard carries image bytes we consume them
  // (and suppress the default paste so a stray filename doesn't land in the text).
  const handleComposerPaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length === 0) return; // plain text paste — leave default behavior
    e.preventDefault();
    attachImageFiles(imageFiles);
  }, [attachImageFiles]);

  const recorder = useVoiceRecording({ maxSeconds: 300 });
  const { recording: voiceRecording, reset: resetVoiceRecording } = recorder;
  useEffect(() => {
    if (!voiceRecording || !workspaceId) return;
    let cancelled = false;
    setTranscribingVoice(true);
    transcribeRecording({ workspaceId }, voiceRecording)
      .then((text) => { if (!cancelled) setInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text)); })
      .catch((err: unknown) => {
        if (!cancelled) toast({ title: 'Voice Input Error', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
      })
      .finally(() => { if (!cancelled) { setTranscribingVoice(false); resetVoiceRecording(); } });
    return () => { cancelled = true; };
  }, [voiceRecording, workspaceId, toast, resetVoiceRecording]);
  const voiceAvailable = isVoiceSupported || recorder.isSupported;
  const voiceActive = isRecording || recorder.isRecording;

  const handleVoiceInput = useCallback(() => {
    if (isVoiceSupported) { toggleRecording(); return; }
    if (recorder.isSupported) {
      if (recorder.isRecording) recorder.stop();
      else void recorder.start();
      return;
    }
    toast({
      title: 'Voice Input Not Supported',
      description: 'This browser cannot record audio.',
      variant: 'destructive',
    });
  }, [isVoiceSupported, toggleRecording, toast, recorder]);

  return {
    handleImageUpload, handleComposerPaste, voiceAvailable, voiceActive, handleVoiceInput,
  };
}
