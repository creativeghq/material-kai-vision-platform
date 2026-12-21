/**
 * AgentHub - Multi-Agent AI Interface
 * Replaces SearchHub with comprehensive agent orchestration
 */

import React, { useState, useCallback, useRef, useEffect, useMemo, memo, lazy, Suspense } from 'react';
import { getErrorMessage } from '@/core/errors/utils';
import {
  Palette,
  Send,
  Mic,
  Paperclip,
  History,
  User,
  Download,
  Sparkles,
  ThumbsUp,
  ThumbsDown,
  Pin,
  X,
  LayoutTemplate,
  Layers,
  Plus,
  Globe,
  GripVertical,
  ArrowLeftRight,
  Pencil,
  Eraser,
  FileText,
  Loader2,
  ChevronDown,
  Check,
  Coins,
} from 'lucide-react';
import { logger } from '@/config';

import { Button } from '@/components/core/ui/button';
import { Switch } from '@/components/core/ui/switch';
import { Textarea } from '@/components/core/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/core/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { supabase } from '@/integrations/supabase/client';
import { resolveUploadPath } from '@/utils/storagePaths';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { agentChatHistoryService, ChatConversation, SaveMessageOptions } from '@/services/agents/agentChatHistoryService';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useVoiceRecording } from '@/hooks/useVoiceRecording';
import { transcribeRecording } from '@/services/voiceDictationService';
import { useToast } from '@/hooks/use-toast';
import { DemoAgentResults } from './DemoAgentResults';
import { AgentResultCard, primaryListCount } from './AgentResultCard';
import { ARTIFACT_PLACEHOLDER, INTERNAL_RESULT_TYPES, isResultCardRow, dropRepeats, layoutTurns, type TurnMessage } from './agentTurnShape';
import { FlightOffersCard } from './FlightOffersCard';
import { CreativePlanView, type CreativePlanViewModel } from '@/modules/creative-studio/components/CreativePlanView';
import { PriceLookupSources, PriceResolutionTable } from '@/components/features/pricing/PriceLookupChatCards';
import { useRecordLinkAccess } from '@/hooks/useRecordLinkAccess';
import { ConversationManagerModal } from './ConversationManagerModal';
import {
  ArtifactModal, ArtifactCard, artifactKindIcon, artifactKindLabel,
  type CanvasArtifact, type CanvasArtifactGroup,
} from './CanvasPanel';
import {
  SheetInspector, StagingInspector, ProductsInspector, BoardInspector, RenderInspector,
  JobFindingsInspector, SourcingInspector, OrderInspector, MentionSummaryInspector, MentionFeedInspector,
  LlmVisibilityInspector, CatalogInspector, QuoteInspector,
} from './ArtifactInspector';
import { JobSitesFormModal, type JobSitesFormState } from './JobSitesFormModal';
import { TechRadarFindingsCard, type TechRadarFindingsData } from './TechRadarFindingsCard';
import { TechRadarReviewModal, type TechRadarFormState } from './TechRadarReviewModal';
import { ToolkitFormModal, type ToolkitFormModalState } from './ToolkitFormModal';
// A quick-start's fields may be DERIVED from its tool's schema (autoFields), so
// "does this need the collect-first modal?" is no longer `qs.form?.length`.
import { deriveAutoFields } from './toolAutoFields';
// PromptLibrary merged into PromptBuilderModal — its 35 design templates,
// 10 room-filter chips, image-aware mode, and virtual-staging wizard hook
// now live inside the "Prompt Library" tab when the active agent is
// interior-designer. Templates extracted to interiorPromptTemplates.ts.
import { VirtualStagingModal, VirtualStagingParams } from './VirtualStagingModal';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ProductStrip } from './ProductStrip';
import { ProgressiveImageGrid } from './ProgressiveImageGrid';
import SEOArticleViewer from './SEOArticleViewer';
import { InspirationUrlModal } from './InspirationUrlModal';
// StarterPromptsModal removed — DB-curated starters now live inside
// PromptBuilderModal as the "Prompt Library" tab.
import { ToolkitPickerModal } from './ToolkitPickerModal';
import { ActionConfirmationCard, type ActionConfirmationItem } from './ActionConfirmationCard';
import {
  TOOLKITS, ALWAYS_ON_TOOLKIT_IDS, getToolkitOwnerAgents, getAgentSignatureToolkits,
  resolveToolkitAgent, buildToolInput, renderPromptTemplate,
  type ToolkitDefinition, type ToolkitQuickStart,
} from './agentToolsCatalog';
import { ToolkitOnboardingCard } from './workflows/ToolkitOnboardingCard';
import { WorkflowWizardCard } from './workflows/WorkflowWizardCard';
import { wizardHasSomethingToShow } from './workflows/wizardState';
// PromptBuilderModal removed — Interior processes + discovery now
// live entirely under the toolkit picker. The separate ✨ "prompts" surface is gone.
import { useEnabledModules } from '@/modules/_core';
import { WorkflowTracker } from './workflows/WorkflowTracker';
import { WorkflowInlineForm } from './workflows/WorkflowInlineForm';
import { CommandPalette } from './workflows/CommandPalette';
import { getWorkflow as getWorkflowDefinition, toolkitForWorkflow } from './workflows/workflowRegistry';
import { CABINET_HARDWARE_OPTIONS } from '@/config/cabinetHardware';
import { autoApprovable } from '@/config/platformApiAccess';
import type { WorkflowRuntimeState } from './workflows/types';
import { RunCanvas, RunChip } from './runs/RunCanvas';
import { applyRunChunk, createRun, finishRun, runFromWorkflow, runTabTitle } from './runs/runDerivation';
import type { AgentRunState } from './runs/runTypes';
import { InspirationCard } from './InspirationCard';
import { HeatPumpResultCard } from './HeatPumpResultCard';
import { HeatingCostResultCard } from './HeatingCostResultCard';
import { InteriorCostResultCard } from './InteriorCostResultCard';
import { TileQuantityResultCard } from './TileQuantityResultCard';
import { KitchenCostResultCard, type KitchenCostResult } from './KitchenCostResultCard';
import { TileInstallationResultCard, type TileInstallationResult } from './TileInstallationResultCard';
import { ProjectPlanEstimateCard, type ProjectPlanEstimateResult } from './ProjectPlanEstimateCard';
import { SearchSpecCard } from './SearchSpecCard';
import { ClarifyCard, type InputRequestData } from './ClarifyCard';
import { catalogsService } from '@/services/catalogsService';
import { CatalogExtractionCandidatesCard, type ExtractionCandidate } from './CatalogExtractionCandidatesCard';
import { CatalogImageCandidatesCard, type ImageCandidate } from './CatalogImageCandidatesCard';
import { SEOResearchCard, type SEOResearchCardData } from './SEOResearchCard';
import { SEOGenericCard, seoCardTitle, type SEOGenericCardData } from './SEOGenericCard';
import { VirtualStagingViewer } from './VirtualStagingViewer';
import { SurfaceVisualizerCard, type VisualizerRenderData } from '@/components/features/visualizer/SurfaceVisualizerCard';
import { SheetCanvasCard } from '@/components/features/sheets/SheetCanvasCard';
import { SheetPreviewCard } from '@/components/features/sheets/SheetPreviewCard';
import { QuoteCanvasCard, type QuoteCanvasData } from '@/components/features/ai/QuoteCanvasCard';
import { SheetWizardModal, type SheetWizardResult } from '@/components/features/sheets/SheetWizardModal';
import type { SheetType } from '@/services/moodboardSheetsService';
// No agent response caching (see the send handler) — it replays stale
// full-text answers and short-circuited the live agent. Do not reintroduce for KAI.
import { SEO_ARTICLE_DEMO_DATA } from '@/data/demo/seo-article';
const SceneEditor = lazy(() => import('@/components/features/scenestudio/SceneEditor'));
import { sceneStudioService, type SceneProduct } from '@/services/sceneStudioService';
import { recordBeforeAfter } from '@/lib/scene/beforeAfterVideo';
import { sceneSourceLabel as formatSceneSource } from '@/lib/scene/sceneLabels';
import { useEntitlements } from '@/hooks/useEntitlements';
import type { SceneIntent, SceneRenderedEvent } from '@/components/features/scenestudio/SceneEditor';
import type { DrawingSetSaved } from '@/components/features/scenestudio/KitchenDrawingsDialog';
import { MoodboardSavePopover } from '@/components/business/moodboard/MoodboardSavePopover';
import { moodboardAPI } from '@/services/moodboardAPI';
import { ActiveMoodboardProvider, type ActiveMoodboard } from '@/contexts/ActiveMoodboardContext';
import { GeminiEditModal } from './GeminiEditModal';
import { RegionEditCanvas, type RegionEditResult } from './RegionEditCanvas';
import { UserAvatar } from '@/components/core/ui/UserAvatar';

import { AgentAvatar } from './AgentAvatar';
import { onEnterOrSpace } from '@/utils/a11y';

import { useEscapeKey } from '@/hooks/useEscapeKey';
import { formatDate, formatTime } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { looksInsufficientCredits, balanceFromCreditsError, humanEdgeRefusal } from '@/utils/edgeError';
// What one turn may carry. agent-chat REFUSES a turn over these with 413 before any model call,
// so the composer has to clamp on the same numbers — offering an attachment the server will not
// accept is silent until the user has already read and uploaded it.
import {
  AGENT_MAX_IMAGES,
  AGENT_MAX_DOCUMENTS,
  AGENT_MAX_MULTIMODAL_CHARS,
  attachmentRoom,
  attachmentsWithinBytes,
} from '@/config/agentAttachmentLimits';
import { CreditTopUpDialog, type CreditTopUpRequest } from '@/components/core/CreditTopUpDialog';
import { safeHref } from '@/utils/safeUrl';
import { GENERATION_MODELS } from '@/config/generationModels.generated';
import { keepOnlyMarkedArea, REGION_EDIT_CREDITS } from './regionEdit';
// Agent definitions with RBAC and default models
interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  /** Tailwind text-color class driving the AgentAvatar face via currentColor. */
  color: string;
  requiredRole: 'viewer' | 'member' | 'admin' | 'owner';
  available: boolean;
  /** Not runnable from chat. Shown in the picker as a disabled "Coming soon" teaser. */
  comingSoon?: boolean;
  defaultModel: string; // Default AI model for this agent
}

// The chat roster. JARVIS (orchestrator) is the default and auto-routes each message; tools are
// bound by agent-chat's AGENT_CONFIGS, the one source for what an agent can do.
const AGENT_HISTORY_SENT = 40;

type HistoryMessage = TurnMessage & { images?: unknown[]; geminiImageData?: unknown; virtualStagingData?: unknown; materialsBoardData?: unknown; videoData?: unknown; generation_job?: unknown };

function boundedAgentHistory<T extends HistoryMessage>(input: T[]): T[] {
  const all = input.filter((m) => !isResultCardRow(m));
  if (all.length <= AGENT_HISTORY_SENT) return all;
  const older = all.slice(0, -AGENT_HISTORY_SENT).filter((m) => (m.images?.length ?? 0) > 0 || m.geminiImageData || m.virtualStagingData || m.materialsBoardData || m.videoData || m.generation_job);
  return [...older, ...all.slice(-AGENT_HISTORY_SENT)];
}

const AGENTS: AgentDefinition[] = [
  {
    id: 'orchestrator',
    name: 'JARVIS',
    description: 'Orchestrator — routes you to the right specialist automatically',
    color: 'text-blue-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'interior-designer',
    name: 'Vision',
    description: 'Interior design, image & 3D generation, staging, moodboards',
    color: 'text-violet-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'product-business',
    name: 'Pepper',
    description: 'Catalogs, B2B research, product knowledge-graph, tech radar, jobs',
    color: 'text-amber-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'marketing',
    name: 'Edith',
    description: 'SEO research & audits, content, brand-mention & LLM visibility',
    color: 'text-emerald-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'property-advisor',
    name: 'Baxter',
    description: 'Real estate — listings, valuations, viewings, offers, leads, lettings',
    color: 'text-teal-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'erp',
    name: 'Trinity',
    description: 'Finance & quotes — build quotes + branded PDFs, account overviews',
    color: 'text-rose-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'social-media',
    name: 'Hermes',
    description: 'Publish & schedule social posts, read social analytics',
    color: 'text-sky-500',
    requiredRole: 'member',
    available: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'demo',
    name: 'Demo',
    description: 'Platform showcase demos',
    color: 'text-cyan-500',
    requiredRole: 'admin',
    available: true,
    defaultModel: 'anthropic/claude-haiku-5-5',
  },
  // Stark and Veritas run as Agent Ops sub-agents (#570), not as chat agents — shown disabled.
  {
    id: 'developer',
    name: 'Stark',
    description: 'Autonomous code & build agent — writes, runs, and ships changes in a sandbox',
    color: 'text-orange-500',
    requiredRole: 'member',
    available: false,
    comingSoon: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  {
    id: 'qa-reviewer',
    name: 'Veritas',
    description: 'QA & code-review agent — verifies, tests, and audits work in a sandbox',
    color: 'text-teal-500',
    requiredRole: 'member',
    available: false,
    comingSoon: true,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
  // Hidden: the generalist that JARVIS falls back to, and the target of legacy
  // `?agent=kai` deep-links. Not shown in the picker (available:false) — users
  // pick JARVIS (orchestrator), which routes to it when no specialist fits.
  {
    id: 'kai',
    name: 'JARVIS',
    description: 'Generalist — material intelligence & everything not owned by a specialist',
    color: 'text-blue-500',
    requiredRole: 'member',
    available: false,
    defaultModel: 'anthropic/claude-opus-5-5',
  },
];

/** Tone for each kind of reasoning step, as light/dark PAIRS. */
const REASONING_STEP_TONE: Record<'thinking' | 'tool_call' | 'tool_result' | 'iteration', string> = {
  thinking: 'text-amber-800 dark:text-amber-400 italic',
  tool_call: 'text-blue-700 dark:text-blue-400',
  tool_result: 'text-green-800 dark:text-green-400',
  iteration: 'text-muted-foreground',
};

/**
 * Jarvis-voice copy for the backend's own `status` messages. Anything not listed is shown
 * verbatim — a new emitter reads plainly the day it ships rather than being flattened into
 * whatever line happened to be hardcoded here.
 */
const STATUS_STEP_COPY: Record<string, string> = {
  'Initializing agent...': 'Systems online. Beginning analysis.',
  'Consulting the knowledge base…': 'Consulting the knowledge base.',
};

/** SEOGenericCard's chunks. One predicate, so the two branches below cannot disagree. */
// A `run:` quick-start calls its tool with no model turn, so silence is by design and the card
// IS the answer — "No response from agent" reads as a failure on a turn that succeeded.
const emptyTurnText = (directRun?: { quickStartLabel?: string } | null) =>
  directRun?.quickStartLabel
    ? `${directRun.quickStartLabel} — the result is in the card below.`
    : 'No response from agent';

type ConfirmData = NonNullable<Message['actionConfirmationData']>;
/** A card saved before batching holds its one action at the top level. */
const confirmItems = (d: ConfirmData): ActionConfirmationItem[] => (d.items?.length ? d.items : [d]);
const sortedJson = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v)
  ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${sortedJson((v as Record<string, unknown>)[k])}`).join(',')}}`
  : JSON.stringify(v));
const confirmItemKey = (i: ActionConfirmationItem) => `${i.tool}:${sortedJson(i.input)}`;
const AUTO_APPROVE_KEY = 'agentHub.autoApprove';
/** Rounds of auto-approve + resume one typed message may chain before a human has to look. */
const MAX_AUTO_APPROVE_ROUNDS = 3;
const RESUME_BUBBLE = 'Approved — carry on with what I asked.';

const isSeoToolkitCard = (type: unknown): type is string =>
  typeof type === 'string' && type.startsWith('seo_') && type.endsWith('_card') && type !== 'seo_research_card';

/** A turn saved while the titles map shadowed the card: the chunk survives inside `data`. */
const seoCardFromSavedResult = (saved: any): SEOGenericCardData | undefined =>
  isSeoToolkitCard(saved?.resultType) && saved?.data && typeof saved.data === 'object'
    ? ({ ...saved.data, type: saved.resultType } as SEOGenericCardData)
    : undefined;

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

const AGENT_RESULT_TITLES: Record<string, string> = {
  // The capability ledger. Renders through the generic structured card below.
  workspace_capabilities: 'What this workspace can do',
  writer_bench_board: 'Writer Benchmark',
  ingestion_report: 'Ingestion Corrections',
  quote_road_freight: 'Road Transport',
  ingestion_job: 'Catalogue Ingestion',
  data_import_result: 'Catalogue Import',
  data_export_ready: 'Catalogue Export',
  data_import_history: 'Import History',
  ingestion_review: 'Discovered Products',
  // Construction. All five carry a `run:` quick-start — a deterministic call with NO model turn,
  // so nothing narrates the answer. They shipped emitting only `tool_progress`, which meant the
  // user pressed "How is this job doing?", read the quick-start's cheerful done line and saw no
  // numbers whatsoever. The coverage guard skips `tool_progress` (rightly — it is a status line,
  // not a result), so with no other chunk there was nothing for it to object to.
  construction_cvr: 'Cost Report',
  construction_applications: 'Payment Applications',
  construction_variations: 'Variations',
  construction_tenders: 'Tender Packages',
  construction_bid_analysis: 'Bid Analysis',
  construction_takeoff: 'Drawing Takeoff',
  b2b_company_results: 'Companies found',
  project_report: 'Project Report',
  // Deterministic surface preview (#447): the card draws it in the browser from this chunk.
  visualizer_render: 'Surface Preview',
  // Cross-entity record lookup. The "Find a record" quick-start is a DIRECT run (no model turn),
  // so this card is the only thing that puts the matches on screen.
  record_search_results: 'Records Found',
  document_templates_list: 'Our Document Templates',
  // A question asked of a spreadsheet attachment in the Inbox: the answer, plus the SQL and the
  // rows that produced it, so the reader can check the number rather than trust it.
  inbox_spreadsheet_answer: 'Spreadsheet Answer',
  // Deal pipeline (#311). Every onChunk type a tool emits MUST be here or the output is dropped
  // and the user sees "Done" with no data.
  crm_deals_list: 'Deal Pipeline',
  crm_deal_forecast: 'Weighted Forecast',
  crm_deal_saved: 'Deal Updated',
  crm_deal_documents: 'Deal Documents',
  crm_deal_pipeline_stats: 'Pipeline Analytics',
  crm_leads_list: 'Leads',
  crm_lead_detail: 'Lead',
  crm_lead_saved: 'Lead Updated',
  crm_lead_task_saved: 'Lead Task Saved',
  crm_lead_outreach_scheduled: 'Follow-Ups Scheduled',
  inbox_snippets_list: 'Saved Snippets',
  // Counterparty bank accounts. The "Bank accounts" quick-start is a DIRECT run, so this card is
  // the only thing that puts them on screen; the saved card is how the operator sees what the
  // approval they just gave actually wrote.
  crm_bank_accounts_listed: 'Bank Accounts on File',
  crm_bank_account_saved: 'Bank Account Updated',
  // The platform API fallback. `discover_platform_api` is a DIRECT-run quick-start, so this card
  // is the only thing that puts its matches on screen; the result card is how the user sees what
  // a call they approved actually returned.
  platform_api_matches: 'Platform Capabilities',
  platform_api_result: 'Platform API Result',
  platform_data_matches: 'Figures the platform derives',
  platform_data_result: 'Platform Data',
  // My HR (employee self-service). These MUST be registered: a quick-start with `run` is a
  // deterministic direct tool call that skips the LLM, so there is no narration fallback — an
  // unregistered chunk is dropped and the user just sees "Done — ran manage_my_hr" with no data.
  my_hr_profile: 'My HR Profile',
  my_hr_timeoff: 'My Time Off',
  my_hr_timeoff_requested: 'Time-Off Request Submitted',
  my_hr_documents: 'My HR Documents',
  my_hr_punches: 'My Clock-Ins',
  // B2B — the EU industrial facility register. A direct-run quick-start skips the LLM, so this
  // chunk is the only thing that puts the factories on screen.
  industrial_facilities: 'Factories Found',
  // Price monitoring
  price_tracking_started: 'Price Tracking Started',
  price_summary: 'Competitor Prices',
  // Email marketing
  email_campaigns_list: 'Email Campaigns',
  email_templates_list: 'Email Templates',
  email_campaign_created: 'Draft Campaign Created',
  brand_change_proposed: 'Brand Change Proposed',
  agent_lessons_list: 'What I Have Learned',
  agent_lesson_retired: 'Lesson Retired',
  agent_lesson_saved: 'Lesson Saved',
  email_campaign_sent: 'Campaign Sending',
  email_copy_drafted: 'Email Copy Drafted',
  email_campaign_preflight: 'Pre-Send Check',
  // CRM
  crm_company_created: 'Company Added to CRM',
  crm_contact_created: 'Contact Added to CRM',
  crm_activity_logged: 'Activity Logged',
  crm_duplicates: 'Possible Duplicates',
  crm_merge_preview: 'Merge Preview',
  crm_merged: 'Records Merged',
  crm_kad_results: 'Business Activity Codes (KAD)',
  crm_customer_health: 'Customer Health',
  finance_order_worklist: 'Orders Needing Action',
  // Messaging / WhatsApp
  messaging_channels_list: 'WhatsApp Channels',
  messaging_sent: 'WhatsApp Sent',
  // No `seo_*_card` key belongs here: this map is read FIRST, so listing one shadows
  // SEOGenericCard's branch and the card arrives as a flattened key/value dump. Sixteen
  // were, all sixteen had a branch. Guarded by tests/unit/seoCardCoverage.test.ts.
  // Quotes — the unpriced rung (#341). The priced ones render their own cards.
  quote_request_raised: 'Quote Request Recorded',
  // Contracts
  contracts_list: 'Contracts',
  contract_created: 'Contract Drafted',
  doc_saved: 'Document Saved',
  doc_suggestion_submitted: 'Edit suggested',
  contract_sent: 'Contract Sent for Signature',
  // AI Assessment (#397) — one set of chunks for all three subjects (project / finance /
  // real estate). The reader tools are direct-run quick-starts — no model turn, so there is no
  // prose to fall back on. An unregistered chunk here is a cheerful "done" over a blank screen.
  assessment_report: 'AI assessment',
  assessment_actions: 'Assessment Actions',
  assessment_action_applied: 'Action Added to the Task List',
  // Customer Inbox
  inbox_threads_list: 'Customer Conversations',
  inbox_reply_sent: 'Reply sent',
  // Reviews
  reviews_list: 'Reviews about you',
  review_reply_posted: 'Reply posted',
  // Real Estate
  real_estate_properties: 'Property Listings',
  real_estate_property: 'Property',
  real_estate_leads: 'Property Leads',
  real_estate_listing_created: 'Draft Listing Created',
  real_estate_listing_published: 'Listing Published',
  real_estate_viewing_scheduled: 'Viewing Scheduled',
  real_estate_description_draft: 'AI listing copy',
  real_estate_lettings: 'Lettings',
  real_estate_work_order: 'Maintenance Logged',
  real_estate_sale: 'Sale Completed',
  real_estate_deals: 'Deal Pipeline',
  real_estate_deal: 'Deal',
  real_estate_cma: 'CMA valuation',
  real_estate_investments: 'Investment Portfolio',
  real_estate_portals: 'Buyer Portals',
  real_estate_performance: 'Listing Performance',
  real_estate_links: 'Listing Links',
  real_estate_rent_settlements: 'Rent Received',
  real_estate_commission_splits: 'Commission Splits',
  showroom_scenes: 'Showroom Scenes',
  // Appointments
  appointments_list: 'Upcoming Appointments',
  appointment_scheduled: 'Appointment Scheduled',
  // Finance (read)
  finance_invoices_list: 'Invoices',
  finance_orders_list: 'Orders',
  finance_payments_list: 'Payments',
  customer_balance_result: 'Customer Balance',
  finance_invoice_issued: 'Invoice Issued',
  finance_monthly_pnl: 'Monthly P&L',
  finance_profit_drawdown: 'Profit Drawdown',
  finance_order_profit: 'Order Margin',
  finance_invoice_profit: 'Invoice Margin',
  finance_order_customs: 'Customs Preview',
  finance_buyer_limits: 'Credit Limit',
  finance_party_profit: 'Customer Margin',
  finance_supplier_inbound_orders: 'Orders from Buyers',
  // Finance expenses
  // The myDATA/ΑΑΔΕ expenses FEED — a different and much larger set than `expenses_list`, which
  // is only what we have booked. Both quick-starts are `run:` (no model turn), so an unregistered
  // chunk here is a cheerful "done" over an empty screen.
  mydata_expense_documents: 'myDATA expense documents',
  mydata_expense_suppliers: 'Suppliers Filing Against Us',
  mydata_inbound_status: 'myDATA connection',
  expense_recorded: 'Expense Recorded',
  expenses_list: 'Recent Expenses',
  expense_paid: 'Expense Paid',
  expense_payments: 'Payments on this expense',
  expense_document_attachments: 'What this document is attached to',
  // Company assets (shared Finance + HR register)
  company_assets_list: 'Company Assets',
  company_asset_added: 'Asset Added',
  company_asset_assigned: 'Asset Assigned',
  company_asset_returned: 'Asset Returned',
  service_visits_list: 'Service Visits',
  service_visit_charge_saved: 'Visit Charge Saved',
  service_visits_invoiced: 'Draft Invoice Created',
  customer_problem_reports: 'Problems Customers Reported',
  merchandise_list: 'Merchandise',
  warranty_programs_list: 'Warranty Programs',
  warranty_terms_ready: 'Warranty Terms',
  warranty_units_list: 'Units and Their Cover',
  warranty_certificate_issued: 'Warranty Certificate Issued',
  // Knowledge-graph tools
  customer_overview_result: 'Customer Overview',
  supplier_overview_result: 'Supplier Overview',
  product_provenance_result: 'Product Provenance',
  product_price_history_result: 'Price History',
  projects_using_product_result: 'Projects using this product',
  products_in_project_result: 'Products in Project',
  products_by_brand_result: 'Products by Brand',
  brand_overview_result: 'Brand Overview',
  related_products_result: 'Related Products',
  find_products_by_spec_result: 'Products by Spec',
  // #337. Registered here or the payload is dropped and the user sees "Done — ran price_my_spec"
  // with no verdict — which on this tool means they cannot tell a real price from "we don't have it".
  spec_pricing_result: 'What that would cost',
  // Website embed. Same rule as above: unregistered, the snippet the merchant is meant to COPY is
  // the payload that gets dropped, and "Done — ran embed_readiness" is worth nothing to anyone.
  embed_readiness_result: 'Ready for your website',
  embed_overview_result: 'Your Website Embed',
  // Purchase sheet
  purchase_sheet_ready: 'Purchase Sheet Ready',
  // Trip / expense cards
  trip_card_created: 'Trip Card Created',
  flight_offers_card: 'Flight Fares',
  travel_itinerary: 'Trips',
  trip_booking_recorded: 'Booking Recorded',
  trip_expense_added: 'Expense Added',
  trip_cards_list: 'Trip Cards',
  trip_card_submitted: 'Trip Card Submitted',
  expense_card_submitted: 'Expense Card Submitted',
  // Job research
  job_search_created: 'Job Search Created',
  job_search_updated: 'Job Search Updated',
  job_searches_list: 'Job Searches',
  job_digest_preview: 'Job Digest Preview',
  // The three READ chunks below are each reachable from a `run:` quick-start ("My flows",
  // "Which job boards?", "Browse the radar"). A direct run has NO model turn, so the
  // "the agent's prose summarizes it" assumption these used to rely on is false: they were
  // logged to console.debug and the user got a bare "Done!" with the data thrown away.
  job_sites_list: 'Job Boards Searched',
  signals_hiring_results: 'Companies Hiring',
  signals_technology_results: 'Companies Using the Technology',
  signals_intent_results: 'Companies in Market',
  company_signals: 'Company Signals',
  signals_list: 'Saved Signals',
  custom_fields_listed: 'Custom Fields',
  custom_field_saved: 'Custom Field Saved',
  custom_field_values: 'Custom Field Values',
  custom_field_values_saved: 'Custom Fields Updated',
  custom_field_matches: 'Records Found',
  custom_field_history: 'Change History',
  custom_field_breakdown: 'Breakdown by Field',
  signal_matches_list: 'Signal Matches',
  signal_saved: 'Signal Saved',
  signal_described_draft: 'Signal Draft',
  flows_list: 'Workspace Flows',
  flow_suggestions: 'Suggested Automations',
  tech_radar_list: 'Tech Radar',
  // Also a `run:` ("Track an entry" pins action:'create'), so also unnarrated. Its `done` copy
  // at least says an entry was added — but the title, cadence and derived schedule it came back
  // with were going to console.debug, so the user could not see WHAT was tracked.
  tech_radar_monitor: 'Tech Radar Entry Tracked',
  // Stock management
  stock_overview: 'Stock Overview',
  stock_items: 'Stock Items',
  stock_low: 'Low Stock',
  stock_movements: 'Stock Movements',
  stock_adjusted: 'Stock Updated',
  stock_reordered: 'Reorder Drafted',
  stock_forecast: 'Resupply Forecast',
  stock_forecast_preview: 'Resupply Preview',
  stock_transferred: 'Stock Transferred',
  stock_pending: 'Pending Intake',
  stock_pending_resolved: 'Intake Resolved',
  stock_project_holds: 'Stock Held for Project',
  receiving_waiting: 'Deliveries Waiting',
  receiving_differences: 'Receiving Differences',
  receiving_uninvoiced_notes: 'Delivery Notes to Invoice',
  receiving_invoice_created: 'Draft Invoice Created',
  sourcing_board: 'Sourcing Board',
  sourcing_suppliers: 'Product Suppliers',
  sourcing_granted_catalog: 'Products you may sell',
  // HR management
  hr_employees: 'Employees',
  hr_overview: 'HR overview',
  hr_on_leave: 'On Leave',
  hr_absence_recorded: 'Absence Recorded',
  hr_employee_added: 'Employee Added',
  // Social management
  social_accounts: 'Social Accounts',
  google_ads_account: 'Google Ads Account',
  google_ads_report: 'Google Ads Report',
  google_ads_audit: 'Google Ads Audit',
  google_ads_drafts: 'Google Ads Campaign Drafts',
  google_ads_draft: 'Google Ads Campaign Draft',
  google_ads_change: 'Google Ads Change',
  creative_plan: 'Campaign Plan',
  creative_brand_kit: 'Brand Kit',
  creative_plans: 'Campaign Plans',
  social_post: 'Social Post',
  social_best_time: 'Best Time to Post',
  social_insights: 'Social Insights',
  social_post_analytics: 'Post Analytics',
  social_content_generated: 'Caption Drafted',
  social_repurposed: 'Posts Drafted From Article',
  social_audit: 'What Is Working',
  social_week_inputs: 'Planning the Week',
  social_week_planned: 'Week Planned',
  social_repurpose_sources: 'Articles to Repurpose',
  social_image_generated: 'Image Generated',
  social_video_generated: 'Video Generated',
  social_research_posts: 'Researched Posts',
  social_research_decode: 'Post Breakdown',
  social_research_comments: 'Comment Analysis',
  social_research_creators: 'Tracked Creators',
  social_experiments: 'A/B Tests',
  social_research_setup: 'Social Research Needs a Key',
  // Quotes
  quotes_list: 'Quotes',
  // Misc
  price_lookup_matches: 'Price Lookup Matches',
  price_proposal: 'Price Proposal',
  price_resolution: 'Price and Calculation Options',
  project_created: 'Project Created',
  // video_generated is intentionally NOT here — it has a dedicated handler that maps it into the
  // rich <video> player card (videoData). Registering it would make the generic card shadow that.
};

interface Message {
  id: string;
  /**
   * The `agent_chat_messages` row this message was saved as.
   *
   * `id` is client-minted for a message created in THIS session (`msg-…`), so it
   * addresses no row — which is why the canvas tab menu's "Delete entry" needs a
   * second field rather than reusing it. Set from the row on load, and linked back
   * by `saveAndLinkMessage` on save. Absent means nothing was persisted.
   */
  dbId?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  agentId?: string;
  model?: string;
  images?: string[]; // uploaded images attached to user messages
  insufficientCredits?: boolean; // true when generation failed due to credit exhaustion
  /** Balance the 402 reported, so the top-up offer can say what you have. */
  creditBalance?: number | null;
  /**
   * Set on the reply to a quick-start `run`. A direct run has no model turn, so
   * nothing offers the obvious next step ("…want me to schedule one?"); the
   * toolkit's OTHER quick-starts already are that list, declared and launchable,
   * so the reply offers them instead of ending in a dead stop. Stored as the
   * toolkit + what just ran, so the chips are re-derived from the catalog on
   * reload rather than frozen into the row.
   */
  followUps?: { toolkitId: string; ranLabel?: string };
  /**
   * Model-written next steps for THIS turn (agent-chat's `next_steps` chunk) — grounded in
   * what was said and what the tool returned, so they can be specific in a way the catalog
   * never can ("Remind Maria about Thursday's viewing"). `prompt` is sent verbatim when the
   * chip is clicked. Absent when the suggestion call failed or had nothing to add, and
   * `followUps` above is then the fallback.
   */
  nextSteps?: Array<{ label: string; prompt: string }>;
  demoData?: any; // Structured demo data for DemoAgent responses
  materialData?: {
    products: any[];
    images?: Record<string, any[]>;
    title?: string;
  }; // Real material/product data from database
  generation_job?: {
    job_id: string;
    model_count: number;
    models: Array<{
      id: string;
      name: string;
      provider: string;
    }>;
    prompt: string;
    room_type?: string;
    style?: string;
  }; // Async 3D generation job info for progressive loading
  articleData?: {
    article_id: string;
    topic: string;
    target_keyword: string;
  }; // SEO article pipeline data for SEOArticleViewer
  geminiImageData?: {
    image_url: string;
    mode: string;
    model: string;
    job_id: string;
    credits_used: number;
  }; // Gemini image generation result
  videoData?: {
    video_url?: string;
    job_id: string;
    status: 'processing' | 'completed' | 'failed';
    video_type?: string;
  }; // Veo video walkthrough
  /** A deterministic surface preview the browser draws itself (#447). */
  visualizerData?: VisualizerRenderData;
  virtualStagingData?: {
    image_url: string;
    source_image_url?: string;
    job_id: string;
    room: string;
    furniture_style: string;
    credits_used: number;
  }; // Virtual staging result
  inspirationData?: {
    source_url: string;
    page_title?: string;
    hero_image?: string | null;
    colors: string[];
    color_hex: string[];
    materials: string[];
    textures: string[];
    styles: string[];
    room_type?: string | null;
    focus?: string;
    products?: Array<{ id?: string | null; name?: string; image_url?: string | null; score?: number | null }>;
    search_query_used?: string;
    total_results?: number;
  }; // Design inspiration URL analysis
  heatPumpData?: {
    input: Record<string, unknown>;
    result: import('@/lib/calculators/heatPumpSizing').HeatPumpSizingResult;
  }; // Heat-pump sizing estimate
  heatingCostData?: {
    input: Record<string, unknown>;
    result: import('@/lib/calculators/heatingCostComparison').HeatingCostResult;
  }; // Heating-method cost comparison
  interiorCostData?: {
    input: Record<string, unknown>;
    result: import('@/lib/calculators/interiorDesignCost').InteriorCostResult;
  };
  tileQuantityData?: {
    input: Record<string, unknown>;
    result: import('@/lib/calculators/tileQuantity').TileQuantityResult;
  };
  kitchenCostData?: {
    input: Record<string, unknown>;
    result: KitchenCostResult;
  }; // Fitted-kitchen estimate off the blueprint price list
  tileInstallationData?: {
    input: Record<string, unknown>;
    result: TileInstallationResult;
  };
  projectPlanData?: {
    input: Record<string, unknown>;
    result: ProjectPlanEstimateResult;
  };
  searchSpec?: {
    intent: string;
    color_keywords?: string[];
    color_hex?: string[];
    material_types?: string[];
    style_keywords?: string[];
    texture_finish?: string;
    specifications?: string;
    query: string;
  }; // Explainable search spec
  materialsBoardData?: {
    image_url: string;
    job_id: string;
    board_mode: 'presentation-board' | 'selection-board' | 'photorealistic-render';
    credits_used: number;
  }; // Materials Selection Board result
  sheetCanvasData?: {
    sheet_id: string;
    sheet_type: SheetType;
    moodboard_id: string;
    initial_data: Record<string, any>;
    title?: string;
  }; // Interactive presentation sheet awaiting canvas input
  // Human-in-the-loop approval for a sensitive agent action. The tool previewed instead
  // of mutating; Approve re-invokes it with confirm:true via the direct_tool path.
  actionConfirmationData?: ActionConfirmationItem & {
    status?: 'pending' | 'running' | 'approved' | 'declined';
    /** Every action this turn proposed, approved with ONE click. Absent on cards saved before batching. */
    items?: ActionConfirmationItem[];
    autoApproved?: boolean;
  };
  /** Machinery the model needs and the reader does not (an approval's resume prompt). */
  hidden?: boolean;
  /**
   * A structured question the agent asked via `request_input` (#370, Class D). Rendered as a
   * ClarifyCard and hosted on the canvas — the agent's only previous way to ask was prose.
   */
  /** True when JARVIS routed this turn to a specialist; drives the "· routed by JARVIS" label. */
  routed?: boolean;
  turnId?: string;
  recovered?: boolean;
  inputRequestData?: InputRequestData;
  sheetPdfData?: {
    sheet_id: string;
    sheet_type: SheetType;
    title: string;
    pdf_url: string;
    page_count?: number;
    credits_used?: number;
  }; // Rendered presentation sheet PDF ready for download
  quoteData?: QuoteCanvasData; // Agent-created quote (real quotes row) + branded PDF, shown on canvas
  sceneData?: { scene_id: string; name: string; source_kind: string; intent?: SceneIntent };
  sceneListData?: { scenes: Array<{ id: string; name: string; source_kind: string; extract_status: string; updated_at: string }> };
  mentionSummaryData?: {
    product_id: string;
    days: number;
    summary: {
      total_count: number;
      by_sentiment: { positive: number; neutral: number; negative: number };
      sentiment_avg: number | null;
      top_outlets: Array<{ domain: string; count: number }>;
      latest_at: string | null;
    };
  };
  // Sourcing
  sourcingOptionsData?: {
    product_id: string;
    quantity: number;
    counts: { warehouse: number; inbound_po: number; supplier: number; marketplace: number };
    result: any;
  };
  purchaseOrderCreatedData?: {
    allocations_created: number;
    purchase_orders_created: number;
    orders: Array<{ order_id: string; supplier_company_id: string; subtotal_net: number }>;
  };
  purchaseOrderSentData?: {
    order_id: string;
    order_number: string;
    recipient: string | null;
    pdf_url: string | null;
  };
  // Generic structured result card for previously-unrendered chunks
  agentResultData?: { title: string; data: Record<string, any>; resultType?: string };
  llmVisibilityData?: {
    product_id: string;
    /** Brand / keyword name when the tool was given a subject rather than a product. */
    subject_label?: string;
    /**
     * 90-day movement, returned alongside the snapshot. "Where do we stand" without
     * "and is that better than last month" is half an answer, and the tool already has
     * both — they come off the same rows.
     */
    trend?: {
      present: boolean;
      days: number;
      points: Array<{ run_at: string; share_of_voice: number; avg_position: number | null }>;
      change?: { share_of_voice: number; avg_position: number | null; runs_compared: number };
    } | null;
    snapshot: {
      present: boolean;
      total_probes?: number;
      share_of_voice?: number;
      avg_position?: number | null;
      sentiment?: {
        positive: number; neutral: number; negative: number;
        basis_probes: number; score: number | null;
      };
      citations?: {
        probes_with_citations: number;
        brand_cited: number;
        ghost_citations: number;
        undecidable_no_homepage_domain: number;
        top_cited_domains: Array<[string, number]>;
      };
      per_model?: Record<string, {
        probes: number;
        mentioned: number;
        positions: number[];
        samples?: Array<{ template?: string; response?: string; mentioned?: boolean; position?: number | null; sentiment?: string | null; context_snippet?: string | null }>;
      }>;
      top_competitors?: Array<[string, number]>;
    };
    forced?: boolean;
    credits_used?: number;
  };
  mentionFeedData?: {
    product_id: string;
    days: number;
    sentiment_filter?: string;
    rows: Array<Record<string, any>>;
  };
  mentionTrackingStartedData?: {
    product_id: string;
    product_name: string;
    tracked: Record<string, any> | null;
  };
  jobFindingsData?: {
    tracked_job_id: string;
    tracked_job_label: string;
    discovered_at_window: string;
    listings: Array<{
      id?: string;
      url: string;
      title?: string | null;
      company?: string | null;
      location?: string | null;
      is_remote?: boolean | null;
      salary_min?: number | null;
      salary_max?: number | null;
      salary_currency?: string | null;
      employment_type?: string | null;
      posted_at?: string | null;
      source?: string;
      seniority?: string | null;
      description_excerpt?: string | null;
      relevance_score?: number | null;
      match_note?: string | null;
    }>;
  };
  /** Tech Radar review results (Pepper) — rendered as a ring-grouped findings card. */
  techRadarData?: TechRadarFindingsData;
  /** When the agent emits this, AgentHub mounts a modal form so the user can fill
   *  job-site details (URL, type, country, etc.) instead of typing everything as prose.
   *  On submit, the modal sends a follow-up user message ("add kariera.gr to perplexity
   *  filter, country GR, category general") which re-invokes the manage_job_sites tool. */
  jobSitesFormOpen?: {
    mode: 'add' | 'edit';
    default_site_type: 'perplexity_domain' | 'rss_feed_default' | 'careers_page_default';
    prefill?: {
      url_or_domain?: string;
      display_name?: string;
      country_code?: string;
      category?: string;
      notes?: string;
    };
  };
  seoResearchData?: SEOResearchCardData;
  seoGenericData?: SEOGenericCardData;
  catalogData?: {
    event:
      | 'created'
      | 'pdfs_attached'
      | 'extraction_candidates'
      | 'translation_ready'
      | 'material_added'
      | 'image_candidates'
      | 'pdf_ready'
      | 'published'
      | 'unpublished';
    catalog_id: string;
    payload: Record<string, any>;
  };
  catalogExtractionData?: {
    catalog_id: string;
    query: string;
    candidates: ExtractionCandidate[];
  };
  catalogImageCandidatesData?: {
    catalog_id: string;
    section_id: string | null;
    material_id: string | null;
    material_name: string;
    candidates: ImageCandidate[];
  };
}

interface AgentHubProps {
  userRole?: 'viewer' | 'member' | 'admin' | 'owner';
  initialPrompt?: string;
  initialConversationId?: string;
  /** When arriving from a moodboard, products added from the agent go here. */
  initialMoodboardId?: string;
  /** Deep-link: pre-select an agent (e.g. 'interior-designer' from a product's "Test on a room"). */
  initialAgent?: string;
  /** Deep-link: pre-pin a catalog material (e.g. from a product page) so the
   *  interior flow already knows which material to apply. */
  initialPinnedMaterial?: { id: string; name: string; imageUrl?: string };
  /** Deep-link: preload image attachment(s) (public URLs) into the composer so a
   *  flow / prompt acts on them — e.g. "edit this room photo" from another page. */
  initialImages?: string[];
  /** Deep-link: force the generation pipeline (e.g. 'image-edit', 'redesign'). */
  initialGenerationMode?: string;
  /** Deep-link: deterministically launch a guided flow on open, by toolkit + label
   *  (e.g. {toolkitId:'generation', label:'Test on a room'}). Runs the same
   *  handleQuickStart dispatcher the in-app UI uses, so ANY flow is reachable. */
  initialQuickStart?: { toolkitId: string; label: string; website?: string; keyword?: string };
  /** Deep-link: open with this toolkit enabled + its quick-starts shown (onboarding), so a
   *  capability arrival lands on "here's what you can do" instead of a blank chat. */
  initialToolkitId?: string;
  onConversationChange?: (conversationId: string | null) => void;
}



/**
 * The image modal (ProgressiveImageGrid) cannot reach the generation pipeline itself, so a
 * one-click action there is handed back through `onEditImage` as a sentinel-encoded URL and
 * auto-submitted here instead of opening the edit builder.
 */
const DIRECT_EDIT_ACTIONS = [
  { sentinel: '|LIGHTING|', mode: 'image-edit' },
  { sentinel: '|UNSTAGE|', mode: 'unstage' },
] as const;

function decodeDirectEditAction(
  encoded: string,
): { imageUrl: string; prompt: string; mode: string } | null {
  for (const { sentinel, mode } of DIRECT_EDIT_ACTIONS) {
    const idx = encoded.indexOf(sentinel);
    if (idx !== -1) {
      return {
        imageUrl: encoded.slice(0, idx),
        prompt: encoded.slice(idx + sentinel.length),
        mode,
      };
    }
  }
  return null;
}

// Normalize Claude content — can be string, {type,text} object, or [{type,text}] array
const normalizeContent = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b: any) => b?.type === 'text')
      .map((b: any) => b.text ?? '')
      .join('');
  }
  if (content && typeof content === 'object' && (content as any).type === 'text') {
    return (content as any).text ?? '';
  }
  return String(content ?? '');
};

/**
 * Isolated timer component — manages its own 100ms interval so the parent
 * AgentHub doesn't re-render 10x/sec just for the elapsed-time display.
 */
const ThinkingTimer = memo(({ isActive, onElapsedCapture }: {
  isActive: boolean;
  onElapsedCapture?: React.MutableRefObject<number>;
}) => {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!isActive) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const interval = setInterval(() => {
      const ms = Date.now() - start;
      setElapsed(ms);
      if (onElapsedCapture) onElapsedCapture.current = ms;
    }, 100);
    return () => clearInterval(interval);
  }, [isActive, onElapsedCapture]);

  return (
    <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/20">
      {(elapsed / 1000).toFixed(1) + 's'}
    </span>
  );
});
ThinkingTimer.displayName = 'ThinkingTimer';

export const AgentHub: React.FC<AgentHubProps> = ({
  userRole = 'member',
  initialPrompt,
  initialConversationId,
  initialMoodboardId,
  initialAgent,
  initialPinnedMaterial,
  initialImages,
  initialGenerationMode,
  initialQuickStart,
  initialToolkitId,
  onConversationChange,
}) => {
  const { toast } = useToast();
  const [activeMoodboard, setActiveMoodboard] = useState<ActiveMoodboard | null>(null);

  // Resolve the moodboard passed via `?moodboard=<id>` so products added from the
  // agent land back in that moodboard (and we can show a context banner).
  useEffect(() => {
    let cancelled = false;
    if (!initialMoodboardId) {
      setActiveMoodboard(null);
      return;
    }
    moodboardAPI.getMoodBoard(initialMoodboardId).then((mb) => {
      if (!cancelled && mb) setActiveMoodboard({ id: mb.id, title: mb.title });
    }).catch(() => { /* non-fatal — fall back to no context */ });
    return () => { cancelled = true; };
  }, [initialMoodboardId]);
  const [convManagerOpen, setConvManagerOpen] = useState(false);
  // Who is reading, for the result cards' record links: which kinds this persona may open, and
  // the two role facts the destination routes branch on. Resolved once here — the card takes it
  // as a prop so it stays renderable outside every provider.
  const recordLinkAccess = useRecordLinkAccess();
  const isMobile = useIsMobile();
  /**
   * The artifact currently OPEN, or null for "the conversation is all you see".
   *
   * The canvas used to be a docked pane, which made the chat a 400px rail for the whole
   * conversation and gave every turn a tab whether it produced anything or not. It is a modal
   * now: one full-width chat, an artifact is a chip in the stream, and this id is the one thing
   * that decides whether something is over it. `canvasHidden` / `chatCollapsed` / `railMode` are
   * gone with the pane — there is nothing to dock, collapse or size against.
   */
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  /**
   * The top-up offer, when a turn was refused for credits. A dialog rather than a route: the
   * refusal always lands mid-task, and navigating to /billing throws away the conversation you
   * were buying the credits to finish.
   */
  const [topUpRequest, setTopUpRequest] = useState<CreditTopUpRequest | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string>(initialAgent || 'orchestrator');
  /**
   * The specialist JARVIS picked for the turn IN FLIGHT. Deliberately NOT `setSelectedAgent`:
   * `selectedAgent` is what the next turn is sent as, so repointing it would pin the conversation
   * to this specialist and stop the orchestrator routing the follow-up — a design question about
   * a room would then go to Pepper. This is a per-turn indicator; the picker still says JARVIS.
   */
  const [routingTo, setRoutingTo] = useState<{ id: string; name: string } | null>(null);
  /**
   * Did a result CARD already render this turn?
   *
   * "List my flows" produced TWO assistant messages: the card ("Workspace flows", with the rows),
   * then two seconds later "Done! I've pulled up the automations this workspace has built." — the
   * quick-start's `done` copy, as its own bubble, restating what the card had already shown. One
   * action should leave one answer.
   */
  const renderedResultCardRef = useRef(false);
  // Initialize with JARVIS (orchestrator) default model
  const [selectedModel, setSelectedModel] = useState<string>(
    AGENTS.find(a => a.id === 'orchestrator')?.defaultModel || 'anthropic/claude-opus-5-5',
  );
  const savedSceneIds = useRef(new Set<string>());
  const [messages, setMessages] = useState<Message[]>([]);
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  /**
   * Artifacts the user closed from this conversation's view (the canvas tab menu's
   * "Close in chat"). View state only — the message stays saved and comes back on
   * reload, which is the whole difference from "Delete entry" next to it.
   */
  const [hiddenArtifactIds, setHiddenArtifactIds] = useState<string[]>([]);
  const [, setActiveGenerationJobs] = useState<Map<string, any>>(new Map());
  // v0.3.2 — modal form triggered by manage_job_sites agent tool when user is vague
  const [jobSitesFormState, setJobSitesFormState] = useState<JobSitesFormState>(null);
  const [techRadarFormState, setTechRadarFormState] = useState<TechRadarFormState>(null);
  // Generic collect-then-send form for toolkit quick-starts that declare a `form`.
  const [toolkitFormState, setToolkitFormState] = useState<ToolkitFormModalState>(null);
  // Pending deterministic tool run (mode:'direct_tool'). Set by a quick-start
  // with a `run` descriptor, consumed once by handleSendMessage on the next tick.
  const pendingDirectRunRef = useRef<{
    toolName: string;
    toolInput: Record<string, unknown>;
    /**
     * What the USER's chat bubble says — a sentence, not the button caption that
     * launched it. Every quick-start already carries the sentence in `prompt` /
     * `promptTemplate`; a direct run just never sends it to a model, so it is
     * free to show. Passing `qs.label` here is what produced bubbles like
     * "▶ This week" — fine as a chip under the Appointments card in the App
     * menu, meaningless on its own in a conversation.
     */
    say: string;
    /**
     * What the AGENT says back, first person and past tense — the quick-start's
     * `done` copy. Empty for a run with no quick-start behind it (approving a
     * confirmation card), which falls back to a neutral confirmation.
     */
    done: string;
    toolkitId: string;
    /** Which quick-start ran, so the reply can offer its siblings and not itself. */
    quickStartLabel?: string;
  } | null>(null);
  // Model-only context for the NEXT send (never shown in the bubble): an approved run's result.
  const pendingResumeContextRef = useRef<string | null>(null);
  // The next send is an approval's resume: its bubble is hidden and it does not reset the auto-approve budget.
  const pendingHiddenSendRef = useRef(false);
  // This turn's ONE approval card; later confirmations in the same turn join it.
  const turnConfirmRef = useRef<{
    localId: string;
    data: ConfirmData;
    baseMetadata: Record<string, unknown>;
    dbId: Promise<string | undefined>;
  } | null>(null);
  const [autoApprove, setAutoApprove] = useState<boolean>(() => {
    try { return localStorage.getItem(AUTO_APPROVE_KEY) === '1'; } catch { return false; }
  });
  const autoApproveRef = useRef(autoApprove);
  useEffect(() => {
    autoApproveRef.current = autoApprove;
    try { localStorage.setItem(AUTO_APPROVE_KEY, autoApprove ? '1' : '0'); } catch { /* private mode */ }
  }, [autoApprove]);
  const autoApproveRoundsRef = useRef(0);
  // This turn ended on an Approve card or a form: suggested next steps would race the user's answer.
  const awaitingUserRef = useRef(false);
  // Toolkit IDs to force-include in the NEXT send's selected_toolkits, regardless
  // of whether the activeToolkits state update has committed yet. Set by quick-start
  // launchers (via ensureAgentAndToolkit) so a seeded prompt always sends with its
  // toolkit bound — closes the setState-vs-setTimeout race. Consumed once by
  // handleSendMessage. (The server-side in-run loader is the backstop if missed.)
  const pendingToolkitsRef = useRef<string[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  // Catalog source PDFs attached via the paperclip. Held as chips (id + filename)
  // instead of dumping a machine instruction into the composer; the agent
  // instruction (with the source_pdf_id it needs for attach_catalog_pdfs) is
  // assembled at send-time in handleSendMessage.
  const [attachedCatalogPdfs, setAttachedCatalogPdfs] = useState<{ id: string; filename: string }[]>([]);
  // Readable PDFs (quotes / invoices / specs) attached via the paperclip. Held as
  // { name, dataUrl } chips and sent to agent-chat as base64 `documents` so Opus reads
  // them natively — the "rebuild this quote / summarize this invoice" path. Distinct
  // from attachedCatalogPdfs (which upload a catalog_source_pdfs row for extraction).
  const [attachedDocuments, setAttachedDocuments] = useState<{ name: string; dataUrl: string }[]>([]);
  const [selectedGenerationMode, setSelectedGenerationMode] = useState<string | null>(null);
  const [imageDragOverIndex, setImageDragOverIndex] = useState<number | null>(null);
  const imageDragIndexRef = useRef<number | null>(null);
  // Which image the single-image editor holds, and where it came from — the title and the owner
  // lookups follow the kind rather than a scan of every message.
  const [geminiModalImage, setGeminiModalImage] = useState<{ url: string; kind: 'generated' | 'uploaded' } | null>(null);
  const [showGeminiEditModal, setShowGeminiEditModal] = useState(false);
  const [geminiEditRoomType, setGeminiEditRoomType] = useState<string | null>(null);
  const [geminiEditStyle, setGeminiEditStyle] = useState<string | null>(null);
  const [regionEditImageUrl, setRegionEditImageUrl] = useState<string | null>(null);
  // Guided presentation-sheet wizard (launched from the Sheets toolkit quick-starts).
  const [sheetWizardOpen, setSheetWizardOpen] = useState(false);
  const [sheetWizardType, setSheetWizardType] = useState<string | undefined>(undefined);
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const { activeWorkspaceId } = useWorkspace();
  const workspaceId = activeWorkspaceId ?? undefined;
  // First name for the agent's confirmations ("Done, Maria!"). Empty when the
  // profile has no name — the greeting drops the comma rather than addressing
  // anyone as "there". `user_profiles.full_name` can be null (the owner account
  // has NULL email there too), so auth metadata is the fallback.
  const [firstName, setFirstName] = useState('');
  // showPromptLibrary removed — Interior-only legacy duplicate. Prompts now in PromptBuilderModal "Prompt Library" tab.
  const [showInspirationModal, setShowInspirationModal] = useState(false);
  const [showNewDesignModal, setShowNewDesignModal] = useState(false);
  // showStarterPrompts removed — merged into showPromptBuilder modal
  const [showToolkitPicker, setShowToolkitPicker] = useState(false);
  // Active toolkits — per-conversation when one is loaded, otherwise the
  // localStorage default for the next new chat. Always force-includes Core.
  // Hydration order:
  //   1. Conversation loaded → use convo.toolkits (DB source of truth)
  //   2. New chat → use localStorage `mk_active_toolkits` (browser default)
  //   3. Neither → just Core
  const [activeToolkits, setActiveToolkits] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [...ALWAYS_ON_TOOLKIT_IDS];
    try {
      const raw = window.localStorage.getItem('mk_active_toolkits');
      if (!raw) return [...ALWAYS_ON_TOOLKIT_IDS];
      const parsed = JSON.parse(raw) as string[];
      const merged = new Set<string>([...parsed, ...ALWAYS_ON_TOOLKIT_IDS]);
      return [...merged];
    } catch { return [...ALWAYS_ON_TOOLKIT_IDS]; }
  });
  // The toolkit that was JUST enabled — drives the ToolkitOnboardingCard.
  // Cleared when the user clicks a quick-start, dismisses the card, or sends
  // any message.
  const [justEnabledToolkitId, setJustEnabledToolkitId] = useState<string | null>(null);
  // Workflow runtime — keyed by run_id. Mutated by workflow_* chunks. The
  // WorkflowTracker renders one card per active run at the top of the chat.
  const [workflows, setWorkflows] = useState<Record<string, WorkflowRuntimeState>>({});

  /**
   * Every unit of work this conversation has started — one per send, keyed by run id.
   *
   * The canvas renders these (RunCanvas), which is what makes a turn VISIBLE while it is
   * happening instead of only once it produces an artifact. Eight toolkits had a hand-written
   * pipeline and the other forty had nothing at all; a run is derived from the stream, so all
   * forty-eight get the same surface without anyone authoring one per toolkit.
   */
  const [runs, setRuns] = useState<Record<string, AgentRunState>>({});
  /** The run the in-flight turn is feeding. Read inside the stream loop. */
  const activeRunIdRef = useRef<string | null>(null);
  /** Set by the wizard immediately before it sends: this turn belongs to that workflow run. */
  const pendingWorkflowRunIdRef = useRef<string | null>(null);
  /** The conversation a first send just created, so the reset effect leaves its live run alone. */
  const adoptedConversationIdRef = useRef<string | null>(null);

  /**
   * Fold one stream chunk into the active run.
   *
   * Called for EVERY chunk, before the branches below pick the ones they care about — the
   * run is the surface that says what the turn is doing, so it cannot depend on some other
   * branch happening to handle the chunk first.
   */
  const feedRunChunk = useCallback((chunk: Record<string, unknown>) => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    setRuns((prev) => {
      const run = prev[runId];
      if (!run) return prev;
      const next = applyRunChunk(run, chunk);
      return next === run ? prev : { ...prev, [runId]: next };
    });
  }, []);

  /**
   * Close the active run. A step still open when the turn ends is marked `unreported`, not
   * `done` — see finishRun. Only a run still marked running is touched, so the failure path
   * (which closes it first, with the message) wins over the finally that follows it.
   */
  const endRun = useCallback((status: 'done' | 'failed' | 'aborted', errorMessage?: string) => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    setRuns((prev) => {
      const run = prev[runId];
      if (!run || run.status !== 'running') return prev;
      return { ...prev, [runId]: finishRun(run, status, errorMessage) };
    });
  }, []);

  /**
   * No workflow stays "running" once its turn has ended. A step still open is FAILED (it never
   * reported), only a step waiting on the user keeps the run live, and a later step chunk
   * re-opens a settled run because the overall status is re-derived from its steps.
   */
  const settleWorkflowsAtTurnEnd = useCallback(() => {
    setWorkflows((prev) => {
      let changed = false;
      const next: Record<string, WorkflowRuntimeState> = {};
      for (const [id, wf] of Object.entries(prev)) {
        const terminal = wf.status === 'done' || wf.status === 'failed' || wf.status === 'aborted';
        if (terminal || wf.awaiting_input_step_id) { next[id] = wf; continue; }
        const steps = { ...wf.steps };
        for (const [sid, s] of Object.entries(steps)) {
          if (s.status === 'running') {
            steps[sid] = { ...s, status: 'failed', error_message: s.error_message || 'The turn ended before this step reported a result.', completed_at: new Date().toISOString() };
          }
        }
        const statuses = Object.values(steps).map((s) => s.status);
        // A wizard whose next step takes a form is WAITING ON THE USER, not finished.
        const nextId = wf.step_order.find((sid) => (steps[sid]?.status ?? 'pending') === 'pending');
        const nextSchema = nextId
          ? getWorkflowDefinition(wf.definition_id)?.steps.find((s) => s.id === nextId)?.input_schema
          : undefined;
        if (nextId && nextSchema?.length && !statuses.includes('failed')) {
          next[id] = {
            ...wf,
            steps: { ...steps, [nextId]: { ...(steps[nextId] || { step_id: nextId }), status: 'awaiting_input' } },
            status: 'running',
            awaiting_input_step_id: nextId,
            awaiting_input_schema: nextSchema,
            collapsed: false,
          };
          changed = true;
          continue;
        }
        const status: WorkflowRuntimeState['status'] = statuses.includes('failed') ? 'failed'
          : statuses.includes('done') ? 'done'
          : 'failed';
        next[id] = { ...wf, steps, status, collapsed: status === 'done' };
        changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  /**
   * Drop all live work: a different agent or a new chat must start blank. `keepFreshWizards`
   * spares a wizard booted locally that has not run a step — booting one can itself switch agent.
   */
  const clearLiveWork = useCallback((opts?: { keepFreshWizards?: boolean }) => {
    setRuns({});
    setWorkflows((prev) => {
      if (!opts?.keepFreshWizards) return Object.keys(prev).length ? {} : prev;
      const kept = Object.fromEntries(Object.entries(prev).filter(([, wf]) =>
        wf.metadata?.booted_locally && !Object.values(wf.steps).some((s) => s.status === 'done' || s.status === 'failed')));
      return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
    });
    activeRunIdRef.current = null;
    if (!opts?.keepFreshWizards) pendingWorkflowRunIdRef.current = null;
  }, []);

  /**
   * Persist a message AND link the saved row id back onto the local one.
   *
   * Every save site goes through this rather than calling the service directly: a
   * message created in this session carries a client-minted `msg-…` id, so without
   * the link the canvas tab menu's "Delete entry" has no row to address and would
   * quietly delete nothing until the conversation was reloaded.
   */
  const saveAndLinkMessage = useCallback(async (localId: string, options: SaveMessageOptions) => {
    const saved = await agentChatHistoryService.saveMessage(options);
    if (saved?.id) {
      setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, dbId: saved.id } : m)));
    }
    return saved;
  }, []);

  /**
   * Universal pre-launch check used by EVERY quick-start click (whether it
   * boots a wizard or fires a prompt). Guarantees the agent has the tools by:
   *   1. Auto-switching the active agent to one that owns the toolkit's tools
   *      (computed dynamically from agentToolsCatalog).
   *   2. Auto-enabling the toolkit in activeToolkits so the agent-chat backend
   *      binds the tools on the next message.
   */
  const ensureAgentAndToolkit = useCallback((toolkit: ToolkitDefinition) => {
    // resolveToolkitAgent keeps the agent the user picked when it owns the toolkit,
    // and prefers the SPECIALIST over the generalist otherwise. Reading `owners[0]`
    // here instead always selected kai, because kai owns every toolkit.
    const target = resolveToolkitAgent(toolkit, selectedAgent);
    if (target !== selectedAgent) {
      setSelectedAgent(target);
    }
    // Force-include this toolkit in the next send regardless of whether the
    // activeToolkits state update below has committed by send time.
    if (!toolkit.alwaysOn && !pendingToolkitsRef.current.includes(toolkit.id)) {
      pendingToolkitsRef.current.push(toolkit.id);
    }
    if (!toolkit.alwaysOn && !activeToolkits.includes(toolkit.id)) {
      // setActiveToolkits inline (avoids the not-yet-declared dep on updateActiveToolkits)
      const merged = new Set<string>([...activeToolkits, toolkit.id, ...ALWAYS_ON_TOOLKIT_IDS]);
      const arr = [...merged];
      setActiveToolkits(arr);
      try { window.localStorage.setItem('mk_active_toolkits', JSON.stringify(arr)); } catch { /* private */ }
      if (currentConversationId) {
        agentChatHistoryService.updateConversationToolkits(currentConversationId, arr).catch(() => {});
      }
    }
  }, [selectedAgent, activeToolkits, currentConversationId]);

  // Fire a deterministic tool run for a quick-start that carries a `run`
  // descriptor. Used by the formless run quick-starts (e.g. "List my projects")
  // where there's nothing to collect — stash the payload + trigger the same
  // send pipeline in mode:'direct_tool'. Returns true if a run was fired.
  // (Form-bearing run quick-starts go through ToolkitFormModal → onRunTool.)
  const fireDirectRun = useCallback((qs: ToolkitQuickStart, tk: ToolkitDefinition): boolean => {
    if (!qs.run) return false;
    pendingDirectRunRef.current = {
      toolName: qs.run.tool,
      toolInput: buildToolInput(qs.run, {}),
      // Formless run → no collected values, so any `{{placeholder}}` in the prompt
      // is dropped rather than printed raw ("List my {{context}} contracts and
      // their status." → "List my contracts and their status.").
      say: renderPromptTemplate(qs.prompt, {}) || qs.label,
      done: qs.done ?? '',
      toolkitId: tk.id,
      quickStartLabel: qs.label,
    };
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
    return true;
  }, []);

  // The best room photo currently in play: a composer attachment first, else the
  // most recent generated/attached image in the conversation. Used to pre-fill the
  // capture form when an interior flow is launched from a composer chip.
  const latestAvailableImage = useCallback((): string | null => {
    if (attachedImages[0]) return attachedImages[0];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.geminiImageData?.image_url) return m.geminiImageData.image_url;
      if (m.virtualStagingData?.image_url) return m.virtualStagingData.image_url;
      if (m.images?.[0]) return m.images[0];
    }
    return null;
  }, [attachedImages, messages]);

  /** Run ONE approved action with confirm:true. No model turn and no chat messages; the card records the outcome. */
  const runApprovedAction = useCallback(async (item: ActionConfirmationItem, auto = false): Promise<{ ok: boolean; error?: string; result?: unknown }> => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return { ok: false, error: 'Not signed in.' };
      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;
      const res = await fetch(`${supabaseUrl}/functions/v1/agent-chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [],
          agentId: item.agentId ?? selectedAgent,
          model: selectedModel,
          conversation_id: conversationIdRef.current,
          workspace_id: getActiveWorkspaceId(session.user?.id) ?? workspaceId,
          selected_toolkits: Array.from(new Set([...(activeToolkits || []), ...(item.toolkitId ? [item.toolkitId] : [])])),
          mode: 'direct_tool',
          direct_tool: { name: item.tool, input: { ...item.input, confirm: true }, ...(auto ? { auto_approved: true } : {}) },
          recover_reply: false,
        }),
      });
      if (!res.ok || !res.body) return { ok: false, error: humanEdgeRefusal(await res.text()) ?? `Request failed (${res.status}).` };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let final: any = null;
      let streamError: string | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const chunk = JSON.parse(line);
            if (chunk.type === 'final_result') final = chunk;
            else if (chunk.type === 'error') streamError = chunk.message || chunk.error || 'The action failed.';
          } catch { /* partial line */ }
        }
      }
      const result = Array.isArray(final?.tool_results) ? final.tool_results[0]?.result : undefined;
      if (!final || final.error || streamError || result === undefined) {
        return { ok: false, error: streamError || final?.errorMessage || final?.text || 'The action did not report a result.' };
      }
      if (result && typeof result === 'object' && (result as { success?: boolean }).success === false) {
        return { ok: false, error: (result as { error?: string }).error || 'The action failed.', result };
      }
      // The approved run staged ANOTHER approval instead of acting: nothing happened, so it is not "Done".
      if (result && typeof result === 'object' && (result as { awaiting_confirmation?: boolean }).awaiting_confirmation === true) {
        return { ok: false, error: 'The action asked for approval again and did not run.', result };
      }
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'The action failed.' };
    }
  }, [selectedAgent, selectedModel, workspaceId, activeToolkits]);

  const persistConfirmCard = useCallback((messageId: string, data: ConfirmData) => {
    const m = messagesRef.current.find((x) => x.id === messageId);
    if (!m?.dbId) return;
    void agentChatHistoryService.updateMessageMetadata(m.dbId, {
      agentId: m.agentId, model: m.model, actionConfirmationData: data,
    });
  }, []);

  /**
   * Human-in-the-loop confirmation. Approve runs EVERY action on the card, in order, then hands
   * the results back to the model in ONE hidden turn, so a batch costs one model call, not one per action.
   */
  const handleActionApprove = useCallback(async (messageId: string, data: ConfirmData, auto = false) => {
    const items = confirmItems(data).map((i) => ({ ...i, outcome: undefined }));
    let current: ConfirmData = { ...data, items, status: 'running', autoApproved: auto };
    const write = (next: ConfirmData) => {
      current = next;
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, actionConfirmationData: next } : m)));
    };
    write(current);
    const results: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const r = await runApprovedAction(items[i], auto);
      const raw = typeof r.result === 'string' ? r.result : JSON.stringify(r.result ?? null);
      results.push(`${i + 1}. ${items[i].title} (${items[i].tool}): ${r.ok ? 'done' : `FAILED: ${r.error}`}. Result: ${raw.length > 1500 ? `${raw.slice(0, 1500)}… (cut)` : raw}`);
      const nextItems = current.items!.map((it, j) => (j === i ? { ...it, outcome: { ok: r.ok, ...(r.error ? { error: r.error } : {}) } } : it));
      write({ ...current, items: nextItems });
    }
    write({ ...current, status: 'approved' });
    persistConfirmCard(messageId, current);
    // A decided card closes so the composer has focus again; the chip keeps the outcome.
    setActiveCanvasId((open) => (open === messageId ? null : open));

    pendingResumeContextRef.current = `[I approved ${items.length === 1 ? 'the action' : `all ${items.length} actions`} you proposed and they ran:\n`
      + `${results.join('\n')}\n`
      + 'Do not propose or re-check these again. If anything is left of my original request, do it now. '
      + 'Otherwise confirm what was done in one or two sentences, naming any that failed.]';
    pendingHiddenSendRef.current = true;
    setInput(RESUME_BUBBLE);
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
  }, [runApprovedAction, persistConfirmCard]);

  /**
   * The user answered the agent's structured question. The answers go back as an ordinary user
   * message — the agent reads "Segment: contract/hospitality" the same way it would read the user
   * typing it, so no resume protocol is needed and a reloaded conversation still makes sense.
   */
  const handleClarifySubmit = useCallback((messageId: string, sentence: string, answers: Record<string, string>) => {
    setMessages(prev => prev.map(m =>
      m.id === messageId && m.inputRequestData
        ? { ...m, inputRequestData: { ...m.inputRequestData, status: 'answered' as const, answers } }
        : m));
    setInput(sentence);
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
  }, []);

  /**
   * "Decide for me". Hands the turn back with explicit permission to proceed on defaults, which is
   * what makes the card an offer rather than a gate.
   */
  const handleClarifyDismiss = useCallback((messageId: string, sentence: string) => {
    setMessages(prev => prev.map(m =>
      m.id === messageId && m.inputRequestData
        ? { ...m, inputRequestData: { ...m.inputRequestData, status: 'dismissed' as const } }
        : m));
    setInput(sentence);
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
  }, []);

  /**
   * A result card asking the agent for the next step — "Add contact" under a contacts list.
   *
   * Goes back through the AGENT rather than to a create page, so the flow that owns the rules
   * runs: CRM parties get their duplicate search, and the agent replies with a request_input
   * form on the canvas instead of an empty page.
   */
  const handleCardAsk = useCallback((prompt: string) => {
    setInput(prompt);
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
  }, []);

  const handleActionDecline = useCallback((messageId: string) => {
    const m = messagesRef.current.find((x) => x.id === messageId);
    if (!m?.actionConfirmationData) return;
    const next: ConfirmData = { ...m.actionConfirmationData, status: 'declined' };
    setMessages(prev => prev.map(x => (x.id === messageId ? { ...x, actionConfirmationData: next } : x)));
    persistConfirmCard(messageId, next);
    setActiveCanvasId((open) => (open === messageId ? null : open));
  }, [persistConfirmCard]);

  /**
   * Single dispatcher for a toolkit quick-start. This is THE launch path now
   * that the separate ✨ prompts surface is gone — the toolkit picker calls it.
   * Order of resolution:
   *   1. switch agent if the quick-start belongs to a different one
   *   2. `form`         → open ToolkitFormModal to collect fields, then auto-send
   *   3.
   */
  const handleQuickStart = useCallback((
    qs: ToolkitQuickStart, tk: ToolkitDefinition, agentId?: string, seed?: Record<string, string>,
  ) => {
    // `getToolkitOwnerAgents(tk)[0]` is ALWAYS the generalist (kai owns every toolkit),
    // so this used to move every quick-start click off the specialist the user had
    // selected — Vision → kai on "Design a room", losing the interior prompt, the Opus
    // pin and forceToolCall with it. resolveToolkitAgent keeps a valid current pick.
    const target = agentId || resolveToolkitAgent(tk, selectedAgent);
    if (target && target !== selectedAgent) setSelectedAgent(target);

    // Guarantee the toolkit is bound on the seeded send (switch agent + queue
    // the toolkit into the next request) — closes the "tools not loaded" race.
    ensureAgentAndToolkit(tk);

    if (deriveAutoFields(qs).length) {
      // Pre-fill the image field with a photo already in play (composer
      // attachment or the latest generated image) so launching from a chip
      // doesn't re-ask for the photo the user already provided.
      let prefill: Record<string, string> | undefined = seed;
      // The LAST image key is the photo being worked on; an earlier one is a reference
      // (a material swatch), which a photo already in play must never be mistaken for.
      const imageKeys = qs.generation?.imageKeys ?? [];
      const imgKey = imageKeys[imageKeys.length - 1];
      if (imgKey) {
        const img = latestAvailableImage();
        if (img) prefill = { ...prefill, [imgKey]: img };
      }
      setToolkitFormState({ quickStart: qs, toolkit: tk, prefill });
      return;
    }
    if (qs.run && fireDirectRun(qs, tk)) return;

    // Presentation-sheet quick-starts open the guided wizard (the moodboard is
    // picked inside it). '' = open at the type picker; a slug pre-selects the type.
    if (qs.opensSheetWizard !== undefined) {
      setSheetWizardType(qs.opensSheetWizard || undefined);
      setSheetWizardOpen(true);
      return;
    }

    if (qs.opensModal === 'new-design') {
      setShowNewDesignModal(true);
      return;
    }
    if (qs.opensModal === 'gemini-edit') {
      // Apply-material / redesign work on a ROOM photo. Open the guided edit
      // canvas in-place when an image is available (attached or just generated);
      // otherwise fall through to the prompt, which asks the user to attach one.
      const hasImage = attachedImages.length > 0
        || messages.some((m) => m.geminiImageData?.image_url || m.virtualStagingData?.image_url || m.images?.[0]);
      if (hasImage) {
        setGeminiEditRoomType(null);
        setGeminiEditStyle(null);
        setShowGeminiEditModal(true);
        return;
      }
      // else fall through to the seeded prompt
    }
    if (qs.opensModal === 'virtual-staging') {
      // Staging needs an image — resolve the latest one; fall back to the
      // prompt (which asks the user to attach a photo) when none is present.
      let imageUrl: string | null = attachedImages[0] || null;
      if (!imageUrl) {
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = messages[i];
          if (m.geminiImageData?.image_url) { imageUrl = m.geminiImageData.image_url; break; }
          if (m.virtualStagingData?.image_url) { imageUrl = m.virtualStagingData.image_url; break; }
          if (m.images?.[0]) { imageUrl = m.images[0]; break; }
        }
      }
      if (imageUrl) { setVirtualStagingImageUrl(imageUrl); return; }
      // else fall through to the prompt
    }

    // Fallback (also covers 'gemini-edit' + image-required prompts): seed +
    // auto-send. The interior agent applies pinned materials / edits the
    // attached photo via the verified generate-interior-gemini image-edit path.
    setInput(qs.prompt);
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
  }, [selectedAgent, fireDirectRun, attachedImages, messages, ensureAgentAndToolkit, latestAvailableImage]);

  // Launch an Interior Design quick-start by label from the composer chip row, so
  // those chips run the SAME guided capture-then-send flow as the toolkit picker
  // (photo-first → inputs → generate) instead of setting a mode + canned prompt.
  const launchInteriorQuickStart = useCallback((label: string) => {
    const tk = TOOLKITS.find((t) => t.id === 'generation');
    const qs = tk?.quick_starts?.find((q) => q.label === label);
    if (tk && qs) handleQuickStart(qs, tk);
  }, [handleQuickStart]);

  // Toolkit setter — writes to local state, persists to localStorage (browser
  // default for new chats), and saves to the current conversation's row when
  // one is loaded. Detects "just enabled" toolkits to surface the onboarding
  // card. Declared here so bootWorkflowLocally can reference it.
  const updateActiveToolkits = useCallback((next: string[]) => {
    const merged = new Set<string>([...next, ...ALWAYS_ON_TOOLKIT_IDS]);
    const arr = [...merged];
    setActiveToolkits((prev) => {
      const added = arr.find((id) => !prev.includes(id) && !ALWAYS_ON_TOOLKIT_IDS.includes(id));
      if (added) setJustEnabledToolkitId(added);
      return arr;
    });
    try { window.localStorage.setItem('mk_active_toolkits', JSON.stringify(arr)); } catch { /* private mode */ }
    if (currentConversationId) {
      agentChatHistoryService.updateConversationToolkits(currentConversationId, arr).catch((err) => {
        console.warn('[AgentHub] Failed to persist toolkits to conversation:', err);
      });
    }
  }, [currentConversationId]);

  const conversationIdRef = useRef(currentConversationId);
  conversationIdRef.current = currentConversationId;

  useEffect(() => {
    setActiveToolkits((prev) => {
      const filtered = prev.filter((id) => {
        const tk = TOOLKITS.find((t) => t.id === id);
        if (!tk) return false;
        if (tk.alwaysOn) return true;
        // JARVIS (orchestrator) auto-routes to whichever specialist owns a
        // tool, so it can carry EVERY toolkit — don't prune on agent switch.
        if (selectedAgent === 'orchestrator') return true;
        return getToolkitOwnerAgents(tk).includes(selectedAgent);
      });
      if (filtered.length === prev.length) return prev;
      try { window.localStorage.setItem('mk_active_toolkits', JSON.stringify(filtered)); } catch { /* private mode */ }
      const convId = conversationIdRef.current;
      if (convId) {
        agentChatHistoryService.updateConversationToolkits(convId, filtered).catch(() => {});
      }
      return filtered;
    });
  }, [selectedAgent]);

  /**
   * Boot a workflow LOCALLY without round-tripping through the agent. Used by
   * the toolkit quick-starts that carry a `workflow_id` — the user clicks
   * "Build my first catalog" and the wizard renders immediately with the
   * first step's form, no agent latency. Subsequent step advances DO call
   * the agent (the agent runs the step's tool + emits step_progress chunks),
   * but the user sees the wizard the moment they click.
   */
  const bootWorkflowLocally = useCallback((workflowId: string): string | null => {
    const def = getWorkflowDefinition(workflowId);
    if (!def) return null;

    // 1. Switch agent if needed
    const targetAgent = def.agent_id || 'kai';
    if (targetAgent !== selectedAgent) {
      setSelectedAgent(targetAgent);
    }

    // 2. Auto-enable the toolkit that owns this workflow's tools. We map
    // workflow → toolkit by definition_id (catalog-* → catalogs, seo-* →
    // seo-article, b2b-* → b2b, etc.) so the user doesn't get a "tools not
    // available" reply when the agent runs the first step.
    const requiredToolkit = toolkitForWorkflow(workflowId);
    if (requiredToolkit && !activeToolkits.includes(requiredToolkit)) {
      updateActiveToolkits([...activeToolkits, requiredToolkit]);
    }

    const runId = crypto.randomUUID();
    const stepOrder = def.steps.map((s) => s.id);
    const stepsRt: Record<string, any> = {};
    for (const id of stepOrder) stepsRt[id] = { step_id: id, status: 'pending' };
    // Preempt the first step into awaiting_input so the wizard renders its
    // form immediately. The agent will catch up when the user clicks Next.
    const firstStep = def.steps[0];
    if (firstStep && firstStep.input_schema && firstStep.input_schema.length > 0) {
      stepsRt[firstStep.id] = {
        step_id: firstStep.id,
        status: 'awaiting_input',
      };
    }
    setWorkflows((prev) => ({
      ...prev,
      [runId]: {
        definition_id: workflowId,
        run_id: runId,
        title: def.name,
        subtitle: undefined,
        steps: stepsRt,
        step_order: stepOrder,
        status: 'planning',
        metadata: { booted_locally: true },
        collapsed: false,
        awaiting_input_step_id: firstStep?.input_schema?.length ? firstStep.id : null,
        awaiting_input_schema: firstStep?.input_schema,
        awaiting_input_prompt: firstStep ? `Step 1 of ${def.steps.length} — ${firstStep.title}` : undefined,
      },
    }));
    return runId;
  }, [selectedAgent, activeToolkits, updateActiveToolkits]);

  /**
   * Advance a wizard step. Composes a structured continuation message the
   * agent picks up (parsed deterministically by the prompt addendum) OR
   * a free-form custom prompt when the user opted into the override. Sets
   * the step to `running` locally; the real progress comes from the agent
   * via `workflow_step_progress` chunks.
   */
  const handleWizardAdvance = useCallback((args: {
    runId: string;
    stepId: string;
    formValues?: Record<string, any>;
    customPrompt?: string;
  }) => {
    setWorkflows((prev) => {
      const wf = prev[args.runId];
      if (!wf) return prev;
      return {
        ...prev,
        [args.runId]: {
          ...wf,
          awaiting_input_step_id: null,
          awaiting_input_schema: undefined,
          awaiting_input_prompt: undefined,
          status: 'running',
          steps: {
            ...wf.steps,
            [args.stepId]: {
              ...(wf.steps[args.stepId] || { step_id: args.stepId, status: 'pending' }),
              input: args.formValues,
              status: 'running',
            },
          },
        },
      };
    });

    // Compose the message the agent will see. Two shapes:
    //   • Structured continuation — parsed via the prompt addendum to resume
    //     the step with form values, no LLM ambiguity.
    //   • Free-form prose — when the user used the "in your own words" override,
    //     the agent reads it normally and runs the step using its own judgment.
    const wf = workflows[args.runId];
    // The send this triggers is a step of THIS workflow, not a run of its own. Without the
    // binding the canvas would draw two cards for one turn: the pipeline and the tools that
    // execute it.
    pendingWorkflowRunIdRef.current = args.runId;
    const prefix = `[workflow:${wf?.definition_id || 'unknown'}/${args.stepId}:${args.runId}] `;
    const message = args.customPrompt
      ? `${prefix}continue with: ${args.customPrompt}`
      : `${prefix}continue with input: ${JSON.stringify(args.formValues || {})}`;
    setInput(message);
    // `handleSendMessageRef.current`, not the closure copy: this was the one call site still
    // holding a `handleSendMessage` from whichever render last changed `workflows`, so it read
    // a stale `input` and could send the previous step's continuation.
    setTimeout(() => { void handleSendMessageRef.current?.(); }, 0);
  }, [workflows]);

  const handleWizardSkip = useCallback((runId: string, stepId: string) => {
    setWorkflows((prev) => {
      const wf = prev[runId];
      if (!wf) return prev;
      // Mark current step skipped, advance awaiting_input to the next step
      // that needs input (if any), so the wizard renders the next form.
      const nextSteps = { ...wf.steps };
      nextSteps[stepId] = {
        ...(nextSteps[stepId] || { step_id: stepId, status: 'pending' }),
        status: 'skipped',
      };
      const def = getWorkflowDefinition(wf.definition_id);
      const currentIdx = wf.step_order.indexOf(stepId);
      let nextAwaiting: string | null = null;
      let nextSchema: any | undefined = undefined;
      if (def && currentIdx >= 0 && currentIdx + 1 < wf.step_order.length) {
        for (let i = currentIdx + 1; i < wf.step_order.length; i++) {
          const candidateId = wf.step_order[i];
          const candidateDef = def.steps.find((s) => s.id === candidateId);
          if (candidateDef?.input_schema?.length) {
            nextAwaiting = candidateId;
            nextSchema = candidateDef.input_schema;
            nextSteps[candidateId] = {
              ...(nextSteps[candidateId] || { step_id: candidateId, status: 'pending' }),
              status: 'awaiting_input',
            };
            break;
          }
        }
      }
      return {
        ...prev,
        [runId]: {
          ...wf,
          steps: nextSteps,
          awaiting_input_step_id: nextAwaiting,
          awaiting_input_schema: nextSchema,
          awaiting_input_prompt: nextAwaiting ? 'Continuing after skip' : undefined,
        },
      };
    });
  }, []);

  /**
   * Re-run / edit-input / skip on a planned step. Lived inline in the chat tracker; the canvas
   * run card offers the same three, so it is one handler rather than a second copy that can
   * come to disagree about what "re-run" does.
   */
  const handleWorkflowStepAction = useCallback((
    runId: string,
    stepId: string,
    action: 'edit_input' | 'rerun' | 'skip',
  ) => {
    if (action === 'skip') {
      setWorkflows((prev) => {
        const wf = prev[runId];
        if (!wf) return prev;
        return {
          ...prev,
          [runId]: {
            ...wf,
            steps: {
              ...wf.steps,
              [stepId]: { ...(wf.steps[stepId] || { step_id: stepId, status: 'pending' }), status: 'skipped' },
            },
            awaiting_input_step_id: wf.awaiting_input_step_id === stepId ? null : wf.awaiting_input_step_id,
          },
        };
      });
      return;
    }
    setWorkflows((prev) => {
      const wf = prev[runId];
      if (!wf) return prev;
      const stepDef = getWorkflowDefinition(wf.definition_id)?.steps.find((st) => st.id === stepId);
      if (!stepDef?.input_schema) return prev;
      return {
        ...prev,
        [runId]: {
          ...wf,
          awaiting_input_step_id: stepId,
          awaiting_input_schema: stepDef.input_schema,
          awaiting_input_prompt: `Edit input for "${stepDef.title}".`,
        },
      };
    });
  }, []);

  const handleWizardDismiss = useCallback((runId: string) => {
    setWorkflows((prev) => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });
  }, []);
  // Command palette — opens when the user types `/` at the start of an empty input
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  // Enabled modules from public.modules — drives module-gated toolkit visibility
  // (Catalogs needs `presentation-catalogs`, Mentions needs `mention-monitoring`, etc.)
  const { enabledSlugs: enabledModuleSlugs } = useEnabledModules();
  const enabledModulesArray = useMemo(() => Array.from(enabledModuleSlugs), [enabledModuleSlugs]);

  const [virtualStagingImageUrl, setVirtualStagingImageUrl] = useState<string | null>(null);
  const [, setThinkingStartTime] = useState<number | null>(null);
  // Elapsed time tracked by ThinkingTimer component; ref avoids re-renders in parent
  const elapsedTimeRef = useRef(0);
  const [messageRatings, setMessageRatings] = useState<Record<string, 'up' | 'down' | null>>({});
  // The optional "what was wrong?" after a thumbs-down; the answer is what the agent learns from.
  const [ratingAsk, setRatingAsk] = useState<{ messageId: string; rowId: string; metadata: Record<string, unknown> } | null>(null);
  const [ratingReason, setRatingReason] = useState('');

  // Real reasoning steps from agent (Jarvis-style)
  const [reasoningSteps, setReasoningSteps] = useState<{
    type: 'thinking' | 'tool_call' | 'tool_result' | 'iteration';
    message: string;
    timestamp: number;
    tool?: string;
  }[]>([]);
  // Text the model is writing RIGHT NOW, appended delta by delta. The edge function streams
  // the completion instead of resolving it in one lump, so this is what turns a 10-80s blank
  // wait into words appearing about a second in.
  const [streamingText, setStreamingText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingCatalogPdf, setUploadingCatalogPdf] = useState(false);

  // Track previous agent to detect actual agent switches
  const previousAgentRef = useRef<string | null>(null);
  /**
   * The agent selected BECAUSE a conversation of its own was opened.
   *
   * The list effect below reads any agent change as "the user switched agents" and
   * clears the thread — which, for an adoption, would throw away the very thread the
   * click was for. Cleared as soon as it is read, so it can never excuse a real switch.
   */
  const adoptedConversationAgentRef = useRef<string | null>(null);
  /** The `?conversation=` id already honoured — see the deep-link effect below. */
  const loadedConversationParamRef = useRef<string | null>(null);
  // Ref to latest handleSendMessage for use in effects (avoids stale closures)
  const handleSendMessageRef = useRef<() => Promise<void>>(() => Promise.resolve());
  // A material attached as the REFERENCE slot; alone it would be sent as the room and edited.
  const referenceOnlyRef = useRef<string | null>(null);
  // WHICH prompt was auto-sent, not merely whether one was. A boolean latch never reset meant the
  // SECOND notification carrying `?q=…` changed the URL and did nothing at all — the page is not
  // remounted on a query-param change, so there was no other signal that the click had landed.
  const initialPromptSent = useRef<string | null>(null);

  // Pending material replacement — set by "Replace in Image" on ProductStrip cards
  const [pendingReplacement, setPendingReplacement] = useState<{ id: string; name: string; imageUrl?: string } | null>(null);

  // Pinned materials tray — catalog products pinned for Gemini multi-reference generation
  const [pinnedMaterials, setPinnedMaterials] = useState<{ id: string; name: string; imageUrl?: string }[]>(
    initialPinnedMaterial ? [initialPinnedMaterial] : [],
  );

  const handlePinMaterial = useCallback((material: { id: string; name: string; imageUrl?: string }) => {
    setPinnedMaterials(prev => {
      if (prev.some(m => m.id === material.id)) return prev; // avoid duplicates
      if (prev.length >= 14) return prev; // Gemini supports max 14 reference images
      return [...prev, material];
    });
    toast({ title: 'Pinned to design tray', description: material.name });
  }, [toast]);

  const handleUnpinMaterial = useCallback((materialId: string) => {
    setPinnedMaterials(prev => prev.filter(m => m.id !== materialId));
  }, []);

  // Material Modal State
  // Image Lightbox State (full-size view of a generated image)
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name?: string } | null>(null);
  useEscapeKey(lightboxImage !== null, () => setLightboxImage(null));

  // Voice input hook
  const {
    isRecording,
    interimTranscript,
    isSupported: isVoiceSupported,
    toggleRecording,
  } = useVoiceInput({
    onTranscript: (text) => {
      setInput((prev) => prev + ' ' + text);
    },
    onError: (error) => {
      toast({
        title: 'Voice Input Error',
        description: error,
        variant: 'destructive',
      });
    },
  });

  useEffect(() => {
    const fetchUserId = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        setUserId(user.id);
        const { data: profileRow } = await supabase
          .from('user_profiles')
          .select('full_name')
          .eq('user_id', user.id)
          .maybeSingle();
        const full = (profileRow?.full_name ?? user.user_metadata?.full_name ?? '').trim();
        setFirstName(full.split(/\s+/)[0] ?? '');
      }
    };
    fetchUserId();
  }, []);

  // Load conversations when user ID or agent changes
  useEffect(() => {
    if (!userId) return;

    // Check if this is an actual agent switch (not initial load)
    const isAgentSwitch = previousAgentRef.current !== null && previousAgentRef.current !== selectedAgent;
    previousAgentRef.current = selectedAgent;
    // …and not the agent being adopted from a conversation we are opening: the thread
    // is the REASON for that change, so clearing it would discard what was clicked.
    const adoptedForConversation = adoptedConversationAgentRef.current === selectedAgent;
    adoptedConversationAgentRef.current = null;

    // Track if this effect is still active (for cleanup)
    let isActive = true;

    const loadConversations = async () => {
      const convos = await agentChatHistoryService.getUserConversations(userId, selectedAgent);

      // Clean up empty conversations (0 messages) - but only if they're old (>30 seconds)
      // This prevents deleting a just-created conversation before messages are saved
      const now = Date.now();
      const emptyConvos = convos.filter(c => {
        if (c.messageCount > 0) return false;
        const createdAt = new Date(c.createdAt || c.lastMessageAt).getTime();
        const ageMs = now - createdAt;
        return ageMs > 30000; // Only delete if older than 30 seconds
      });
      for (const emptyConvo of emptyConvos) {
        await agentChatHistoryService.deleteConversation(emptyConvo.id);
      }

      // Only update state if effect is still active
      if (!isActive) return;

      // Filter out empty conversations and deduplicate by ID
      const nonEmptyConvos = convos.filter(c => c.messageCount > 0);
      const uniqueConvos = nonEmptyConvos.reduce((acc, conv) => {
        if (!acc.some(c => c.id === conv.id)) {
          acc.push(conv);
        }
        return acc;
      }, [] as typeof nonEmptyConvos);

      setConversations(uniqueConvos);

      // ONLY reset conversation when actually switching agents, not on initial load
      // This prevents race condition where user starts chatting before effect completes
      if (isAgentSwitch && !adoptedForConversation) {
        setCurrentConversationId(null);
        setMessages([]);
        // The id may already be null, in which case the conversation-reset effect never fires.
        clearLiveWork({ keepFreshWizards: true });
      }
    };

    loadConversations();

    // Cleanup function to prevent state updates after unmount
    return () => {
      isActive = false;
    };
  }, [userId, selectedAgent]);

  // Update model when agent changes to use agent's default model
  useEffect(() => {
    const agent = AGENTS.find(a => a.id === selectedAgent);
    if (agent?.defaultModel) {
      setSelectedModel(agent.defaultModel);
    }
  }, [selectedAgent]);

  // Auto-scroll to bottom when new messages or reasoning steps arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, reasoningSteps]);

  // Track thinking start/end (timer rendering is in ThinkingTimer component)
  useEffect(() => {
    if (isLoading) {
      setThinkingStartTime(Date.now());
      elapsedTimeRef.current = 0;
    } else {
      setThinkingStartTime(null);
    }
  }, [isLoading]);

  // Subscribe to background task results — when a task dispatched from this chat
  // completes, the runner inserts an assistant message into agent_chat_messages
  // and we push it into local state so it appears in the conversation.
  useEffect(() => {
    if (!currentConversationId) return;

    const channel = supabase
      .channel(`background-results:${currentConversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'agent_chat_messages',
          filter: `conversation_id=eq.${currentConversationId}`,
        },
        (payload) => {
          const msg = payload.new as any;
          // Only inject assistant messages flagged as background task results
          if (msg.role !== 'assistant' || !msg.metadata?.background_task) return;
          setMessages(prev => {
            // Avoid duplicates if the message was already added locally
            if (prev.some(m => m.id === msg.id)) return prev;
            return [...prev, {
              id:        msg.id,
              role:      'assistant' as const,
              content:   msg.content,
              timestamp: new Date(msg.created_at),
              agentId:   'kai',
              // Structured completion (emitBackgroundResult resultData) → renders as an
              // AgentResultCard with the rail-3 "Open in {Hub}" handoff instead of plain text.
              agentResultData: msg.metadata?.agentResultData || undefined,
            }];
          });
        },
      )
      .subscribe();

    return () => { channel.unsubscribe(); supabase.removeChannel(channel); };
  }, [currentConversationId]);

  /**
   * Transform raw reasoning data into Jarvis-style witty messages
   * Personality: Dry wit, subtle humor, calm, measured, professional
   */
  /** The working-panel line for one agent event. */
  const toJarvisStyle = (
    type: 'thinking' | 'tool_call' | 'tool_result' | 'iteration',
    data: {
      tool?: string;
      content?: string;
      result?: any;
      iteration?: number;
      resultCount?: number | null;
      zeroResult?: boolean;
      failed?: boolean;
      durationMs?: number;
    },
  ): string => {
    // Verbs for the tools worth naming properly. Everything else is humanised from its own
    // name below, so a new tool reads sensibly the day it ships instead of falling into a
    // generic bucket nobody remembers to update.
    const toolVerbs: Record<string, string> = {
      material_search: 'Searching Materials',
      visual_search: 'Searching by Image',
      knowledge_base_search: 'Searching the knowledge base',
      read_document_section: 'Reading the document',
      find_records: 'Searching your records',
      load_toolkit: 'Loading More Tools',
      b2b_company_search: 'Researching companies',
      b2b_manufacturer_search: 'Researching manufacturers',
      company_enrichment: 'Enriching the company',
      company_website_scrape: 'Reading their website',
      contact_discovery: 'Finding Contacts',
      generate_3d: 'Rendering in 3D',
      generate_gemini: 'Generating the image',
      price_lookup: 'Checking Prices',
      submit_price_proposal: 'Preparing the price proposal',
      set_product_price: 'Saving the Price',
      factory_pricing: 'Factory Pricing',
      customer_discounts: 'Customer Discounts',
      create_quote: 'Drafting the quote',
      list_my_quotes: 'Fetching Quotes',
      manage_finance: 'Working Through the Finances',
      request_input: 'Putting a form on screen',
    };

    /** `manage_stock` → "Manage stock". Covers every tool without a hand-written entry. */
    const humanise = (name: string) => {
      const words = name.replace(/[_-]+/g, ' ').trim();
      return words.charAt(0).toUpperCase() + words.slice(1);
    };

    const secs = (ms?: number) =>
      typeof ms === 'number' && ms >= 1000 ? ` · ${(ms / 1000).toFixed(1)}s` : '';

    switch (type) {
      case 'tool_call': {
        const label = data.tool ? (toolVerbs[data.tool] ?? humanise(data.tool)) : 'Working';
        return `${label}…`;
      }

      case 'tool_result': {
        const label = data.tool ? (toolVerbs[data.tool] ?? humanise(data.tool)) : 'Done';
        const t = secs(data.durationMs);
        if (data.failed) return `${label} — no result, adapting${t}`;
        if (data.zeroResult) return `${label} — nothing matched${t}`;
        if (typeof data.resultCount === 'number') {
          return `${label} — ${data.resultCount} ${data.resultCount === 1 ? 'result' : 'results'}${t}`;
        }
        return `${label} — done${t}`;
      }

      case 'iteration':
        return data.iteration ? `Step ${data.iteration}` : 'Working';

      case 'thinking':
      default:
        // Guard: content must be a string (edge function could send a raw Claude content block)
        if (typeof data.content === 'string' && data.content.trim()) return data.content.trim();
        return 'Thinking…';
    }
  };

  // Handle message rating
  const handleMessageRating = async (messageId: string, rating: 'up' | 'down') => {
    const currentRating = messageRatings[messageId];
    const newRating = currentRating === rating ? null : rating;

    setMessageRatings((prev) => ({
      ...prev,
      [messageId]: newRating,
    }));

    // Find the message to get conversation context
    const message = messages.find((m) => m.id === messageId);
    if (!message || !currentConversationId) return;

    try {
      // By linked row id; timestamp proximity only when the save has not linked one yet.
      const base = supabase
        .from('agent_chat_messages')
        .select('id, metadata, created_at')
        .eq('conversation_id', currentConversationId)
        .eq('role', 'assistant');
      const { data: dbMessages } = message.dbId
        ? await base.eq('id', message.dbId)
        : await base.order('created_at', { ascending: false }).limit(50);

      const targetMs = message.timestamp.getTime();
      const match = dbMessages?.reduce((best: any, row: any) => {
          const diff = Math.abs(new Date(row.created_at).getTime() - targetMs);
          const bestDiff = best ? Math.abs(new Date(best.created_at).getTime() - targetMs) : Infinity;
          return diff < bestDiff ? row : best;
        }, null);

      if (!match) {
        console.error('Rating: could not find matching DB message');
        return;
      }

      // Checked before thanking the user (#389). supabase-js resolves on an RLS denial,
      // so a refused write showed "Thanks for the feedback" for a rating that was never
      // stored — and rating data is only worth collecting if it is actually collected.
      const ratedMetadata: Record<string, unknown> = { ...(match.metadata || {}), rating: newRating, ratedAt: new Date().toISOString() };
      delete ratedMetadata.ratingReason;
      const { error } = await supabase
        .from('agent_chat_messages')
        .update({ metadata: ratedMetadata })
        .eq('id', match.id);

      if (error) {
        toast({
          title: 'Could not save rating',
          description: 'Please try again.',
          variant: 'destructive',
        });
        return;
      }

      setRatingReason('');
      setRatingAsk(newRating === 'down' ? { messageId, rowId: match.id, metadata: ratedMetadata } : null);
      if (newRating !== 'down') {
        toast({
          title: newRating ? '👍 Thanks!' : 'Rating removed',
          description: newRating ? 'Your feedback helps improve our AI responses.' : '',
        });
      }
    } catch (error) {
      console.error('Error saving rating:', error);
    }
  };

  const saveRatingReason = async () => {
    const ask = ratingAsk;
    const reason = ratingReason.trim().slice(0, 300);
    if (!ask || !reason) { setRatingAsk(null); return; }
    const { error } = await supabase
      .from('agent_chat_messages')
      .update({ metadata: { ...ask.metadata, ratingReason: reason } })
      .eq('id', ask.rowId);
    if (error) {
      toast({ title: 'Could not save your note', description: 'Please try again.', variant: 'destructive' });
      return;
    }
    setRatingAsk(null);
    setRatingReason('');
    toast({ title: 'Thanks for the feedback', description: 'Your agent reviews this to do better next time.' });
  };

  // Filter agents based on user role
  const roleHierarchy = { viewer: 0, member: 1, admin: 2, owner: 3 };
  const availableAgents = AGENTS.filter(
    (agent) => agent.available && roleHierarchy[userRole] >= roleHierarchy[agent.requiredRole],
  );
  // Registered-but-not-runnable agents (sandbox tier unbuilt) — rendered
  // disabled in the picker so the full roster is visible.
  const comingSoonAgents = AGENTS.filter(
    (agent) => agent.comingSoon && roleHierarchy[userRole] >= roleHierarchy[agent.requiredRole],
  );

  const makeBeforeAfter = useCallback(async (beforeUrl: string, afterUrl: string) => {
    if (!workspaceId) return;
    toast({ title: 'Making the before and after…', description: 'Drawn from the two pictures in about 10 seconds. Free; keep this tab in front.' });
    try {
      const saved = await sceneStudioService.saveBeforeAfterVideo(workspaceId, afterUrl, await recordBeforeAfter(beforeUrl, afterUrl));
      const videoData = { video_url: saved.video_url, job_id: saved.id, status: 'completed' as const, video_type: 'before_after' };
      const msg: Message = { id: `msg-before-after-${Date.now()}`, role: 'assistant', content: 'Before and after, drawn from the two real pictures.', timestamp: new Date(), agentId: 'interior-designer', videoData };
      setMessages((prev) => [...prev, msg]);
      const convId = conversationIdRef.current;
      if (convId) void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', videoData } });
    } catch (e) {
      toast({ title: 'The before and after could not be made', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    }
  }, [workspaceId, saveAndLinkMessage, toast]);

  // Generate video from a Gemini-generated image
  const handleGenerateVideo = useCallback(async (
    imageUrl: string,
    sourceMessage: Message,
    videoType: string = 'walkthrough',
    videoModel: string = 'auto',
  ) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

      const resolvedVideoType = videoType || 'walkthrough';

      // A picture rendered from a 3D room gets the real camera path through that room, not an invented one.
      if (resolvedVideoType !== 'product_spotlight' && resolvedVideoType !== 'social_reel') {
        const scene = await sceneStudioService.sceneOfRender(imageUrl).catch(() => null);
        if (scene && resolvedVideoType !== 'before_after') {
          const sceneData = { scene_id: scene.id, name: scene.name, source_kind: scene.source_kind, intent: { mode: 'record_walkthrough' as const, object_id: null, room_id: null, nonce: Date.now() } };
          const msg: Message = { id: `msg-scene-${Date.now()}`, role: 'assistant', content: `${scene.name} is recording its walkthrough from the 3D room, free; keep this tab in front.`, timestamp: new Date(), agentId: 'interior-designer', sceneData };
          setMessages((prev) => [...prev, msg]);
          setActiveCanvasId(msg.id);
          setGeminiModalImage(null);
          return;
        }
        if (resolvedVideoType === 'before_after') {
          const at = messages.findIndex((m) => m.id === sourceMessage.id);
          const earlier = messages.slice(0, at < 0 ? undefined : at + 1).reverse().find((m) => m.role === 'user' && (m.images?.length ?? 0) > 0);
          const before = scene?.capture_url ?? earlier?.images?.[0] ?? null;
          if (!before) throw new Error('Attach the before photo to the conversation first; the clip needs both pictures.');
          setGeminiModalImage(null);
          await makeBeforeAfter(before, imageUrl);
          return;
        }
      }
      const resolvedModel = videoModel === 'auto' ? undefined : videoModel;

      // Read from the registry projection rather than a hand-kept map. The map this
      // replaced listed three models and the picker offers eleven, so choosing Wan,
      // Seedance, MiniMax or Ray produced a toast reading "Using undefined." — a lookup
      // miss renders as the word, not as a blank. `display_name` is the same string the
      // admin sees, and it cannot drift: the projection is regenerated from the table.
      const modelLabel = resolvedModel
        ? (GENERATION_MODELS.find((m) => m.id === resolvedModel)?.display_name ?? resolvedModel)
        : 'auto-selected model';
      toast({
        title: `Generating ${resolvedVideoType.replace('_', ' ')} video…`,
        description: `Using ${modelLabel}. This can take from under a minute to several minutes, depending on the model.`,
      });

      const res = await fetch(`${supabaseUrl}/functions/v1/generate-interior-video-v2`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source_image_url: imageUrl,
          workspace_id: workspaceId,
          conversation_id: conversationIdRef.current ?? undefined,
          video_type: resolvedVideoType,
          model: resolvedModel,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Video generation failed');
      // Still rendering on the provider: no URL yet, so this is a job to check on, not a video.
      const stillRunning = Boolean(result.async_job) || !result.video_url;

      const videoMessage: Message = {
        id: `video-${Date.now()}`,
        role: 'assistant',
        content: stillRunning
          ? `Your ${resolvedVideoType.replace('_', ' ')} video is being generated with ${modelLabel}. I'll notify you when it's ready. Job ID: ${result.job_id}`
          : `Your ${resolvedVideoType.replace('_', ' ')} video is ready! ${result.credits_used} credits used (${modelLabel}).`,
        timestamp: new Date(),
        agentId: 'interior-designer',
        videoData: {
          video_url: result.video_url ?? undefined,
          job_id: result.job_id,
          status: stillRunning ? 'processing' as const : 'completed' as const,
        },
      };

      setMessages(prev => [...prev, videoMessage]);

      if (currentConversationId) {
        await saveAndLinkMessage(videoMessage.id, {
          conversationId: currentConversationId,
          role: 'assistant',
          content: videoMessage.content,
          metadata: { videoData: videoMessage.videoData },
        });
      }

      toast(stillRunning
        ? { title: 'Video is rendering', description: 'It will appear here when the provider finishes.' }
        : { title: 'Video ready!', description: `${result.credits_used} credits used.` });
    } catch (error: any) {
      console.error('Video generation error:', error);
      toast({ title: 'Video generation failed', description: error.message, variant: 'destructive' });
    }
  }, [workspaceId, currentConversationId, toast]);

  const [videoModel] = useState<string>('auto');

  // Generate a Materials Selection Board from a Gemini-generated image
  const handleGenerateMaterialsBoard = useCallback(async (
    imageUrl: string,
    boardMode: 'presentation-board' | 'selection-board' | 'photorealistic-render',
    _sourceMessage: Message,
  ) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

      const boardLabels = {
        'presentation-board': 'Presentation Board',
        'selection-board': 'Selection Board',
        'photorealistic-render': 'Photorealistic Render',
      };

      toast({
        title: `Generating ${boardLabels[boardMode]}…`,
        description: 'This may take 20–40 seconds.',
      });

      const res = await fetch(`${supabaseUrl}/functions/v1/generate-interior-gemini`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'materials-selection-board',
          board_mode: boardMode,
          reference_image_url: imageUrl,
          model_tier: 'fast',
          aspect_ratio: boardMode === 'photorealistic-render' ? '16:9' : '1:1',
          workspace_id: workspaceId,
          conversation_id: conversationIdRef.current ?? undefined,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Board generation failed');

      const boardMessage: Message = {
        id: `board-${Date.now()}`,
        role: 'assistant',
        content: `Your ${boardLabels[boardMode]} is ready! ${result.credits_used} credits used.`,
        timestamp: new Date(),
        agentId: 'interior-designer',
        materialsBoardData: {
          image_url: result.image_url,
          job_id: result.job_id,
          board_mode: boardMode,
          credits_used: result.credits_used,
        },
      };

      setMessages(prev => [...prev, boardMessage]);

      if (currentConversationId) {
        await saveAndLinkMessage(boardMessage.id, {
          conversationId: currentConversationId,
          role: 'assistant',
          content: boardMessage.content,
          metadata: { materialsBoardData: boardMessage.materialsBoardData },
        });
      }

      toast({ title: `${boardLabels[boardMode]} ready!`, description: `${result.credits_used} credits used.` });
    } catch (error: any) {
      console.error('Materials board generation error:', error);
      toast({ title: 'Board generation failed', description: error.message, variant: 'destructive' });
    }
  }, [workspaceId, currentConversationId, toast]);

  // Generate virtual staging directly (bypasses AI chat — calls edge function with structured params)
  const handleGenerateVirtualStaging = useCallback(async (
    imageUrl: string,
    params: VirtualStagingParams,
  ) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

      toast({
        title: 'Generating virtual staging…',
        description: `${params.room} — ${params.style} style. This may take 30–60 seconds.`,
      });

      const res = await fetch(`${supabaseUrl}/functions/v1/generate-virtual-staging`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source_image_url: imageUrl,
          room: params.room,
          furniture_style: params.style,
          furniture_items: params.furnitureItems,
          workspace_id: workspaceId,
          conversation_id: conversationIdRef.current ?? undefined,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Virtual staging failed');

      const stagingMessage: Message = {
        id: `staging-${Date.now()}`,
        role: 'assistant',
        content: `Virtual Staging complete — ${result.room} in ${result.furniture_style} style. ${result.credits_used} credits used.`,
        timestamp: new Date(),
        agentId: 'interior-designer',
        virtualStagingData: {
          image_url: result.image_url,
          source_image_url: imageUrl,
          job_id: result.job_id,
          room: result.room,
          furniture_style: result.furniture_style,
          credits_used: result.credits_used,
        },
      };

      setMessages(prev => [...prev, stagingMessage]);

      if (currentConversationId) {
        await saveAndLinkMessage(stagingMessage.id, {
          conversationId: currentConversationId,
          role: 'assistant',
          content: stagingMessage.content,
          metadata: { virtualStagingData: stagingMessage.virtualStagingData },
        });
      }

      toast({ title: 'Virtual Staging ready!', description: `${result.credits_used} credits used.` });
    } catch (error: any) {
      console.error('Virtual staging error:', error);
      toast({ title: 'Virtual staging failed', description: error.message, variant: 'destructive' });
    }
  }, [workspaceId, currentConversationId, toast]);

  const scenePinned = useMemo<SceneProduct[]>(
    () => pinnedMaterials.map((m) => ({ id: m.id, name: m.name, imageUrl: m.imageUrl ?? null, attributes: null, metadata: null })),
    [pinnedMaterials],
  );

  const openSceneInCanvas = useCallback((sceneData: NonNullable<Message['sceneData']>) => {
    const existing = messages.find((m) => m.sceneData?.scene_id === sceneData.scene_id);
    if (existing) { setActiveCanvasId(existing.id); return; }
    const msg: Message = {
      id: `msg-scene-${Date.now()}`,
      role: 'assistant',
      content: 'Your 3D room is open on the canvas. Arrange it, then pick a style to render it.',
      timestamp: new Date(),
      agentId: 'interior-designer',
      sceneData,
    };
    setMessages((prev) => [...prev, msg]);
    setActiveCanvasId(msg.id);
    const convId = conversationIdRef.current;
    if (convId) {
      void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', sceneData } });
    }
  }, [messages, saveAndLinkMessage]);

  const { isModuleAvailable } = useEntitlements();
  const can3D = isModuleAvailable('scene-studio');
  const [openingIn3D, setOpeningIn3D] = useState(false);
  const handleOpenIn3D = useCallback(async (imageUrl: string, kind: 'plan_image' | 'photo' | 'render' = 'render') => {
    if (!workspaceId || openingIn3D) return;
    setOpeningIn3D(true);
    try {
      const name = kind === 'plan_image' ? 'Floor plan in 3D' : kind === 'photo' ? 'Room photo in 3D' : 'Render in 3D';
      const scene = await sceneStudioService.openFromImage(workspaceId, imageUrl, kind, name);
      setGeminiModalImage(null);
      openSceneInCanvas({ scene_id: scene.id, name: scene.name, source_kind: scene.source_kind });
      toast({ title: 'Reading the image into 3D', description: 'Rooms, walls and furniture appear on the canvas in about a minute.' });
    } catch (e) {
      toast({ title: 'The image could not be opened in 3D', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setOpeningIn3D(false);
    }
  }, [workspaceId, openingIn3D, openSceneInCanvas, toast]);

  const handleSceneRendered = useCallback((ev: SceneRenderedEvent, sceneName: string) => {
    const geminiImageData = { image_url: ev.image_url, mode: ev.kind === 'full' || ev.kind === 'elevation' ? 'scene-render' : 'image-edit', model: 'scene-studio', job_id: '', credits_used: ev.credits_used };
    const msg: Message = {
      id: `msg-scene-render-${Date.now()}`,
      role: 'assistant',
      content: ev.kind === 'full' ? `${sceneName}, rendered in ${ev.label}.` : `${sceneName}: ${ev.label} in the render.`,
      timestamp: new Date(),
      agentId: 'interior-designer',
      geminiImageData,
    };
    setMessages((prev) => [...prev, msg]);
    const convId = conversationIdRef.current;
    if (convId) {
      void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', geminiImageData } });
    }
  }, [saveAndLinkMessage]);

  const handleDrawingSetSaved = useCallback(async (saved: DrawingSetSaved) => {
    const signed = (await supabase.storage.from('pdf-documents').createSignedUrl(saved.pdf_path, 60 * 60 * 24 * 7)).data?.signedUrl;
    const sheetPdfData = { sheet_id: saved.sheet_id ?? '', sheet_type: 'drawing_set' as const, title: saved.title, pdf_url: signed ?? '', page_count: saved.page_count, credits_used: 0 };
    const msg: Message = {
      id: `msg-drawings-${Date.now()}`,
      role: 'assistant',
      content: saved.set === 'assembly'
        ? `${saved.title}: ${saved.page_count} ${saved.page_count === 1 ? 'sheet' : 'sheets'} for the workshop, one per distinct cabinet, each with its exploded view, panel list, edge banding and checks.`
        : saved.set === 'elevations'
          ? `${saved.title}: ${saved.page_count} ${saved.page_count === 1 ? 'sheet' : 'sheets'}, one per kitchen wall, the photo-real render above the dimensioned elevation${saved.project_id ? ', saved to the project for the client view and the deck' : ''}.${
            saved.failed?.length ? `\n\n**Check before showing the client:**\n${saved.failed.map((f) => `- ${f}`).join('\n')}` : ''}`
        : `${saved.title}: ${saved.page_count} ${saved.page_count === 1 ? 'sheet' : 'sheets'}${saved.project_id ? ' saved to the project. They can go on the client view and into the deck.' : ' as a PDF. Put the room on a project to add them to the client view and the deck.'}${
          saved.trades?.length ? `\n\nIt includes the **${saved.trades.join('** and the **')}** drawings, each labelled on its own sheet.` : ''}${
          saved.failed?.length ? `\n\n**Not ready to build from yet.** These checks fail on the sheets:\n${saved.failed.map((f) => `- ${f}`).join('\n')}` : ''}`,
      timestamp: new Date(),
      agentId: 'interior-designer',
      sheetPdfData,
    };
    setMessages((prev) => [...prev, msg]);
    const convId = conversationIdRef.current;
    if (convId) void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', sheetPdfData } });
  }, [saveAndLinkMessage]);

  const handleWalkthroughVideo = useCallback((video: { id: string; video_url: string; label: string }) => {
    const videoData = { video_url: video.video_url, job_id: video.id, status: 'completed' as const, video_type: 'walkthrough' };
    const msg: Message = {
      id: `msg-walkthrough-${Date.now()}`,
      role: 'assistant',
      content: `${video.label}, recorded from the 3D room.`,
      timestamp: new Date(),
      agentId: 'interior-designer',
      videoData,
    };
    setMessages((prev) => [...prev, msg]);
    const convId = conversationIdRef.current;
    if (convId) void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', videoData } });
  }, [saveAndLinkMessage]);

  // Use a product image as input for a 3D interior design scene
  const handleUseProductIn3DScene = useCallback((imageUrl: string, productName: string) => {
    setAttachedImages([imageUrl]);
    setInput(`Design a 3D interior scene featuring this product: ${productName}`);
    // Switch to interior-designer agent for best 3D generation results
    setSelectedAgent('interior-designer');
  }, []);

  const handleSendMessage = useCallback(async () => {
    // Consume any pending deterministic tool run (set by a quick-start carrying a
    // `run` descriptor). When present we fire mode:'direct_tool' instead of an
    // LLM turn — the same stream pipeline below renders the same result cards.
    const directRun = pendingDirectRunRef.current;
    pendingDirectRunRef.current = null;
    // Read with `directRun`, above the guards below: cleared after them, a send that returns
    // early (empty composer, no user) left the binding set and the NEXT, unrelated turn was
    // folded into that workflow's card.
    const boundWorkflowRunId = pendingWorkflowRunIdRef.current;
    pendingWorkflowRunIdRef.current = null;
    // Toolkits queued by a quick-start launcher for this send (race-proof).
    const pendingToolkits = pendingToolkitsRef.current;
    pendingToolkitsRef.current = [];
    const hiddenSend = pendingHiddenSendRef.current;
    pendingHiddenSendRef.current = false;
    // Only a message the user typed or clicked refills the auto-approve budget.
    if (!hiddenSend) autoApproveRoundsRef.current = 0;

    if (!directRun && !input.trim() && attachedImages.length === 0 && attachedCatalogPdfs.length === 0 && attachedDocuments.length === 0) {
      return;
    }
    if (!userId) {
      return;
    }
    if (!directRun && attachedImages.length === 1 && attachedImages[0] === referenceOnlyRef.current) {
      toast({ title: 'Attach your room photo', description: 'The material is the reference; the photo to edit is still missing.', variant: 'destructive' });
      return;
    }

    // A direct run has no typed text: the bubble shows the sentence the quick-start
    // stands for, marked with ▶ to keep "I clicked this" distinct from "I typed this".
    const userAttachedImages = directRun ? [] : [...attachedImages];
    const userAttachedCatalogPdfs = directRun ? [] : [...attachedCatalogPdfs];
    // Readable PDFs (quotes/invoices/specs) — sent as base64 data URLs so Opus reads them natively.
    const userAttachedDocuments = directRun ? [] : attachedDocuments.map((d) => d.dataUrl);

    // What the user sees in their chat bubble — their own text, or a friendly
    // default when they attached a catalog PDF and typed nothing.
    const userInput = directRun
      ? `▶ ${directRun.say}`
      : (input.trim()
          || (userAttachedCatalogPdfs.length > 0 ? 'Extract the products from this catalog.' : '')
          || (userAttachedDocuments.length > 0 ? 'Read the attached document.' : input));

    // What the agent actually receives — same text plus the machine context it
    // needs to attach the uploaded source PDF(s). Kept out of the visible bubble
    // so the composer/chat stay clean.
    const plural = userAttachedCatalogPdfs.length > 1;
    const resumeContext = directRun ? null : pendingResumeContextRef.current;
    if (!directRun) pendingResumeContextRef.current = null;
    const apiUserInput = (userAttachedCatalogPdfs.length > 0
      ? `${userInput}\n\n[Attached catalog source PDF${plural ? 's' : ''}: ${userAttachedCatalogPdfs.map((p) => p.filename).join(', ')}. `
        + `If we don't have a catalog yet, create one, then attach ${plural ? 'them' : 'it'} with attach_catalog_pdfs `
        + `(source_pdf_id${plural ? 's' : ''}: ${userAttachedCatalogPdfs.map((p) => p.id).join(', ')}) and extract the products.]`
      : userInput) + (resumeContext ? `\n\n${resumeContext}` : '');

    const userMessage: Message = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: userInput,
      timestamp: new Date(),
      images: userAttachedImages.length > 0 ? userAttachedImages : undefined,
      hidden: hiddenSend || undefined,
    };

    setMessages((prev) => [...prev, userMessage]);

    // Open a RUN for this turn. Every tool the agent calls, every workflow step it reports and
    // every result it produces lands on it, and the canvas shows that live. A turn with no run
    // is a turn the canvas cannot describe — which is what every toolkit outside the eight
    // hand-written pipelines used to be.
    const runId = `run-${userMessage.id}`;
    activeRunIdRef.current = runId;
    setRuns((prev) => ({
      ...prev,
      [runId]: createRun({
        runId,
        userMessageId: userMessage.id,
        // A quick-start's caption is what the user pressed; a typed message is what they wrote.
        // The `[workflow:…]` machine prefix is stripped — it is addressed to the agent, not the
        // reader.
        title: (directRun ? (directRun.quickStartLabel || directRun.say) : userInput)
          .replace(/^\[workflow:[^\]]*\]\s*/, '')
          .trim() || 'Request',
        toolkitId: directRun?.toolkitId
          || pendingToolkits.find((t) => !ALWAYS_ON_TOOLKIT_IDS.includes(t)),
        agentId: selectedAgent,
        // A pinned quick-start already knows its one tool, so the card can name the step the
        // instant it is clicked rather than showing a blank panel until the first chunk lands.
        plannedTools: directRun ? [directRun.toolName] : undefined,
        workflowRunId: boundWorkflowRunId ?? undefined,
      }),
    }));
    // NOTHING is opened here, deliberately. Starting a turn is not a result: the work reports
    // itself on the run line in the stream, and the modal opens only when the turn actually
    // PRODUCES something (the yield effect). This line used to select the turn's run, which is
    // why a conversation of prose answers spent itself behind a checklist.
    // A previous turn's artifact is left open on purpose — you asked a follow-up about the thing
    // you are looking at, so taking it off the screen the moment you press send is wrong.

    // The turn is committed, so the toolkit-onboarding focus has done its job. This is the
    // "or sends any message" clause the state's own comment has always claimed and never
    // implemented — the launchers used to clear it on CLICK instead, which is why cancelling a
    // quick-start's form threw the canvas back to the generic starter card.
    setJustEnabledToolkitId(null);
    setInput('');
    setAttachedImages([]);
    setAttachedCatalogPdfs([]);
    setAttachedDocuments([]);
    setSelectedGenerationMode(null);
    setIsLoading(true);
    // Stale routing from the PREVIOUS turn would otherwise show the wrong specialist while this
    // one is still deciding — the orchestrator routes per turn, not per conversation.
    setRoutingTo(null);
    // Per TURN, not per conversation: a card rendered last turn must not silence this turn's reply.
    renderedResultCardRef.current = false;
    awaitingUserRef.current = false;
    turnConfirmRef.current = null;
    setReasoningSteps([]); // Clear reasoning steps for new message
    setStreamingText('');

    try {
      // Get current user session
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error('User not authenticated');

      // Create or get the conversation FIRST so any attached images upload under
      // the per-session folder (u/{user_id}/sessions/{conversation_id}/uploads/...).
      // If we uploaded before the conversation existed, first-message attachments
      // would leak into the legacy flat prefix and never be tied to this chat.
      let conversationId = currentConversationId;
      let newConversation: ChatConversation | null = null;
      if (!conversationId) {
        const conversation = await agentChatHistoryService.createConversation({
          title: userInput.slice(0, 50) + (userInput.length > 50 ? '...' : ''),
          agentId: selectedAgent,
          userId: userId,
          // Capture current toolkit selection so the convo persists what was
          // active at creation time. Reloading the convo restores the same set.
          toolkits: activeToolkits,
        });
        if (conversation) {
          conversationId = conversation.id;
          // Mark the URL-driven load as already handled BEFORE updating the URL.
          // Otherwise `onConversationChange` below flips `initialConversationId`,
          // which triggers the load effect → fetches messages from DB while we're
          // still saving the user message → races with saveMessage → wipes the
          // freshly-added user bubble from local state. Result: user's message
          // appears to "disappear" until the page is refreshed.
          loadedConversationParamRef.current = conversationId;
          adoptedConversationIdRef.current = conversationId;
          setCurrentConversationId(conversationId);
          onConversationChange?.(conversationId);
          newConversation = conversation;
        }
      }

      // Upload attached images under the session folder so URLs are available for
      // both the API call and DB persistence.
      let resolvedImageUrls: string[] = [];
      if (userAttachedImages.length > 0) {
        resolvedImageUrls = await Promise.all(
          userAttachedImages.map(async (img, idx) => {
            if (!img.startsWith('data:')) return img;
            try {
              const commaIdx = img.indexOf(',');
              const mimeType = img.slice(5, img.indexOf(';'));
              const ext = mimeType.split('/')[1] || 'jpg';
              const base64Data = img.slice(commaIdx + 1);
              const binaryStr = atob(base64Data);
              const bytes = new Uint8Array(binaryStr.length);
              for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
              const fileName = resolveUploadPath(
                { userId, conversationId: conversationId ?? undefined },
                `u/${userId}/uploads`,
                `${Date.now()}-${idx}.${ext}`,
              );
              const { data: up, error } = await supabase.storage
                .from('generation-images')
                .upload(fileName, bytes, { contentType: mimeType, upsert: true });
              if (error || !up) return img;
              return supabase.storage.from('generation-images').getPublicUrl(up.path).data.publicUrl;
            } catch {
              return img;
            }
          }),
        );
      }

      // The bubble was drawn from the data: URLs. Swap in the stored ones, so opening the photo in
      // the editor hands the segmenter and the inpainter a URL they can fetch. A failed upload
      // leaves the data: URL, and the bubble offers no editor for it.
      if (resolvedImageUrls.length > 0) {
        setMessages((prev) => prev.map((m) => (m.id === userMessage.id ? { ...m, images: resolvedImageUrls } : m)));
      }

      // Save user message to database, including image URLs so they survive page refresh
      if (conversationId) {
        await agentChatHistoryService.saveMessage({
          conversationId,
          role: 'user',
          content: userInput,
          metadata: resolvedImageUrls.length > 0 || hiddenSend
            ? { ...(resolvedImageUrls.length > 0 ? { attachedImages: resolvedImageUrls } : {}), ...(hiddenSend ? { hidden: true } : {}) }
            : undefined,
        });
        // Add to sidebar only after message is saved (messageCount > 0 in DB)
        // This prevents empty conversations from appearing in history on page load
        if (newConversation) {
          setConversations((prev) => {
            if (prev.some(c => c.id === newConversation!.id)) return prev;
            return [newConversation!, ...prev];
          });
        }
      }

      // There is NO client-side agent response cache. One replays a 30-min-old
      // full-text answer for a repeated question (keyed on query+agent+workspace, NOT the
      // conversation) WITHOUT ever calling agent-chat — so it served stale answers, ignored
      // fresh KB / live data, and short-circuited the agent entirely (even in a new
      // conversation). A live-data agent MUST run every time.
      let data: any = null;
      let pendingGeminiData: Message['geminiImageData'] | null = null;
      // The instant "Generating…" bubble: shown at once, replaced by the turn's reply, saved ONCE.
      let generationMessageId: string | null = null;
      let generationJobLocal: Message['generation_job'] | null = null;
      // The server's id for this turn, carried on every chunk. Several card paths below build
      // their own `final_result` object locally, so reading it off `data` alone would miss it —
      // and an unstamped save is one the server cannot tell from no save at all.
      let streamTurnId: string | undefined;
      let pendingSearchSpec: Message['searchSpec'] | null = null;

      // Always call the agent (no response cache).
      if (!data) {
        // Prepare request body
        const requestBody: any = {
          // Bounded, but an older message carrying an image still travels: the image tools resolve
          // "change the floor" against images read off this history.
          messages: boundedAgentHistory(messages).concat({
            id: `msg-${Date.now()}`,
            role: 'user',
            // apiUserInput carries the catalog source_pdf_id context (if any);
            // the visible bubble/persisted message use the clean userInput.
            content: apiUserInput,
            timestamp: new Date(),
          }),
          agentId: selectedAgent,
          model: selectedModel,
          client_context: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, auto_approve: autoApproveRef.current },
          images: resolvedImageUrls,
          ...(userAttachedDocuments.length > 0 ? { documents: userAttachedDocuments } : {}),
          // Use the local `conversationId` (already includes a freshly-created id),
          // not the React state `currentConversationId` — state updates from
          // setCurrentConversationId above haven't committed yet on the first
          // message, so reading state would send null and tool-call logs would
          // land with conversation_id=null ("no conversation id" in the admin).
          conversation_id: conversationId,
          ...(selectedGenerationMode ? { generation_mode: selectedGenerationMode } : {}),
          ...(pinnedMaterials.length > 0 && selectedAgent === 'interior-designer'
            ? { pinned_material_images: pinnedMaterials.filter(m => m.imageUrl).map(m => m.imageUrl!) }
            : {}),
          // Toolkit-level enablement — agent-chat resolves these to tool IDs server-side.
          // Always includes the always-on Core toolkit, and is the single source of truth
          // for tool gating: the visual toolkit picker plus the load_toolkit meta-tool.
          // For a direct run we also force-include the owning toolkit so the server
          // binds the target tool even if the user hasn't pre-enabled that cluster.
          // `pendingToolkits` does the same for seeded-prompt quick-starts (race-proof).
          selected_toolkits: Array.from(new Set([
            ...(activeToolkits || []),
            ...pendingToolkits,
            ...(directRun ? [directRun.toolkitId] : []),
          ])),
          // Deterministic single-tool run — skips the LLM. RBAC still enforced
          // server-side (admin-only tools never bind for non-admins).
          ...(directRun
            ? { mode: 'direct_tool', direct_tool: { name: directRun.toolName, input: directRun.toolInput } }
            : {}),
        };

        // Call Supabase Edge Function for agent execution with STREAMING
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          throw new Error('Not authenticated');
        }

        // Tell the agent which workspace to act in — the switcher-active one — so a
        // multi-workspace user's chat writes land in the workspace they're viewing.
        // The server validates this against membership before trusting it.
        requestBody.workspace_id = getActiveWorkspaceId(session.user?.id) ?? workspaceId;

        // Get Supabase URL from the client
        const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

        // Create AbortController to prevent premature cancellation
        const abortController = new AbortController();

        const fetchPromise = fetch(
          `${supabaseUrl}/functions/v1/agent-chat`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${session.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(requestBody),
            signal: abortController.signal,
          },
        );

        const response = await fetchPromise;

        // Same one-report rule as the final-result guards below: the thrown message already
        // carries the status and the body, and the catch is what reports it. KAI-R0 and KAI-QZ
        // were this pair -- the same 413 filed twice, under two different titles.
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Agent execution failed: ${response.status} - ${errorText}`);
        }

        if (!response.body) {
          throw new Error('No response body');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalResult: any = null;

        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            break;
          }

          const decoded = decoder.decode(value, { stream: true });
          buffer += decoded;
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;

            try {
              const chunk = JSON.parse(line);

              // The run sees every chunk, before any branch below claims one.
              feedRunChunk(chunk);

              if (typeof chunk.turn_id === 'string') streamTurnId = chunk.turn_id;

              // Capture reasoning steps for Jarvis-style display
              if (chunk.type === 'agent_routed') {
                // JARVIS auto-routed this turn to a specialist. The reasoning step alone was not
                // enough: reasoning is cleared between turns, so once the answer landed nothing on
                // screen said a handoff had happened at all.
                setRoutingTo({ id: chunk.to, name: chunk.name || chunk.to });
                setReasoningSteps((prev) => [
                  ...prev,
                  {
                    type: 'iteration',
                    message: `Routing to ${chunk.name || chunk.to}.`,
                    timestamp: Date.now(),
                  },
                ]);
              } else if (chunk.type === 'status') {
                // A status chunk carries its OWN message and there is more than one emitter:
                // agent-chat opens the turn with "Initializing agent...", knowledge-grounding
                // sends "Consulting the knowledge base…" partway through. This branch used to
                // throw `chunk.message` away and push one hardcoded line for all of them, so two
                // different things happening rendered as the same sentence twice in a row and
                // read as a duplicate.
                const raw = typeof chunk.message === 'string' ? chunk.message.trim() : '';
                const message = STATUS_STEP_COPY[raw] ?? (raw || 'Systems online. Beginning analysis.');
                setReasoningSteps((prev) => (
                  prev[prev.length - 1]?.message === message
                    ? prev
                    : [...prev, { type: 'iteration', message, timestamp: Date.now() }]
                ));
              } else if (chunk.type === 'iteration') {
                setReasoningSteps((prev) => [
                  ...prev,
                  {
                    type: 'iteration',
                    message: toJarvisStyle('iteration', { iteration: chunk.iteration }),
                    timestamp: Date.now(),
                  },
                ]);
              } else if (chunk.type === 'text_delta') {
                // The model is writing. Append as it arrives — no reasoning step, this IS the
                // output and it renders live at the bottom of the working panel.
                setStreamingText((prev) => prev + String(chunk.delta ?? ''));
              } else if (chunk.type === 'assistant_thinking') {
                // Streamed text has already been shown character by character. When the turn
                // continues into tools, fold what was written into the step list and clear the
                // buffer so the NEXT iteration streams into an empty line rather than appending
                // to the last one. When it does not, leave it on screen — it is the answer, and
                // final_result is about to replace it with the same text.
                if (chunk.streamed && chunk.hasToolCalls) {
                  const written = typeof chunk.content === 'string' ? chunk.content.trim() : '';
                  if (written) {
                    setReasoningSteps((prev) => [
                      ...prev,
                      { type: 'thinking', message: written, timestamp: Date.now() },
                    ]);
                  }
                  setStreamingText('');
                } else if (!chunk.streamed) {
                  setReasoningSteps((prev) => [
                    ...prev,
                    {
                      type: 'thinking',
                      message: toJarvisStyle('thinking', { content: chunk.content }),
                      timestamp: Date.now(),
                    },
                  ]);
                }
              } else if (chunk.type === 'tool_call') {
                setReasoningSteps((prev) => [
                  ...prev,
                  {
                    type: 'tool_call',
                    message: toJarvisStyle('tool_call', { tool: chunk.tool }),
                    timestamp: Date.now(),
                    tool: chunk.tool,
                  },
                ]);
              } else if (chunk.type === 'tool_result') {
                setReasoningSteps((prev) => [
                  ...prev,
                  {
                    type: 'tool_result',
                    message: toJarvisStyle('tool_result', {
                      tool: chunk.tool,
                      result: chunk.result,
                      resultCount: chunk.resultCount,
                      zeroResult: chunk.zeroResult,
                      failed: chunk.failed,
                      durationMs: chunk.durationMs,
                    }),
                    timestamp: Date.now(),
                    tool: chunk.tool,
                  },
                ]);
              } else if (chunk.type === 'tool_error') {
                setReasoningSteps((prev) => [
                  ...prev,
                  {
                    type: 'tool_result',
                    message: `Hmm, a minor setback with ${chunk.tool}. Adapting approach.`,
                    timestamp: Date.now(),
                    tool: chunk.tool,
                  },
                ]);
              } else if (chunk.type === 'tool_progress' && chunk.status) {
                // Mid-tool progress lines (~60 emit sites across job/mention/price/project/sourcing/seo
                // tools). Surface them as reasoning steps rather than dropping them.
                setReasoningSteps((prev) => [
                  ...prev,
                  { type: 'tool_call', message: String(chunk.status), timestamp: Date.now() },
                ]);
              }

              // Handle generation_job_created - IMMEDIATE response
              if (chunk.type === 'generation_job_created') {
                logger.info(`Generation job created: ${chunk.job_id}`, {
                  service: 'AgentHub',
                  metadata: {
                    job_id: chunk.job_id,
                    model_count: chunk.model_count,
                    models: chunk.models,
                    agent: selectedAgent,
                  },
                });

                // IMMEDIATELY add a message with the generation grid
                const generationMessage: Message = {
                  id: `msg-gen-${Date.now()}`,
                  role: 'assistant',
                  content: `🎨 Generating ${chunk.model_count} interior design variations...`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  generation_job: {
                    job_id: chunk.job_id,
                    model_count: chunk.model_count,
                    models: chunk.models,
                    prompt: chunk.prompt || '',
                    room_type: chunk.room_type,
                    style: chunk.style,
                  },
                };

                setMessages((prev) => [...prev, generationMessage]);
                // Not saved here: the reply replaces this bubble and is saved with the job.
                generationMessageId = generationMessage.id;
                generationJobLocal = generationMessage.generation_job ?? null;

                finalResult = {
                  type: 'final_result',
                  text: `Started generating ${chunk.model_count} interior design variations.`,
                  agentId: selectedAgent,
                  model: selectedModel,
                  generation_job: {
                    job_id: chunk.job_id,
                    model_count: chunk.model_count,
                    models: chunk.models,
                    prompt: chunk.prompt || '',
                    room_type: chunk.room_type,
                    style: chunk.style,
                  },
                };
              // Handle gemini_image_ready — store data to merge into the final assistant message
              } else if (chunk.type === 'gemini_image_ready') {
                pendingGeminiData = {
                  image_url: chunk.image_url,
                  mode: chunk.mode,
                  model: chunk.model,
                  job_id: chunk.job_id,
                  credits_used: chunk.credits_used,
                };
                // Don't add a message here — it will be merged into the final assistant message
                // so the agent's explanation text and the image appear in a single bubble.
              } else if (chunk.type === 'visualizer_render') {
                const vizMsg: Message = {
                  id: `msg-visualizer-${Date.now()}`,
                  role: 'assistant',
                  content: `Surface preview — ${chunk.product_name} on the ${chunk.surface_kind} of ${chunk.scene_name}.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  visualizerData: {
                    scene_id: chunk.scene_id,
                    scene_name: chunk.scene_name,
                    surface_key: chunk.surface_key,
                    surface_kind: chunk.surface_kind,
                    product_id: chunk.product_id,
                    product_name: chunk.product_name,
                    pattern: chunk.pattern,
                    grout_width_mm: chunk.grout_width_mm,
                    grout_color_hex: chunk.grout_color_hex ?? null,
                    rotation_deg: chunk.rotation_deg ?? 0,
                    url: chunk.url,
                  },
                };
                setMessages(prev => [...prev, vizMsg]);
              // Handle video_generated — agent-produced video → the rich player card (was falling
              // through to the generic JSON card because video_generated was in AGENT_RESULT_TITLES).
              } else if (chunk.type === 'before_after_video' && chunk.before_image_url && chunk.after_image_url) {
                void makeBeforeAfter(chunk.before_image_url as string, chunk.after_image_url as string);
              } else if (chunk.type === 'video_generated' && chunk.video_url) {
                const videoMsg: Message = {
                  id: `msg-video-${Date.now()}`,
                  role: 'assistant',
                  content: `Your video is ready!${chunk.credits_used ? ` ${chunk.credits_used} credits used.` : ''}`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  videoData: { video_url: chunk.video_url, job_id: chunk.job_id, status: 'completed' as const },
                };
                setMessages(prev => [...prev, videoMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(videoMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: videoMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, videoData: videoMsg.videoData },
                  });
                }
                finalResult = { type: 'final_result', text: videoMsg.content, agentId: selectedAgent, model: selectedModel };
              // Handle job_listings_feed (find_jobs) — render the rich JobFindings card interactively,
              // the same card the daily digest cron uses (was falling through to the generic card).
              } else if (chunk.type === 'job_listings_feed') {
                const jobsMsg: Message = {
                  id: `msg-jobs-${Date.now()}`,
                  role: 'assistant',
                  content: `Found ${(chunk.listings || []).length} matching role${(chunk.listings || []).length === 1 ? '' : 's'}.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  jobFindingsData: {
                    tracked_job_id: chunk.tracked_job_id,
                    tracked_job_label: chunk.tracked_job_label ?? '',
                    discovered_at_window: `last ${chunk.days ?? 30}d`,
                    listings: chunk.listings || [],
                  },
                };
                setMessages(prev => [...prev, jobsMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(jobsMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: jobsMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, jobFindingsData: jobsMsg.jobFindingsData },
                  });
                }
                finalResult = { type: 'final_result', text: jobsMsg.content, agentId: selectedAgent, model: selectedModel };
              // Handle virtual_staging_ready — virtual staging result
              } else if (chunk.type === 'virtual_staging_ready') {
                const stagingMsg: Message = {
                  id: `msg-staging-${Date.now()}`,
                  role: 'assistant',
                  content: `Virtual Staging complete — ${chunk.room} in ${chunk.furniture_style} style. ${chunk.credits_used} credits used.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  virtualStagingData: {
                    image_url: chunk.image_url,
                    source_image_url: chunk.source_image_url,
                    job_id: chunk.job_id,
                    room: chunk.room,
                    furniture_style: chunk.furniture_style,
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, stagingMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(stagingMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: stagingMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, virtualStagingData: stagingMsg.virtualStagingData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: stagingMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              // Handle materials_board_ready — agent-triggered materials selection board
              } else if (chunk.type === 'materials_board_ready') {
                const boardMsg: Message = {
                  id: `msg-board-${Date.now()}`,
                  role: 'assistant',
                  content: `Materials ${(chunk.board_mode as string || 'selection-board').replace(/-/g, ' ')} ready — ${chunk.credits_used} credits used.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  materialsBoardData: {
                    image_url: chunk.image_url,
                    job_id: chunk.job_id,
                    board_mode: (chunk.board_mode || 'selection-board') as 'presentation-board' | 'selection-board' | 'photorealistic-render',
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, boardMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(boardMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: boardMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, materialsBoardData: boardMsg.materialsBoardData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: boardMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              // Handle article_generation_started - SEO pipeline async
              } else if (chunk.type === 'article_generation_started') {
                logger.info(`SEO article pipeline started: ${chunk.article_id}`, {
                  service: 'AgentHub',
                  metadata: { article_id: chunk.article_id, target_keyword: chunk.target_keyword },
                });

                const articleMessage: Message = {
                  id: `msg-article-${Date.now()}`,
                  role: 'assistant',
                  content: `Starting SEO article generation for "${chunk.target_keyword}"...`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  articleData: {
                    article_id: chunk.article_id,
                    topic: chunk.topic,
                    target_keyword: chunk.target_keyword,
                  },
                };

                setMessages((prev) => [...prev, articleMessage]);

                // Open it on the canvas straight away.
                focusCanvas(articleMessage.id);

                if (conversationId) {
                  await saveAndLinkMessage(articleMessage.id, {
                    conversationId,
                    role: 'assistant',
                    content: articleMessage.content,
                    metadata: {
                      agentId: selectedAgent,
                      model: selectedModel,
                      articleData: articleMessage.articleData,
                    },
                  });
                }

                finalResult = {
                  type: 'final_result',
                  text: `Started SEO article pipeline for "${chunk.target_keyword}".`,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              // Handle inspiration_analysis — design tokens extracted from URL
              } else if (chunk.type === 'inspiration_analysis') {
                const inspirationMsg: Message = {
                  id: `msg-inspiration-${Date.now()}`,
                  role: 'assistant',
                  content: `Analyzed design inspiration from ${chunk.page_title || chunk.source_url}. Found ${chunk.materials?.length || 0} materials, ${chunk.colors?.length || 0} colors, and ${chunk.styles?.length || 0} style keywords.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  inspirationData: {
                    source_url: chunk.source_url,
                    page_title: chunk.page_title,
                    hero_image: chunk.hero_image,
                    colors: chunk.colors || [],
                    color_hex: chunk.color_hex || [],
                    materials: chunk.materials || [],
                    textures: chunk.textures || [],
                    styles: chunk.styles || [],
                    room_type: chunk.room_type,
                    focus: chunk.focus,
                    products: chunk.products || [],
                    search_query_used: chunk.search_query_used,
                    total_results: chunk.total_results,
                  },
                };
                setMessages(prev => [...prev, inspirationMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(inspirationMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: inspirationMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, inspirationData: inspirationMsg.inspirationData },
                  });
                }
              // Handle heat_pump_sizing — deterministic capacity estimate
              } else if (chunk.type === 'heat_pump_sizing') {
                const r = chunk.result;
                const heatPumpMsg: Message = {
                  id: `msg-heatpump-${Date.now()}`,
                  role: 'assistant',
                  content: `Estimated heat-pump capacity: ${r?.recommendedRange?.minKW}–${r?.recommendedRange?.maxKW} kW (design load ${r?.totalDesignKW} kW).`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  heatPumpData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, heatPumpMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(heatPumpMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: heatPumpMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, heatPumpData: heatPumpMsg.heatPumpData },
                  });
                }
              // Handle heating_cost_comparison — annual running-cost comparison
              } else if (chunk.type === 'heating_cost_comparison') {
                const r = chunk.result;
                const cheapest = r?.cheapest;
                const heatingMsg: Message = {
                  id: `msg-heatingcost-${Date.now()}`,
                  role: 'assistant',
                  content: `Cheapest heating method: ${cheapest?.label} at ~€${Math.round(cheapest?.annualCostEur)}/yr.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  heatingCostData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, heatingMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(heatingMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: heatingMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, heatingCostData: heatingMsg.heatingCostData },
                  });
                }
              } else if (chunk.type === 'interior_design_cost') {
                const r = chunk.result;
                const interiorMsg: Message = {
                  id: `msg-interiorcost-${Date.now()}`,
                  role: 'assistant',
                  content: r?.selected
                    ? `Interior design, ${r.selected.label} project: from ${r.currency} ${r.selected.total}.`
                    : 'A house or villa interior is quoted individually.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  interiorCostData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, interiorMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(interiorMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: interiorMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, interiorCostData: interiorMsg.interiorCostData },
                  });
                }
              } else if (chunk.type === 'tile_quantity') {
                const r = chunk.result;
                const tileMsg: Message = {
                  id: `msg-tilequantity-${Date.now()}`,
                  role: 'assistant',
                  content: `${r.pieces} tiles to order (${formatNumber(r.orderM2)} m²), with ${r.overagePct}% overage.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  tileQuantityData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, tileMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(tileMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: tileMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, tileQuantityData: tileMsg.tileQuantityData },
                  });
                }
              // Handle kitchen_cost — fitted-kitchen price off the live blueprint price list
              } else if (chunk.type === 'kitchen_cost') {
                const r = chunk.result;
                const kitchenMsg: Message = {
                  id: `msg-kitchencost-${Date.now()}`,
                  role: 'assistant',
                  content: `Estimated kitchen cost: ${Math.round(r?.subtotal ?? 0)} ${r?.currency || 'EUR'} excluding VAT.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  kitchenCostData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, kitchenMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(kitchenMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: kitchenMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, kitchenCostData: kitchenMsg.kitchenCostData },
                  });
                }
              } else if (chunk.type === 'tile_installation' || chunk.type === 'project_plan_estimate') {
                const r = chunk.result;
                const isTile = chunk.type === 'tile_installation';
                const data = { input: chunk.input, result: r };
                const calcMsg: Message = {
                  id: `msg-${isTile ? 'tileplan' : 'projectplan'}-${Date.now()}`,
                  role: 'assistant',
                  content: isTile
                    ? `Tile order: ${r?.order?.boxes ?? r?.order?.whole_boxes ?? '—'} boxes for ${r?.area_m2 ?? '—'} m².`
                    : `Estimated ${r?.title ?? 'renovation'}: ${Math.round(r?.subtotal ?? 0)} ${r?.currency || 'EUR'} excluding VAT.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  ...(isTile ? { tileInstallationData: data } : { projectPlanData: data }),
                };
                setMessages(prev => [...prev, calcMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(calcMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: calcMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, ...(isTile ? { tileInstallationData: data } : { projectPlanData: data }) },
                  });
                }
              // Handle search_spec — explainable search dimensions
              } else if (chunk.type === 'search_spec') {
                // Attach search spec to the NEXT materialData message (store in pending state)
                pendingSearchSpec = {
                  ...chunk.spec,
                  query: chunk.query,
                };
              } else if (chunk.type === 'sheet_created') {
                // Lightweight ack — passive sheets follow up with sheet_pdf_ready,
                // interactive sheets follow up with sheet_canvas_open. We only
                // need to surface a transient note; the dedicated cards below carry
                // the actual UI.
                logger.info(`Sheet created: ${chunk.sheet_type} (${chunk.sheet_id})`, {
                  service: 'AgentHub',
                  metadata: { sheet_id: chunk.sheet_id, sheet_type: chunk.sheet_type, credits_used: chunk.credits_used },
                });
              } else if (chunk.type === 'input_request') {
                // The agent asked for specific values instead of writing three questions in prose.
                // Rendered as a ClarifyCard and picked up by the canvas as a `clarify` artifact.
                awaitingUserRef.current = true;
                const askMsg: Message = {
                  id: `msg-ask-${chunk.request_id || Date.now()}`,
                  role: 'assistant',
                  content: chunk.title || 'I need a couple of details.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  inputRequestData: {
                    request_id: chunk.request_id,
                    title: chunk.title || 'Needs your input',
                    prompt: chunk.prompt || '',
                    fields: Array.isArray(chunk.fields) ? chunk.fields : [],
                    submit_label: chunk.submit_label || 'Run it',
                    status: 'pending',
                  },
                };
                setMessages(prev => [...prev, askMsg]);
                if (currentConversationId) {
                  void saveAndLinkMessage(askMsg.id, {
                    conversationId: currentConversationId,
                    role: 'assistant',
                    content: askMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, inputRequestData: askMsg.inputRequestData },
                  });
                }
              } else if (chunk.type === 'action_confirmation') {
                // Human-in-the-loop gate: a sensitive tool previewed instead of mutating.
                // Render an inline Approve/Decline card; Approve re-invokes the tool with confirm:true.
                awaitingUserRef.current = true;
                const item: ActionConfirmationItem = {
                  tool: chunk.tool,
                  input: chunk.input || {},
                  title: chunk.title || 'Confirm action',
                  summary: chunk.summary || '',
                  danger: !!chunk.danger,
                  toolkitId: chunk.toolkit_id,
                  ...(typeof chunk.agent_id === 'string' ? { agentId: chunk.agent_id } : {}),
                };
                const key = confirmItemKey(item);
                const batch = turnConfirmRef.current;
                // An action already waiting on a card (this turn's or an earlier one) is not asked twice.
                const alreadyPending = (batch?.data.items ?? []).some((i) => confirmItemKey(i) === key)
                  || messages.some((m) => m.actionConfirmationData?.status === 'pending'
                    && confirmItems(m.actionConfirmationData).some((i) => confirmItemKey(i) === key));
                if (!alreadyPending && batch) {
                  batch.data = { ...batch.data, items: [...(batch.data.items ?? []), item] };
                  const data = batch.data;
                  const content = `${data.items!.length} actions need your approval`;
                  setMessages(prev => prev.map((m) => (m.id === batch.localId ? { ...m, content, actionConfirmationData: data } : m)));
                  void batch.dbId.then((dbId) => {
                    if (dbId) void agentChatHistoryService.updateMessageMetadata(dbId, { ...batch.baseMetadata, actionConfirmationData: data }, content);
                  });
                }
                if (!alreadyPending && !batch) {
                  const data: NonNullable<Message['actionConfirmationData']> = { ...item, status: 'pending', items: [item] };
                  const confirmMsg: Message = {
                    id: `msg-confirm-${Date.now()}`,
                    role: 'assistant',
                    content: item.title,
                    timestamp: new Date(),
                    agentId: selectedAgent,
                    model: selectedModel,
                    actionConfirmationData: data,
                  };
                  const baseMetadata = { agentId: selectedAgent, model: selectedModel };
                  setMessages(prev => [...prev, confirmMsg]);
                  turnConfirmRef.current = {
                    localId: confirmMsg.id,
                    data,
                    baseMetadata,
                    dbId: conversationId
                      ? saveAndLinkMessage(confirmMsg.id, {
                        conversationId,
                        role: 'assistant',
                        content: confirmMsg.content,
                        metadata: { ...baseMetadata, actionConfirmationData: data },
                      }).then((s) => s?.id).catch(() => undefined)
                      : Promise.resolve(undefined),
                  };
                }
              } else if (chunk.type === 'sheet_canvas_open') {
                const canvasMsg: Message = {
                  id: `msg-sheet-canvas-${Date.now()}`,
                  role: 'assistant',
                  content: `Sheet ready for editing — use the canvas below to ${
                    chunk.sheet_type === 'lighting_plan' ? 'place fixture symbols'
                    : chunk.sheet_type === 'plumbing_plan' ? 'place plumbing symbols'
                    : chunk.sheet_type === 'electrical_plan' ? 'place electrical symbols'
                    : chunk.sheet_type === 'annotated_render' ? 'review and edit callouts'
                    : 'add dimensions and tile callouts'
                  }, then click Render PDF.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sheetCanvasData: {
                    sheet_id: chunk.sheet_id,
                    sheet_type: chunk.sheet_type,
                    moodboard_id: chunk.moodboard_id,
                    initial_data: chunk.initial_data || {},
                    title: chunk.title,
                  },
                };
                setMessages(prev => [...prev, canvasMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(canvasMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: canvasMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, sheetCanvasData: canvasMsg.sheetCanvasData },
                  });
                }
              } else if (chunk.type === 'sheet_pdf_ready') {
                const pdfMsg: Message = {
                  id: `msg-sheet-pdf-${Date.now()}`,
                  role: 'assistant',
                  content: `${chunk.title || 'Tool output'} ready (${chunk.sheet_type.replace(/_/g, ' ')}). ${
                    chunk.page_count != null ? `${chunk.page_count} page${chunk.page_count === 1 ? '' : 's'}.` : ''
                  }`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sheetPdfData: {
                    sheet_id: chunk.sheet_id,
                    sheet_type: chunk.sheet_type,
                    title: chunk.title || 'Tool output',
                    pdf_url: chunk.pdf_url,
                    page_count: chunk.page_count,
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, pdfMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(pdfMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: pdfMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, sheetPdfData: pdfMsg.sheetPdfData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: pdfMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              } else if (chunk.type === 'scene_studio_scene') {
                const sc = chunk.scene ?? {};
                if (sc.id) {
                  const intent = sc.intent && typeof sc.intent === 'object' ? sc.intent as NonNullable<NonNullable<Message['sceneData']>['intent']> : undefined;
                  const sceneData = { scene_id: sc.id as string, name: (sc.name as string) || '3D room', source_kind: (sc.source_kind as string) || 'photo', ...(intent ? { intent } : {}) };
                  const opened = intent?.mode === 'plan' ? 'is open as a 2D floor plan: pan, zoom, click to inspect, PDF in the corner.'
                    : intent?.mode === 'walk' ? 'is open in walk mode: WASD or arrows to walk, drag to look.'
                    : intent?.mode === 'tour' ? 'is playing its tour through every space.'
                    : intent?.mode === 'make_3d' ? 'is open with the object selected. Press Make 3D to confirm (10 credits).'
                        : intent?.mode === 'render' ? (intent.from_photo ? `is rendering from the camera of its photo${intent.style ? ` in ${intent.style}` : ''}; the render and the before and after arrive here.` : `is rendering${intent.style ? ` in ${intent.style}` : ''}; the render arrives here.`)
                          : intent?.mode === 'photograph' ? 'is photographing every room; keep this tab in front.'
                          : intent?.mode === 'bake_light' ? 'is baking its light; keep this tab in front.'
                          : intent?.mode === 'record_walkthrough' ? 'is recording its walkthrough video; keep this tab in front.'
                            : intent?.mode === 'drawings' ? (intent.set === 'elevations' ? (intent.render ? 'is rendering each kitchen wall square-on; the sheets are saved when every wall is done.' : 'has its rendered elevations open.') : intent.set === 'assembly' ? (intent.save ? 'is saving its workshop assembly sheets.' : 'has its workshop assembly sheets open.') : intent.save ? 'is saving its drawings to the project.' : 'has its drawings open.')
                              : 'is open on the canvas. Arrange it, then pick a style to render it.';
                  const scMsg: Message = {
                    id: `msg-scene-${Date.now()}`,
                    role: 'assistant',
                    content: sc.extract_status === 'failed' ? 'The 3D room could not be started.' : `${sceneData.name} ${opened}`,
                    timestamp: new Date(),
                    agentId: selectedAgent,
                    model: selectedModel,
                    sceneData,
                  };
                  const known = !intent && (savedSceneIds.current.has(sceneData.scene_id) || messages.some((m) => m.sceneData?.scene_id === sceneData.scene_id));
                  if (!intent) savedSceneIds.current.add(sceneData.scene_id);
                  setMessages((prev) => (!intent && prev.some((m) => m.sceneData?.scene_id === sceneData.scene_id) ? prev : [...prev, scMsg]));
                  if (conversationId && !known) {
                    await saveAndLinkMessage(scMsg.id, { conversationId, role: 'assistant', content: scMsg.content, metadata: { agentId: selectedAgent, model: selectedModel, sceneData } });
                  }
                }
              } else if (chunk.type === 'scene_studio_scenes') {
                const sceneListData = { scenes: Array.isArray(chunk.scenes) ? chunk.scenes : [] };
                const listMsg: Message = {
                  id: `msg-scenes-${Date.now()}`,
                  role: 'assistant',
                  content: sceneListData.scenes.length ? `${sceneListData.scenes.length} 3D ${sceneListData.scenes.length === 1 ? 'room' : 'rooms'} in this workspace.` : 'No 3D rooms yet.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sceneListData,
                };
                setMessages((prev) => [...prev, listMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(listMsg.id, { conversationId, role: 'assistant', content: listMsg.content, metadata: { agentId: selectedAgent, model: selectedModel, sceneListData } });
                }
              } else if (chunk.type === 'quote_created') {
                const quoteData: QuoteCanvasData = {
                  quote_id: chunk.quote_id,
                  quote_number: chunk.quote_number ?? null,
                  name: chunk.name || 'Quote',
                  currency: chunk.currency || 'EUR',
                  subtotal: chunk.subtotal ?? null,
                  cash_discount_pct: chunk.cash_discount_pct ?? null,
                  vat_rate: chunk.vat_rate ?? null,
                  vat_amount: chunk.vat_amount ?? null,
                  grand_total: chunk.grand_total ?? null,
                  item_count: chunk.item_count ?? null,
                  items: chunk.items ?? null,
                  pdf_url: chunk.pdf_url ?? null,
                  pdf_error: chunk.pdf_error ?? null,
                };
                const qMsg: Message = {
                  id: `msg-quote-${Date.now()}`,
                  role: 'assistant',
                  content: `Quote${quoteData.quote_number ? ` ${quoteData.quote_number}` : ''} ready${
                    quoteData.grand_total != null ? ` — total ${quoteData.currency === 'USD' ? '$' : '€'}${Number(quoteData.grand_total).toFixed(2)}` : ''
                  }.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  quoteData,
                };
                setMessages(prev => [...prev, qMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(qMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: qMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, quoteData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: qMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              } else if (chunk.type === 'mention_summary') {
                const m: Message = {
                  id: `msg-mention-summary-${Date.now()}`,
                  role: 'assistant',
                  content: `Mention summary (${chunk.days}d): ${chunk.summary?.total_count ?? 0} mentions, ${chunk.summary?.by_sentiment?.negative ?? 0} negative.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  mentionSummaryData: { product_id: chunk.product_id, days: chunk.days, summary: chunk.summary },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, mentionSummaryData: m.mentionSummaryData },
                  });
                }
              } else if (chunk.type === 'sourcing_options') {
                const c = chunk.counts || {};
                const m: Message = {
                  id: `msg-sourcing-options-${Date.now()}`,
                  role: 'assistant',
                  content: `Supply options: ${c.warehouse ?? 0} warehouse · ${c.inbound_po ?? 0} inbound PO · ${c.supplier ?? 0} supplier.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sourcingOptionsData: { product_id: chunk.product_id, quantity: chunk.quantity, counts: chunk.counts, result: chunk.result },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, sourcingOptionsData: m.sourcingOptionsData },
                  });
                }
              } else if (chunk.type === 'purchase_order_created') {
                const r = chunk.result || {};
                const m: Message = {
                  id: `msg-po-created-${Date.now()}`,
                  role: 'assistant',
                  content: `Committed sourcing: ${r.allocations_created ?? 0} allocation(s), ${r.purchase_orders_created ?? 0} draft purchase order(s).`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  purchaseOrderCreatedData: { allocations_created: r.allocations_created ?? 0, purchase_orders_created: r.purchase_orders_created ?? 0, orders: r.orders ?? [] },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, purchaseOrderCreatedData: m.purchaseOrderCreatedData },
                  });
                }
              } else if (chunk.type === 'purchase_order_sent') {
                const m: Message = {
                  id: `msg-po-sent-${Date.now()}`,
                  role: 'assistant',
                  content: chunk.recipient
                    ? `Purchase order ${chunk.order_number} emailed to ${chunk.recipient}.`
                    : `Purchase order ${chunk.order_number} generated.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  purchaseOrderSentData: { order_id: chunk.order_id, order_number: chunk.order_number, recipient: chunk.recipient, pdf_url: chunk.pdf_url },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, purchaseOrderSentData: m.purchaseOrderSentData },
                  });
                }
              } else if (AGENT_RESULT_TITLES[chunk.type] && !isSeoToolkitCard(chunk.type)) {
                // The model's own lookups (reader names, endpoint lists, raw JSON) are its working,
                // not the answer — shown only when no model turn will narrate them.
                if (INTERNAL_RESULT_TYPES.has(chunk.type) && !directRun) continue;
                // Generic structured render for previously-plain-text result chunks
                const { type: _t, timestamp: _ts, ...payload } = chunk as Record<string, any>;
                const title = AGENT_RESULT_TITLES[chunk.type];
                const m: Message = {
                  id: `msg-result-${chunk.type}-${Date.now()}`,
                  role: 'assistant',
                  content: title,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  agentResultData: { title, data: payload, resultType: chunk.type },
                };
                setMessages(prev => [...prev, m]);
                // A card carried the answer this turn — see renderedResultCardRef.
                renderedResultCardRef.current = true;
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, agentResultData: m.agentResultData },
                  });
                }
              } else if (chunk.type === 'llm_visibility_result') {
                const sov = chunk.snapshot?.share_of_voice ? Math.round(chunk.snapshot.share_of_voice * 100) : 0;
                const m: Message = {
                  id: `msg-llm-vis-${Date.now()}`,
                  role: 'assistant',
                  content: chunk.snapshot?.present
                    ? `LLM visibility: ${sov}% share-of-voice across ${chunk.snapshot.total_probes ?? 0} probes${chunk.snapshot.avg_position ? ` · avg rank #${chunk.snapshot.avg_position.toFixed(1)}` : ''}.`
                    : 'No LLM probes recorded yet.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  llmVisibilityData: {
                    subject_label: chunk.subject_label,
                    trend: chunk.trend,
                    product_id: chunk.product_id,
                    snapshot: chunk.snapshot,
                    forced: chunk.forced,
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, llmVisibilityData: m.llmVisibilityData },
                  });
                }
              } else if (chunk.type === 'mention_feed') {
                const m: Message = {
                  id: `msg-mention-feed-${Date.now()}`,
                  role: 'assistant',
                  content: `Loaded ${chunk.rows?.length ?? 0} mentions${chunk.sentiment_filter ? ` (${chunk.sentiment_filter})` : ''} from the last ${chunk.days}d.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  mentionFeedData: {
                    product_id: chunk.product_id,
                    days: chunk.days,
                    sentiment_filter: chunk.sentiment_filter,
                    rows: chunk.rows || [],
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, mentionFeedData: m.mentionFeedData },
                  });
                }
              } else if (chunk.type === 'job_sites_form_open') {
                // Agent asked us to open the structured form. No new message in the thread —
                // just mount the modal. On submit, the modal posts a follow-up user message
                // that re-invokes manage_job_sites with concrete fields.
                setJobSitesFormState({
                  mode: chunk.mode || 'add',
                  default_site_type: chunk.default_site_type || 'perplexity_domain',
                  prefill: chunk.prefill || undefined,
                });
              } else if (chunk.type === 'job_sites_updated') {
                // A mutation, and only ever reachable through the agent — its text reply
                // summarizes the change. (`job_sites_list` is registered above instead: it
                // IS reachable from a `run:` quick-start, where no prose is ever written.)
                console.debug('[agent-hub] job_sites chunk', chunk);
              } else if (chunk.type === 'flow_created' || chunk.type === 'flow_updated' || chunk.type === 'flow_removed') {
                // Mutations, agent-only (create/pause are deliberately not `run:` quick-starts,
                // per agentToolsCatalog) — the agent's text reply summarizes the change.
                console.debug('[agent-hub] flows chunk', chunk);
              } else if (chunk.type === 'tech_radar_findings') {
                // Pepper's Tech Radar review → render a ring-grouped findings card.
                const m: Message = {
                  id: `msg-techradar-${Date.now()}`,
                  role: 'assistant',
                  content: chunk.summary || 'Tech Radar review complete.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  techRadarData: {
                    subject: chunk.subject,
                    summary: chunk.summary,
                    findings: chunk.findings || [],
                    new_count: chunk.new_count,
                    saved: chunk.saved,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, techRadarData: m.techRadarData },
                  });
                }
              } else if (chunk.type === 'tech_radar_form_open') {
                // Vague request → mount the setup modal. No thread message; on submit
                // the modal posts a structured follow-up that re-invokes the radar tools.
                setTechRadarFormState({ prefill: chunk.prefill || undefined });
              } else if (chunk.type === 'mention_tracking_started') {
                const m: Message = {
                  id: `msg-mention-track-${Date.now()}`,
                  role: 'assistant',
                  // Naming a place is LINKING to it. This sentence named the Mentions tab and left
                  // the reader to go find it — and `linkifyDestinations` could not help, because a
                  // per-product tab has no static route to register in `appDestinations`. The id is
                  // right here in the chunk, so the link is written directly, the same href the
                  // mention-summary card already uses.
                  content: `Mention tracking enabled for "${chunk.product_name}". First refresh in progress — [open its Mentions tab](/admin/materials-data?productId=${chunk.product_id}) to view results.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  mentionTrackingStartedData: {
                    product_id: chunk.product_id,
                    product_name: chunk.product_name,
                    tracked: chunk.tracked,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, mentionTrackingStartedData: m.mentionTrackingStartedData },
                  });
                }
              } else if (isSeoToolkitCard(chunk.type)) {
                // Generic SEO toolkit card — one handler for all 22+ chunk types.
                // The card component picks the right inline mini-renderer based on data.type.
                const m: Message = {
                  id: `msg-seo-${chunk.type}-${Date.now()}`,
                  role: 'assistant',
                  content: `${chunk.type.replace(/_/g, ' ')}: result rendered above.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  seoGenericData: chunk as SEOGenericCardData,
                };
                setMessages(prev => [...prev, m]);
                // The card carried the answer — see renderedResultCardRef, which is what keeps a
                // direct-run quick-start from printing its stock "Done!" line over the top of it.
                renderedResultCardRef.current = true;
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, seoGenericData: m.seoGenericData },
                  });
                }
              } else if (chunk.type === 'seo_research_card') {
                const sigCount = chunk.opportunity_count ?? chunk.opportunities?.length ?? 0;
                const m: Message = {
                  id: `msg-seo-research-${Date.now()}`,
                  role: 'assistant',
                  content: `SEO research for "${chunk.keyword}" (${chunk.country} · ${chunk.language}): ${sigCount} signals across ${Object.keys(chunk.summary?.types || {}).length} types.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  seoResearchData: {
                    keyword: chunk.keyword,
                    country: chunk.country,
                    language: chunk.language,
                    opportunity_count: sigCount,
                    summary: chunk.summary || {},
                    opportunities: chunk.opportunities || [],
                    errors: chunk.errors,
                    latency_ms: chunk.latency_ms,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, seoResearchData: m.seoResearchData },
                  });
                }
              } else if (chunk.type === 'toolkit_loaded') {
                // The agent called load_toolkit mid-conversation. The tools are
                // ALREADY live for this turn (loaded in-run server-side) — there
                // is no re-send. We only persist the toolkit onto the user's
                // active set so future turns bind it up-front without a reload.
                const newToolkitId = chunk.toolkit_id as string;
                if (newToolkitId && !activeToolkits.includes(newToolkitId)) {
                  updateActiveToolkits([...activeToolkits, newToolkitId]);
                }
              } else if (chunk.type === 'workflow_plan') {
                // Boot the tracker. Chunk shape: { run_id, definition_id, title?, subtitle?, metadata?, step_overrides? }
                // run_id correlation: when bootWorkflowLocally was used (the
                // wizard kicked off without a server round-trip), the local
                // run_id is a UUID generated on the frontend. The server-side
                // tools emit chunks using their natural primary entity ID
                // (catalog_id, sheet_id, tracked_mention_id, etc.).
                const def = getWorkflowDefinition(chunk.definition_id);
                if (def) {
                  const stepOrder = (chunk.step_overrides || def.steps).map((s: any) => s.id);
                  setWorkflows(prev => {
                    // Find a locally-booted run for this workflow_id that
                    // hasn't been migrated yet (still in 'planning' or
                    // 'running' status). If so, migrate it.
                    const localKey = Object.keys(prev).find((k) =>
                      prev[k].definition_id === chunk.definition_id
                      && k !== chunk.run_id
                      && prev[k].metadata?.booted_locally
                      && (prev[k].status === 'planning' || prev[k].status === 'running'),
                    );
                    if (localKey && localKey !== chunk.run_id) {
                      const next = { ...prev };
                      const local = next[localKey];
                      delete next[localKey];
                      next[chunk.run_id] = {
                        ...local,
                        run_id: chunk.run_id,
                        title: chunk.title || local.title,
                        subtitle: chunk.subtitle || local.subtitle,
                        metadata: { ...(local.metadata || {}), ...(chunk.metadata || {}), booted_locally: false, migrated_from: localKey },
                        // Keep local step state (the user already filled the first form)
                        // but reconcile step_order if the server reordered
                        step_order: stepOrder,
                      };
                      return next;
                    }
                    // Otherwise, normal boot — fresh entry
                    const stepsRt: Record<string, any> = {};
                    for (const id of stepOrder) stepsRt[id] = { step_id: id, status: 'pending' };
                    return {
                      ...prev,
                      [chunk.run_id]: {
                        definition_id: chunk.definition_id,
                        run_id: chunk.run_id,
                        title: chunk.title,
                        subtitle: chunk.subtitle,
                        steps: stepsRt,
                        step_order: stepOrder,
                        status: 'planning',
                        metadata: chunk.metadata || {},
                        collapsed: false,
                        awaiting_input_step_id: null,
                      },
                    };
                  });
                }
              } else if (chunk.type === 'workflow_step_progress') {
                setWorkflows(prev => {
                  const wf = prev[chunk.run_id];
                  if (!wf) return prev;
                  const nextSteps = {
                    ...wf.steps,
                    [chunk.step_id]: {
                      ...(wf.steps[chunk.step_id] || { step_id: chunk.step_id, status: 'pending' }),
                      status: chunk.status,
                      status_line: chunk.status_line,
                      input: chunk.input ?? wf.steps[chunk.step_id]?.input,
                      output: chunk.output ?? wf.steps[chunk.step_id]?.output,
                      error_message: chunk.error_message,
                      ...(chunk.status === 'running' && !wf.steps[chunk.step_id]?.started_at ? { started_at: new Date().toISOString() } : {}),
                      ...(chunk.status === 'done' || chunk.status === 'failed' || chunk.status === 'skipped' ? { completed_at: new Date().toISOString() } : {}),
                    },
                  };
                  // Derive overall status
                  const stepStatuses = Object.values(nextSteps).map((s: any) => s.status);
                  let overall: WorkflowRuntimeState['status'] = wf.status;
                  if (stepStatuses.some((s) => s === 'running' || s === 'awaiting_input')) overall = 'running';
                  else if (stepStatuses.some((s) => s === 'failed')) overall = 'failed';
                  else if (stepStatuses.every((s) => s === 'done' || s === 'skipped')) overall = 'done';
                  return { ...prev, [chunk.run_id]: { ...wf, steps: nextSteps, status: overall } };
                });
              } else if (chunk.type === 'workflow_step_input_request') {
                setWorkflows(prev => {
                  const wf = prev[chunk.run_id];
                  if (!wf) return prev;
                  return {
                    ...prev,
                    [chunk.run_id]: {
                      ...wf,
                      awaiting_input_step_id: chunk.step_id,
                      awaiting_input_schema: chunk.schema,
                      awaiting_input_prompt: chunk.prompt,
                      steps: { ...wf.steps, [chunk.step_id]: { ...(wf.steps[chunk.step_id] || { step_id: chunk.step_id, status: 'pending' }), status: 'awaiting_input' } },
                      status: 'running',
                    },
                  };
                });
              } else if (chunk.type === 'workflow_finished') {
                setWorkflows(prev => {
                  const wf = prev[chunk.run_id];
                  if (!wf) return prev;
                  return {
                    ...prev,
                    [chunk.run_id]: {
                      ...wf,
                      status: chunk.status,
                      collapsed: chunk.status === 'done',
                      awaiting_input_step_id: null,
                      awaiting_input_schema: undefined,
                    },
                  };
                });
              } else if (typeof chunk.type === 'string' && chunk.type.startsWith('catalog_')) {
                const event = chunk.type.replace(/^catalog_/, '') as
                  | 'created' | 'pdfs_attached' | 'extraction_candidates' | 'translation_ready'
                  | 'material_added' | 'image_candidates' | 'pdf_ready' | 'published' | 'unpublished';
                let line = '';
                if (event === 'created') {
                  line = `Catalog created — "${chunk.title}" (id: ${chunk.catalog_id}). Open it at /catalogs/${chunk.catalog_id} or keep building from chat.`;
                } else if (event === 'pdfs_attached') {
                  line = `Attached ${chunk.pdf_ids?.length ?? 0} source PDF${chunk.pdf_ids?.length === 1 ? '' : 's'} to the catalog.`;
                } else if (event === 'extraction_candidates') {
                  line = `Found ${chunk.candidates?.length ?? 0} material candidate${chunk.candidates?.length === 1 ? '' : 's'} for "${chunk.query}". Open the catalog to review and approve.`;
                } else if (event === 'translation_ready') {
                  line = `Translated source PDF into ${chunk.sections_count ?? 0} sections / ${chunk.materials_count ?? 0} materials.`;
                } else if (event === 'material_added') {
                  line = `Added "${chunk.name}" to "${chunk.section_title}"${chunk.has_image ? '' : ' — needs image'}.`;
                } else if (event === 'image_candidates') {
                  line = `Found ${chunk.candidates?.length ?? 0} image candidate${chunk.candidates?.length === 1 ? '' : 's'} for "${chunk.material_name}". Open the catalog to pick one.`;
                } else if (event === 'pdf_ready') {
                  line = `Catalog PDF ready — ${chunk.page_count ?? '?'} pages.`;
                } else if (event === 'published') {
                  line = `Published. Public URL: ${chunk.public_url}`;
                } else if (event === 'unpublished') {
                  line = 'Catalog archived (no longer publicly accessible).';
                }
                /** A catalog chunk with no branch renders an EMPTY assistant bubble (#395). */
                if (!line) line = `Catalog updated — ${event.replace(/_/g, ' ')}.`;
                const m: Message = {
                  id: `msg-catalog-${event}-${Date.now()}`,
                  role: 'assistant',
                  content: line,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  catalogData: { event, catalog_id: chunk.catalog_id, payload: chunk },
                };
                if (event === 'extraction_candidates' && Array.isArray(chunk.candidates)) {
                  m.catalogExtractionData = {
                    catalog_id: chunk.catalog_id,
                    query: chunk.query || '',
                    candidates: chunk.candidates,
                  };
                }
                if (event === 'image_candidates' && Array.isArray(chunk.candidates)) {
                  m.catalogImageCandidatesData = {
                    catalog_id: chunk.catalog_id,
                    section_id: chunk.section_id ?? null,
                    material_id: chunk.material_id ?? null,
                    material_name: chunk.material_name || '',
                    candidates: chunk.candidates,
                  };
                }
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: {
                      agentId: selectedAgent,
                      model: selectedModel,
                      catalogData: m.catalogData,
                      catalogExtractionData: m.catalogExtractionData,
                      catalogImageCandidatesData: m.catalogImageCandidatesData,
                    },
                  });
                }
              } else if (chunk.type === 'final_result') {
                finalResult = chunk;
              } else if (chunk.type === 'tool_error') {
                logger.error(`Tool ${chunk.tool} failed: ${chunk.error}`, {
                  service: 'AgentHub',
                  metadata: { tool: chunk.tool, error: chunk.error },
                });
              }
            } catch (parseError) {
              console.warn('Parse error:', parseError);
            }
          }
        }

        // Report each failure ONCE. Both throws land in the catch below, which console.errors
        // them, and Sentry captures console.error as an exception -- so a pre-throw report here
        // opened a second issue for the same turn every time. KAI-T1/KAI-T2 and KAI-V9/KAI-VA are
        // two such pairs, and the pair looks like two separate faults in the dashboard.
        if (!finalResult) {
          throw new Error(`No final result received from agent (${selectedAgent})`);
        }

        if (finalResult.error) {
          throw new Error(finalResult.errorMessage || 'Agent execution failed');
        }

        data = finalResult;
        } // End of streaming response handling

      // Parse demo data if this is from DemoAgent
      let demoData = undefined;
      let cleanedText = data.text;

      if (selectedAgent === 'demo' && data.text) {
        try {
          // Look for DEMO_DATA: prefix in the response
          // The format is: DEMO_DATA: {"data":{"command":"cement_tiles"}}
          const demoDataMatch = data.text.match(/DEMO_DATA:\s*\{\"data\":\{\"command\":\"(\w+)\"\}\}/);

          if (demoDataMatch) {
            const command = demoDataMatch[1]; // Extract command directly from regex

            // Remove the DEMO_DATA marker from the text
            cleanedText = data.text.replace(/\n*DEMO_DATA:\s*\{\"data\":\{\"command\":\"\w+\"\}\}\s*/g, '').trim();

            // Load appropriate demo data based on command
            if (command === 'cement_tiles') {
              const cementTilesData = await import('@/data/demo/cement-tiles.json');
              demoData = {
                type: 'product_list',
                data: cementTilesData.default.results || cementTilesData.default,
                message: 'Showing 5 cement-based tiles in grey color',
              };
            } else if (command === 'green_wood') {
              const greenWoodData = await import('@/data/demo/green-wood.json');
              demoData = {
                type: 'product_list',
                data: greenWoodData.default.results || greenWoodData.default,
                message: 'Showing 5 Egger wood materials in green',
              };
            } else if (command === 'heat_pumps') {
              demoData = {
                type: 'heat_pump_table',
                data: {
                  models: [
                    { model: 'EcoHeat Pro 8kW', heating_capacity: '8 kW', cooling_capacity: '6 kW', energy_class: 'A++', noise_level: '42 dB', price_retail: 3499.00, price_wholesale: 2799.00, stock: 45 },
                    { model: 'EcoHeat Pro 12kW', heating_capacity: '12 kW', cooling_capacity: '10 kW', energy_class: 'A+++', noise_level: '45 dB', price_retail: 4299.00, price_wholesale: 3439.00, stock: 32 },
                    { model: 'EcoHeat Pro 16kW', heating_capacity: '16 kW', cooling_capacity: '14 kW', energy_class: 'A+++', noise_level: '48 dB', price_retail: 5199.00, price_wholesale: 4159.00, stock: 18 },
                    { model: 'EcoHeat Pro 20kW', heating_capacity: '20 kW', cooling_capacity: '18 kW', energy_class: 'A++', noise_level: '51 dB', price_retail: 6299.00, price_wholesale: 5039.00, stock: 12 },
                  ],
                  specifications: { refrigerant: 'R32', power_supply: '230V / 50Hz', warranty: '5 years', certifications: ['CE', 'ErP', 'EHPA'] },
                },
                message: 'Heat pump comparison table',
              };
            } else if (command === 'seo_article') {
              demoData = SEO_ARTICLE_DEMO_DATA;
            } else if (command === 'b2b_results') {
              demoData = {
                type: 'b2b_results',
                data: {
                  query: 'Tiles companies in Spain',
                  total_found: 8,
                  market_overview: 'Spain is the world\'s 3rd largest ceramic tile producer (700M m²/year), with the Castellón region housing 85% of production capacity. Key strengths: design innovation, sustainability leadership, and EU market access.',
                  companies: [
                    { name: 'Porcelanosa Group', location: 'Villarreal, Castellón', specialization: 'Premium Ceramic & Porcelain Tiles', annual_revenue: '€1.2B', employees: '4,500+', website: 'porcelanosa.com', contact: 'international@porcelanosa.com', certifications: ['ISO 9001', 'ISO 14001', 'CE Mark', 'LEED Compliant'], min_order: '500 m²', lead_time: '3–5 weeks' },
                    { name: 'Roca Tile', location: 'Alcora, Castellón', specialization: 'Glazed Ceramic Wall & Floor Tiles', annual_revenue: '€380M', employees: '2,100+', website: 'rocatile.com', contact: 'export@rocatile.com', certifications: ['ISO 9001', 'CE Mark', 'GreenGuard'], min_order: '300 m²', lead_time: '4–6 weeks' },
                    { name: 'Vives Cerámica', location: 'Castellón de la Plana', specialization: 'Designer Porcelain & Large Format Slabs', annual_revenue: '€210M', employees: '980+', website: 'vivesceramica.com', contact: 'export@vivesceramica.com', certifications: ['ISO 14001', 'CE Mark', 'Declare Label'], min_order: '200 m²', lead_time: '2–4 weeks' },
                    { name: 'Pamesa Cerámica', location: 'Vila-real, Castellón', specialization: 'Full Range Ceramic & Porcelain', annual_revenue: '€560M', employees: '3,200+', website: 'pamesa.com', contact: 'comercial@pamesa.com', certifications: ['ISO 9001', 'CE Mark', 'EMAS'], min_order: '400 m²', lead_time: '3–5 weeks' },
                    { name: 'STN Cerámica', location: 'Nules, Castellón', specialization: 'Technical Porcelain & Outdoor Tiles', annual_revenue: '€95M', employees: '420+', website: 'stnceramic.com', contact: 'export@stnceramica.com', certifications: ['ISO 9001', 'CE Mark'], min_order: '150 m²', lead_time: '2–3 weeks' },
                  ],
                },
                message: 'B2B manufacturer research: Tiles companies in Spain',
              };
            }
          }
        } catch (e) {
          console.error('Error parsing demo data:', e);
        }
      }

      // ── The reply to a deterministic run ────────────────────────────────────
      // Nothing narrates a direct run: there is no model turn, so agent-chat falls
      // through to a placeholder and the chat said "Done — ran manage_appointments."
      // — an internal tool id, shown to a customer. The quick-start's own `done`
      // copy replaces it.
      if (directRun) {
        const toolResult = Array.isArray(data.tool_results) ? data.tool_results[0]?.result : undefined;
        const failed = toolResult && toolResult.success === false;
        const toolMessage = (cleanedText || '').trim();
        // Two shapes of placeholder: the current bare 'Done.', and the old
        // `Done — ran <tool>.`. Both are matched because the edge function and this
        // bundle do not deploy at the same instant — during that window an old
        // function is talking to a new Studio, and the tool id must not slip
        // through. A tool's OWN message never names the tool.
        const isPlaceholder = !toolMessage
          || toolMessage === 'Done.'
          || toolMessage.includes(directRun.toolName);
        if (failed) {
          // Never announce a failure as "Done!". The tool's own error is the message.
          cleanedText = isPlaceholder
            ? `That didn't go through${toolResult?.error ? ` — ${toolResult.error}` : '.'}`
            : toolMessage;
        } else {
          const body = isPlaceholder ? (directRun.done || 'That\'s taken care of.') : toolMessage;
          // `count: 0` is the shared convention for "ran clean, found nothing" —
          // worth saying out loud, or the card below reads as a failure.
          const emptyResult = toolResult && typeof toolResult.count === 'number' && toolResult.count === 0;
          // A card already answered and the copy is the quick-start's stock line: say nothing
          // rather than restate the card in prose. An "empty" result still speaks up — a card
          // showing no rows reads as a failure unless something says it ran clean.
          cleanedText = (isPlaceholder && renderedResultCardRef.current && !emptyResult)
            ? ''
            : `Done${firstName ? `, ${firstName}` : ''}! ${body}`
              + (emptyResult && isPlaceholder ? ' Nothing came back — it\'s empty right now.' : '');
        }
      }

      // Parse material data from agent responses (for Search Agent, etc.)
      const materialData = data.materialResults ? {
        products: data.materialResults.products || [],
        images: data.materialResults.images || {},
        title: data.materialResults.title || 'Material Results',
      } : undefined;

      // Interior Designer: 3D generation is handled entirely by the agent-chat edge function
      // via the generate_3d tool → MIVAA /api/interior → async job → generation_job_created chunk.
      // The frontend receives data.generation_job when a job was created.

      // Add assistant response to messages
      // If gemini generated an image during this turn, merge it into this single message
      // so the agent's explanation text and the image appear together in one bubble.
      const assistantMessage: Message = {
        id: `msg-${Date.now()}-response`,
        role: 'assistant',
        content: cleanedText || emptyTurnText(directRun),
        timestamp: new Date(),
        agentId: data.agentId || selectedAgent,
        routed: data.routed ?? undefined,
        turnId: data.turn_id ?? streamTurnId ?? undefined,
        model: data.model || selectedModel,
        demoData,
        materialData,
        generation_job: data.generation_job ?? generationJobLocal ?? undefined,
        geminiImageData: pendingGeminiData ?? undefined,
        searchSpec: pendingSearchSpec ?? undefined, // Explainable search spec from material_search
        followUps: directRun?.toolkitId
          ? { toolkitId: directRun.toolkitId, ranLabel: directRun.quickStartLabel }
          : undefined,
        nextSteps: Array.isArray(data.next_steps) && data.next_steps.length > 0
          && !awaitingUserRef.current
          ? data.next_steps
          : undefined,
      };

      // Track active generation job if present
      if (assistantMessage.generation_job) {
        const job = assistantMessage.generation_job;
        setActiveGenerationJobs((prev) => {
          const updated = new Map(prev);
          updated.set(job.job_id, {
            ...job,
            messageId: assistantMessage.id,
            startTime: Date.now(),
          });
          return updated;
        });
      }

      setMessages((prev) => [
        ...(generationMessageId ? prev.filter((m) => m.id !== generationMessageId) : prev),
        assistantMessage,
      ]);

      // Save assistant message to database with response metrics
      if (conversationId) {
        const responseTimeMs = elapsedTimeRef.current; // Capture elapsed time before state resets
        await saveAndLinkMessage(assistantMessage.id, {
          conversationId,
          role: 'assistant',
          content: cleanedText || emptyTurnText(directRun),
          metadata: {
            // `data.agentId` is the agent that ACTUALLY ran — the specialist when JARVIS routed.
            // It used to arrive as `orchestrator` on every routed turn, which is why no stored
            // message could say who answered it.
            agentId: data.agentId || selectedAgent,
            requestedAgentId: data.requested_agent_id ?? undefined,
            routed: data.routed ?? undefined,
            model: data.model || selectedModel,
            // The server's id for this turn. It writes the reply itself when nothing has been
            // saved for the turn within ~10s — which is what happens when the tab is closed
            // mid-turn — and this stamp is how it tells its own write from ours.
            turn_id: data.turn_id ?? streamTurnId ?? undefined,
            responseTimeMs, // Time taken to respond
            productsCount: materialData?.products?.length || 0,
            cachedResponse: false,
            demoData, // Save demo data for DemoAgent
            materialData, // Save material data for Search Agent
            generation_job: assistantMessage.generation_job,
            geminiImageData: pendingGeminiData ?? undefined, // Gemini single-image result merged into this message
            searchSpec: pendingSearchSpec ?? undefined, // Explainable search spec
            followUps: assistantMessage.followUps, // fallback chips, re-derived from the catalog on reload
            nextSteps: assistantMessage.nextSteps, // model-written chips — kept verbatim, they were about THIS turn
          },
        });
      }
      // Auto-approve: the turn's one card is approved as if clicked, capped per typed message so a
      // resume that keeps proposing cannot loop unattended.
      const turnBatch = turnConfirmRef.current;
      if (turnBatch && autoApproveRef.current && autoApproveRoundsRef.current < MAX_AUTO_APPROVE_ROUNDS
        && confirmItems(turnBatch.data).every(autoApprovable)) {
        autoApproveRoundsRef.current += 1;
        await turnBatch.dbId;
        setTimeout(() => { void handleActionApprove(turnBatch.localId, turnBatch.data, true); }, 50);
      }
    } catch (error) {
      console.error('Error executing agent:', error);
      const errText = error instanceof Error ? error.message : 'Unknown error';
      // `looksInsufficientCredits`, not a local regex. This tested `/insufficient credits/i` — with
      // a SPACE — against a body that says `insufficient_credits` with an UNDERSCORE, so it never
      // matched once and the top-up card below has never rendered in its life. What the user got
      // instead was `Error: Agent execution failed: 402 - {"error":"insufficient_credits",...}`.
      const isCreditsError = looksInsufficientCredits(errText);
      // Every OTHER refusal used to print the status and the raw JSON at the user — a 413 for too
      // many attachments read as `Error: Agent execution failed: 413 - {"error":"Too many documents
      // attached: 19 (max 6 per turn)."}` while the function had written that sentence and put it
      // in the body. Prefer the body's own sentence whenever there is one; `null` when there isn't,
      // so nothing is ever lost. NOT a second credits branch: a slug-shaped body is left alone.
      const humanRefusal = isCreditsError ? null : humanEdgeRefusal(errText);
      endRun('failed', isCreditsError ? 'The turn did not run: no credits left.' : (humanRefusal ?? errText));
      const errorMessage: Message = {
        id: `msg-${Date.now()}-error`,
        role: 'assistant',
        content: isCreditsError
          ? 'You have run out of credits, so this turn did not run. Top up and I will pick up where we left off.'
          : (humanRefusal ?? `Error: ${errText}`),
        timestamp: new Date(),
        agentId: selectedAgent,
        insufficientCredits: isCreditsError,
        creditBalance: isCreditsError ? balanceFromCreditsError(errText) : undefined,
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
      endRun('done');
      settleWorkflowsAtTurnEnd();
      activeRunIdRef.current = null;
      // The finished message renders from `messages`; leaving the buffer set would flash the
      // previous answer under the next turn's working panel.
      setStreamingText('');
    }
    // `attachedDocuments` belongs here for the same reason `attachedCatalogPdfs` does — it was
    // simply missed when the readable-document path was added. Without it the closure holds the
    // array from the last render that changed one of the others, so attaching a PDF and pressing
    // send WITHOUT typing hits the empty-composer guard above with a stale empty array: the button
    // is enabled, the click does nothing, and nothing is reported. Typing anything first hid it,
    // because `input` is in this list.
  }, [input, selectedAgent, selectedModel, attachedImages, attachedCatalogPdfs, attachedDocuments, userId, currentConversationId, messages, handleActionApprove]);

  // Keep ref in sync so effects can call the latest handleSendMessage without stale closures
  useEffect(() => {
    handleSendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  // Auto-send initialPrompt once userId is available. Skipped when an explicit
  // quickstart deep-link is present (the flow drives the interaction instead).
  useEffect(() => {
    if (initialPrompt && userId && initialPromptSent.current !== initialPrompt && !initialQuickStart) {
      initialPromptSent.current = initialPrompt;
      setInput(initialPrompt);
      setTimeout(() => { handleSendMessageRef.current(); }, 300);
    }
  }, [userId, initialPrompt, initialQuickStart]);

  // Deep-link: preload image attachment(s) + generation mode once, so a flow or
  // prompt from another page acts on them (e.g. "edit this room photo").
  const deepLinkSeeded = useRef(false);
  useEffect(() => {
    if (deepLinkSeeded.current || !userId) return;
    if (initialImages?.length) setAttachedImages(initialImages.slice(0, AGENT_MAX_IMAGES));
    if (initialGenerationMode) setSelectedGenerationMode(initialGenerationMode);
    deepLinkSeeded.current = true;
  }, [userId, initialImages, initialGenerationMode]);

  // Deep-link: deterministically launch a guided flow by toolkit + label, using
  // the SAME handleQuickStart dispatcher as the in-app UI — so any flow (interior
  // capture, sheet wizard, SEO run, …) is reachable from another page, fully
  // preloaded. Waits for any requested image to land first so a generation
  // form's image field pre-fills from it.
  const deepLinkLaunched = useRef(false);
  useEffect(() => {
    if (deepLinkLaunched.current || !userId || !initialQuickStart) return;
    if (initialImages?.length && attachedImages.length === 0) return; // wait for the seed
    deepLinkLaunched.current = true;
    const tk = TOOLKITS.find((t) => t.id === initialQuickStart.toolkitId);
    const qs = tk?.quick_starts?.find((q) => q.label === initialQuickStart.label);
    if (tk && qs) {
      const seed: Record<string, string> = {
        ...(initialQuickStart.website ? { website_id: initialQuickStart.website } : {}),
        ...(initialQuickStart.keyword ? { keyword: initialQuickStart.keyword } : {}),
      };
      handleQuickStart(qs, tk, undefined, Object.keys(seed).length ? seed : undefined);
    } else console.warn('[AgentHub] Unknown quickstart deep-link:', initialQuickStart);
  }, [userId, initialQuickStart, initialImages, attachedImages, handleQuickStart]);

  // Deep-link: arrived via `?capability=` with no specific action → enable that capability's
  // toolkit + surface its quick-starts (onboarding card) so the user sees what they can do
  // instead of a blank chat. Skipped when a quick-start is firing.
  const toolkitOnboardLaunched = useRef(false);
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
  const [transcribingVoice, setTranscribingVoice] = useState(false);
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

  const handleLoadConversation = useCallback(
    async (conversationId: string) => {
      // This load IS the answer to `?conversation=<this id>`, however it was reached —
      // so the URL update below does not bounce back through the deep-link effect.
      loadedConversationParamRef.current = conversationId;
      setCurrentConversationId(conversationId);
      onConversationChange?.(conversationId);
      // The ROW, not the in-memory list: `conversations` only ever holds the
      // SELECTED agent's conversations, and the one being opened may well belong
      // to another agent — which is the whole reason the agent is adopted below.
      const convo = await agentChatHistoryService.getConversation(conversationId);
      // Hydrate the conversation's saved toolkit set so resuming a chat
      // restores its toolset. Always merges in the always-on Core. Suppress
      // the onboarding card on hydration (the user isn't enabling anything
      // new — they're loading an existing conversation).
      if (convo?.toolkits && convo.toolkits.length > 0) {
        const merged = new Set<string>([...convo.toolkits, ...ALWAYS_ON_TOOLKIT_IDS]);
        setActiveToolkits([...merged]);
      }
      /** A conversation BELONGS to an agent, so opening one selects that agent. */
      const ownerAgent = convo?.agentId && AGENTS.some((a) => a.id === convo.agentId) ? convo.agentId : null;
      if (ownerAgent) {
        adoptedConversationAgentRef.current = ownerAgent;
        setSelectedAgent(ownerAgent);
      }
      setJustEnabledToolkitId(null);
      const msgs = await agentChatHistoryService.getConversationMessages(conversationId);
      // Conversations from before approvals were batched echo each click as a user bubble.
      const confirmTitles = new Set(msgs.map((m) => (m.metadata?.actionConfirmationData as { title?: string } | undefined)?.title).filter(Boolean));
      const isApprovalEcho = (m: (typeof msgs)[number]) => m.role === 'user' && (m.metadata?.hidden === true
        || m.content === RESUME_BUBBLE
        || (m.content.startsWith('▶ ') && confirmTitles.has(m.content.slice(2))));
      setMessages(dropRepeats(
        msgs.map((msg) => ({
          id: msg.id,
          // A restored message IS its row, but say so explicitly rather than letting
          // the delete path infer it from the shape of the id.
          dbId: msg.id,
          role: msg.role,
          content: msg.content,
          hidden: isApprovalEcho(msg) || undefined,
          timestamp: new Date(msg.createdAt),
          agentId: msg.metadata?.agentId as string,
          model: msg.metadata?.model as string,
          images: msg.metadata?.attachedImages as string[] | undefined,
          demoData: msg.metadata?.demoData as any | undefined,
          materialData: msg.metadata?.materialData as any | undefined,
          generation_job: msg.metadata?.generation_job as any | undefined,
          geminiImageData: msg.metadata?.geminiImageData as any | undefined,
          videoData: msg.metadata?.videoData as any | undefined,
          articleData: msg.metadata?.articleData as any | undefined,
          virtualStagingData: msg.metadata?.virtualStagingData as any | undefined,
          materialsBoardData: msg.metadata?.materialsBoardData as any | undefined,
          inspirationData: msg.metadata?.inspirationData as any | undefined,
          heatPumpData: msg.metadata?.heatPumpData as any | undefined,
          heatingCostData: msg.metadata?.heatingCostData as any | undefined,
          interiorCostData: msg.metadata?.interiorCostData as Message['interiorCostData'],
          tileQuantityData: msg.metadata?.tileQuantityData as Message['tileQuantityData'],
          kitchenCostData: msg.metadata?.kitchenCostData as any | undefined,
          tileInstallationData: msg.metadata?.tileInstallationData as any | undefined,
          projectPlanData: msg.metadata?.projectPlanData as any | undefined,
          searchSpec: msg.metadata?.searchSpec as any | undefined,
          followUps: msg.metadata?.followUps as any | undefined,
          nextSteps: msg.metadata?.nextSteps as any | undefined,
          mentionSummaryData: msg.metadata?.mentionSummaryData as any | undefined,
          sourcingOptionsData: msg.metadata?.sourcingOptionsData as any | undefined,
          purchaseOrderCreatedData: msg.metadata?.purchaseOrderCreatedData as any | undefined,
          purchaseOrderSentData: msg.metadata?.purchaseOrderSentData as any | undefined,
          agentResultData: seoCardFromSavedResult(msg.metadata?.agentResultData)
            ? undefined
            : (msg.metadata?.agentResultData as any | undefined),
          llmVisibilityData: msg.metadata?.llmVisibilityData as any | undefined,
          mentionFeedData: msg.metadata?.mentionFeedData as any | undefined,
          mentionTrackingStartedData: msg.metadata?.mentionTrackingStartedData as any | undefined,
          techRadarData: msg.metadata?.techRadarData as any | undefined,
          // Job-research daily digest cards (cron-posted directly into the convo by the dispatcher,
          // so the chunk arrives as `metadata.chunk_type === 'job_findings'` rather than via a streaming chunk)
          jobFindingsData: (msg.metadata?.chunk_type === 'job_findings'
            ? {
                tracked_job_id: msg.metadata.tracked_job_id,
                tracked_job_label: msg.metadata.tracked_job_label,
                discovered_at_window: msg.metadata.discovered_at_window,
                listings: msg.metadata.listings || [],
              }
            : (msg.metadata?.jobFindingsData as any | undefined)),
          seoResearchData: msg.metadata?.seoResearchData as any | undefined,
          seoGenericData: (msg.metadata?.seoGenericData as SEOGenericCardData | undefined)
            ?? seoCardFromSavedResult(msg.metadata?.agentResultData),
          // Agent-streamed sheet/catalog cards are saved to metadata but were omitted
          // from this restore map, so they vanished on conversation reload.
          sheetCanvasData: msg.metadata?.sheetCanvasData as any | undefined,
          actionConfirmationData: msg.metadata?.actionConfirmationData as any | undefined,
          routed: msg.metadata?.routed as boolean | undefined,
          turnId: msg.metadata?.turn_id as string | undefined,
          recovered: msg.metadata?.recovered_by_server === true,
          inputRequestData: msg.metadata?.inputRequestData as InputRequestData | undefined,
          sheetPdfData: msg.metadata?.sheetPdfData as any | undefined,
          quoteData: msg.metadata?.quoteData as any | undefined,
          sceneData: msg.metadata?.sceneData as Message['sceneData'],
          sceneListData: msg.metadata?.sceneListData as Message['sceneListData'],
          catalogData: msg.metadata?.catalogData as any | undefined,
          catalogExtractionData: msg.metadata?.catalogExtractionData as any | undefined,
          catalogImageCandidatesData: msg.metadata?.catalogImageCandidatesData as any | undefined,
        })),
      ));
    },
    [],
  );

  /** Load a specific conversation when navigated with `?conversation=`. */
  useEffect(() => {
    if (!initialConversationId) return;
    if (loadedConversationParamRef.current === initialConversationId) return;
    handleLoadConversation(initialConversationId);
  }, [initialConversationId, handleLoadConversation]);

  const handleNewConversation = useCallback(() => {
    setCurrentConversationId(null);
    setMessages([]);
    clearLiveWork();
    setHiddenArtifactIds([]);
    // Nothing is open, so nothing has been honoured: clicking the notification for the
    // conversation just left must reopen it rather than read as "already there".
    loadedConversationParamRef.current = null;
    onConversationChange?.(null);
    setJustEnabledToolkitId(null);
    // Clear transient per-turn state so a new conversation starts truly blank — no
    // leftover attached image, pinned materials, generation mode, or reasoning steps
    // bleeding in from the previous chat. (There is no response cache; every send calls
    // the agent fresh regardless — this is just UI hygiene.)
    setAttachedImages([]);
    setPinnedMaterials([]);
    setSelectedGenerationMode(null);
    setReasoningSteps([]);
    // Reset to the localStorage default toolkit set (Core + whatever the user
    // last picked in the picker). Doesn't trigger the onboarding card —
    // there's nothing "just enabled".
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem('mk_active_toolkits');
        if (raw) {
          const parsed = JSON.parse(raw) as string[];
          const merged = new Set<string>([...parsed, ...ALWAYS_ON_TOOLKIT_IDS]);
          setActiveToolkits([...merged]);
        } else {
          setActiveToolkits([...ALWAYS_ON_TOOLKIT_IDS]);
        }
      } catch { setActiveToolkits([...ALWAYS_ON_TOOLKIT_IDS]); }
    }
  }, [onConversationChange]);

  const handleDeleteConversation = useCallback(async (conversationId: string) => {
    const confirmed = window.confirm('Are you sure you want to delete this conversation? This cannot be undone.');
    if (!confirmed) return;

    try {
      const success = await agentChatHistoryService.deleteConversation(conversationId);
      if (success) {
        // Remove from local state
        setConversations((prev) => prev.filter((c) => c.id !== conversationId));

        // If we deleted the current conversation, clear the chat
        if (currentConversationId === conversationId) {
          setCurrentConversationId(null);
          setMessages([]);
        }

        toast({
          title: 'Conversation Deleted',
          description: 'The conversation has been permanently deleted.',
        });
      } else {
        throw new Error('Failed to delete');
      }
    } catch (error) {
      console.error('Error deleting conversation:', error);
      toast({
        title: 'Delete Failed',
        description: 'Could not delete the conversation. Please try again.',
        variant: 'destructive',
      });
    }
  }, [currentConversationId, toast]);

  const handleRenameConversation = useCallback(async (conversationId: string, title: string) => {
    const next = title.trim();
    if (!next) return;
    const success = await agentChatHistoryService.renameConversation(conversationId, next);
    if (success) {
      setConversations((prev) => prev.map((c) => c.id === conversationId ? { ...c, title: next } : c));
    }
  }, []);

  const handleTogglePin = useCallback(async (conversationId: string, pinned: boolean) => {
    const success = await agentChatHistoryService.togglePin(conversationId, pinned);
    if (success) {
      const stamp = pinned ? new Date().toISOString() : null;
      setConversations((prev) => prev.map((c) => c.id === conversationId ? { ...c, pinnedAt: stamp } : c));
    }
  }, []);

  // ⌘K / Ctrl-K toggles the conversation manager from anywhere in the Studio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setConvManagerOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Which messages carry a canvas-eligible artifact (the P2 pilot set).
  const getCanvasArtifact = useCallback((m: Message): CanvasArtifact | null => {
    if (m.role !== 'assistant') return null;
    // What the card says it HOLDS, before it is opened. Counts only — anything needing a
    // sentence belongs inside the artifact.
    const count = (n: number | undefined, one: string, many = `${one}s`) =>
      (typeof n === 'number' ? [`${n} ${n === 1 ? one : many}`] : undefined);
    if (m.demoData) return { id: m.id, kind: 'demo', title: 'Demo results', meta: count(Array.isArray(m.demoData.data) ? m.demoData.data.length : undefined, 'item') };
    if (m.heatPumpData) return { id: m.id, kind: 'calc', title: 'Heat-pump sizing' };
    if (m.heatingCostData) return { id: m.id, kind: 'calc', title: 'Heating Cost Comparison' };
    if (m.interiorCostData) return { id: m.id, kind: 'calc', title: 'Interior Design Cost' };
    if (m.tileQuantityData) return { id: m.id, kind: 'calc', title: 'Tile Quantity' };
    // The third calculator. `renderCanvasArtifact` has drawn a KitchenCostResultCard since the day
    // the canvas shipped, and nothing could ever reach it: the canvas only renders a message that
    // got a TAB here, and this branch was missing. Two registries, and the complete-looking one
    // was the decorative one.
    if (m.kitchenCostData) return { id: m.id, kind: 'calc', title: 'Kitchen cost' };
    if (m.tileInstallationData) return { id: m.id, kind: 'calc', title: 'Tile floor plan' };
    if (m.projectPlanData) return { id: m.id, kind: 'calc', title: m.projectPlanData.result?.title || 'Renovation estimate' };
    if (m.sheetPdfData) return { id: m.id, kind: 'sheet', title: m.sheetPdfData.title || 'Presentation sheet' };
    if (m.sheetCanvasData) return { id: m.id, kind: 'sheet', title: m.sheetCanvasData.title || 'Presentation sheet' };
    if (m.sceneData) return { id: m.id, kind: 'scene', title: m.sceneData.name || '3D room' };
    if (m.sceneListData) return { id: m.id, kind: 'scene', title: '3D rooms', meta: count(m.sceneListData.scenes.length, 'room') };
    if (m.quoteData) return { id: m.id, kind: 'quote', title: m.quoteData.quote_number ? `Quote ${m.quoteData.quote_number}` : (m.quoteData.name || 'Quote') };
    if (m.virtualStagingData) return { id: m.id, kind: 'staging', title: 'Virtual staging', preview: m.virtualStagingData.image_url };
    if (m.visualizerData) return { id: m.id, kind: 'render', title: `Surface preview · ${m.visualizerData.product_name}` };
    if (m.materialData?.products && m.materialData.products.length > 0) {
      const lead = m.materialData.products[0];
      const leadImage = lead?.images?.find((img: { isPrimary?: boolean }) => img.isPrimary) || lead?.images?.[0];
      return {
        id: m.id, kind: 'products', preview: leadImage?.url,
        title: m.materialData.title || `${m.materialData.products.length} products`,
        meta: count(m.materialData.products.length, 'product'),
      };
    }
    if (m.generation_job) return { id: m.id, kind: 'render', title: m.generation_job.room_type ? `Room · ${m.generation_job.room_type}` : 'Room generation' };
    if (m.materialsBoardData) return { id: m.id, kind: 'board', title: 'Materials board', preview: m.materialsBoardData.image_url };
    // Video WINS when a message carries both. `renderCanvasArtifact` draws a `<video>` for a
    // gemini message that also has `videoData` — the image was animated — so naming it
    // "Generated image" put a still-image chip on a clip. The deleted inline branch handled
    // that pairing explicitly; the derivation has to.
    if (m.geminiImageData && !m.videoData) return { id: m.id, kind: 'image', title: 'Generated image', preview: m.geminiImageData.image_url };
    if (m.videoData) return { id: m.id, kind: 'video', title: 'Generated video' };
    if (m.inspirationData) return { id: m.id, kind: 'inspiration', title: m.inspirationData.page_title || 'Inspiration board', preview: m.inspirationData.hero_image };
    if (m.techRadarData) return { id: m.id, kind: 'radar', title: 'Tech Radar' };
    if (m.agentResultData) {
      // `primaryListCount` is AgentResultCard's own answer to "which list is this result
      // about" — imported so the card and the table cannot disagree on the number.
      const rows = primaryListCount(m.agentResultData.data);
      return { id: m.id, kind: 'result', title: m.agentResultData.title || 'Result', meta: count(rows, 'row') };
    }
    if (m.jobFindingsData) return { id: m.id, kind: 'jobs', title: m.jobFindingsData.tracked_job_label ? `Jobs · ${m.jobFindingsData.tracked_job_label}` : 'Job findings', meta: count(m.jobFindingsData.listings?.length, 'match', 'matches') };
    if (m.sourcingOptionsData) return { id: m.id, kind: 'sourcing', title: 'Supply options' };
    if (m.purchaseOrderCreatedData) return { id: m.id, kind: 'order', title: 'Purchase orders created' };
    if (m.purchaseOrderSentData) return { id: m.id, kind: 'order', title: m.purchaseOrderSentData.order_number ? `PO ${m.purchaseOrderSentData.order_number}` : 'Purchase order sent' };
    if (m.mentionSummaryData) return { id: m.id, kind: 'mentions', title: 'Mention summary' };
    if (m.llmVisibilityData) return { id: m.id, kind: 'llm', title: 'LLM visibility' };
    if (m.mentionFeedData) return { id: m.id, kind: 'mentions', title: 'Mention feed' };
    if (m.seoResearchData) return { id: m.id, kind: 'seo', title: 'SEO research' };
    // A turn producing three SEO cards used to give the strip three tabs labelled "SEO".
    if (m.seoGenericData) return { id: m.id, kind: 'seo', title: seoCardTitle(m.seoGenericData.type) };
    if (m.articleData) return { id: m.id, kind: 'seo', title: 'SEO article' };
    if (m.catalogExtractionData) return { id: m.id, kind: 'catalog', title: 'Catalog candidates', meta: count(m.catalogExtractionData.candidates?.length, 'candidate') };
    if (m.catalogImageCandidatesData) return { id: m.id, kind: 'catalog', title: m.catalogImageCandidatesData.material_name ? `Images · ${m.catalogImageCandidatesData.material_name}` : 'Catalog images', meta: count(m.catalogImageCandidatesData.candidates?.length, 'image') };
    // A pending question is an artifact. Every branch above is a FINISHED result, which is why a
    // follow-up had nowhere to go but the chat stream (#370, Class D).
    if (m.inputRequestData) return { id: m.id, kind: 'clarify', title: m.inputRequestData.title || 'Needs your input', meta: count(m.inputRequestData.fields?.length, 'question') };
    // …and so is a pending APPROVAL. This one blocks the turn until it is answered, so leaving it
    // in the chat stream alone meant that on a phone — where `canvasPaneVisible` unmounts the chat
    // — the gate the user has to act on was the one thing they could not see.
    if (m.actionConfirmationData) {
      const d = m.actionConfirmationData;
      const items = confirmItems(d);
      const n = items.length;
      // Answered = no longer waiting on the user, so it stops looking like a question.
      if (d.status === 'approved' || d.status === 'declined') {
        const failed = items.filter((i) => i.outcome && !i.outcome.ok).length;
        const title = d.status === 'declined' ? 'Declined'
          : failed > 0 ? `${n - failed} of ${n} done, ${failed} failed`
            : `${d.autoApproved ? 'Auto-approved' : 'Approved'}: ${n > 1 ? `${n} actions` : (d.title || 'action')}`;
        return { id: m.id, kind: 'result', title };
      }
      return { id: m.id, kind: 'confirm', title: n > 1 ? `${n} actions to approve` : (d.title || 'Needs your approval') };
    }
    return null;
  }, []);

  /**
   * What the conversation shows. A closed artifact drops out of BOTH the canvas
   * tab strip and the chat stream — the chip in the stream is the same object as
   * the tab, so closing one and leaving the other is not "closed".
   */
  const visibleMessages = useMemo(
    () => messages.filter((m) => !m.hidden && !hiddenArtifactIds.includes(m.id)),
    [messages, hiddenArtifactIds],
  );

  /**
   * A turn reads as ONE reply. When the agent answered in prose, the result cards its tools
   * produced on the way are attached under that reply instead of standing as rows of their own.
   * A pending approval or question stays in place: it is waiting on the user.
   */
  const turnLayout = useMemo(
    () => layoutTurns(visibleMessages, (m) => getCanvasArtifact(m)?.title ?? null),
    [visibleMessages, getCanvasArtifact],
  );

  /**
   * The runs the canvas draws, oldest first.
   *
   * A workflow run is drawn from its own runtime — its steps are PLANNED, so the user sees
   * what is coming before it happens — and the tool run bound to it is suppressed, or one
   * turn would put two cards on screen: the pipeline, and the tools executing it. A run whose
   * workflow has since been dismissed is drawn normally rather than vanishing with it.
   */
  const displayRuns = useMemo<AgentRunState[]>(() => {
    const fromWorkflows = Object.values(workflows)
      .filter((wf) => wf.status !== 'aborted')
      .map((wf) => {
        const bound = Object.values(runs).find((r) => r.workflow_run_id === wf.run_id);
        return runFromWorkflow(wf, {
          userMessageId: bound?.user_message_id,
          toolkitId: bound?.toolkit_id ?? toolkitForWorkflow(wf.definition_id),
          startedAt: bound?.started_at,
        });
      });
    // Suppress a tool run only when the workflow it belongs to is actually ON SCREEN. Keyed
    // on "the workflow exists", an ABORTED one — filtered out just above — hid its own card
    // AND the tool run underneath it, so the turn had no page at all.
    const drawn = new Set(fromWorkflows.map((r) => r.run_id));
    const standalone = Object.values(runs)
      .filter((r) => !(r.workflow_run_id && drawn.has(r.workflow_run_id)));
    return [...fromWorkflows, ...standalone].sort((a, b) => a.started_at - b.started_at);
  }, [runs, workflows]);

  const runsByUserMessage = useMemo(() => {
    const map = new Map<string, AgentRunState>();
    for (const run of displayRuns) if (run.user_message_id) map.set(run.user_message_id, run);
    return map;
  }, [displayRuns]);

  /** The canvas tab strip, one entry per TURN rather than per message. */
  const canvasGroups = useMemo(() => {
    const groups: CanvasArtifactGroup[] = [];
    let members: CanvasArtifact[] | null = null;
    for (const m of visibleMessages) {
      if (m.role === 'user') {
        members = null;
        // The turn's RUN opens its page: how the work happened, with whatever it produced
        // behind it. A turn that produced nothing still gets a page, which is the whole
        // point — 21 direct-run quick-starts finish with a cheerful "done" over an empty
        // canvas, and that is now a page saying what ran and what it returned.
        const run = runsByUserMessage.get(m.id);
        if (run) {
          const member: CanvasArtifact = { id: `run:${run.run_id}`, kind: 'run', title: runTabTitle(run) };
          members = [member];
          groups.push({ id: member.id, kind: member.kind, title: member.title, members });
        }
        continue;
      }
      const artifact = getCanvasArtifact(m);
      if (!artifact) continue;
      if (!members) {
        members = [];
        groups.push({ id: artifact.id, kind: artifact.kind, title: artifact.title, members });
      }
      members.push(artifact);
    }
    // A run with no user message of its own — a wizard booted from a quick-start, which
    // renders its first form before anything is sent — is still a page.
    for (const run of displayRuns) {
      if (run.user_message_id && runsByUserMessage.get(run.user_message_id) === run
          && visibleMessages.some((m) => m.id === run.user_message_id)) continue;
      const member: CanvasArtifact = { id: `run:${run.run_id}`, kind: 'run', title: runTabTitle(run) };
      groups.push({ id: member.id, kind: member.kind, title: member.title, members: [member] });
    }
    return groups.map((g) => {
      const lead = g.members[g.members.length - 1];
      return { ...g, id: lead.id, kind: lead.kind, title: lead.title };
    });
  }, [visibleMessages, getCanvasArtifact, runsByUserMessage, displayRuns]);

  /**
   * Every page the strip can show, flattened. Includes run pages — the tab-validity effect
   * below reads this list, so a run missing from it would be a tab you cannot land on.
   */
  const canvasArtifacts = useMemo(
    () => canvasGroups.flatMap((g) => g.members),
    [canvasGroups],
  );

  /**
   * What the conversation has actually PRODUCED — runs excluded.
   *
   * `canvasArtifacts` carries a `run:` member for every turn, because the modal has to be able
   * to land on one. Counting those as artifacts made a conversation of pure prose announce
   * "Artifacts 3" and offer a menu of "How it ran" entries — the exact state the header control
   * exists to stay out of. A run is reached from its line in the stream, not from this list.
   */
  const producedArtifacts = useMemo(
    () => canvasArtifacts.filter((a) => a.kind !== 'run'),
    [canvasArtifacts],
  );
  const producedGroups = useMemo(
    () => canvasGroups.filter((g) => g.members.some((m) => m.kind !== 'run')),
    [canvasGroups],
  );

  // Close an artifact from this conversation's view. The saved entry is untouched.
  const handleCloseArtifact = useCallback((id: string) => {
    setHiddenArtifactIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    toast({
      title: 'Closed in chat',
      description: 'Still saved — it comes back when you reload this conversation.',
    });
  }, [toast]);

  /**
   * Delete the entry behind a canvas tab for good.
   *
   * The row is the thing being deleted, so it is deleted FIRST and the view follows —
   * dropping it locally on a failed delete would show the operator a conversation the
   * next reload contradicts.
   */
  const handleDeleteArtifact = useCallback(async (id: string) => {
    const message = messages.find((m) => m.id === id);
    if (!message) return;
    const confirmed = window.confirm('Delete this entry permanently? It will be removed from this conversation for good.');
    if (!confirmed) return;

    // No row: this artifact was never persisted (no conversation yet, or the save
    // failed), so dropping it from the thread IS the whole delete.
    if (message.dbId) {
      const result = await agentChatHistoryService.deleteMessage(message.dbId);
      if (result === 'error') {
        toast({
          title: 'Could not delete',
          description: 'The entry is still saved. Try again.',
          variant: 'destructive',
        });
        return;
      }
    }

    setMessages((prev) => prev.filter((m) => m.id !== id));
    setHiddenArtifactIds((prev) => prev.filter((x) => x !== id));
    toast({ title: 'Entry deleted' });
  }, [messages, toast]);

  // Reset the canvas when switching conversations.
  useEffect(() => {
    // The first send of a new chat ADOPTS the id it just created: same thread, and wiping here
    // would drop the run that send is feeding mid-stream.
    if (currentConversationId && adoptedConversationIdRef.current === currentConversationId) {
      adoptedConversationIdRef.current = null;
      return;
    }
    setActiveCanvasId(null);
    setHiddenArtifactIds([]);
    // Runs and workflows are live state for THIS thread's turns; a reloaded conversation
    // replays its messages, not its streams.
    clearLiveWork();
    yieldedRunsRef.current = new Set();
  }, [currentConversationId, clearLiveWork]);

  /** PRODUCING something opens it. Starting a turn does not. */
  const yieldedRunsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const run of displayRuns) {
      // WAIT FOR THE TURN TO FINISH. Opening on the first artifact a stream emits gets two
      // things wrong at once: "generate an SEO article" would open on the research card and,
      // being once-per-run, never advance to the article — and a Radix dialog makes what is
      // behind it inert, so a modal thrown up mid-turn hides every later message, silences the
      // composer, and covers an approve/decline gate for the rest of the run.
      if (run.status === 'running') continue;
      if (yieldedRunsRef.current.has(run.run_id)) continue;
      const group = canvasGroups.find((g) => g.members.some((m) => m.id === `run:${run.run_id}`));
      const produced = group?.members.filter((m) => m.kind !== 'run') ?? [];
      if (produced.length === 0) continue;
      yieldedRunsRef.current.add(run.run_id);
      // A record card the reply already summarises stays a chip: the modal would take the
      // composer's focus, so the user's next Enter lands on the dialog instead of sending.
      if (produced[produced.length - 1].kind === 'result') continue;
      setActiveCanvasId(produced[produced.length - 1].id);
    }
  }, [canvasGroups, displayRuns]);

  /**
   * Keep the open artifact valid — and CLOSE when it goes.
   *
   * Deliberately not "fall back to the newest": that is what the tab strip did, and a strip
   * always has something selected. A modal that re-points itself at an unrelated artifact when
   * you delete the one you were reading is a modal that opened itself.
   */
  useEffect(() => {
    setActiveCanvasId((prev) => (prev && canvasArtifacts.some((a) => a.id === prev) ? prev : null));
  }, [canvasArtifacts]);

  // Open an artifact over the conversation (from a chat chip, a run line, or the header list).
  const focusCanvas = useCallback((id: string) => {
    setActiveCanvasId(id);
  }, []);

  // Attach a temporary catalog source PDF straight from chat. Reuses the exact
  // same upload path as the admin builder (catalogsService.uploadSourcePdf →
  // catalog_source_pdfs row), then prefills an instruction so the agent attaches
  // it (attach_catalog_pdfs) and extracts — keeping the admin and agent flows
  // identical. The PDF is NOT digested into the product DB.

  const currentAgent = AGENTS.find((a) => a.id === selectedAgent);

  /** Which agent actually produced a message. */
  const agentForMessage = useCallback(
    (m: Message) => AGENTS.find((a) => a.id === m.agentId) ?? currentAgent,
    [currentAgent],
  );

  /** True when this message was answered by a specialist the orchestrator picked. */
  const wasRoutedMessage = useCallback((m: Message) => {
    if (m.role !== 'assistant') return false;
    if (typeof m.routed === 'boolean') return m.routed;
    // Older messages predate the `routed` flag: infer it from the ids.
    const a = AGENTS.find((x) => x.id === m.agentId);
    return !!a && a.name !== 'JARVIS' && a.id !== selectedAgent;
  }, [selectedAgent]);
  const currentConversationTitle = conversations.find((c) => c.id === currentConversationId)?.title;

  // Async multi-model room-generation grid (ProgressiveImageGrid, self-polling).
  // Shared verbatim by the inline chat branch and the canvas so the full grid +
  // all its per-image actions (VR / video / staging / lighting / materials board /
  // save to moodboard / find materials / edit) render identically in both places.
  const renderGenerationGrid = (message: Message): React.ReactNode => (
    <ProgressiveImageGrid
      jobId={message.generation_job.job_id}
      modelCount={message.generation_job.model_count}
      models={message.generation_job.models}
      workspaceId={workspaceId}
      roomType={message.generation_job.room_type}
      onImageClick={(url, name) => setLightboxImage({ url, name })}
      onOpenIn3D={can3D ? (imageUrl) => void handleOpenIn3D(imageUrl, 'render') : undefined}
      openingIn3D={openingIn3D}
      onGenerateVideo={(imageUrl, videoType, vm) => handleGenerateVideo(imageUrl, message, videoType, vm ?? videoModel)}
      onGenerateMaterialsBoard={(imageUrl, boardMode) => handleGenerateMaterialsBoard(imageUrl, boardMode, message)}
      onGenerateVirtualStaging={(imageUrl, params) => handleGenerateVirtualStaging(imageUrl, params)}
      onEditImage={(imageUrl) => {
        // One-click modal actions (lighting variant, empty the room) auto-submit; anything
        // else opens the edit builder.
        const direct = decodeDirectEditAction(imageUrl);
        if (direct) {
          setAttachedImages([direct.imageUrl]);
          setSelectedGenerationMode(direct.mode);
          setInput(direct.prompt);
          setTimeout(() => { handleSendMessageRef.current(); }, 100);
          return;
        }
        setAttachedImages([imageUrl]);
        setSelectedGenerationMode('image-edit');
        setGeminiEditRoomType(message.generation_job?.room_type || null);
        setGeminiEditStyle(message.generation_job?.style || null);
        setShowGeminiEditModal(true);
      }}
      onAskJARVIS={(segment) => {
        const prompt = `Find products similar to this material zone from my 3D render: ${segment.material_type}, ${segment.finish} finish${segment.crop_storage_url ? `. Image: ${segment.crop_storage_url}` : ''}`;
        setInput(prompt);
        setTimeout(async () => { await handleSendMessage(); }, 100);
      }}
      onFindMaterial={(segment) => {
        const cropUrl = segment.crop_data_url || segment.crop_storage_url;
        if (cropUrl) setAttachedImages([cropUrl]);
        const prompt = `Find this exact material using all available search methods. Zone analysis: ${segment.label} — material type: ${segment.material_type}, finish: ${segment.finish}, dominant color: ${segment.dominant_color}, confidence: ${Math.round((segment.confidence ?? 0) * 100)}%. Identify and return matching products from our catalog with full similarity scoring across all dimensions.`;
        setInput(prompt);
        setTimeout(async () => { await handleSendMessage(); }, 100);
      }}
      pendingReplacement={pendingReplacement}
      onZoneSelectedForReplacement={() => setPendingReplacement(null)}
    />
  );

  // Bespoke "data cards" (jobs / sourcing / POs / mentions / SEO / catalog). Extracted so the
  // SAME markup renders on the canvas AND inline. The trailing markdown content stays in
  // the chat stream; this returns only the card body.
  const renderDataCardBody = (message: Message): React.ReactNode => {
    if (message.jobFindingsData) {
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="flex items-center justify-between mb-1">
            <div>
              <div className="text-xs text-muted-foreground">{message.jobFindingsData.discovered_at_window === 'last_24h' ? 'Daily job digest · last 24 hours' : `Recent matches · ${message.jobFindingsData.discovered_at_window}`}</div>
              <div className="text-sm font-medium mt-0.5">{message.jobFindingsData.tracked_job_label || 'Job findings'}</div>
            </div>
            <div className="text-2xl font-light text-foreground">
              {message.jobFindingsData.listings.length}
              <span className="text-xs text-muted-foreground ml-1">{message.jobFindingsData.listings.length === 1 ? 'match' : 'matches'}</span>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground mb-3">New roles matching this saved search. Open one to apply, or flag a bad fit so future digests get sharper.</p>
          {message.jobFindingsData.listings.length === 0 ? (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
              No new matches in this window — nothing to review yet. I'll keep watching and surface fresh roles as they appear.
            </div>
          ) : (
          <div className="space-y-2">
            {message.jobFindingsData.listings.slice(0, 8).map((l, idx) => (
              <div key={l.id || `${idx}-${l.url}`} className="bg-muted/40 rounded-md p-2.5 border border-border">
                <div className="flex items-start justify-between gap-2">
                  <a
                    href={safeHref(l.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-medium text-primary hover:underline inline-flex items-start gap-1 min-w-0"
                  >
                    <span className="line-clamp-1">{l.title || '(untitled role)'}</span>
                  </a>
                  {l.id && (
                    <button
                      type="button"
                      title="Wrong match? Tell the classifier"
                      onClick={async () => {
                        const reason = window.prompt(
                          `Why is "${l.title || 'this listing'}" a wrong match?`,
                          '',
                        );
                        if (reason === null) return;
                        try {
                          const { jobResearchService } = await import('@/services/jobResearchService');
                          await jobResearchService.correctMatch(l.id!, 'mismatch', reason || undefined);
                          window.alert('Thanks — the classifier will mirror this judgment on the next refresh.');
                        } catch (e: unknown) {
                          window.alert('Failed to record correction: ' + String(e));
                        }
                      }}
                      className="text-[11px] text-muted-foreground hover:text-red-600 dark:hover:text-red-400 shrink-0 px-1"
                    >
                      ⚠ wrong fit
                    </button>
                  )}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                  <span>{l.company || 'Company not listed'}</span>
                  {l.location && <span>· {l.location}</span>}
                  {l.is_remote && <span className="text-emerald-600 dark:text-emerald-400">· Remote</span>}
                  {(l.salary_min || l.salary_max) && (
                    <span>
                      · {l.salary_currency || ''}
                      {l.salary_min ? formatNumber(l.salary_min) : ''}
                      {l.salary_min && l.salary_max ? '–' : ''}
                      {l.salary_max ? formatNumber(l.salary_max) : (l.salary_min ? '+' : '')}
                    </span>
                  )}
                  {l.source && <span className="text-muted-foreground/70">· via {l.source.replace(/_/g, ' ')}</span>}
                  {l.employment_type && <span className="bg-muted border border-border rounded-full px-2 py-0.5 text-[10px]">{l.employment_type.replace(/_/g, ' ')}</span>}
                  {l.posted_at && <span>· {formatDate(l.posted_at)}</span>}
                </div>
                {(l.seniority || l.description_excerpt || l.match_note) && (
                  <details className="group mt-1.5">
                    <summary className="cursor-pointer list-none text-[11px] text-primary hover:underline">Details</summary>
                    <div className="mt-1 space-y-1 text-xs">
                      {l.seniority && (
                        <span className="inline-block bg-muted border border-border rounded-full px-2 py-0.5 text-[10px] capitalize">{l.seniority}</span>
                      )}
                      {l.description_excerpt && (
                        <p className="text-muted-foreground leading-relaxed whitespace-pre-wrap">{l.description_excerpt}</p>
                      )}
                      {l.match_note && (
                        <p className="text-muted-foreground"><span className="text-foreground">Why it matched:</span> {l.match_note}</p>
                      )}
                    </div>
                  </details>
                )}
              </div>
            ))}
            {message.jobFindingsData.listings.length > 8 && (
              <div className="text-xs text-muted-foreground text-center pt-1">
                + {message.jobFindingsData.listings.length - 8} more
              </div>
            )}
          </div>
          )}
          <div className="text-[11px] text-muted-foreground mt-3">
            Tip: ask "show me the rest" or "find more like #2" to dig in.
          </div>
        </div>
      );
    }
    if (message.sourcingOptionsData) {
      const so = message.sourcingOptionsData;
      const sell = so.result?.sell_price;
      const warehouseOpts: any[] = so.result?.options?.warehouse || [];
      const inboundOpts: any[] = so.result?.options?.inbound_po || [];
      const supplierOpts: any[] = so.result?.options?.supplier || [];
      const hasMarketplace = so.counts?.marketplace != null;
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="text-xs text-muted-foreground mb-0.5">
            Supply options · quantity {so.quantity}
            {sell?.final_sell != null && (
              <span> · sell ref {sell.final_sell} {sell.currency || ''}</span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mb-2">Where this quantity can be filled from — stock already on hand, units already inbound on a PO, or suppliers to order from.</p>
          <div className={`grid ${hasMarketplace ? 'grid-cols-4' : 'grid-cols-3'} gap-3 text-center`}>
            <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.warehouse ?? 0}</div><div className="text-[11px] text-muted-foreground">In warehouse</div></div>
            <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.inbound_po ?? 0}</div><div className="text-[11px] text-muted-foreground">Inbound on PO</div></div>
            <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.supplier ?? 0}</div><div className="text-[11px] text-muted-foreground">Order from supplier</div></div>
            {hasMarketplace && (
              <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.marketplace ?? 0}</div><div className="text-[11px] text-muted-foreground">Marketplace</div></div>
            )}
          </div>
          {warehouseOpts.length > 0 && (
            <details className="group rounded-lg border border-border bg-muted/40 mt-3">
              <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
                <span className="font-medium">In warehouse</span>
                <span className="text-xs text-muted-foreground">{warehouseOpts.length} location{warehouseOpts.length === 1 ? '' : 's'}</span>
              </summary>
              <div className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
                {warehouseOpts.map((w: any, i: number) => (
                  <div key={i} className="flex justify-between gap-2 border-t border-border/60 pt-1 first:border-0 first:pt-0">
                    <span>{w.warehouse_name || 'Warehouse'}</span>
                    <span className="text-muted-foreground text-right">
                      {w.available_qty != null ? `${w.available_qty} free` : ''}
                      {w.covers_destination ? ` · ${w.covers_destination}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
          {inboundOpts.length > 0 && (
            <details className="group rounded-lg border border-border bg-muted/40 mt-2">
              <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
                <span className="font-medium">Inbound on PO</span>
                <span className="text-xs text-muted-foreground">{inboundOpts.length} order{inboundOpts.length === 1 ? '' : 's'}</span>
              </summary>
              <div className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
                {inboundOpts.map((p: any, i: number) => (
                  <div key={i} className="flex justify-between gap-2 border-t border-border/60 pt-1 first:border-0 first:pt-0">
                    <span>{p.order_number || (p.order_id ? `PO #${String(p.order_id).slice(0, 8)}` : 'PO')}</span>
                    <span className="text-muted-foreground text-right">
                      {p.uncommitted_qty != null ? `${p.uncommitted_qty} inbound` : ''}
                      {p.expected_at ? ` · ETA ${formatDate(p.expected_at)}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
          {supplierOpts.length > 0 && (
            <div className="mt-3 space-y-1">
              <div className="text-[11px] text-muted-foreground">Suppliers who can fulfil (★ = preferred), with unit cost and lead time:</div>
              {supplierOpts.slice(0, 5).map((s: any, i: number) => (
                <div key={i} className="flex justify-between gap-2 text-xs bg-muted/40 border border-border rounded-md px-2.5 py-1.5">
                  <span>{s.supplier_name || 'Supplier'}{s.is_preferred ? ' ★' : ''}</span>
                  <span className="text-muted-foreground text-right">
                    {s.cost != null ? `${s.cost} ${s.currency || ''}` : 'price on request'}
                    {s.lead_time_days != null ? ` · ${s.lead_time_days}d lead` : ''}
                    {s.moq != null ? ` · MOQ ${s.moq}${s.meets_moq === false ? ' (short)' : ''}` : ''}
                    {s.availability ? ` · ${s.availability}` : ''}
                    {s.valid_until ? ` · until ${formatDate(s.valid_until)}` : ''}
                  </span>
                </div>
              ))}
              {supplierOpts.length > 5 && (
                <div className="text-xs text-muted-foreground text-center pt-1">+ {supplierOpts.length - 5} more</div>
              )}
            </div>
          )}
        </div>
      );
    }
    if (message.purchaseOrderCreatedData) {
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="text-xs text-muted-foreground mb-2">Sourcing committed</div>
          <div className="text-sm text-foreground">Created {message.purchaseOrderCreatedData.purchase_orders_created} draft purchase order{message.purchaseOrderCreatedData.purchase_orders_created === 1 ? '' : 's'} and reserved {message.purchaseOrderCreatedData.allocations_created} allocation{message.purchaseOrderCreatedData.allocations_created === 1 ? '' : 's'} of stock.</div>
          {(message.purchaseOrderCreatedData.orders || []).length > 0 && (
            <div className="mt-3 space-y-1">
              {message.purchaseOrderCreatedData.orders.map((o, i) => (
                <div key={o.order_id || i} className="flex justify-between gap-2 text-xs bg-muted/40 border border-border rounded-md px-2.5 py-1.5">
                  <span className="text-muted-foreground">Draft PO {o.order_id ? `#${String(o.order_id).slice(0, 8)}` : `#${i + 1}`}</span>
                  <span className="text-foreground">{o.subtotal_net != null ? o.subtotal_net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</span>
                </div>
              ))}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground mt-2">The POs are still drafts — review and send them to the supplier when you're ready.</p>
        </div>
      );
    }
    if (message.purchaseOrderSentData) {
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="text-xs text-muted-foreground mb-2">Purchase order sent to the supplier</div>
          <div className="space-y-1 text-sm text-foreground">
            <div><span className="text-muted-foreground">PO number:</span> {message.purchaseOrderSentData.order_number}</div>
            {message.purchaseOrderSentData.recipient && <div><span className="text-muted-foreground">Sent to:</span> {message.purchaseOrderSentData.recipient}</div>}
            {message.purchaseOrderSentData.pdf_url && <a href={safeHref(message.purchaseOrderSentData.pdf_url)} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">Open PDF</a>}
          </div>
        </div>
      );
    }
    if (message.mentionSummaryData) {
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="text-xs text-muted-foreground mb-0.5">
            Mention summary · last {message.mentionSummaryData.days} days
          </div>
          {message.mentionSummaryData.summary?.latest_at && (
            <div className="text-[11px] text-muted-foreground mb-0.5">last mentioned {formatDate(message.mentionSummaryData.summary.latest_at)}</div>
          )}
          <p className="text-[11px] text-muted-foreground mb-2">How often this subject was written about lately, and how the coverage felt.</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-muted/40 border border-border rounded-md p-2">
              <div className="text-xs text-muted-foreground">Total</div>
              <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.total_count ?? 0}</div>
            </div>
            <div className="bg-muted/40 border border-border rounded-md p-2">
              <div className="text-xs text-emerald-600 dark:text-emerald-400">Positive</div>
              <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.by_sentiment?.positive ?? 0}</div>
            </div>
            <div className="bg-muted/40 border border-border rounded-md p-2">
              <div className="text-xs text-muted-foreground">Neutral</div>
              <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.by_sentiment?.neutral ?? 0}</div>
            </div>
            <div className="bg-muted/40 border border-border rounded-md p-2">
              <div className="text-xs text-red-600 dark:text-red-400">Negative</div>
              <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.by_sentiment?.negative ?? 0}</div>
            </div>
            {message.mentionSummaryData.summary?.sentiment_avg != null && (
              <div className="bg-muted/40 border border-border rounded-md p-2">
                <div className="text-xs text-muted-foreground">Avg sentiment</div>
                <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary.sentiment_avg.toFixed(2)}</div>
              </div>
            )}
          </div>
          {(message.mentionSummaryData.summary?.top_outlets || []).length > 0 && (
            <div className="mt-3">
              <div className="text-xs text-muted-foreground mb-1">Outlets covering it most (domain · mentions)</div>
              <div className="flex flex-wrap gap-1">
                {message.mentionSummaryData.summary.top_outlets.slice(0, 6).map((o: any) => (
                  <span key={o.domain} className="text-[11px] bg-muted border border-border rounded-full px-2 py-0.5">
                    {o.domain} · {o.count}
                  </span>
                ))}
              </div>
            </div>
          )}
          <a
            href={`/admin/materials-data?productId=${message.mentionSummaryData.product_id}`}
            className="text-xs text-primary hover:underline mt-3 inline-block"
          >Open Mentions tab →</a>
        </div>
      );
    }
    if (message.llmVisibilityData) {
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="text-xs text-muted-foreground mb-0.5">
            LLM visibility{message.llmVisibilityData.subject_label ? ` · ${message.llmVisibilityData.subject_label}` : ''}
            {message.llmVisibilityData.forced ? ' · fresh probe' : ''}
          </div>
          <p className="text-[11px] text-muted-foreground mb-2">How AI assistants (ChatGPT, Gemini, Claude and others) talk about this subject when asked — how often it comes up, and where it ranks.</p>
          {!message.llmVisibilityData.snapshot?.present ? (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">No AI-assistant probes have run yet — once they do, you'll see how often each model mentions this and who it names alongside.</div>
          ) : (
            <>
              <div className={`grid ${message.llmVisibilityData.snapshot.total_probes != null ? 'grid-cols-3' : 'grid-cols-2'} gap-3`}>
                <div className="bg-muted/40 border border-border rounded-md p-2">
                  <div className="text-xs text-muted-foreground">Share of voice</div>
                  <div className="text-2xl font-medium text-foreground">
                    {Math.round((message.llmVisibilityData.snapshot.share_of_voice || 0) * 100)}%
                  </div>
                </div>
                <div className="bg-muted/40 border border-border rounded-md p-2">
                  <div className="text-xs text-muted-foreground">Average rank</div>
                  <div className="text-2xl font-medium text-foreground">
                    {message.llmVisibilityData.snapshot.avg_position
                      ? `#${message.llmVisibilityData.snapshot.avg_position.toFixed(1)}`
                      : 'not ranked'}
                  </div>
                </div>
                {message.llmVisibilityData.snapshot.total_probes != null && (
                  <div className="bg-muted/40 border border-border rounded-md p-2">
                    <div className="text-xs text-muted-foreground">Total probes</div>
                    <div className="text-2xl font-medium text-foreground">{message.llmVisibilityData.snapshot.total_probes}</div>
                  </div>
                )}
              </div>
              {message.llmVisibilityData.snapshot.per_model && (
                <div className="mt-3 space-y-1 text-xs">
                  <div className="text-[11px] text-muted-foreground">Per model — times it was mentioned out of probes run:</div>
                  {Object.entries(message.llmVisibilityData.snapshot.per_model).map(([model, stats]: any) => (
                    <details key={model} className="group rounded-lg border border-border bg-muted/40">
                      <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
                        <span className="font-medium">{model}</span>
                        <span className="text-xs text-muted-foreground">{stats.mentioned}/{stats.probes} mentions</span>
                      </summary>
                      <div className="px-2.5 pb-2.5 pt-0.5 space-y-2 text-xs">
                        {Array.isArray(stats.positions) && stats.positions.length > 0 ? (
                          <div className="text-muted-foreground">Ranks: {stats.positions.join(', ')}</div>
                        ) : (
                          <div className="text-muted-foreground">No ranked positions recorded.</div>
                        )}
                        {Array.isArray(stats.samples) && stats.samples.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] text-muted-foreground">What {model} actually said:</div>
                            {stats.samples.map((s: any, si: number) => (
                              <div key={si} className="rounded-md border border-border bg-background/60 p-2">
                                <div className="flex items-center gap-2 mb-1">
                                  {s.template && <span className="text-[10px] text-muted-foreground">{s.template}</span>}
                                  {s.mentioned
                                    ? <span className="text-[10px] text-emerald-600 dark:text-emerald-400">mentioned{s.position ? ` · #${s.position}` : ''}</span>
                                    : <span className="text-[10px] text-muted-foreground">not mentioned</span>}
                                  {s.sentiment && <span className="text-[10px] text-muted-foreground">· {s.sentiment}</span>}
                                </div>
                                {s.response && <p className="text-muted-foreground leading-relaxed whitespace-pre-wrap">{s.response}</p>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  ))}
                </div>
              )}
              {message.llmVisibilityData.trend?.change?.avg_position != null && (
                <div className="mt-3 text-xs text-muted-foreground">
                  {/* A smaller rank number is better, so a negative delta is good news. */}
                  Over {message.llmVisibilityData.trend.days} days ·{' '}
                  {message.llmVisibilityData.trend.change.avg_position < 0
                    ? `improved ${Math.abs(message.llmVisibilityData.trend.change.avg_position).toFixed(1)} ranks`
                    : `slipped ${message.llmVisibilityData.trend.change.avg_position.toFixed(1)} ranks`}
                  {' · '}
                  {(message.llmVisibilityData.trend.change.share_of_voice >= 0 ? '+' : '')}
                  {Math.round(message.llmVisibilityData.trend.change.share_of_voice * 100)} pts share of voice
                  {' · '}{message.llmVisibilityData.trend.change.runs_compared} runs
                </div>
              )}
              {message.llmVisibilityData.snapshot.sentiment?.score != null && (
                <div className="mt-2 text-xs text-muted-foreground">
                  How they talk about it: <strong className="text-foreground">
                    {message.llmVisibilityData.snapshot.sentiment.score > 0 ? '+' : ''}
                    {message.llmVisibilityData.snapshot.sentiment.score.toFixed(2)}
                  </strong>{' '}
                  ({message.llmVisibilityData.snapshot.sentiment.positive} positive ·{' '}
                  {message.llmVisibilityData.snapshot.sentiment.neutral} neutral ·{' '}
                  {message.llmVisibilityData.snapshot.sentiment.negative} negative, over the answers
                  that actually named it)
                </div>
              )}
              {!!message.llmVisibilityData.snapshot.citations?.probes_with_citations && (
                <div className="mt-2 text-xs text-muted-foreground">
                  {!!message.llmVisibilityData.snapshot.citations.ghost_citations && (
                    <div className="text-foreground">
                      {message.llmVisibilityData.snapshot.citations.ghost_citations} answer(s) cited
                      one of your pages as a source <em>without naming you</em>.
                    </div>
                  )}
                  {!!message.llmVisibilityData.snapshot.citations.undecidable_no_homepage_domain && (
                    // Undecidable is not zero, and saying "zero" here would be a lie the
                    // operator has no way to check.
                    <div>
                      Citations can't be matched to you until this subject has a homepage domain set.
                    </div>
                  )}
                  {message.llmVisibilityData.snapshot.citations.top_cited_domains?.length > 0 && (
                    <div className="mt-1">
                      Sources the answers cited:{' '}
                      {message.llmVisibilityData.snapshot.citations.top_cited_domains
                        .slice(0, 5).map(([d, c]: any) => `${d} (${c})`).join(', ')}
                    </div>
                  )}
                </div>
              )}
              {message.llmVisibilityData.snapshot.top_competitors && message.llmVisibilityData.snapshot.top_competitors.length > 0 && (
                <div className="mt-3">
                  <div className="text-xs text-muted-foreground mb-1">Named alongside it most often (rivals the models bring up)</div>
                  <div className="flex flex-wrap gap-1">
                    {message.llmVisibilityData.snapshot.top_competitors.slice(0, 8).map(([name, count]: any) => (
                      <span key={String(name)} className="text-[11px] bg-muted border border-border rounded-full px-2 py-0.5">
                        {String(name)} · {count}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      );
    }
    if (message.mentionFeedData) {
      return (
        <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
          <div className="text-xs text-muted-foreground mb-0.5">
            Mention feed{message.mentionFeedData.sentiment_filter ? ` · ${message.mentionFeedData.sentiment_filter}` : ''} · last {message.mentionFeedData.days} days
          </div>
          <p className="text-[11px] text-muted-foreground mb-2">The individual articles and posts that mention this subject — newest first. Open one to read the source.</p>
          {message.mentionFeedData.rows.length === 0 ? (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">Nothing matches this filter yet{message.mentionFeedData.sentiment_filter ? ` for ${message.mentionFeedData.sentiment_filter} coverage` : ''} — try widening the time range or clearing the sentiment filter.</div>
          ) : (
            <ul className="divide-y divide-border">
              {message.mentionFeedData.rows.slice(0, 10).map((r) => (
                <li key={r.id} className="py-2">
                  <details className="group">
                    <summary className="cursor-pointer list-none">
                      <a
                        href={safeHref(r.url)} target="_blank" rel="noopener noreferrer"
                        className="text-sm text-primary hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >{r.title || r.url}</a>
                      <div className="text-xs text-muted-foreground">
                        {r.outlet_name || r.outlet_domain}
                        {r.sentiment ? ` · ${r.sentiment}` : ''}
                        {r.published_at ? ` · ${formatDate(r.published_at)}` : ''}
                      </div>
                    </summary>
                    <div className="pt-1 space-y-1 text-xs">
                      {r.is_anomaly && (
                        <span className="inline-block text-amber-600 dark:text-amber-400 bg-muted border border-border rounded-full px-2 py-0.5">anomaly</span>
                      )}
                      {r.excerpt && <p className="text-muted-foreground">{r.excerpt}</p>}
                      {(r.author || r.outlet_type || r.sentiment_score != null) && (
                        <div className="flex items-center gap-2 flex-wrap text-muted-foreground">
                          {r.author && <span>By {r.author}</span>}
                          {r.outlet_type && <span className="bg-muted border border-border rounded-full px-2 py-0.5">{r.outlet_type}</span>}
                          {r.sentiment_score != null && <span>score {r.sentiment_score}</span>}
                        </div>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }
    if (message.seoResearchData) return <SEOResearchCard data={message.seoResearchData} />;
    if (message.seoGenericData) return <SEOGenericCard data={message.seoGenericData} />;
    if (message.catalogExtractionData) {
      return (
        <CatalogExtractionCandidatesCard
          catalogId={message.catalogExtractionData.catalog_id}
          query={message.catalogExtractionData.query}
          candidates={message.catalogExtractionData.candidates}
        />
      );
    }
    if (message.catalogImageCandidatesData) {
      return (
        <CatalogImageCandidatesCard
          catalogId={message.catalogImageCandidatesData.catalog_id}
          sectionId={message.catalogImageCandidatesData.section_id}
          materialId={message.catalogImageCandidatesData.material_id}
          materialName={message.catalogImageCandidatesData.material_name}
          candidates={message.catalogImageCandidatesData.candidates}
        />
      );
    }
    return null;
  };

  /** The artifact's line in the chat — derived, never typed out. */
  /** True when the message bubble would say exactly what the card under it already says. */
  const bubbleRepeatsTheCard = (message: Message): boolean => {
    const artifact = getCanvasArtifact(message);
    if (!artifact) return false;
    const prose = normalizeContent(message.content).trim();
    return prose === '' || prose === artifact.title.trim() || ARTIFACT_PLACEHOLDER.test(prose);
  };

  const renderArtifactCard = (message: Message): React.ReactNode => {
    const artifact = getCanvasArtifact(message);
    if (!artifact) return null;
    return (
      <ArtifactCard
        artifact={artifact}
        active={activeCanvasId === artifact.id}
        onOpen={() => focusCanvas(artifact.id)}
        onCloseArtifact={handleCloseArtifact}
        onDeleteArtifact={handleDeleteArtifact}
      />
    );
  };

  const renderTurnCards = (reply: Message): React.ReactNode => {
    if (reply.role !== 'assistant') return null;
    const cards = [reply, ...(turnLayout.attached.get(reply.id) ?? [])].filter((m) => getCanvasArtifact(m));
    if (cards.length === 0) return null;
    return (
      <div className="mt-3 flex flex-col items-start gap-2">
        {cards.map((message) => <React.Fragment key={message.id}>{renderArtifactCard(message)}</React.Fragment>)}
      </div>
    );
  };

  const renderCanvasArtifact = (message: Message): React.ReactNode => {
    if (message.generation_job) return renderGenerationGrid(message);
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
    if (message.agentResultData?.resultType === 'creative_plan' && message.agentResultData.data?.plan) {
      return <CreativePlanView plan={message.agentResultData.data.plan as CreativePlanViewModel} />;
    }
    if (message.agentResultData?.resultType === 'price_resolution') return <PriceResolutionTable data={message.agentResultData.data} />;
    if (message.agentResultData?.resultType === 'price_lookup_matches') return <PriceLookupSources data={message.agentResultData.data} />;
    if (message.agentResultData) return <AgentResultCard title={message.agentResultData.title} data={message.agentResultData.data} resultType={message.agentResultData.resultType} onAsk={handleCardAsk} access={recordLinkAccess} hideTitle />;
    return renderDataCardBody(message);
  };

  // Contextual inspector for the active canvas artifact.
  const renderCanvasInspector = (message: Message): React.ReactNode => {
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

  // Shared quick-start launcher for the toolkit onboarding starters — used from
  // both the canvas empty state and the (canvas-hidden) chat empty state so the
  // dispatch behaviour is identical wherever the starters are shown.
  const launchQuickStartFromOnboarding = (prompt: string, qs: ToolkitQuickStart, tk: ToolkitDefinition) => {
    // NOT cleared here. Clicking a starter that opens a FORM or a guided modal has launched
    // nothing yet — the user can still cancel it, and on `?capability=seo-research` that cancel
    // dropped the canvas from "SEO Research loaded" back to the generic all-toolkits card, whose
    // first group is Core: the user came in on Edith and Cancel handed them JARVIS. The focus is
    // released where the turn actually commits (handleSendMessage) or where a wizard boots below.
    ensureAgentAndToolkit(tk);
    if (deriveAutoFields(qs).length) {
      setToolkitFormState({ quickStart: qs, toolkit: tk });
      return;
    }
    if (qs.run && fireDirectRun(qs, tk)) return;
    if (qs.opensModal || qs.opensSheetWizard !== undefined) {
      handleQuickStart(qs, tk);
      return;
    }
    if (qs.workflow_id) {
      setJustEnabledToolkitId(null);
      bootWorkflowLocally(qs.workflow_id);
    } else {
      setInput(prompt);
      setTimeout(() => handleSendMessage(), 0);
    }
  };

  /**
   * The starters the canvas empty state offers — the SELECTED agent's own clusters first,
   * then whatever is actually loaded.
   */
  const starterToolkits = useMemo(() => {
    const active = activeToolkits
      .map((id) => TOOLKITS.find((t) => t.id === id))
      .filter((tk): tk is ToolkitDefinition => !!tk)
      // An always-on toolkit is BOUND on every agent; that does not make its starters
      // relevant on every agent. `starterAgents` narrows the offer where the maths is
      // domain-specific — see the field's comment on `calculators`, which is why Edith
      // opened with "Size a heat pump". Omitted = universal, so `core` and `web-research`
      // are untouched, and nothing here changes what any agent can DO.
      .filter((tk) => !tk.starterAgents || tk.starterAgents.includes(selectedAgent));
    const signature = getAgentSignatureToolkits(selectedAgent, userRole, enabledModulesArray)
      .filter((tk) => !activeToolkits.includes(tk.id));
    return [...signature, ...active].filter((tk) => (tk.quick_starts?.length || 0) > 0);
  }, [activeToolkits, selectedAgent, userRole, enabledModulesArray]);

  // The agent welcome + toolkit starters — a fresh conversation's empty state, full width in
  // the chat. It used to have a second home in the canvas pane, which is why it was written to
  // take `withHero`: the pane rendered it with no hero mid-conversation, to avoid sitting there
  // as a void while outputs had not landed. Nothing is a void now — a conversation with no
  // artifacts is just a conversation — so this renders in exactly one place.
  const renderAgentStarters = (withHero: boolean): React.ReactNode => {
    const justTk = justEnabledToolkitId ? TOOLKITS.find((t) => t.id === justEnabledToolkitId) : null;
    const showJustEnabled = !!justTk && (justTk.quick_starts?.length || 0) > 0;
    return (
      <div className="min-h-full flex flex-col items-center justify-center py-6">
        {withHero && (
          <div className="text-center space-y-4 mb-6">
            <AgentAvatar agentId={currentAgent?.id} className={cn('w-24 h-24 mx-auto', currentAgent?.color)} />
            <div>
              <h3 className="text-lg font-semibold">
                Welcome to {currentAgent?.name}
              </h3>
              <p className="text-sm text-muted-foreground">
                {currentAgent?.description}
              </p>
            </div>
          </div>
        )}
        <ToolkitOnboardingCard
          mode={showJustEnabled ? 'just_enabled' : 'empty_state'}
          toolkits={showJustEnabled ? [justTk!] : starterToolkits}
          agentName={currentAgent?.name}
          onLaunch={launchQuickStartFromOnboarding}
          onDismiss={showJustEnabled ? () => setJustEnabledToolkitId(null) : undefined}
        />
      </div>
    );
  };

  /** "…and now?" — the next steps offered under the reply to a deterministic run. */
  const renderFollowUps = (message: Message): React.ReactNode => {
    const chipRow = (children: React.ReactNode) => (
      <div className="mt-3 border-t border-white/10 pt-3">
        <p className="mb-1.5 text-xs text-white/60">Want me to do any of these next?</p>
        <div className="flex flex-wrap gap-1.5">{children}</div>
      </div>
    );
    const chipClass =
      'inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 ' +
      'text-xs text-white/90 transition-colors hover:bg-white/15';

    // Written for THIS turn — specific enough to name the thing ("Remind Maria about
    // Thursday"), so they lead. Clicking sends the sentence the model wrote, exactly as
    // if the user had typed it.
    if (message.nextSteps?.length) {
      return chipRow(message.nextSteps.map((step, i) => (
        <button
          key={`${step.label}-${i}`}
          type="button"
          title={step.prompt}
          onClick={() => {
            setInput(step.prompt);
            setTimeout(() => { void handleSendMessageRef.current?.(); }, 0);
          }}
          className={chipClass}
        >
          <Sparkles className="h-3 w-3 text-primary" />
          {step.label}
        </button>
      )));
    }

    // Fallback: the toolkit's other quick-starts. Reached when the suggestion call had
    // nothing to add, timed out, or its prompt row is missing — a generic offer beats a
    // dead stop, and it keeps a direct run useful while the model path is unavailable.
    if (!message.followUps) return null;
    const tk = TOOLKITS.find((t) => t.id === message.followUps!.toolkitId);
    const next = (tk?.quick_starts ?? [])
      .filter((q) => q.label !== message.followUps!.ranLabel)
      .slice(0, 3);
    if (!tk || next.length === 0) return null;
    return chipRow(next.map((qs) => (
      <button
        key={qs.label}
        type="button"
        title={qs.description}
        onClick={() => handleQuickStart(qs, tk)}
        className={chipClass}
      >
        <Sparkles className="h-3 w-3 text-primary" />
        {qs.label}
      </button>
    )));
  };

  const activeCanvasMessage = activeCanvasId ? visibleMessages.find((m) => m.id === activeCanvasId) : undefined;
  // A run page is addressed `run:<run_id>` — the only canvas id that is not a message id.
  const activeRun = activeCanvasId?.startsWith('run:')
    ? displayRuns.find((r) => `run:${r.run_id}` === activeCanvasId)
    : undefined;
  // Whatever the run's own turn produced, so the card can hand the reader its results.
  const activeRunResults = activeRun
    ? (canvasGroups
        .find((g) => g.members.some((m) => m.id === `run:${activeRun.run_id}`))
        ?.members.filter((m) => m.kind !== 'run') ?? [])
    : [];
  const activeRunWorkflow = activeRun?.workflow_run_id ? workflows[activeRun.workflow_run_id] : undefined;
  /**
   * Re-ask exactly what was asked. Offered only when we still hold the sentence — a run whose
   * user message has been closed has nothing to re-send, and a button that guesses at it would
   * send something the user never wrote.
   */
  const activeRunRetryText = activeRun?.user_message_id
    ? visibleMessages.find((m) => m.id === activeRun.user_message_id)?.content?.replace(/^▶\s*/, '')
    : undefined;
  /**
   * The turn the open artifact belongs to — the modal draws its sub-tabs from this, so the
   * steps behind a result stay reachable without a conversation-wide tab strip.
   */
  const activeCanvasGroup = activeCanvasId
    ? canvasGroups.find((g) => g.members.some((m) => m.id === activeCanvasId)) ?? null
    : null;

  // Suppressed for a run the modal is holding: the same plan twice on one screen.
  const renderWorkflowTracker = (wf: WorkflowRuntimeState) => {
    const awaitingId = wf.awaiting_input_step_id;
    const showForm = awaitingId && wf.awaiting_input_schema && wf.awaiting_input_schema.length > 0;
    return (
      <WorkflowTracker
        key={wf.run_id}
        runtime={wf}
        onToggleCollapse={() => setWorkflows((prev) => ({
          ...prev,
          [wf.run_id]: { ...prev[wf.run_id], collapsed: !prev[wf.run_id].collapsed },
        }))}
        onStepAction={(stepId, action) => handleWorkflowStepAction(wf.run_id, stepId, action)}
        bottomSlot={showForm && (
          <WorkflowInlineForm
            prompt={wf.awaiting_input_prompt || `Step "${awaitingId}" needs input.`}
            schema={wf.awaiting_input_schema!}
            initialValues={wf.steps[awaitingId!]?.input}
            onSubmit={async (values) => {
              // Structured continuation so the agent prompt addendum parses it deterministically.
              const continuation = `[workflow:${wf.definition_id}/${awaitingId}] continue with input: ${JSON.stringify(values)}`;
              setWorkflows((prev) => ({
                ...prev,
                [wf.run_id]: {
                  ...prev[wf.run_id],
                  awaiting_input_step_id: null,
                  awaiting_input_schema: undefined,
                  awaiting_input_prompt: undefined,
                  steps: { ...prev[wf.run_id].steps, [awaitingId!]: { ...(prev[wf.run_id].steps[awaitingId!] || { step_id: awaitingId!, status: 'pending' }), input: values, status: 'running' } },
                },
              }));
              // Same binding the wizard sets: this send is a step of THIS workflow.
              pendingWorkflowRunIdRef.current = wf.run_id;
              setInput(continuation);
              setTimeout(() => handleSendMessage(), 0);
            }}
            onCancel={() => setWorkflows((prev) => ({
              ...prev,
              [wf.run_id]: {
                ...prev[wf.run_id],
                awaiting_input_step_id: null,
                awaiting_input_schema: undefined,
                awaiting_input_prompt: undefined,
              },
            }))}
            submitLabel={`Continue → ${wf.steps[awaitingId!]?.status === 'awaiting_input' ? 'Run step' : 'Save'}`}
          />
        )}
      />
    );
  };
  const isLiveWorkflow = (wf: WorkflowRuntimeState) =>
    wf.status === 'planning' || wf.status === 'running' || !!wf.awaiting_input_step_id;
  const visibleMessageIds = new Set(visibleMessages.map((m) => m.id));
  const turnBoundRunIds = new Set(
    displayRuns.filter((r) => r.user_message_id && visibleMessageIds.has(r.user_message_id)).map((r) => r.run_id),
  );
  const orphanWorkflows = Object.values(workflows)
    .filter((wf) => isLiveWorkflow(wf) && !turnBoundRunIds.has(wf.run_id))
    .filter((wf) => activeCanvasId !== `run:${wf.run_id}`);

  return (
    <ActiveMoodboardProvider value={activeMoodboard} onChange={setActiveMoodboard}>
    <div className="flex flex-1 min-h-0">
      <ConversationManagerModal
        open={convManagerOpen}
        onOpenChange={setConvManagerOpen}
        conversations={conversations}
        currentConversationId={currentConversationId}
        agentName={currentAgent?.name}
        onSelect={handleLoadConversation}
        onNew={handleNewConversation}
        onDelete={handleDeleteConversation}
        onRename={handleRenameConversation}
        onTogglePin={handleTogglePin}
      />

      {/* The open artifact, full size, over the conversation. Mounted only when something IS
          open — there is no empty canvas to hold welcome copy any more, because the chat is
          never behind anything. */}
      <ArtifactModal
        group={activeCanvasGroup}
        activeId={activeCanvasId}
        onSelect={setActiveCanvasId}
        onCloseArtifact={handleCloseArtifact}
        onDeleteArtifact={handleDeleteArtifact}
        onClose={() => setActiveCanvasId(null)}
        inspector={activeCanvasMessage ? renderCanvasInspector(activeCanvasMessage) : null}
        // The same "set the input and send" every result card already uses — not a second
        // composer, and the one thing a modal would otherwise take away from the docked pane.
        onAsk={handleCardAsk}
      >
          {activeRun ? (
            <RunCanvas
              run={activeRun}
              results={activeRunResults}
              onOpenResult={focusCanvas}
              onRetry={activeRunRetryText ? () => {
                setInput(activeRunRetryText);
                setTimeout(() => { void handleSendMessageRef.current?.(); }, 0);
              } : undefined}
              onStepAction={activeRunWorkflow
                ? (stepId, action) => handleWorkflowStepAction(activeRunWorkflow.run_id, stepId, action)
                : undefined}
              // The step that is asking gets its form here, in place. A question about step 3
              // belongs next to step 3, not in a rail on the other pane — which on a phone is
              // unmounted entirely while the canvas is up.
              formSlot={activeRunWorkflow && wizardHasSomethingToShow(activeRunWorkflow) ? (
                <WorkflowWizardCard
                  embedded
                  runtime={activeRunWorkflow}
                  onAdvance={handleWizardAdvance}
                  onSkip={handleWizardSkip}
                  onDismiss={handleWizardDismiss}
                />
              ) : undefined}
            />
          ) : activeCanvasMessage
            ? renderCanvasArtifact(activeCanvasMessage)
            : null}
      </ArtifactModal>

      {/* The conversation — the whole window. No rail, no collapse handle, no single-pane
          mobile fork: there is only ever one thing behind the modal. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Studio header — agent identity + conversation manager launcher */}
        <div className="flex shrink-0 items-center gap-3 border-b border-hairline px-3 py-2.5 sm:px-4">
          <AgentAvatar agentId={currentAgent?.id} className={cn('w-9 h-9 flex-shrink-0', currentAgent?.color)} />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold tracking-tight leading-tight truncate">{currentAgent?.name}</h3>
            {currentConversationTitle && (
              <p className="text-xs text-muted-foreground truncate">{currentConversationTitle}</p>
            )}
          </div>
          {/* Everything this conversation has produced. The tab strip used to be the only way
              back to an earlier artifact; without it, this list is — so it enumerates the same
              `canvasGroups` the modal draws from rather than keeping its own idea of what
              exists. Hidden entirely when the conversation has produced nothing, which is the
              common case and used to render as a "Canvas" button leading to welcome copy. */}
          {producedArtifacts.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size={isMobile ? 'icon' : 'sm'}
                  className={cn('relative shrink-0', !isMobile && 'gap-2')}
                  title="Everything this conversation produced"
                  aria-label="Artifacts"
                >
                  <LayoutTemplate className="h-4 w-4" />
                  <span className="hidden sm:inline">Artifacts</span>
                  <span
                    className={cn(
                      'inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold',
                      isMobile
                        ? 'absolute -right-0.5 -top-0.5 bg-primary text-primary-foreground'
                        : 'bg-primary/20',
                    )}
                  >
                    {producedArtifacts.length}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                {producedGroups.map((g) => {
                  const lead = g.members[g.members.length - 1];
                  const GroupIcon = artifactKindIcon(lead.kind);
                  return (
                    <DropdownMenuItem key={g.id} onClick={() => focusCanvas(lead.id)}>
                      <GroupIcon className="mr-2 mt-0.5 h-4 w-4 shrink-0 self-start text-primary" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{lead.title}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {artifactKindLabel(lead.kind)}
                          {g.members.length > 1 && ` · ${g.members.length} steps`}
                        </span>
                      </span>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConvManagerOpen(true)}
            className="shrink-0 gap-2"
            title="Conversations (⌘K)"
            aria-label="Conversations"
          >
            <History className="h-4 w-4" />
            <span className="sm:hidden">History</span>
            <span className="hidden sm:inline">Conversations</span>
            <kbd className="hidden rounded border border-hairline bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline">⌘K</kbd>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleNewConversation}
            className="shrink-0 gap-1.5"
            title="New conversation"
            aria-label="New conversation"
          >
            <Plus className="h-4 w-4" />
            <span>New</span>
          </Button>
        </div>
        {/* Active moodboard context — products added from the agent land here */}
        {activeMoodboard && (
          <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-primary/10 border-b border-primary/20 text-sm">
            <span className="flex items-center gap-2 min-w-0 text-foreground">
              <Palette className="h-4 w-4 text-primary flex-shrink-0" />
              <span className="truncate">
                Adding to moodboard <span className="font-semibold">{activeMoodboard.title}</span>
              </span>
            </span>
            <button
              onClick={() => setActiveMoodboard(null)}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
              title="Stop adding to this moodboard"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {/* Messages Area */}
        <div className="custom-scrollbar flex-1 min-h-0 space-y-5 overflow-y-auto px-3 pb-6 pt-4 sm:px-5 sm:pb-8 sm:pt-5">
          {/* Active workflow wizards — render whenever any are active, regardless
              of message count. This is what makes the "click Build my first
              catalog → wizard appears instantly on an empty chat" path work.
              Without this rendered above the empty/non-empty branch, booting
              a workflow locally would update state but show nothing because
              the empty state still wins until the first message arrives. */}
          {/* A running run with no turn on screen (e.g. booted before the first message). Every
              other run, live or finished, renders under the user message that started it. */}
          {displayRuns.some((r) => r.status === 'running' && !turnBoundRunIds.has(r.run_id) && !workflows[r.run_id]) && (
            <div className="max-w-md space-y-2 pl-11">
              {displayRuns.filter((r) => r.status === 'running' && !turnBoundRunIds.has(r.run_id) && !workflows[r.run_id]).map((run) => (
                <RunChip
                  key={`chip-${run.run_id}`}
                  run={run}
                  active={activeCanvasId === `run:${run.run_id}`}
                  onOpen={() => focusCanvas(`run:${run.run_id}`)}
                />
              ))}
            </div>
          )}

          {/*
            * A workflow booted on an EMPTY chat — "Build my first catalog" — renders its ask
            * here, because the empty state below wins until the first message arrives and the
            * wizard would otherwise update state and show nothing.
            */}
          {visibleMessages.length === 0 && Object.values(workflows)
            .filter(isLiveWorkflow)
            .filter((wf) => activeCanvasId !== `run:${wf.run_id}`)
            .map((wf) => (
              <WorkflowWizardCard
                key={`wizard-${wf.run_id}`}
                runtime={wf}
                onAdvance={handleWizardAdvance}
                onSkip={handleWizardSkip}
                onDismiss={handleWizardDismiss}
              />
            ))}

          {/* Just-enabled toolkit onboarding card — the moment a toolkit is enabled, surface
              its quick-starts. The condition used to also ask whether the canvas pane was
              mounted, because an empty canvas hosted a second copy of these starters; there is
              no empty canvas to host them any more, so the chat is simply where they live. */}
          {justEnabledToolkitId && messages.length > 0 && (() => {
            const tk = TOOLKITS.find((t) => t.id === justEnabledToolkitId);
            if (!tk || !(tk.quick_starts?.length || 0)) return null;
            return (
              <ToolkitOnboardingCard
                mode="just_enabled"
                toolkits={[tk]}
                onLaunch={(prompt, qs, tkParam) => {
                  // Same rule as launchQuickStartFromOnboarding: a form or a guided modal is
                  // cancellable, so the card must survive until the turn actually commits.
                  ensureAgentAndToolkit(tkParam);
                  // Form-bearing quick-starts collect their fields first, then
                  // auto-send one complete message (takes priority over the
                  // step-by-step workflow tracker).
                  if (deriveAutoFields(qs).length) {
                    setToolkitFormState({ quickStart: qs, toolkit: tkParam });
                    return;
                  }
                  if (qs.run && fireDirectRun(qs, tkParam)) {
                    return;
                  }
                  // Guided-modal quick-starts (e.g. Design a room → new-design,
                  // Sheets → wizard) route through the shared dispatcher.
                  if (qs.opensModal || qs.opensSheetWizard !== undefined) {
                    handleQuickStart(qs, tkParam);
                    return;
                  }
                  if (qs.workflow_id) {
                    setJustEnabledToolkitId(null);
                    bootWorkflowLocally(qs.workflow_id);
                  } else {
                    setInput(prompt);
                    setTimeout(() => handleSendMessage(), 0);
                  }
                }}
                onDismiss={() => setJustEnabledToolkitId(null)}
              />
            );
          })()}

          {visibleMessages.length === 0 && !Object.values(workflows).some(isLiveWorkflow) ? (
            // A fresh conversation opens on the welcome + starters, full width. This used to be
            // conditional on the canvas pane being unmounted, because an open-and-empty canvas
            // hosted the same block; the modal is never open with nothing in it, so this is the
            // one place the starters render.
            renderAgentStarters(true)
          ) : visibleMessages.length === 0 ? (
            // Wizard is active but no messages yet — wizard already renders above.
            null
          ) : (
            <>
              {/* Only a workflow bound to no visible turn renders here; every other one renders
                  under the user message that started it (see the end of each turn below). */}
              {orphanWorkflows.length > 0 && (
                <div className="space-y-2">{orphanWorkflows.map(renderWorkflowTracker)}</div>
              )}
              {visibleMessages.filter((m) => !turnLayout.absorbed.has(m.id)).map((message) => (
                <React.Fragment key={message.id}>
                {/*
                  * A bubble that would only repeat the card under it is not drawn.
                  * Three payloads carry no prose of their own — a pending question, an approval
                  * gate and a plain result — their `content` IS the string the card takes its
                  * title from, so the turn said "Delete 12 contacts?" twice, once as prose and
                  * once as the thing you press.
                  */}
                {!bubbleRepeatsTheCard(message) && (
                <div
                  className={`flex gap-3 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {message.role === 'assistant' && (() => {
                    const ma = agentForMessage(message);
                    return <AgentAvatar agentId={ma?.id} className={cn('w-8 h-8', ma?.color)} />;
                  })()}
                  <div
                    className={cn(
                      // One width for every message: the artifact is its own card below the
                      // bubble now, so a bubble only ever holds prose.
                      'min-w-0 max-w-[88%] overflow-x-auto rounded-2xl p-3.5 sm:max-w-[75%] sm:p-5',
                      message.role === 'user'
                        ? 'bg-[#1f2937] text-white shadow-md'
                        : 'msg-assistant text-white shadow-sm',
                    )}
                  >
                    {wasRoutedMessage(message) && (
                      // Says the handoff happened, in words. The avatar alone is easy to miss, and
                      // "why is this answer different" was unanswerable from the thread.
                      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-white/55">
                        <span className="text-white/80">{agentForMessage(message)?.name}</span>
                        <span>· routed by JARVIS</span>
                      </div>
                    )}
                    {message.materialData ? (
                      <div className="space-y-4">
                        {/* Explainable search spec — how KAI interpreted the query. When there
                            are products it rides with them inside the artifact
                            (`renderCanvasArtifact`), so the inline copy would be a duplicate;
                            with no products there is no artifact to carry it and this is the
                            only place it can appear. */}
                        {message.searchSpec && (message.materialData?.products?.length ?? 0) === 0 && (
                          <SearchSpecCard spec={message.searchSpec} query={message.searchSpec.query || ''} />
                        )}
                        <MarkdownRenderer content={normalizeContent(message.content)} className="text-sm" />
                      </div>
                    ) : message.geminiImageData ? (
                      <div className="space-y-3">
                        <MarkdownRenderer content={normalizeContent(message.content).replace(/!\[.*?\]\(https?:\/\/[^)]+\)/g, '').trim()} className="text-sm" />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {/* Credit exhaustion error — prompt user to top up */}
                        {message.insufficientCredits ? (
                          <div className="flex flex-col gap-3">
                            {/* Light/dark PAIRS on every shade. This card was written in
                                dark-only amber — `text-amber-300` on the light themes' cream
                                measures 1.23:1, i.e. invisible (design system → raw palette
                                shades are a pair, never one set of classes). */}
                            <div className="flex items-start gap-3 rounded-sm border border-[hsl(var(--warning)/0.3)] bg-[hsl(var(--warning-bg))] p-3">
                              <Coins className="mt-0.5 h-4 w-4 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
                              <div className="min-w-0 flex-1">
                                <p className="mb-0.5 text-sm font-semibold text-amber-900 dark:text-amber-200">Out of credits</p>
                                <p className="text-xs text-amber-800 dark:text-amber-300/90">
                                  {message.creditBalance != null
                                    ? <>You have {formatNumber(message.creditBalance)} credits left, which is not enough for this turn.</>
                                    : <>This needs more credits than your balance has.</>}
                                  {' '}Top up and send it again — nothing was charged.
                                </p>
                              </div>
                            </div>
                            <Button
                              size="sm"
                              className="self-start"
                              onClick={() => setTopUpRequest({
                                action: 'run this',
                                balance: message.creditBalance ?? null,
                              })}
                            >
                              <Coins className="mr-1 h-4 w-4" /> Top up
                            </Button>
                          </div>
                        ) : message.role === 'assistant' ? (
                          <MarkdownRenderer content={normalizeContent(message.content)} className="text-sm" />
                        ) : (
                          <p className="text-sm whitespace-pre-wrap text-white">{normalizeContent(message.content)}</p>
                        )}

                        {/* Uploaded images on user messages */}
                        {message.role === 'user' && message.images && message.images.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {message.images.map((img, idx) => (
                              // A stored photo opens in the same editor a generated image does, so its
                              // floor and walls can be found and replaced without generating first. A
                              // data: URL (upload still running, or failed) is a picture and nothing more.
                              img.startsWith('data:') ? (
                                <img
                                  key={img}
                                  src={img}
                                  alt={`Uploaded image ${idx + 1}`}
                                  className="h-24 w-24 object-cover rounded-lg border border-white/20 shadow"
                                />
                              ) : (
                                <button
                                  key={img}
                                  type="button"
                                  onClick={() => setGeminiModalImage({ url: img, kind: 'uploaded' })}
                                  title="Open in the editor: find or replace materials in this photo"
                                  className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                >
                                  <img
                                    src={img}
                                    alt={`Uploaded image ${idx + 1}`}
                                    className="h-24 w-24 object-cover rounded-lg border border-white/20 shadow"
                                  />
                                </button>
                              )
                            ))}
                          </div>
                        )}

                      </div>
                    )}
                    {renderTurnCards(message)}
                    {message.role === 'assistant' && renderFollowUps(message)}
                    <div className="flex items-center justify-between mt-2">
                      <p className="text-xs text-white/60">
                        {formatTime(message.timestamp)}
                      </p>
                      {/* Rating buttons for assistant messages */}
                      {message.role === 'assistant' && (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleMessageRating(message.id, 'up')}
                            className={`p-1 rounded-md transition-all ${
                              messageRatings[message.id] === 'up'
                                ? 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400'
                                : 'text-white/60 hover:text-green-300 hover:bg-white/10'
                            }`}
                            title="Helpful response"
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleMessageRating(message.id, 'down')}
                            className={`p-1 rounded-md transition-all ${
                              messageRatings[message.id] === 'down'
                                ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
                                : 'text-white/60 hover:text-red-300 hover:bg-white/10'
                            }`}
                            title="Not helpful"
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    {ratingAsk?.messageId === message.id && (
                      <form
                        className="mt-2 flex items-center gap-2"
                        onSubmit={(e) => { e.preventDefault(); void saveRatingReason(); }}
                      >
                        <input
                          autoFocus
                          value={ratingReason}
                          onChange={(e) => setRatingReason(e.target.value)}
                          maxLength={300}
                          aria-label="What was wrong with this reply (optional)"
                          placeholder="What was wrong?"
                          className="h-8 min-w-0 flex-1 rounded-sm border border-hairline bg-background px-2 text-xs text-foreground"
                        />
                        <Button type="submit" size="sm" variant="secondary" disabled={!ratingReason.trim()}>Send</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setRatingAsk(null)}>Skip</Button>
                      </form>
                    )}
                  </div>
                  {message.role === 'user' && (
                    <UserAvatar
                      userId={userId}
                      className="w-8 h-8 flex-shrink-0"
                      fallbackClassName="bg-[#1f2937] text-white"
                      fallback={<User className="h-4 w-4 text-white" />}
                    />
                  )}
                </div>
                )}
                {bubbleRepeatsTheCard(message) && (
                  <div className="flex justify-start gap-3">
                    {(() => {
                      const ma = agentForMessage(message);
                      return <AgentAvatar agentId={ma?.id} className={cn('w-8 h-8', ma?.color)} />;
                    })()}
                    <div className="min-w-0 flex-1 [&>div]:mt-0">{renderTurnCards(message)}</div>
                  </div>
                )}
                {/* The turn's run, under the user message that started it — live or finished.
                    A finished run with no steps draws nothing: that turn answered in words. */}
                {(() => {
                  const run = runsByUserMessage.get(message.id);
                  if (!run) return null;
                  const wf = workflows[run.run_id];
                  if (wf && isLiveWorkflow(wf)) {
                    if (activeCanvasId === `run:${wf.run_id}`) return null;
                    return <div className="pl-11">{renderWorkflowTracker(wf)}</div>;
                  }
                  if (run.status !== 'running' && run.step_order.length === 0) return null;
                  return (
                    <div className="flex justify-start pl-11">
                      <div className="w-full max-w-md">
                        <RunChip
                          run={run}
                          active={activeCanvasId === `run:${run.run_id}`}
                          onOpen={() => focusCanvas(`run:${run.run_id}`)}
                        />
                      </div>
                    </div>
                  );
                })()}
                </React.Fragment>
              ))}

              {/* Loading/Thinking Animation - Reasoning Trace Style */}
              {isLoading && (
                <div className="flex gap-3 justify-start animate-fade-in">
                  {(() => {
                    const live = (routingTo && AGENTS.find((a) => a.id === routingTo.id)) || currentAgent;
                    return <AgentAvatar agentId={live?.id} className={cn('w-8 h-8 animate-pulse', live?.color)} />;
                  })()}
                  <div className="min-w-0 max-w-[88%] sm:max-w-[80%] rounded-2xl p-3.5 sm:p-5 bg-primary/5 border border-primary/20">
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center gap-3">
                        <div className="flex gap-1.5">
                          <div className="w-2 h-2 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]"></div>
                          <div className="w-2 h-2 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]"></div>
                          <div className="w-2 h-2 rounded-full bg-primary animate-bounce"></div>
                        </div>
                        <span className="text-sm font-bold text-primary uppercase tracking-widest">Reasoning</span>
                        <ThinkingTimer isActive={isLoading} onElapsedCapture={elapsedTimeRef} />
                      </div>

                      {/* Real Reasoning Steps - Jarvis Style */}
                      <ul className="space-y-2 text-sm border-l-2 border-primary/20 pl-4 ml-1">
                        {reasoningSteps.length === 0 ? (
                          // Initial message while waiting for first step
                          <li className="animate-fade-in text-muted-foreground italic">
                            Standing by. Processing your request...
                          </li>
                        ) : (
                          // Real reasoning steps with Jarvis personality
                          reasoningSteps.slice(-5).map((step, idx) => (
                            <li
                              key={`${step.timestamp}-${idx}`}
                              className={cn(
                                'animate-fade-in flex items-start gap-2',
                                REASONING_STEP_TONE[step.type],
                              )}
                            >
                              <span className="flex-shrink-0 mt-0.5">
                                {step.type === 'tool_call' && '⚙️'}
                                {step.type === 'tool_result' && '✓'}
                                {step.type === 'thinking' && '💭'}
                                {step.type === 'iteration' && '→'}
                              </span>
                              {/*
                                * min-w-0 is load-bearing, not defensive. This is a flex item in a
                                * ROW container, so its min-width resolves to min-content — the
                                * longest run with no break opportunity in it. Tool progress lines
                                * carry raw URLs, and a query string has none: `?s=x&post_type=y`
                                * gives the browser nowhere to wrap.
                                */}
                              <span className="min-w-0 break-words">{step.message}</span>
                            </li>
                          ))
                        )}
                      </ul>

                      {/* The answer as it is being written. Appears about a second into the
                          turn instead of after the whole completion lands, which is the
                          difference between a blank wait and watching it work. */}
                      {streamingText && (
                        <div className="text-sm whitespace-pre-wrap break-words border-t border-primary/15 pt-3">
                          {streamingText}
                          <span className="inline-block w-1.5 h-4 -mb-0.5 ml-0.5 bg-primary/70 animate-pulse" />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Area */}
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
                        ? 'border-blue-300 bg-blue-50/50'
                        : 'border-violet-300 bg-violet-50/50';
                      const labelColor = slotIdx === 0
                        ? 'bg-blue-100 text-blue-700'
                        : 'bg-violet-100 text-violet-700';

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
                      Clear all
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
                    className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${selectedGenerationMode === 'floor-plan-render' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'}`}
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
                    className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${(selectedGenerationMode === 'redesign' || selectedGenerationMode === 'copy-style') ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700'}`}
                    title={attachedImages.length >= 2 ? 'Image 1 = inspiration style, Image 2 = your room (layout preserved)' : 'Redesign room keeping exact layout — uses Flux Depth Pro'}
                  >
                    <Layers className="w-3 h-3" />
                    {attachedImages.length >= 2 ? 'Copy Style' : 'Redesign Room'}
                  </button>

                  {/* Edit Image — guided capture (photo-first), then the targeted-edit builder */}
                  <button
                    onClick={() => launchInteriorQuickStart('Edit a photo')}
                    className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${selectedGenerationMode === 'image-edit' ? 'bg-violet-600 border-violet-600 text-white' : 'bg-violet-50 hover:bg-violet-100 border-violet-200 text-violet-700'}`}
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
                    className={`flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors ${selectedGenerationMode === 'unstage' ? 'bg-slate-600 border-slate-600 text-white' : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'}`}
                    title="Remove all furniture and decor, keeping the room's architecture — do this before staging a furnished photo"
                  >
                    <Eraser className="w-3 h-3" />
                    Empty Room
                  </button>

                  {/* Virtual Staging — guided capture (photo-first), then the staging wizard */}
                  <button
                    onClick={() => launchInteriorQuickStart('Stage a room')}
                    className="flex items-center gap-1 px-2.5 py-1 border text-xs font-medium transition-colors bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700"
                    title="Virtually stage this room with AI-generated furniture (20 credits)"
                  >
                    <Sparkles className="w-3 h-3" />
                    Stage Room
                  </button>
                </div>
              )}
            </div>
          )}

          {/* REMOVED: Attached PDF display - PDF processing moved to /admin/data-import page */}

          {/* Pinned Materials Tray (Interior Designer only) */}
          {selectedAgent === 'interior-designer' && pinnedMaterials.length > 0 && (
            <div className="px-4 pt-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-muted-foreground font-medium flex items-center gap-1">
                  <Pin className="h-3 w-3" /> Pinned materials ({pinnedMaterials.length}/14)
                </span>
                {pinnedMaterials.map(m => (
                  <div key={m.id} className="relative group flex items-center gap-1 bg-amber-50 border border-amber-200 rounded-full pl-1 pr-2 py-0.5">
                    {m.imageUrl && (
                      <img src={m.imageUrl} alt={m.name} className="w-5 h-5 rounded-full object-cover flex-shrink-0" />
                    )}
                    <span className="text-xs text-amber-900 max-w-[80px] truncate">{m.name}</span>
                    <button
                      onClick={() => handleUnpinMaterial(m.id)}
                      className="ml-0.5 text-amber-500 hover:text-amber-700"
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
                  className="flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-medium text-amber-800 transition-colors"
                  title="Generate a design using all pinned catalog materials"
                >
                  <Sparkles className="w-3 h-3" />
                  Generate with these materials
                </button>
                <button
                  onClick={() => setInput('Create a materials selection board showcasing all my pinned materials in a professional layout.')}
                  className="flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-medium text-amber-800 transition-colors"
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
                <div className="flex items-center gap-2 px-2 py-1.5 border-b border-input">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-muted/60 hover:bg-muted text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title="Switch agent"
                      >
                        <AgentAvatar agentId={currentAgent?.id} className={cn('h-4 w-4', currentAgent?.color)} />
                        <span>{currentAgent?.name || 'JARVIS'}</span>
                        {selectedAgent === 'orchestrator' && (() => {
                          /* WHILE a routed turn is running, say who is running it. */
                          const live = isLoading && routingTo
                            ? (AGENTS.find((a) => a.id === routingTo.id) ?? { id: routingTo.id, name: routingTo.name, color: undefined })
                            : null;
                          if (!live) {
                            return (
                              <span className="ml-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                Auto-assign
                              </span>
                            );
                          }
                          return (
                            <span
                              className="ml-0.5 inline-flex items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary"
                              title={`JARVIS routed this turn to ${live.name}. Your next message is auto-assigned again.`}
                            >
                              <span aria-hidden>→</span>
                              <AgentAvatar agentId={live.id} className={cn('h-3 w-3', live.color)} />
                              {live.name}
                            </span>
                          );
                        })()}
                        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" avoidCollisions align="start" className="w-72">
                      <div className="px-2 py-1.5">
                        <p className="text-xs font-semibold">Choose an agent</p>
                        <p className="text-[11px] text-muted-foreground leading-snug">
                          JARVIS auto-routes to the right specialist — or pick one directly.
                        </p>
                      </div>
                      <DropdownMenuSeparator />
                      {availableAgents.map((agent) => {
                        const isOrchestrator = agent.id === 'orchestrator';
                        // `kai` is the hidden generalist behind JARVIS and has no row of its own,
                        // so a kai thread (every cron-posted digest is one) left the whole menu
                        // looking unselected while the header above it read JARVIS. Both ARE JARVIS.
                        const isActive = selectedAgent === agent.id || (isOrchestrator && selectedAgent === 'kai');
                        return (
                          <DropdownMenuItem
                            key={agent.id}
                            onSelect={() => setSelectedAgent(agent.id)}
                            className="flex items-start gap-2.5 py-2 cursor-pointer"
                          >
                            <AgentAvatar agentId={agent.id} className={cn('h-7 w-7 mt-0.5', agent.color)} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium">{agent.name}</span>
                                {isOrchestrator && (
                                  <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                    Auto-assign
                                  </span>
                                )}
                                {isActive && <Check className="h-3.5 w-3.5 ml-auto shrink-0 text-primary" />}
                              </div>
                              <p className="text-[11px] text-muted-foreground leading-snug">{agent.description}</p>
                            </div>
                          </DropdownMenuItem>
                        );
                      })}
                      {comingSoonAgents.length > 0 && (
                        <>
                          <DropdownMenuSeparator />
                          {comingSoonAgents.map((agent) => {
                            return (
                              <DropdownMenuItem
                                key={agent.id}
                                disabled
                                onSelect={(e) => e.preventDefault()}
                                className="flex items-start gap-2.5 py-2 opacity-100 data-[disabled]:opacity-100"
                              >
                                <AgentAvatar agentId={agent.id} className={cn('h-7 w-7 mt-0.5 opacity-60', agent.color)} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-sm font-medium text-muted-foreground">{agent.name}</span>
                                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                      Coming soon
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-muted-foreground/70 leading-snug">{agent.description}</p>
                                </div>
                              </DropdownMenuItem>
                            );
                          })}
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                        <Switch
                          checked={autoApprove}
                          onCheckedChange={setAutoApprove}
                          aria-label="Auto-approve actions"
                          className="scale-75"
                        />
                        <span className={cn(autoApprove && 'font-medium text-foreground')}>Auto-approve</span>
                      </label>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs">
                      <p>
                        {autoApprove
                          ? 'On: routine actions run without asking and show on their card with the outcome. Anything that deletes, moves money, files with an authority or reaches a customer or the public still waits for your click.'
                          : 'Off: the agent asks once per message before it changes anything.'}
                      </p>
                    </TooltipContent>
                  </Tooltip>
                </div>

              {/* Main input row */}
              <div className="flex items-stretch">

                {/* Left panel: attach, voice, prompt library */}
                {/* On a phone a 4-high icon column forced the whole composer to
                    ~120px tall; a 2×2 grid halves that without hiding tools. */}
                <div className="grid shrink-0 grid-cols-2 content-center items-center justify-items-center gap-0.5 border-r border-input px-1 py-2 sm:flex sm:flex-col sm:justify-around sm:gap-1 sm:px-1.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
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
                      <button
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
                      <button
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
                      <button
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
                <button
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
            </div>
            </TooltipProvider>

            <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap">
              {/* Keyboard hint is desktop-only — it costs a whole line on a phone
                  and there is no "/" affordance worth teaching on touch. */}
              <div className="hidden text-xs text-muted-foreground/60 sm:block">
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
      </div>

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
            setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
          }}
        />
      )}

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
            handleGenerateVideo(imageUrl, ownerMsg, videoType, vm ?? videoModel);
          }}
          onGenerateMaterialsBoard={(imageUrl, boardMode) => {
            const ownerMsg = messages.find(m => m.geminiImageData?.image_url === imageUrl) ?? messages[messages.length - 1];
            handleGenerateMaterialsBoard(imageUrl, boardMode, ownerMsg);
          }}
          onGenerateVirtualStaging={(imageUrl, params) => handleGenerateVirtualStaging(imageUrl, params)}
          onEditImage={(imageUrl) => {
            // Auto-submit one-click modal actions (lighting variant, empty the room)
            const direct = decodeDirectEditAction(imageUrl);
            if (direct) {
              setAttachedImages([direct.imageUrl]);
              setSelectedGenerationMode(direct.mode);
              setInput(direct.prompt);
              setTimeout(() => { handleSendMessageRef.current(); }, 100);
              return;
            }
            setAttachedImages([imageUrl]);
            setSelectedGenerationMode('image-edit');
            setGeminiModalImage(null);
            setShowGeminiEditModal(true);
          }}
          onAskJARVIS={(segment) => {
            const prompt = `Find products similar to this material zone: ${segment.material_type}, ${segment.finish} finish${segment.crop_storage_url ? `. Image: ${segment.crop_storage_url}` : ''}`;
            setInput(prompt);
            setGeminiModalImage(null);
          }}
          onFindMaterial={(segment) => {
            const cropUrl = segment.crop_data_url || segment.crop_storage_url;
            if (cropUrl) setAttachedImages([cropUrl]);
            const prompt = `Find this exact material. Zone: ${segment.label} — ${segment.material_type}, ${segment.finish} finish, color: ${segment.dominant_color}.`;
            setInput(prompt);
            setGeminiModalImage(null);
          }}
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
            // Use the image the user clicked Edit on, falling back to last generated then attached
            const lastGenerated = [...messages].reverse().find(m => m.geminiImageData?.image_url)?.geminiImageData?.image_url ?? null;
            const targetImage = geminiModalImage?.url ?? lastGenerated ?? attachedImages[0] ?? null;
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
          setTimeout(() => { handleSendMessageRef.current(); }, 100);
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

      {/* Job-sites modal — triggered by the manage_job_sites agent tool when user is vague */}
      <ToolkitFormModal
        state={toolkitFormState}
        onClose={() => setToolkitFormState(null)}
        onSubmit={(renderedPrompt) => {
          // Collected the fields — inject the complete message and auto-send it.
          setInput(renderedPrompt);
          setToolkitFormState(null);
          setTimeout(() => { handleSendMessageRef.current(); }, 0);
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
          setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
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
          setTimeout(() => { void handleSendMessageRef.current?.(); }, 100);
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
          setTimeout(() => { void handleSendMessageRef.current?.(); }, 50);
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
    </div>
    </ActiveMoodboardProvider>
  );
};

