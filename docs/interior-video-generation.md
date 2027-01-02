# Interior Video Generation

Multi-model AI video generation for interior design — cinematic walkthroughs, product spotlights, before/after reveals, and social reels.

---

## Overview

The `generate-interior-video-v2` edge function routes to the optimal AI video model based on video type or an explicit model override. It handles the full lifecycle: model selection, async polling, timeout handling, and storage.

**Edge Function:** `generate-interior-video-v2`

---

## Walkthroughs and before/after are free when the real thing exists

- **Walkthrough / flythrough of a picture rendered from a 3D room**: the room itself is recorded in the browser, frame by frame (`WalkthroughRecorder`), with the furniture models, photoreal rooms and renders the client view shows. No model call. `generate_video` sends it there unless `invented_camera` or an explicit `model` is passed.
- **Before/after**: a wipe drawn in the browser from the two real pictures (`src/lib/scene/beforeAfterVideo.ts`). No model call unless a `model` is passed.

## Models

| Model | Credits | Max length | Audio | Best For |
|---|---|---|---|---|
| `gemini-omni-1.2-flash-1080p` | 30 | 15s | yes | Floor-plan flythroughs; Google upscales it from 720p |
| `kling-v4.0` | 45 | 10s | no | Keeps the room exactly as photographed, 1080p. Takes about 4 minutes, so it is collected by cron |
| `muse-video-2` | 45 | 30s | yes | Walkthroughs of a photo, and any clip that must hold product photos in shot (up to 19 `reference_image_urls`). 720p, no end frame |
| `h3-max-1080p` | 50 | 15s | yes (stereo) | Full HD, refined from the 768p pass: Creative Studio's Full HD footage |
| `h3-max-768p` | 25 | 15s | yes (stereo) | Social reels — the cheapest full clip, rendered in seconds |
| `h3-max-480p` | 15 | 15s | yes (stereo) | The same at 480p, for drafts |
| `ray-3.2-720p` | 20 | 10s | no | First-to-last frame: ending on a specific image |
| `ray-3.2-1080p` | 70 | 10s | no | The same at 1080p |

Credit prices are floors, not preferences: each one covers the provider bill for a MAX-LENGTH
clip of that model at the platform's declared 1.5x markup, checked by
[tests/unit/videoCreditFloor.test.ts](../tests/unit/videoCreditFloor.test.ts).

Routing per provider: H3 Max and Muse Video 2 run on fal's queue through one helper (`_falVideo` in
`_shared/ai-client.ts`), Gemini Omni uses Google's API, Ray goes direct to Luma (below), and Kling 4.0
is the only Replicate model here.

**Luma Ray3.2 is raw REST, and not because no provider exists.** `@ai-sdk/luma` exposes exactly
two model ids — `photon-1` and `photon-flash-1` — which Luma's own model page says no longer
exist as a product, and it carries no video model at all. Ray *is* reachable through
`@ai-sdk/fal`, as `luma-ray-2` — the **deprecated** generation. An SDK path that reaches the
wrong model is worse than none, so this one goes direct to `https://agents.lumalabs.ai/v1`.
Version order does not sort numerically: Ray3 → Ray3.14 (Jan 2026) → **Ray3.2 (Jun 2026, current)**.

**Luma prices per clip, not per second, and not linearly** — 10 seconds costs 3× 5 seconds
($0.30 → $0.90 at 720p). The `ai_model_pricing` rows carry the **10-second** per-second rate,
because that is the clip length the flat credit fee has to cover. The generator sends 5s or 10s
and nothing between: those are the two durations Luma publishes a price for.

**H3 Max has two constraints that are the model’s, not ours**, so `generateVideoWithH3Max`
decides explicitly and reports back. It has **no reference-image input at all** — standard
H3 took up to nine and dropped them whenever a frame was present; this endpoint has no such
field (`references_dropped` in the response is the count the model never saw). And the
**aspect ratio comes from the frame** — the image-to-video endpoint has no `aspect_ratio`
field, so a vertical reel needs a vertical source image.

**Why raw REST and not `@ai-sdk/fal`.** The provider package exists and exposes `video()`, and
cannot address this endpoint: it hardcodes `https://queue.fal.run/fal-ai/${id}`, while H3 Max
is published under the `minimax` owner at `https://queue.fal.run/minimax/h3-max/image-to-video`.
It also sends `duration` as the string `"15s"` where the schema requires an integer, and knows
nothing of the REQUIRED `prompt_expansion_mode`. Three overrides deep it maps nothing we want.

**Muse Video 2 has two fal endpoints on one app.** Without references the source is the first frame
(`image-to-video`). With references the source becomes `@Image1`, the scene, and the rest are named in
the prompt as the products to keep (`reference-to-video`). In the 2027-01-02 test on our own pictures it
kept the room and the product, but another object in the room changed shape in the reference clip, so a
customer clip needs a look before it is sent. It costs $0.08 a second and the fee is flat, so an unstated
length gets 30 seconds for a walkthrough and 15 for anything else. A long clip outruns the call and is
collected by cron.

**Considered and not added (2027-01-02)**: Seedance 2.6 (moved the camera less than Muse in the same test
and added nothing over it) and Wan 3.0 / Seedance 2.5 (removed: no key was ever deployed, no clip was ever
made).

---

## Video Types & Auto-Routing

If you pass `video_type` without `model`, the function auto-selects:

| Video Type | Auto-Selected Model |
|---|---|
| `walkthrough` | `muse-video-2` |
| `floorplan_flythrough` | `gemini-omni-1.2-flash-1080p` |
| `product_spotlight` | `kling-v4.0` |
| `before_after` | `ray-3.2-720p` |
| `social_reel` | `h3-max-768p` |

`reference_image_urls` move the default to `muse-video-2`, and an end frame (`last_frame_url`) moves it to
the `before_after` order, because only Ray, H3 Max and Kling can land on one. The order and its fallbacks
are `preferredVideoModels` in `_shared/video-models.ts`; a provider with no key is skipped.

A **reel** goes to H3 Max: 15 seconds with stereo audio for 25 credits, rendered in seconds.

---

## API

```
POST /functions/v1/generate-interior-video-v2
Authorization: Bearer <jwt>
Content-Type: application/json
```

### Request Body

| Field | Type | Required | Description |
|---|---|---|---|
| `image_url` | string | Yes | Source room image URL |
| `prompt` | string | Yes | Text description of motion/camera movement |
| `video_type` | string | No* | `walkthrough` \| `product_spotlight` \| `before_after` \| `floorplan_flythrough` \| `social_reel` |
| `model` | string | No* | Explicit model override (see table above) |
| `aspect_ratio` | string | No | `16:9` (default) \| `9:16` \| `1:1` |
| `duration` | number | No | Duration in seconds (model-dependent max) |
| `workspace_id` | string | Yes | For credit deduction |
| `user_id` | string | No | For server-to-server calls |

*One of `video_type` or `model` is required.

### Aspect Ratios

| Ratio | Use Case |
|---|---|
| `16:9` | Standard landscape (walkthroughs, web) |
| `9:16` | Vertical (Instagram Reels, TikTok) |
| `1:1` | Square (Instagram feed) |

---

## Response

### Synchronous (generation completed within ~55s)

```json
{
  "success": true,
  "video_url": "https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/generation-videos/...",
  "model": "kling-v4.0",
  "credits_used": 20,
  "duration_ms": 42000
}
```

### Async (generation exceeded 55s timeout)

```json
{
  "success": true,
  "status": "processing",
  "job_id": "uuid",
  "prediction_id": "replicate-prediction-id",
  "model": "kling-v4.0",
  "credits_used": 45,
  "message": "Video generation in progress. Poll /functions/v1/generate-interior-video-v2?job_id=..."
}
```

Poll with `GET /functions/v1/generate-interior-video-v2?job_id=<uuid>` until `status = 'completed'`.

---

## Async Polling Pattern

Kling 4.0 takes about 4 minutes, longer than the call waits (50s). H3 Max usually finishes inside its 60s, but a busy queue can hold it longer, and a 30-second Muse clip took 82s in testing. All are collected the same way:

1. The response returns `job_id` and `status: 'processing'`; `replicate_prediction_id` (Kling) or `fal_request_id` (H3 Max, Muse) is stored on `generation_videos`.
2. pg_cron `generation-videos-collect` calls `{ action: 'collect' }` every minute while such a job exists.
3. On success the video is streamed into our bucket (a 30-second clip is about 34 MB and does not fit in the worker's memory), the billing row is written, the post (if any) gets the video, and the `video_generation_completed` flow notifies the user. On failure the credits are refunded.

---

## Storage

Generated videos are stored at:
```
generation-videos/{job-uuid}.mp4
```

---

## Credit Handling

Credits are debited upfront before the model call. They are **non-refundable** (generation infrastructure costs are incurred regardless of output quality).

---

## Database

Generated videos are tracked in the `generation_videos` table:

| Column | Description |
|---|---|
| `id` | Job UUID |
| `prediction_id` | Replicate/external prediction ID |
| `status` | `processing` \| `completed` \| `failed` |
| `video_url` | Final Supabase Storage URL |
| `model` | Model used |
| `credits_debited` | Credits consumed |
| `workspace_id` | Owner workspace |

---

## Social Video Generation

For social-media-specific short videos, the separate `generate-social-video` edge function provides a simplified interface:

| Model | Credits |
|---|---|
| `h3-max-768p` (delegated) — **the default** | 25 |
| `h3-max-1080p` (delegated) | 50 |
| `h3-max-480p` (delegated) | 15 |
| `kling-v4.0` (delegated) | 45 |
| `muse-video-2` (delegated) — the default when product photos are passed | 45 |

```
POST /functions/v1/generate-social-video
{
  "prompt": "...",
  "image_url": "...",
  "model": "kling-v4.0",
  "aspect_ratio": "9:16",
  "workspace_id": "uuid"
}
```

---

**Last Updated:** March 2026

> **Removed 2026-08-12 (issue #4):** `wan2.1-i2v-720p` and `kling-1.6-pro` were deleted upstream by Replicate (HTTP 404 on `GET /v1/models`, a read that needs no credit — distinct from our unfunded-account 402). Both were user-selectable and always hard-failed. The budget video tier stays vacant until `wan-video/wan-2.2-i2v-fast` is verified against a funded account (issue #4 Phase 5).
