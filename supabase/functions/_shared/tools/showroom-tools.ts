/** Showroom Tools — agent-chat surface for the Showroom Scenes module (#662). */

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { callerDbClient } from '../caller-client.ts';
import { moduleGate } from './module-gate.ts';

const MODULE_SLUG = 'showroom-scenes';

export const createManageShowroomScenesTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ action, scene_id, confirm }) => {
      const blocked = await moduleGate(workspaceId, MODULE_SLUG);
      if (blocked) return blocked;
      if (!userId) return JSON.stringify({ success: false, error: 'No signed-in user.' });
      const sb = callerDbClient(jwt, userId, workspaceId);

      if (action === 'list') {
        const { data: scenes, error } = await sb.from('showroom_scenes')
          .select('id, name, category, status, created_at')
          .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(50);
        if (error) return JSON.stringify({ success: false, error: error.message });
        const ids = (scenes ?? []).map((s: any) => s.id);
        const { data: zones } = ids.length ? await sb.from('showroom_scene_zones').select('scene_id').in('scene_id', ids) : { data: [] };
        const { data: variants } = ids.length ? await sb.from('showroom_scene_variants').select('scene_id, cache_status').in('scene_id', ids) : { data: [] };
        const rows = (scenes ?? []).map((s: any) => ({
          ...s,
          areas: (zones ?? []).filter((z: any) => z.scene_id === s.id).length,
          rendered: (variants ?? []).filter((v: any) => v.scene_id === s.id && v.cache_status === 'ok').length,
          pending: (variants ?? []).filter((v: any) => v.scene_id === s.id && v.cache_status !== 'ok').length,
          builder_path: `/showroom-scenes/${s.id}`,
          public_path: s.status === 'published' ? `/showroom/${s.id}` : null,
        }));
        onChunk?.({ type: 'showroom_scenes', scenes: rows, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: rows.length, scenes: rows, note: 'Rendering variants costs credits and is done in the builder (Showroom Scenes → All Scenes), where the user confirms the cost.' });
      }

      if (!scene_id) return JSON.stringify({ success: false, error: `${action} needs a scene_id (use list first).` });
      const { data: scene } = await sb.from('showroom_scenes').select('id, name, status').eq('id', scene_id).eq('workspace_id', workspaceId).maybeSingle();
      if (!scene) return JSON.stringify({ success: false, error: 'Scene not found in this workspace.' });
      const target = action === 'publish' ? 'published' : 'draft';
      if (scene.status === target) return JSON.stringify({ success: true, unchanged: true, status: target });

      if (action === 'publish') {
        const { count } = await sb.from('showroom_scene_variants').select('id', { count: 'exact', head: true }).eq('scene_id', scene_id).eq('cache_status', 'ok');
        if (!count) return JSON.stringify({ success: false, error: 'Render at least one variant in the builder before publishing.', builder_path: `/showroom-scenes/${scene_id}` });
      }

      if (confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'manage_showroom_scenes',
          input: { action, scene_id },
          title: action === 'publish' ? 'Publish this scene?' : 'Unpublish this scene?',
          summary: action === 'publish'
            ? `Publish "${scene.name}". Anyone with the link can view it, see product names and prices, and send an enquiry.`
            : `Unpublish "${scene.name}". Its public link will stop working.`,
          danger: action === 'publish',
          toolkit_id: 'showroom-scenes',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
      }

      const { error } = await sb.from('showroom_scenes').update({ status: target }).eq('id', scene_id).eq('workspace_id', workspaceId);
      if (error) return JSON.stringify({ success: false, error: error.message });
      return JSON.stringify({ success: true, status: target, public_path: target === 'published' ? `/showroom/${scene_id}` : null });
    },
    {
      name: 'manage_showroom_scenes',
      description:
        'Showroom Scenes: one photo shown with many product finishes. list shows your scenes with areas, '
        + 'rendered and pending finishes and the public link. publish / unpublish a scene (always asks the user to '
        + 'Approve/Decline first; a scene needs at least one rendered finish). Painting areas and rendering '
        + 'finishes costs credits and happens in the builder, not here. 0 credits.',
      schema: z.object({
        action: z.enum(['list', 'publish', 'unpublish']).default('list'),
        scene_id: z.string().uuid().optional().describe('publish / unpublish: the scene to change (from list).'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
