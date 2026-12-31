import { group } from './binding.ts';

/** Exact edits of the person's own picture or plan; the multi-model grid can only redesign. */
const GEMINI_ONLY_MODES = new Set<string | undefined>([
  'floor-plan-render', 'floor-plan-3d', 'copy-style', 'floor-plan-text', 'image-edit',
  'product-shot', 'product-lifestyle', 'material-texture', 'unstage',
]);

export const DESIGN_TOOLS = [
  group(() => import('../../_shared/tools/scene-studio-tools.ts'), 'everyone', {
    manage_scenes: (m, c) => m.createManageScenesTool(c.userId, c.workspaceId, c.userJwt, c.onChunk, c.toolImages),
    scene_library: (m, c) => m.createSceneLibraryTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/showroom-tools.ts'), 'everyone', {
    manage_showroom_scenes: (m, c) => m.createManageShowroomScenesTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/generation-tools.ts'), 'everyone', {
    generate_3d: (m, c) => !GEMINI_ONLY_MODES.has(c.generationMode) && m.create3DGenerationTool(c.userId, c.workspaceId, c.onChunk, c.toolImages, c.conversationImages),
    generate_gemini: (m, c) => m.createGeminiGenerationTool(c.userId, c.workspaceId, c.toolImages, c.conversationImages, c.onChunk, c.pinnedMaterialImages, c.generationMode, c.conversationId),
    virtual_staging: (m, c) => m.createVirtualStagingTool(c.userId, c.workspaceId, c.conversationImages, c.onChunk, c.conversationId, c.toolImages),
    check_generation_status: (m, c) => m.createGenerationStatusTool(c.workspaceId),
    apply_lighting_preset: (m, c) => m.createApplyLightingPresetTool(c.userId, c.workspaceId, c.conversationImages, c.onChunk, c.conversationId, c.toolImages),
    visualize_on_surface: (m, c) => m.createVisualizeOnSurfaceTool(c.workspaceId, c.onChunk),
  }),
];
