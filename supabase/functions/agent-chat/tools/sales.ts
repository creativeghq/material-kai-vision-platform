import { savableMedia } from '../../_shared/conversation-media.ts';
import { group } from './binding.ts';

export const SALES_TOOLS = [
  group(() => import('../../_shared/tools/crm-tools.ts'), 'everyone', {
    search_crm_by_kad: (m, c) => m.createCrmKadSearchTool(c.workspaceId, c.onChunk),
    create_company_from_vat: (m, c) => m.createCompanyFromVatTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    enrich_company_from_aade: (m, c) => m.createEnrichCompanyFromAadeTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    manage_deal: (m, c) => m.createManageDealTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    manage_leads: (m, c) => m.createManageLeadsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    customer_health: (m, c) => m.createCustomerHealthTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    manage_counterparty_bank_account: (m, c) => m.createManageCounterpartyBankAccountTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    manage_crm: (m, c) => m.createManageCrmTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/presentation-sheet-tool.ts'), 'everyone', {
    generate_presentation_sheet: (m, c) => m.createPresentationSheetTool(c.userId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/client-package-tools.ts'), 'everyone', {
    manage_client_view: (m, c) => m.createManageClientViewTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    save_to_moodboard: (m, c) => m.createSaveToMoodboardTool(c.userId, c.workspaceId, c.userJwt,
      savableMedia(c.conversationMedia, c.toolImages, c.images.length > 0, Deno.env.get('SUPABASE_URL') ?? '')),
  }),
  group(() => import('../../_shared/tools/appointments-tools.ts'), 'everyone', {
    manage_appointments: (m, c) => m.createManageAppointmentsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/custom-fields-tools.ts'), 'everyone', {
    manage_custom_fields: (m, c) => m.createManageCustomFieldsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/real-estate-tools.ts'), 'everyone', {
    manage_real_estate: (m, c) => m.createManageRealEstateTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/quote-tools.ts'), 'everyone', {
    create_quote: (m, c) => m.createCreateQuoteTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    convert_quote_to_order: (m, c) => m.createConvertQuoteToOrderTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    add_quote_amendment: (m, c) => m.createAddQuoteAmendmentTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    quote_road_freight: (m, c) => m.createQuoteRoadFreightTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    generate_quote_pdf: (m, c) => m.createGenerateQuotePdfTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    list_my_quotes: (m, c) => m.createListMyQuotesTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    raise_quote_request: (m, c) => m.createRaiseQuoteRequestTool(c.userId, c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/graph-tools.ts'), 'everyone', {
    product_provenance: (m, c) => m.createProductProvenanceTool(c.workspaceId, c.onChunk, c.userJwt, c.userId),
    product_price_history: (m, c) => m.createProductPriceHistoryTool(c.workspaceId, c.onChunk),
    projects_using_product: (m, c) => m.createProjectsUsingProductTool(c.workspaceId, c.onChunk, c.userJwt, c.userId),
    products_in_project: (m, c) => m.createProductsInProjectTool(c.workspaceId, c.onChunk, c.userJwt, c.userId),
    customer_overview: (m, c) => m.createCustomerOverviewTool(c.workspaceId, c.onChunk, c.userJwt, c.userId),
    products_by_brand: (m, c) => m.createProductsByBrandTool(c.workspaceId, c.onChunk),
    brand_overview: (m, c) => m.createBrandOverviewTool(c.workspaceId, c.onChunk),
    related_products: (m, c) => m.createRelatedProductsTool(c.workspaceId, c.onChunk, c.userJwt, c.userId),
    find_products_by_spec: (m, c) => m.createFindProductsBySpecTool(c.workspaceId, c.onChunk),
    price_my_spec: (m, c) => m.createPriceMySpecTool(c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/graph-tools.ts'), 'admin', {
    supplier_overview: (m, c) => m.createSupplierOverviewTool(c.workspaceId, c.onChunk, c.userJwt, c.userId),
  }),
  group(() => import('../../_shared/tools/embed-tools.ts'), 'everyone', {
    embed_readiness: (m, c) => m.createEmbedReadinessTool(c.workspaceId, c.onChunk),
    embed_overview: (m, c) => m.createEmbedOverviewTool(c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/service-visit-tools.ts'), 'everyone', {
    manage_service_visits: (m, c) => m.createManageServiceVisitsTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
  }),
  group(() => import('../../_shared/tools/warranty-tools.ts'), 'everyone', {
    manage_warranties: (m, c) => m.createManageWarrantiesTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
  }),
  group(() => import('../../_shared/tools/price-tools.ts'), 'admin', {
    price_lookup: (m, c) => m.createPriceLookupTool(c.workspaceId, c.onChunk),
    submit_price_proposal: (m, c) => m.createSubmitPriceProposalTool(c.workspaceId, c.onChunk),
    set_product_price: (m, c) => m.createSetProductPriceTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    factory_pricing: (m, c) => m.createFactoryPricingTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    customer_discounts: (m, c) => m.createCustomerDiscountsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/catalog-tools.ts'), 'admin', {
    create_catalog: (m, c) => m.createCreateCatalogTool(c.userId, c.workspaceId, c.onChunk),
    attach_catalog_pdfs: (m, c) => m.createAttachCatalogPdfsTool(c.userId, c.workspaceId, c.onChunk),
    extract_from_catalog_pdfs: (m, c) => m.createExtractFromCatalogPdfsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    translate_pdf_to_catalog: (m, c) => m.createTranslatePdfToCatalogTool(c.userId, c.workspaceId, c.onChunk),
    add_material_to_catalog: (m, c) => m.createAddMaterialToCatalogTool(c.userId, c.workspaceId, c.onChunk),
    find_image_for_material: (m, c) => m.createFindImageForMaterialTool(c.userId, c.workspaceId, c.onChunk),
    adjust_catalog_pricing: (m, c) => m.createAdjustCatalogPricingTool(c.userId, c.workspaceId, c.onChunk),
    generate_catalog_pdf: (m, c) => m.createGenerateCatalogPdfTool(c.userId, c.workspaceId, c.onChunk),
    publish_catalog: (m, c) => m.createPublishCatalogTool(c.userId, c.workspaceId, c.onChunk),
  }),
];
