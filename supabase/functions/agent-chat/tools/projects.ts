import { group } from './binding.ts';

export const PROJECTS_TOOLS = [
  group(() => import('../../_shared/tools/project-tools.ts'), 'everyone', {
    create_project: (m, c) => m.createCreateProjectTool(c.userId, c.workspaceId, c.onChunk),
    list_my_projects: (m, c) => m.createListMyProjectsTool(c.userId, c.workspaceId, c.onChunk),
    find_project: (m, c) => m.createFindProjectTool(c.userId, c.workspaceId, c.onChunk),
    add_task: (m, c) => m.createAddTaskTool(c.userId, c.workspaceId, c.onChunk),
    update_task: (m, c) => m.createUpdateTaskTool(c.userId, c.workspaceId),
    add_purchase_item: (m, c) => m.createAddPurchaseItemTool(c.userId, c.workspaceId, c.onChunk),
    generate_purchase_sheet: (m, c) => m.createGeneratePurchaseSheetTool(c.userId, c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/construction-tools.ts'), 'everyone', {
    project_cvr: (m, c) => m.createProjectCvrTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    project_applications: (m, c) => m.createProjectApplicationsTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    list_variations: (m, c) => m.createListVariationsTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    tender_status: (m, c) => m.createTenderStatusTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    tender_bid_analysis: (m, c) => m.createBidAnalysisTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
    drawing_takeoff: (m, c) => m.createDrawingTakeoffTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
  }),
];
