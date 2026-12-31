import { group } from './binding.ts';

export const WORKSPACE_TOOLS = [
  group(() => import('../../_shared/tools/calculator-tools.ts'), 'everyone', {
    calculate_heat_pump_sizing: (m, c) => m.createHeatPumpSizingTool(c.onChunk),
    calculate_heating_cost_comparison: (m, c) => m.createHeatingCostComparisonTool(c.onChunk),
    open_product_lab: (m, c) => m.createProductLabTool(c.supabase),
    calculate_interior_design_cost: (m, c) => m.createInteriorDesignCostTool(c.onChunk),
    calculate_tile_quantity: (m, c) => m.createTileQuantityTool(c.onChunk),
    calculate_kitchen_cost: (m, c) => m.createKitchenCostTool(c.supabase, c.onChunk),
    plan_tile_installation: (m, c) => m.createTileInstallationTool(c.onChunk, { userId: c.userId, workspaceId: c.workspaceId, jwt: c.userJwt }),
    estimate_project_plan: (m, c) => m.createProjectPlanEstimateTool(c.supabase, c.onChunk),
  }),
  group(() => import('../../_shared/tools/search-tools.ts'), 'everyone', {
    knowledge_base_search: (m, c) => m.createKnowledgeBaseSearchTool(c.workspaceId, c.isAdmin, c.agentId),
    read_document_section: (m, c) => m.createReadDocumentSectionTool(c.workspaceId, c.isAdmin, c.agentId),
    material_search: (m, c) => m.createSearchTool(c.workspaceId, c.onChunk, c.sharedCatalogue),
    analyze_inspiration_url: (m, c) => m.createInspirationUrlTool(c.userId, c.workspaceId, c.onChunk, c.sharedCatalogue),
    visual_search: (m, c) => c.images.length > 0 && m.createVisualSearchTool(c.workspaceId, c.images, c.userId, c.sharedCatalogue),
  }),
  group(() => import('../../_shared/tools/record-search-tools.ts'), 'everyone', {
    find_records: (m, c) => m.createFindRecordsTool(c.workspaceId, c.userJwt, c.onChunk, c.userId),
    my_day: (m, c) => m.createMyDayTool(c.workspaceId, c.userJwt, c.onChunk, c.userId),
    business_performance: (m, c) => m.createBusinessPerformanceTool(c.workspaceId, c.userJwt, c.onChunk, c.userId),
  }),
  group(() => import('../../_shared/tools/platform-api-tools.ts'), 'everyone', {
    discover_platform_api: (m, c) => m.createDiscoverPlatformApiTool(c.onChunk),
    call_platform_api: (m, c) => m.createCallPlatformApiTool(c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/platform-rpc-tools.ts'), 'everyone', {
    discover_platform_data: (m, c) => m.createDiscoverPlatformDataTool(c.onChunk),
    call_platform_rpc: (m, c) => m.createCallPlatformRpcTool(c.userJwt, c.onChunk, c.userId, c.workspaceId),
  }),
  group(() => import('../../_shared/tools/docs-tools.ts'), 'everyone', {
    search_workspace_docs: (m, c) => m.createDocsSearchTool(c.workspaceId),
    manage_docs: (m, c) => m.createManageDocsTool(c.userId, c.workspaceId, c.onChunk),
    document_templates: (m, c) => m.createDocumentTemplatesTool(c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/capability-tools.ts'), 'admin', {
    workspace_capabilities: (m, c) => m.createWorkspaceCapabilitiesTool(c.userId, c.onChunk, { supabase: c.supabase, workspaceId: c.workspaceId }),
  }),
  group(() => import('../../_shared/tools/agent-lessons-tools.ts'), 'everyone', {
    my_agent_lessons: (m, c) => m.createMyAgentLessonsTool(c.userId, c.workspaceId, c.userJwt, c.agentId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/background-tools.ts'), 'everyone', {
    generate_video: (m, c) => m.createInteriorVideoV2Tool(c.userId, c.workspaceId, c.onChunk, c.conversationId, c.conversationImages, c.toolImages),
  }),
  group(() => import('../../_shared/tools/web-research-tools.ts'), 'everyone', {
    web_search: (m, c) => m.createWebSearchTool(c.userId, c.workspaceId, c.sendProgress),
    web_research_validate: (m, c) => m.createWebResearchValidateTool(c.userId, c.workspaceId, c.sendProgress),
    web_fetch: (m, c) => m.createWebFetchTool(c.userId, c.workspaceId, c.sendProgress),
  }),
  group(() => import('../../_shared/tools/background-tools.ts'), 'admin', {
    dispatch_background_task: (m, c) => m.createDispatchBackgroundTaskTool(c.userId, c.workspaceId, c.conversationId ?? null, c.agentId),
  }),
];
