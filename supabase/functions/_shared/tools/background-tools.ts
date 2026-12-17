/**
 * Background Tools: createDispatchBackgroundTaskTool, createInteriorVideoV2Tool
 */

import { resolveImageSlots } from './image-slots.ts';
import { resolveMediaSource } from '../conversation-media.ts';
import { serviceClient } from '../supabase-client.ts';
import { userHasWorkspaceCapability } from '../auth.ts';

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

/**
 * Agent Configurations with RBAC
 */
/**
 * LangChain Tool: Dispatch Background Task
 *
 * Admin-only. Called by KAI when a task is too large or time-consuming
 * to complete inline. Creates an agent_runs row and fires the
 * background-agent-runner edge function asynchronously.
 *
 * The user receives an immediate acknowledgement with the run_id
 * so they can track progress on the admin monitoring page.
 */
const KAI_SYSTEM_AGENT_ID = '00000000-0000-0000-0000-000000000001';

/** The conversation the finished report comes back to. */
async function ensureResultConversation(
  userId: string,
  agentKey: string,
  taskPrompt: string,
): Promise<string | null> {
  try {
    const title = taskPrompt.length > 50 ? `${taskPrompt.slice(0, 50)}…` : taskPrompt;
    const { data, error } = await supabase
      .from('agent_chat_conversations')
      .insert({
        user_id:  userId,
        agent_id: agentKey,
        title:    `Background task — ${title}`,
      })
      .select('id')
      .single();
    if (error || !data) {
      console.warn('[dispatch_background_task] could not open a result conversation:', error?.message);
      return null;
    }
    return data.id as string;
  } catch (e) {
    console.warn('[dispatch_background_task] could not open a result conversation:', (e as Error)?.message);
    return null;
  }
}

export const createDispatchBackgroundTaskTool = (
  userId: string,
  workspaceId: string,
  conversationId: string | null,
  agentKey = 'kai',
) => {
  return tool(
    async ({ task_prompt, model_override, context_snippet, reason }) => {
      try {
        if (!workspaceId || !(await userHasWorkspaceCapability(supabase, userId, workspaceId, 'workspace.manage'))) {
          return JSON.stringify({ success: false, error: 'Background tasks can only be dispatched by a workspace owner or admin.' });
        }
        // Where the report lands. Almost always the conversation this turn belongs to; opened
        // here only for a dispatch that arrived without one (a direct API call, a probe).
        const resultConversationId =
          conversationId ?? await ensureResultConversation(userId, agentKey, task_prompt);

        // 1. Create an agent_runs row in pending state
        const { data: run, error: runError } = await supabase
          .from('agent_runs')
          .insert({
            agent_id:     KAI_SYSTEM_AGENT_ID,
            status:       'pending',
            triggered_by: 'chat',
            input_data:   {
              task_prompt,
              context_snippet: context_snippet ?? '',
              model_override:  model_override ?? null,
              dispatched_by:   userId,
              conversation_id: resultConversationId,   // used to post result back to chat
            },
            workspace_id: workspaceId,
          })
          .select('id')
          .single();

        if (runError || !run) {
          throw new Error(`Failed to create run: ${runError?.message}`);
        }

        const runId = run.id as string;

        // 2. Fire-and-forget to background-agent-runner.
        // On dispatch failure we mark the agent_run as failed so the user/monitoring
        // sees a terminal state instead of a run stuck in 'pending' forever.
        const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
        const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
        const dispatch = fetch(`${supabaseUrl}/functions/v1/background-agent-runner`, {
          method:  'POST',
          headers: {
            'Content-Type':  'application/json',
            'Authorization': `Bearer ${serviceKey}`,
          },
          body: JSON.stringify({
            agent_id:     KAI_SYSTEM_AGENT_ID,
            run_id:       runId,
            triggered_by: 'chat',
            input_data:   { task_prompt, context_snippet, model_override },
          }),
        });

        dispatch
          .then(async (res) => {
            if (!res.ok) {
              const errText = await res.text().catch(() => res.statusText);
              console.error(`[dispatch_background_task] Runner returned ${res.status}: ${errText}`);
              await supabase
                .from('agent_runs')
                .update({
                  status: 'failed',
                  error_message: `Runner dispatch failed (${res.status}): ${errText || res.statusText}`,
                  completed_at: new Date().toISOString(),
                })
                .eq('id', runId);
            }
          })
          .catch(async (err) => {
            console.error('[dispatch_background_task] Fire-and-forget error:', err);
            await supabase
              .from('agent_runs')
              .update({
                status: 'failed',
                error_message: `Runner dispatch network error: ${err instanceof Error ? err.message : String(err)}`,
                completed_at: new Date().toISOString(),
              })
              .eq('id', runId);
          });


        // Was the dispatch ACCEPTED? This tool used to return success unconditionally, because the
        // fetch above was pure fire-and-forget. On 2026-08-18 the runner 404'd every chat dispatch
        // (the tenancy check could not hold for a NULL-workspace system agent) — the run died 2
        // seconds after creation, and the agent, reading `success: true`, told the user "results
        // will land in this thread". They never could. A tool that reports success for work it
        // never confirmed started is worse than one that fails loudly.
        const verdict = await Promise.race([
          dispatch.then((res) => (res.ok ? 'accepted' : `refused_${res.status}`)).catch(() => 'unreachable'),
          new Promise<string>((resolve) => setTimeout(() => resolve('running'), 8000)),
        ]);

        if (verdict !== 'accepted' && verdict !== 'running') {
          return JSON.stringify({
            success: false,
            run_id:  runId,
            error:   `The background runner refused the task (${verdict}). Nothing is running. Do NOT tell the user work is in progress — say the background dispatch failed and offer to run a smaller scope inline instead.`,
          });
        }

        return JSON.stringify({
          success:    true,
          run_id:     runId,
          message:    resultConversationId
            ? (conversationId
              ? "Background task started. I'll post the results back here in this conversation once complete."
              : "Background task started. This turn had no conversation, so I opened one for it — the results will be posted there, and the bell notification will open it.")
            : "Background task started, but I could not open a conversation for the results — they will only be visible in Admin → Background Tasks.",
          task_preview: task_prompt.slice(0, 120),
          reason,
        });
      } catch (error) {
        console.error('[dispatch_background_task] Error:', error);
        return JSON.stringify({
          success: false,
          error:   error instanceof Error ? error.message : String(error),
        });
      }
    },
    {
      name: 'dispatch_background_task',
      description: [
        'Dispatch a complex or long-running task to run asynchronously in the background.',
        'Use this when: (1) the task would take more than ~30 seconds, (2) it requires many iterations or large batch processing,',
        '(3) the user explicitly asks to run something in the background, or (4) it is a repeatable scheduled operation.',
        'The task will be executed by the KAI background agent using the full tool suite.',
        'Returns immediately with a run_id the user can use to track progress.',
      ].join(' '),
      schema: z.object({
        task_prompt:      z.string().describe('The complete task description — be detailed, include all context the background agent will need.'),
        reason:           z.string().describe('One sentence explaining WHY you are dispatching this to the background (e.g., "requires processing 500 products which would exceed the response time limit").'),
        model_override:   z.string().optional().describe('Specific model to use, e.g. claude-opus-5-5, claude-haiku-5-5. Omit to use default.'),
        context_snippet:  z.string().optional().describe('Relevant excerpt from the current conversation for context (max 500 chars).'),
      }),
    }
  );
};

// ═══════════════════════════════════════════════════════════════
// Interior Video V2 Tool (multi-model)
// ═══════════════════════════════════════════════════════════════

export const createInteriorVideoV2Tool = (
  userId: string,
  workspaceId: string,
  onChunk?: (chunk: any) => void,
  conversationId?: string,
  conversationImages: string[] = [],
  userImages: string[] = [],
) => {
  return tool(
    async ({ source_image_url: explicitSource, source, video_type, model, prompt, aspect_ratio, duration_seconds, before_image_url, reference_image_urls, last_frame_url, invented_camera }) => {
      const slots = resolveImageSlots(userImages.length);
      const picked = resolveMediaSource({
        sourceImageUrl: explicitSource, source, conversationImages,
        uploadedRoom: slots.baseIndex >= 0 ? userImages[slots.baseIndex] : undefined,
      });
      const source_image_url = picked.url;
      if (!source_image_url) {
        return JSON.stringify({ success: false, error: 'No image to animate: attach one, generate one first, or pass source_image_url.' });
      }
      if (video_type === 'before_after' && !model) {
        if (!before_image_url) return JSON.stringify({ success: false, error: 'before_after needs before_image_url: ask for the before photo.' });
        onChunk?.({ type: 'before_after_video', before_image_url, after_image_url: source_image_url, timestamp: Date.now() });
        return JSON.stringify({ success: true, credits_used: 0, before_image_url, source_image_url, message: 'The before and after is being drawn from the two real pictures on screen (free, about 10 seconds) and arrives in this conversation. Do not call again.' });
      }
      if ((video_type === 'walkthrough' || video_type === 'floorplan_flythrough') && !model && !invented_camera) {
        const { data: rendered } = await serviceClient().from('scene_renders').select('floor_plan_id, floor_plans!inner(id, name, source_kind, extract_status, workspace_id)')
          .eq('image_url', source_image_url).eq('workspace_id', workspaceId).limit(1).maybeSingle();
        const scene = (rendered as { floor_plans?: Record<string, unknown> } | null)?.floor_plans;
        if (scene) {
          onChunk?.({ type: 'scene_studio_scene', scene: { ...scene, intent: { mode: 'record_walkthrough', object_id: null, room_id: null, nonce: Date.now() } }, timestamp: Date.now() });
          return JSON.stringify({ success: true, credits_used: 0, scene_id: scene.id, message: 'This picture was rendered from a 3D room, so the real walkthrough of that room is recording on the canvas (free, about half a minute; the tab must stay in front) and arrives in this conversation. Do not call again. Pass invented_camera only if the person asks for an AI-imagined clip instead.' });
        }
      }
      try {
        onChunk?.({ type: 'tool_progress', status: `Starting ${video_type} video generation with ${model ?? 'auto-selected model'}...`, timestamp: Date.now() });

        const videoController = new AbortController();
        const videoTimeoutId = setTimeout(() => videoController.abort(), 300_000);
        let response;
        try {
          response = await fetch(`${SUPABASE_URL}/functions/v1/generate-interior-video-v2`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              user_id: userId,
              workspace_id: workspaceId,
              source_image_url,
              video_type,
              model,
              prompt,
              aspect_ratio: aspect_ratio ?? '16:9',
              duration_seconds: duration_seconds ?? 8,
              before_image_url,
              ...(reference_image_urls?.length ? { reference_image_urls } : {}),
              ...(last_frame_url ? { last_frame_url } : {}),
              conversation_id: conversationId,
            }),
            signal: videoController.signal,
          });
        } finally {
          clearTimeout(videoTimeoutId);
        }

        if (!response.ok) {
          const errText = await response.text().catch(() => response.statusText);
          return JSON.stringify({
            success: false,
            error: `Video generation failed (${response.status}): ${errText || response.statusText}`,
          });
        }

        const result = await response.json();

        if (result.success && result.video_url) {
          onChunk?.({
            type: 'video_generated',
            video_url: result.video_url,
            job_id: result.job_id,
            model: result.model_used,
            credits_used: result.credits_used,
            video_type,
          });
        }

        // Echo the frame this animated. The whole upstream body used to be passed through
        // unfiltered, so the model learned nothing about WHAT was animated and described the
        // video anyway. The source is resolved before the call, so this is always known.
        return JSON.stringify({
          ...result,
          source_image_url,
          source_image_origin: picked.origin,
          ...(before_image_url ? { before_image_url } : {}),
        });
      } catch (error) {
        const isAbort = error instanceof Error && error.name === 'AbortError';
        return JSON.stringify({
          success: false,
          error: isAbort
            ? 'Video generation timed out after 300s. The backend may be overloaded — please retry.'
            : String(error),
        });
      }
    },
    {
      name: 'generate_video',
      description: `Generate an interior design video using AI. Routes to the best model based on video type.
Video types and the model each one prefers (the five values video_type accepts — there are no others):
- walkthrough: of a picture rendered from a 3D room, the real walkthrough is recorded free from that room; otherwise Gemini Omni or Wan3.0 invents a camera move through the picture (20-55cr). Say which one it was.
- product_spotlight: Kling 4.0 (45cr, 1080p) — keeps the room exactly as photographed while the camera moves
- before_after: free, drawn in the browser from before_image_url and the source image, so it starts and ends exactly on the two real pictures; passing a model makes an AI clip instead
- floorplan_flythrough: Wan3.0 720p (55cr) — aerial view flythrough
- social_reel: MiniMax H3 768p (25cr) — 15s with stereo audio, the reel format itself
If the preferred model's provider has no credential deployed, the generator substitutes the best
available one and returns substituted_from; say which model actually ran. If NOTHING is
available it refuses with no charge — report that as a platform configuration problem, not as
something the user did. Pass the model parameter only to override deliberately: an explicit
model that is unavailable is REFUSED rather than substituted.

Long-form, with sound (the only models here that pass 10 seconds):
- Wan3.0 480p/720p/1080p (30/55/110cr) — up to 30s, scored, up to 20 references
- Seedance 2.5 480p/720p (60/125cr) — up to 30s in ONE pass, scored, references carry a
  role (first frame / last frame / reference image), which is what holds a specific
  product in shot for the whole clip
- MiniMax H3 768p/480p (25/15cr) — 5-15s with stereo audio. The cheapest full clip here
  and the default for social_reel. It takes EITHER a source image OR reference images,
  never both, and with a source image the aspect ratio comes from that image.
- Luma Ray3.2 720p/1080p (20/70cr) — 5 or 10 seconds, silent, and the only model that
  interpolates from a first frame to a LAST frame: use it when the clip has to end on a
  specific image (before/after reveals), not just start from one.

Returns video_url when complete, or prediction_id if still processing (poll check_generation_status). YOU CANNOT SEE THE VIDEO THIS RETURNS — report the source_image_url it echoes back and never describe what happens on screen.`,
      schema: z.object({
        source_image_url: z.string().optional().describe('Image URL to animate: any earlier result in this conversation (a render, a staged room, a scene render) or an attachment. Omit to use the newest generated image.'),
        source: z.enum(['auto', 'my_upload', 'last_generated']).optional().describe('When source_image_url is omitted: my_upload animates the attached photo, otherwise the newest generated image.'),
        video_type: z.enum(['walkthrough', 'product_spotlight', 'before_after', 'floorplan_flythrough', 'social_reel'])
          .describe('Type of video to generate'),
        // These MUST be generate-interior-video-v2's VideoModel keys — the value is
        // forwarded to it verbatim, so any other id is a failed generation.
        model: z.enum([
          'gemini-omni-1.2-flash-1080p', 'kling-v4.0',
          'wan-3.0-480p', 'wan-3.0-720p', 'wan-3.0-1080p',
          'seedance-2.5-480p', 'seedance-2.5-720p',
          'h3-max-768p', 'h3-max-480p',
          'ray-3.2-720p', 'ray-3.2-1080p',
        ]).optional()
          .describe('Override model selection: gemini-omni-1.2-flash-1080p 30cr (Google, 3-15s with native audio described in the prompt), kling-v4.0 45cr (1080p, keeps the photo exact, collected in about 4 minutes), wan-3.0-480p 30cr, wan-3.0-720p 55cr, wan-3.0-1080p 110cr, seedance-2.5-480p 60cr, seedance-2.5-720p 125cr, h3-max-768p 25cr, h3-max-480p 15cr, ray-3.2-720p 20cr, ray-3.2-1080p 70cr (default: auto based on video_type)'),
        prompt: z.string().optional().describe('Additional prompt for the video generation'),
        aspect_ratio: z.enum(['16:9', '9:16', '1:1']).optional()
          .describe('16:9 for standard video, 9:16 for social reels (default: 16:9)'),
        // 16 was the ceiling when nothing here could exceed 10 seconds. Wan and Seedance
        // reach 30, and the generator clamps DOWN per model (15 for Omni, 10 for Kling),
        // so a wider range here cannot overspend — it can only stop capping the two
        // models whose whole point is the long clip.
        duration_seconds: z.number().int().min(4).max(30).optional()
          .describe('Duration in seconds, clamped to the model ceiling (kling 10s, ray 5 or 10s, omni/h3-max 15s, wan/seedance 30s). Default: 8'),
        before_image_url: z.string().optional()
          .describe('Required only for before_after type: the "before" state image URL'),
        reference_image_urls: z.array(z.string().url()).max(19).optional()
          .describe('Wan/Seedance: images held in shot (a product, a moodboard tile, another render of the room), by URL from this conversation.'),
        invented_camera: z.boolean().optional()
          .describe('walkthrough/floorplan_flythrough of a 3D room render: true only when the person asks for an AI-imagined clip instead of the real recorded walkthrough.'),
        last_frame_url: z.string().url().optional()
          .describe('Wan/Seedance/Ray: the frame the clip ends on, e.g. a second render of the same 3D room from another camera, so the motion is between two real views.'),
      }),
    }
  );
};
