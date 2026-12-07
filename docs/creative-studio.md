# Creative Studio

Paid module `creative-studio` (#344). One brief becomes a campaign **plan**; nothing is generated until a person approves it; approval runs the plan through the generators that already exist.

## Flow

1. The agent (`manage_creative` on Edith and JARVIS) reads `brand_kit`, then `propose_plan` saves a `creative_plans` row (status `draft`) and its `creative_assets`.
2. Each asset carries `estimated_credits`, priced when the plan is proposed from the same tables the generators debit from: `ai_model_pricing` (`social-caption`, `gemini-nano-banana-2.1`) via `estimateServiceCredits`, and `CREDIT_COSTS` in `_shared/video-models.ts` for video. That is the one copy of video prices; `generate-interior-video-v2` imports it.
3. `approve` shows an Approve/Decline card with the total. On approval the plan runs: captions through `generate-social-content`, images through `generate-social-image`, videos through `generate-social-video`, all called AS the user so their own capability, tenancy and credit checks apply.
4. Every result is a **draft** social post. Publishing stays with `manage_social` publish/schedule.

## Rules the code relies on

- **Assets sharing a `group_key` are one post**: the caption opens the draft, the image lands on it, the video animates that image. `propose_plan` refuses a group with two of a kind, mixed channels, or a video with nothing to animate.
- **An asset is claimed before it runs** (`status planned → running` with a status predicate), so two concurrent runs never generate it twice. A run stops at the first 402 and says the workspace ran out of credits.
- **A claim older than ten minutes is released as `failed`, never re-run silently**: the generator may have finished, so the operator checks the draft first. `retry_failed` asks for approval again.
- A run stops after ~100s (agent-chat's wall clock); `run` again continues. A video still rendering is `rendering` and is collected by `status`.
- `creative_plans.status` is derived from the assets (`derivePlanStatus`) except the human states `draft` and `cancelled`.

## Brand kit

`workspace_brand_kits` holds the VISUAL brand only: logos (`generation-images` paths), `color_primary/secondary/accent/text`, font, tagline, default CTA, disclaimer. Voice stays in `workspace_brand_profile`, the business name and fallback logo in `finance_settings.business_*`. Colour columns are `color_*` because `primary_color` is a retired product-registry field name. Brand colours reach image prompts today; the branded overlay is phase 2.

## Access

RLS on `marketing.seo` (as Google Ads). Clients read plans and assets; only the service role writes them. The brand kit is written by members holding `marketing.seo`. Both tables are in `build_storage_reference_set()`.

## Not built yet

Compliance gate, branded overlay and presets, product → creative bridge (phase 2); video wrap, voice-over, brand films (phase 3); UGC and the performance loop (phase 4). See #344.
