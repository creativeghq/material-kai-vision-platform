# Showroom Scenes (#662)

One photographed scene, many pre-rendered product variants. An operator builds it at `/showroom-scenes`; visitors see it at `/showroom/:sceneId`.

## Model
- `showroom_scenes` (draft | published), `showroom_scene_zones` (a painted mask plus a hotspot centroid), `showroom_scene_variants` (zone x product, `cache_status` pending | claimed | ok | failed).
- Zones and variants carry `workspace_id` with composite FKs `(scene_id, workspace_id)` and `(zone_id, workspace_id)`, so a member cannot link a row to another workspace's parent. Do not add a simple FK beside them: it breaks PostgREST embeds.
- Module slug `showroom-scenes`, capability `moodboards.use`.

## Rendering
- The operator paints a zone, picks products, confirms the credit cost, and the client renders sequentially through `generate-region-edit` (`scene_variant` input, 6 credits each, debit before and refund on failure).
- The prompt is the `showroom_scene_variant` row in `prompts`; never inline it.
- The raw model output is composited back through the mask against the ORIGINAL scene (`keepOnlyMarkedArea`), so pixels outside the zone are never regenerated.
- `claim_showroom_variant` is the claim: a retry cannot render or bill the same variant twice, and a claim older than 10 minutes becomes `failed` rather than re-running.

## Public read
- `get_public_showroom_scene` is SECURITY DEFINER and anon-executable on purpose. It returns only published scenes and only product id and name. The `2-anon-definer-exec` WARN on it is intended.
- Prices and cost are never returned.

## Storage
The three tables are in `build_storage_reference_set()`, so the orphan cron keeps live scene, mask and render files.

## Not built yet
- Add to quote and prices on hotspots (needs a decision on public price exposure and an anon lead RPC; none exists today).
- Combining swaps from several zones in one image (each variant is edited from the original, so choosing another zone resets).
- An agent tool to list and render scenes.
- A credited end-to-end Gemini render test.
