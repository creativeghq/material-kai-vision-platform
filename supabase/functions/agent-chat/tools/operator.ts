import { group } from './binding.ts';

export const OPERATOR_TOOLS = [
  group(() => import('../../_shared/tools/tech-radar-tools.ts'), 'admin', {
    review_solution: (m, c) => m.createReviewSolutionTool(c.userId, c.workspaceId, c.onChunk),
    track_tech_radar: (m, c) => m.createTrackTechRadarTool(c.userId, c.workspaceId, c.onChunk),
    list_tech_radar: (m, c) => m.createListTechRadarTool(c.userId, c.workspaceId, c.onChunk),
    update_finding: (m, c) => m.createUpdateFindingTool(c.userId, c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/field-registry-tools.ts'), 'operator', {
    field_review_queue: (m) => m.createFieldReviewQueueTool(),
    field_review_apply: (m) => m.createFieldReviewApplyTool(),
  }),
  group(() => import('../../_shared/tools/ops-desk-tools.ts'), 'operator', {
    ops_cases: (m) => m.createOpsCasesTool(),
    ask_stark: (m, c) => m.createAskStarkTool(c.userId, c.workspaceId, c.conversationId ?? null),
    ask_veritas: (m, c) => m.createAskVeritasTool(c.userId, c.workspaceId, c.conversationId ?? null),
    server_maintenance_status: (m) => m.createServerMaintenanceStatusTool(),
    request_server_maintenance: (m, c) => m.createRequestServerMaintenanceTool(c.onChunk),
    writer_bench: (m, c) => m.createWriterBenchTool(c.userId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/platform-jobs-tools.ts'), 'operator', {
    platform_jobs: (m, c) => m.createPlatformJobsTool(c.onChunk),
  }),
  group(() => import('../../_shared/tools/website-quality-tools.ts'), 'operator', {
    website_quality: (m, c) => m.createWebsiteQualityTool(c.onChunk),
  }),
  group(() => import('../../_shared/tools/sub-agent-tools.ts'), 'admin', {
    research_analysis: (m, c) => m.createResearchAnalysisTool(c.workspaceId, c.userId, c.sharedCatalogue),
    analytics_analysis: (m, c) => m.createAnalyticsAnalysisTool(c.userId, c.workspaceId),
    business_analysis: (m, c) => m.createBusinessAnalysisTool(c.workspaceId, c.userId, c.sharedCatalogue),
    product_analysis: (m, c) => m.createProductAnalysisTool(c.workspaceId, c.userId, c.sharedCatalogue),
  }),
  group(() => import('../../_shared/tools/b2b-tools.ts'), 'admin', {
    b2b_company_search: async (m, c) => m.createB2BCompanySearchTool(await c.sourcingMarkets(), c.userId, c.workspaceId, c.sendProgress, c.onChunk),
    b2b_manufacturer_search: async (m, c) => m.createB2BManufacturerSearchTool(await c.sourcingMarkets(), c.userId, c.workspaceId, c.sendProgress, c.onChunk),
    b2b_research_validate: (m, c) => m.createB2BResearchValidateTool(c.userId, c.workspaceId, c.sendProgress),
    company_website_scrape: (m, c) => m.createCompanyWebsiteScrapeTool(c.userId, c.workspaceId, c.sendProgress),
    company_enrichment: (m, c) => m.createCompanyEnrichmentTool(c.userId, c.sendProgress),
    company_registry_lookup: (m, c) => m.createCompanyRegistryLookupTool(c.userId, c.sendProgress),
    industrial_facility_search: (m, c) => m.createIndustrialFacilitySearchTool(c.userId, c.sendProgress, c.onChunk),
    contact_discovery: (m, c) => m.createContactDiscoveryTool(c.userId, c.sendProgress),
    email_validate: (m, c) => m.createEmailValidateTool(c.userId, c.sendProgress),
    save_to_crm: (m, c) => m.createSaveToCRMTool(c.userId, c.workspaceId, c.sendProgress, c.onChunk),
  }),
  group(() => import('../../_shared/tools/material-scrape-tools.ts'), 'admin', {
    scrape_materials_from_url: (m, c) => m.createMaterialScrapeTool(c.userId, c.workspaceId, c.sendProgress),
    suggest_extraction_fields: (m, c) => m.createFieldSuggestTool(c.userId, c.workspaceId, c.sendProgress),
  }),
  group(() => import('../../_shared/tools/database-tools.ts'), 'operatorSession', {
    queryDatabase: (m) => m.createQueryDatabaseTool(),
  }),
  group(() => import('../../_shared/tools/ops-tools.ts'), 'operatorSession', {
    checkServerHealth: (m) => m.createCheckServerHealthTool(),
    querySentry: (m) => m.createQuerySentryTool(),
    ingestion_report: (m, c) => m.createIngestionReportTool(c.userId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/ops-tools.ts'), 'admin', {
    ingest_catalog: (m, c) => m.createIngestCatalogTool(c.userId, c.workspaceId, c.userJwt, c.documents, c.onChunk),
    import_catalog_data: (m, c) => m.createImportCatalogDataTool(c.userId, c.workspaceId, c.userJwt, c.documents, c.onChunk),
  }),
];
