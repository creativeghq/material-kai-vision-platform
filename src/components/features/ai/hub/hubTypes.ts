import type { TechRadarFindingsData } from '@/components/features/ai/TechRadarFindingsCard';
import type { ActionConfirmationItem } from '@/components/features/ai/ActionConfirmationCard';
import type { KitchenCostResult } from '@/components/features/ai/KitchenCostResultCard';
import type { TileInstallationResult } from '@/components/features/ai/TileInstallationResultCard';
import type { ProjectPlanEstimateResult } from '@/components/features/ai/ProjectPlanEstimateCard';
import type { InputRequestData } from '@/components/features/ai/ClarifyCard';
import type { ExtractionCandidate } from '@/components/features/ai/CatalogExtractionCandidatesCard';
import type { ImageCandidate } from '@/components/features/ai/CatalogImageCandidatesCard';
import type { SEOResearchCardData } from '@/components/features/ai/SEOResearchCard';
import type { SEOGenericCardData } from '@/components/features/ai/SEOGenericCard';
import type { VisualizerRenderData } from '@/components/features/visualizer/SurfaceVisualizerCard';
import type { QuoteCanvasData } from '@/components/features/ai/QuoteCanvasCard';
import type { SheetType } from '@/services/moodboardSheetsService';
import type { SceneIntent } from '@/components/features/scenestudio/SceneEditor';

export type ConfirmData = NonNullable<Message['actionConfirmationData']>;

export interface Message {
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

export interface AgentHubProps {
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
  cockpitOpen?: boolean;
  onCockpitChange?: (open: boolean) => void;
}
