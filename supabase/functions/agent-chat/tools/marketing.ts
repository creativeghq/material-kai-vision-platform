import { group } from './binding.ts';

export const MARKETING_TOOLS = [
  group(() => import('../../_shared/tools/mention-tools.ts'), 'everyone', {
    track_product_mentions: (m, c) => m.createTrackProductMentionsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    get_mention_summary: (m, c) => m.createGetMentionSummaryTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    check_llm_visibility: (m, c) => m.createCheckLlmVisibilityTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    find_negative_mentions: (m, c) => m.createFindNegativeMentionsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/price-monitoring-tools.ts'), 'everyone', {
    track_product_prices: (m, c) => m.createTrackProductPricesTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    get_price_summary: (m, c) => m.createGetPriceSummaryTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/email-marketing-tools.ts'), 'everyone', {
    manage_email_campaign: (m, c) => m.createManageEmailCampaignTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/messaging-tools.ts'), 'everyone', {
    manage_messaging: (m, c) => m.createManageMessagingTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/inbox-tools.ts'), 'everyone', {
    manage_inbox: (m, c) => m.createManageInboxTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/reviews-tools.ts'), 'everyone', {
    manage_reviews: (m, c) => m.createManageReviewsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/job-research-tools.ts'), 'everyone', {
    track_job_search: (m, c) => m.createTrackJobSearchTool(c.userId, c.workspaceId, c.userJwt, c.onChunk, c.conversationId),
    list_my_job_searches: (m, c) => m.createListMyJobSearchesTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    find_jobs: (m, c) => m.createFindJobsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    get_job_digest_preview: (m, c) => m.createGetJobDigestPreviewTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    manage_job_sites: (m, c) => m.createManageJobSitesTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/signals-tools.ts'), 'everyone', {
    find_hiring_companies: (m, c) => m.createFindHiringCompaniesTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    find_companies_using_technology: (m, c) => m.createFindCompaniesUsingTechnologyTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    find_companies_in_market: (m, c) => m.createFindCompaniesInMarketTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    company_signals: (m, c) => m.createCompanySignalsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    manage_signal: (m, c) => m.createManageSignalTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    describe_signal: (m, c) => m.createDescribeSignalTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/google-ads-tools.ts'), 'everyone', {
    google_ads_account: (m, c) => m.createGoogleAdsAccountTool(c.workspaceId, c.userJwt, c.onChunk),
    google_ads_report: (m, c) => m.createGoogleAdsReportTool(c.workspaceId, c.userJwt, c.onChunk),
    google_ads_audit: (m, c) => m.createGoogleAdsAuditTool(c.workspaceId, c.userJwt, c.onChunk),
    google_ads_draft_campaign: (m, c) => m.createGoogleAdsDraftCampaignTool(c.workspaceId, c.userJwt, c.onChunk),
    manage_google_ads: (m, c) => m.createManageGoogleAdsTool(c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/social-ads-tools.ts'), 'everyone', {
    social_ads: (m, c) => m.createSocialAdsTool(c.workspaceId, c.userJwt, c.onChunk),
    manage_social_ads: (m, c) => m.createManageSocialAdsTool(c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/creative-tools.ts'), 'everyone', {
    manage_creative: (m, c) => m.createManageCreativeTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/flow-tools.ts'), 'everyone', {
    manage_flows: (m, c) => m.createManageFlowsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/social-tools.ts'), 'everyone', {
    manage_social: (m, c) => m.createManageSocialTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/social-research-tools.ts'), 'everyone', {
    find_viral_posts: (m, c) => m.createFindViralPostsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    decode_social_post: (m, c) => m.createDecodeSocialPostTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    track_social_creator: (m, c) => m.createTrackSocialCreatorTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    social_ab_test: (m, c) => m.createSocialAbTestTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/brand-tools.ts'), 'everyone', {
    propose_brand_change: (m, c) => m.createProposeBrandChangeTool(c.userId, c.workspaceId, c.userJwt, c.agentId, c.onChunk),
  }),
];
