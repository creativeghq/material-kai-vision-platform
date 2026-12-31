# Showroom Scenes (#662)

One photographed scene, many pre-rendered product variants. An operator builds it at `/showroom-scenes`; visitors see it at `/showroom/:sceneId`.

## Model
- `showroom_scenes` (draft | published), `showroom_scene_zones` (a painted mask plus a hotspot centroid), `showroom_scene_variants` (zone x product x `color`, `cache_status` pending | claimed | ok | failed).
- A product with colours is offered once per colour. The colour list comes from `image_product_associations.variant_attributes`, and the material reference and the swatch both come from `get_product_variant_images`, which prefers a face-on swatch over a room photo.
- Zones and variants carry `workspace_id` with composite FKs `(scene_id, workspace_id)` and `(zone_id, workspace_id)`, so a member cannot link a row to another workspace's parent. Do not add a simple FK beside them: it breaks PostgREST embeds.
- Module slug `showroom-scenes`, capability `moodboards.use`.

## Rendering
- The operator paints a zone, picks products, confirms the credit cost, and the client renders sequentially through `generate-region-edit` (`scene_variant` input, 6 credits each, debit before and refund on failure).
- The prompt is the `showroom_scene_variant` row in `prompts`; never inline it.
- The raw model output is composited back through the mask against the ORIGINAL scene (`keepOnlyMarkedArea`), so pixels outside the zone are never regenerated.
- `claim_showroom_variant` is the claim: a retry cannot render or bill the same variant twice, and a claim older than 10 minutes becomes `failed` rather than re-running (the call that expires it returns no claim; re-rendering is a separate, explicit call). The claim returns its `claimed_at` token, and `finish_showroom_variant` / `fail_showroom_variant` refuse a token that is no longer the current claim, so a late result from a superseded render is never stored.

## Public read
- `get_public_showroom_scene` is SECURITY DEFINER and anon-executable on purpose. It returns only published scenes, each zone's mask, and per finish the product id, name, colour, swatch and buyer price. A chosen finish links to `/store/<slug>?product=` only while the workspace's store is open and lists that product.
- The price is `get_product_price_for_workspace(..., 'buyer')` through `_showroom_buyer_price`, which forces the anon claim so a signed-in non-member sees the same thing. No cost, margin or supplier is ever returned; an unpriced product reads "Price on request".
- The viewer keeps one pick per area and layers each render over the photo through its mask (`paintedMask` + feather, the same compositing the builder uses), so several areas combine in one image.
- `submit_showroom_enquiry` (anon, DEFINER) creates a `crm_leads` row (source website, `source_ref` = `showroom:<scene id>`) in the scene's workspace. The product must be a rendered variant of that scene, the same email is deduped for 24 hours, and a scene takes at most 10 enquiries an hour.
- Both functions are on the `check_security_invariants` anon allowlist.

## Storage
The three tables are in `build_storage_reference_set()`, so the orphan cron keeps live scene, mask and render files.

## Agent
`manage_showroom_scenes` (toolkit `showroom-scenes`, module-gated) lists scenes with their public links and publishes or unpublishes one behind the Approve/Decline card. Painting and rendering stay in the builder because they spend credits and composite in the browser.

## Not built yet
- Add to quote from the viewer (an enquiry becomes a lead; a quote is the operator's step).
- The enquiry cap is per scene, not per visitor, because SQL has no trusted client IP.
