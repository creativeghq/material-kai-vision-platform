import React, { lazy, Suspense } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { DemoAgentResults } from '@/components/features/ai/DemoAgentResults';
import { AgentResultCard } from '@/components/features/ai/AgentResultCard';
import { FlightOffersCard } from '@/components/features/ai/FlightOffersCard';
import { VideoIdeasCard, type VideoIdeasData } from '@/modules/creative-studio/components/VideoIdeasCard';
import { CreativePlanPanel } from '@/modules/creative-studio/components/CreativePlanPanel';
import type { CreativePlanViewModel } from '@/modules/creative-studio/components/CreativePlanView';
import { PriceLookupSources, PriceResolutionTable } from '@/components/features/pricing/PriceLookupChatCards';
import {
  SheetInspector, StagingInspector, ProductsInspector, BoardInspector, RenderInspector,
  JobFindingsInspector, SourcingInspector, OrderInspector, MentionSummaryInspector,
  MentionFeedInspector, LlmVisibilityInspector, CatalogInspector, QuoteInspector,
} from '@/components/features/ai/ArtifactInspector';
import { TechRadarFindingsCard } from '@/components/features/ai/TechRadarFindingsCard';
import { ProductStrip } from '@/components/features/ai/ProductStrip';
import { ProgressiveImageGrid } from '@/components/features/ai/ProgressiveImageGrid';
import { imageActions } from '@/components/features/ai/hub/imageActions';
import SEOArticleViewer from '@/components/features/ai/SEOArticleViewer';
import { ActionConfirmationCard } from '@/components/features/ai/ActionConfirmationCard';
import { InspirationCard } from '@/components/features/ai/InspirationCard';
import { HeatPumpResultCard } from '@/components/features/ai/HeatPumpResultCard';
import { HeatingCostResultCard } from '@/components/features/ai/HeatingCostResultCard';
import { InteriorCostResultCard } from '@/components/features/ai/InteriorCostResultCard';
import { TileQuantityResultCard } from '@/components/features/ai/TileQuantityResultCard';
import { KitchenCostResultCard } from '@/components/features/ai/KitchenCostResultCard';
import { TileInstallationResultCard } from '@/components/features/ai/TileInstallationResultCard';
import { ProjectPlanEstimateCard } from '@/components/features/ai/ProjectPlanEstimateCard';
import { SearchSpecCard } from '@/components/features/ai/SearchSpecCard';
import { ClarifyCard } from '@/components/features/ai/ClarifyCard';
import { VirtualStagingViewer } from '@/components/features/ai/VirtualStagingViewer';
import { SurfaceVisualizerCard } from '@/components/features/visualizer/SurfaceVisualizerCard';
import { SheetCanvasCard } from '@/components/features/sheets/SheetCanvasCard';
import { SheetPreviewCard } from '@/components/features/sheets/SheetPreviewCard';
import { QuoteCanvasCard } from '@/components/features/ai/QuoteCanvasCard';
import { sceneSourceLabel as formatSceneSource } from '@/lib/scene/sceneLabels';
import { MoodboardSavePopover } from '@/components/business/moodboard/MoodboardSavePopover';
import { onEnterOrSpace } from '@/utils/a11y';
import { safeHref } from '@/utils/safeUrl';
import { confirmItems } from '@/components/features/ai/hub/hubShared';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { renderDataCardBody } from '@/components/features/ai/hub/HubDataCard';

const SceneEditor = lazy(() => import('@/components/features/scenestudio/SceneEditor'));

// Async multi-model room-generation grid (ProgressiveImageGrid, self-polling).
// Shared verbatim by the inline chat branch and the canvas so the full grid +
// all its per-image actions (VR / video / staging / lighting / materials board /
// save to moodboard / find materials / edit) render identically in both places.
export const renderGenerationGrid = (h: Hub, message: Message): React.ReactNode => {
  const {
    workspaceId, pendingReplacement,
    setPendingReplacement, setLightboxImage, handleGenerateVideo,
    handleGenerateMaterialsBoard, handleGenerateVirtualStaging, can3D, openingIn3D, handleOpenIn3D,
  } = h;
  return (
    <ProgressiveImageGrid
      jobId={message.generation_job.job_id}
      modelCount={message.generation_job.model_count}
      models={message.generation_job.models}
      workspaceId={workspaceId}
      roomType={message.generation_job.room_type}
      onImageClick={(url, name) => setLightboxImage({ url, name })}
      onOpenIn3D={can3D ? (imageUrl) => void handleOpenIn3D(imageUrl, 'render') : undefined}
      openingIn3D={openingIn3D}
      onGenerateVideo={(imageUrl, videoType, vm) => handleGenerateVideo(imageUrl, message, videoType, vm)}
      onGenerateMaterialsBoard={(imageUrl, boardMode) => handleGenerateMaterialsBoard(imageUrl, boardMode, message)}
      onGenerateVirtualStaging={(imageUrl, params) => handleGenerateVirtualStaging(imageUrl, params)}
      {...imageActions(h, message.generation_job)}
      pendingReplacement={pendingReplacement}
      onZoneSelectedForReplacement={() => setPendingReplacement(null)}
    />
  );
};

export const renderCanvasArtifact = (h: Hub, message: Message): React.ReactNode => {
  const {
    toast, recordLinkAccess, selectedAgent, setInput, setAttachedImages, setSelectedGenerationMode,
    setGeminiModalImage, workspaceId, handleActionApprove, handleClarifySubmit, handleClarifyDismiss,
    handleCardAsk, handleActionDecline, referenceOnlyRef, setPendingReplacement, handlePinMaterial,
    makeBeforeAfter, handleGenerateVideo, scenePinned, openSceneInCanvas, handleSceneRendered,
    handleDrawingSetSaved, handleWalkthroughVideo, handleUseProductIn3DScene,
  } = h;
  if (message.generation_job) return renderGenerationGrid(h, message);
  if (message.demoData) {
    return (
      <DemoAgentResults
        result={message.demoData}
        onGenerateVideo={(imageUrl) => handleGenerateVideo(imageUrl, message)}
      />
    );
  }
  /**
   * The question and the gate, drawn where their tabs point.
   *
   * `clarify` got an artifact kind, a tab and a chat-stream chip in #370 — and no renderer.
   * `ClarifyCard` had exactly ONE call site, inside the stream's `canvasShown ? chip : card`
   * ternary, so with the canvas open (the default) the chip said "Needs your input", the tab
   * appeared, and clicking it opened a BLANK pane. Nothing failed: the fallback below returns
   * null for a field it does not know, which renders as an empty canvas rather than an error.
   */
  if (message.inputRequestData) {
    return (
      <ClarifyCard
        data={message.inputRequestData}
        onSubmit={(sentence, answers) => handleClarifySubmit(message.id, sentence, answers)}
        onDismiss={(sentence) => handleClarifyDismiss(message.id, sentence)}
      />
    );
  }
  if (message.actionConfirmationData) {
    return (
      <ActionConfirmationCard
        items={confirmItems(message.actionConfirmationData)}
        status={message.actionConfirmationData.status}
        autoApproved={message.actionConfirmationData.autoApproved}
        onApprove={() => { void handleActionApprove(message.id, message.actionConfirmationData!); }}
        onDecline={() => handleActionDecline(message.id)}
      />
    );
  }
  if (message.visualizerData) return <SurfaceVisualizerCard data={message.visualizerData} workspaceId={workspaceId} />;
  if (message.heatPumpData) return <HeatPumpResultCard result={message.heatPumpData.result} />;
  if (message.heatingCostData) return <HeatingCostResultCard result={message.heatingCostData.result} />;
  if (message.interiorCostData) return <InteriorCostResultCard result={message.interiorCostData.result} />;
  if (message.tileQuantityData) return <TileQuantityResultCard result={message.tileQuantityData.result} />;
  if (message.kitchenCostData) return <KitchenCostResultCard result={message.kitchenCostData.result} />;
  if (message.tileInstallationData) return <TileInstallationResultCard result={message.tileInstallationData.result} />;
  if (message.projectPlanData) return <ProjectPlanEstimateCard result={message.projectPlanData.result} />;
  if (message.sheetPdfData) {
    return (
      <SheetPreviewCard
        sheetId={message.sheetPdfData.sheet_id}
        sheetType={message.sheetPdfData.sheet_type}
        title={message.sheetPdfData.title}
        pdfUrl={message.sheetPdfData.pdf_url}
        pageCount={message.sheetPdfData.page_count}
        creditsUsed={message.sheetPdfData.credits_used}
      />
    );
  }
  if (message.quoteData) return <QuoteCanvasCard data={message.quoteData} />;
  if (message.sceneData) {
    return (
      <Suspense fallback={<div className="flex h-64 items-center justify-center text-xs text-muted-foreground">Loading the 3D room…</div>}>
        <SceneEditor
          key={message.sceneData.scene_id}
          sceneId={message.sceneData.scene_id}
          pinned={scenePinned}
          onRendered={(ev) => handleSceneRendered(ev, message.sceneData!.name)}
          onDrawingSetSaved={(saved) => void handleDrawingSetSaved(saved)}
          onWalkthroughVideo={(video) => handleWalkthroughVideo(video)}
          onBeforeAfter={(before, after) => void makeBeforeAfter(before, after)}
          intent={message.sceneData.intent}
        />
      </Suspense>
    );
  }
  if (message.sceneListData) {
    return message.sceneListData.scenes.length === 0 ? (
      <p className="p-4 text-sm text-muted-foreground">No 3D rooms yet. Attach a floor plan or a room photo and ask for a 3D room, or open any generated image in 3D.</p>
    ) : (
      <div className="grid gap-2 sm:grid-cols-2">
        {message.sceneListData.scenes.map((sc) => (
          <button
            key={sc.id}
            type="button"
            onClick={() => openSceneInCanvas({ scene_id: sc.id, name: sc.name, source_kind: sc.source_kind })}
            className="panel-interactive rounded-sm border border-hairline bg-card p-3 text-left"
          >
            <span className="block truncate text-sm font-medium">{sc.name}</span>
            <span className="block text-xs text-muted-foreground">{formatSceneSource(sc.source_kind)} · {sc.extract_status === 'extracting' ? 'Reading' : sc.extract_status === 'failed' ? 'Failed' : 'Ready'}</span>
          </button>
        ))}
      </div>
    );
  }
  if (message.sheetCanvasData) {
    return (
      <SheetCanvasCard
        sheetId={message.sheetCanvasData.sheet_id}
        sheetType={message.sheetCanvasData.sheet_type}
        moodboardId={message.sheetCanvasData.moodboard_id}
        initialData={message.sheetCanvasData.initial_data}
        title={message.sheetCanvasData.title}
      />
    );
  }
  if (message.articleData) return <SEOArticleViewer articleId={message.articleData.article_id} />;
  if (message.virtualStagingData) {
    return (
      <VirtualStagingViewer
        resultImageUrl={message.virtualStagingData.image_url}
        sourceImageUrl={message.virtualStagingData.source_image_url}
        room={message.virtualStagingData.room}
        furnitureStyle={message.virtualStagingData.furniture_style}
        creditsUsed={message.virtualStagingData.credits_used}
        onAnalyzeQuality={() => {
          setInput('Analyze the quality of this virtual staging result. Compare the original empty room with the staged version. Assess: lighting consistency, perspective accuracy, furniture scale vs room size, material realism, and edge blending. Score each dimension 1-10.');
          if (message.virtualStagingData?.image_url) {
            setAttachedImages([message.virtualStagingData.image_url]);
          }
        }}
      />
    );
  }
  if (message.materialData?.products && message.materialData.products.length > 0) {
    return (
      <div className="space-y-4">
        {/* Explainable search spec rides with the products artifact */}
        {message.searchSpec && (
          <SearchSpecCard spec={message.searchSpec} query={message.searchSpec.query || ''} />
        )}
        <ProductStrip
          products={message.materialData.products}
          title={`Found ${message.materialData.products.length} products`}
          onReplaceInImage={(product) => {
            const primaryImage = product.images?.find((img: any) => img.isPrimary) || product.images?.[0];
            setPendingReplacement({ id: product.id, name: product.name, imageUrl: primaryImage?.url });
          }}
          // The product photo becomes attachment 0 — the reference slot — so the room photo the
          // user adds next is the one being edited and the material goes to the model as pixels.
          onTestInRoom={(product) => {
            setAttachedImages([product.imageUrl]);
            referenceOnlyRef.current = product.imageUrl;
            handlePinMaterial({ id: product.id, name: product.name, imageUrl: product.imageUrl });
            setSelectedGenerationMode('image-edit');
            setInput(`Apply "${product.name}" onto the floor of my room photo, keeping everything else exactly in place.`);
            toast({ title: 'Material attached as the reference', description: 'Now attach a photo of your room and send.' });
          }}
          onPinMaterial={selectedAgent === 'interior-designer' ? handlePinMaterial : undefined}
          // The three generate actions a materials search used to reach only through
          // `DemoAgentResults`, which the stream drew when the canvas pane was hidden — so in
          // practice never, the pane being open by default. They belong on the product, and
          // this is the surface that shows products.
          onGenerateVideo={(imageUrl) => handleGenerateVideo(imageUrl, message)}
          onUseIn3DScene={handleUseProductIn3DScene}
        />
      </div>
    );
  }
  if (message.materialsBoardData) {
    return (
      <div className="space-y-3">
        <img
          src={message.materialsBoardData.image_url}
          alt={`Materials Selection Board — ${message.materialsBoardData.board_mode}`}
          className="w-full rounded-xl border border-white/20 object-contain shadow-md"
          loading="lazy"
        />
        <div className="flex items-center justify-end gap-2">
          <MoodboardSavePopover
            mediaUrl={message.materialsBoardData.image_url}
            mediaType="image"
            mediaTitle={`Materials Selection Board — ${message.materialsBoardData.board_mode.replace(/-/g, ' ')}`}
          />
          <Button asChild variant="outline" size="sm" className="gap-2"><a href={safeHref(message.materialsBoardData.image_url)} download title="Download board">
              <Download className="h-4 w-4" />
              Download
            </a></Button>
        </div>
      </div>
    );
  }
  if (message.geminiImageData) {
    return message.videoData?.video_url ? (
      <video src={message.videoData.video_url} controls className="w-full rounded-xl border border-white/20 shadow-md" />
    ) : (
      <div
        role="button"
        tabIndex={0}
        onKeyDown={onEnterOrSpace(() => setGeminiModalImage({ url: message.geminiImageData!.image_url, kind: 'generated' }))}
        className="group relative cursor-pointer"
        onClick={() => setGeminiModalImage({ url: message.geminiImageData!.image_url, kind: 'generated' })}
      >
        <img
          src={message.geminiImageData.image_url}
          alt="Gemini interior design"
          className="w-full rounded-xl border border-white/20 shadow-md transition-opacity group-hover:opacity-90"
          loading="lazy"
        />
      </div>
    );
  }
  if (message.videoData?.video_url) {
    return (
      <div className="space-y-3">
        <video
          src={message.videoData.video_url}
          controls
          autoPlay
          loop
          className="w-full rounded-xl border border-white/20 shadow-md"
        />
        <div className="flex items-center justify-end gap-2">
          <MoodboardSavePopover mediaUrl={message.videoData.video_url} mediaType="video" mediaTitle="Generated Video" />
          <Button asChild variant="outline" size="sm" className="gap-2"><a href={safeHref(message.videoData.video_url)} download title="Download video">
              <Download className="h-4 w-4" />
              Download
            </a></Button>
        </div>
      </div>
    );
  }
  if (message.inspirationData) {
    return (
      <InspirationCard
        sourceUrl={message.inspirationData.source_url}
        pageTitle={message.inspirationData.page_title}
        heroImage={message.inspirationData.hero_image}
        colors={message.inspirationData.colors}
        colorHex={message.inspirationData.color_hex}
        materials={message.inspirationData.materials}
        textures={message.inspirationData.textures}
        styles={message.inspirationData.styles}
        roomType={message.inspirationData.room_type}
        focus={message.inspirationData.focus}
        products={message.inspirationData.products}
        searchQueryUsed={message.inspirationData.search_query_used}
        totalResults={message.inspirationData.total_results}
      />
    );
  }
  if (message.techRadarData) return <TechRadarFindingsCard data={message.techRadarData} />;
  // `hideTitle`: the modal header already renders this exact string — the artifact title comes
  // from `agentResultData.title` — and the sub-tab renders it a second time. Three copies of
  // "Records found" above three rows of data.
  if (message.agentResultData?.resultType === 'flight_offers_card') return <FlightOffersCard data={message.agentResultData.data} />;
  if (workspaceId && message.agentResultData?.resultType === 'creative_plan' && message.agentResultData.data?.plan) {
    return <CreativePlanPanel workspaceId={workspaceId} plan={message.agentResultData.data.plan as CreativePlanViewModel} />;
  }
  if (workspaceId && /^creative_video_(ideas|templates)$/.test(message.agentResultData?.resultType ?? '')) {
    return <VideoIdeasCard workspaceId={workspaceId} data={message.agentResultData!.data as VideoIdeasData} onAsk={handleCardAsk} />;
  }
  if (message.agentResultData?.resultType === 'price_resolution') return <PriceResolutionTable data={message.agentResultData.data} />;
  if (message.agentResultData?.resultType === 'price_lookup_matches') return <PriceLookupSources data={message.agentResultData.data} />;
  if (message.agentResultData) return <AgentResultCard title={message.agentResultData.title} data={message.agentResultData.data} resultType={message.agentResultData.resultType} onAsk={handleCardAsk} access={recordLinkAccess} hideTitle />;
  return renderDataCardBody(h, message);
};

// Contextual inspector for the active canvas artifact.
export const renderCanvasInspector = (h: Hub, message: Message): React.ReactNode => {
  if (message.generation_job) return <RenderInspector data={message.generation_job} />;
  if (message.sheetPdfData) return <SheetInspector data={message.sheetPdfData} />;
  if (message.quoteData) return <QuoteInspector data={message.quoteData} />;
  if (message.virtualStagingData) return <StagingInspector data={message.virtualStagingData} />;
  if (message.materialData?.products && message.materialData.products.length > 0) {
    return <ProductsInspector data={message.materialData} />;
  }
  if (message.materialsBoardData) return <BoardInspector data={message.materialsBoardData} />;
  if (message.jobFindingsData) return <JobFindingsInspector data={message.jobFindingsData} />;
  if (message.sourcingOptionsData) return <SourcingInspector data={message.sourcingOptionsData} />;
  if (message.purchaseOrderCreatedData || message.purchaseOrderSentData) {
    return <OrderInspector created={message.purchaseOrderCreatedData} sent={message.purchaseOrderSentData} />;
  }
  if (message.mentionSummaryData) return <MentionSummaryInspector data={message.mentionSummaryData} />;
  if (message.mentionFeedData) return <MentionFeedInspector data={message.mentionFeedData} />;
  if (message.llmVisibilityData) return <LlmVisibilityInspector data={message.llmVisibilityData} />;
  if (message.catalogExtractionData) return <CatalogInspector data={message.catalogExtractionData} />;
  if (message.catalogImageCandidatesData) return <CatalogInspector data={message.catalogImageCandidatesData} material={message.catalogImageCandidatesData.material_name} />;
  return null;
};
