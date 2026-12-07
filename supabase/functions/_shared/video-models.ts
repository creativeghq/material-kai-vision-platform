/** Video models the generator can run: their credit price, length ceiling, provider and per-type preference. The ONE copy; plan estimates read it too. */

export type VideoModel = 'gemini-omni-1.2-flash-1080p'
  | 'kling-v4.0'
  | 'wan-3.0-480p' | 'wan-3.0-720p' | 'wan-3.0-1080p'
  | 'seedance-2.5-480p' | 'seedance-2.5-720p'
  | 'h3-max-768p' | 'h3-max-480p'
  | 'ray-3.2-720p' | 'ray-3.2-1080p';
export type VideoType = 'walkthrough' | 'product_spotlight' | 'before_after' | 'floorplan_flythrough' | 'social_reel';

// Every price here must cover the provider bill for a MAX-LENGTH clip of that model, because
// MAX_DURATION_SECONDS below is what the caller can actually ask for and the fee is flat.
export const CREDIT_COSTS: Record<VideoModel, number> = {
  'gemini-omni-1.2-flash-1080p': 30,
  'kling-v4.0':         45,
  'wan-3.0-480p':       30,
  'wan-3.0-720p':       55,
  'wan-3.0-1080p':      110,
  'seedance-2.5-480p':  60,
  'seedance-2.5-720p':  125,
  'h3-max-768p':        25,
  'h3-max-480p':        15,
  'ray-3.2-720p':       20,
  'ray-3.2-1080p':      70,
};

// Longest clip each model will produce.
export const MAX_DURATION_SECONDS: Record<VideoModel, number> = {
  'gemini-omni-1.2-flash-1080p': 15,
  'kling-v4.0':         10,
  'wan-3.0-480p':       30,
  'wan-3.0-720p':       30,
  'wan-3.0-1080p':      30,
  // Seedance's own floor is 4 seconds; the generator clamps up as well as down.
  'seedance-2.5-480p':  30,
  'seedance-2.5-720p':  30,
  // H3 Max's own range is 5-15s. Not a limitation for a reel — it is the format.
  'h3-max-768p':        15,
  'h3-max-480p':        15,
  // Ray3.2 generates longer, but 10s is the longest clip Luma PUBLISHES A PRICE FOR,
  // and an unpriced duration is one we cannot charge for honestly. The generator sends
  // 5 or 10 and nothing between, for the same reason.
  'ray-3.2-720p':       10,
  'ray-3.2-1080p':      10,
};

/** Which provider each model bills. Must match both the dispatch below and `generation_models.provider`. */
export const MODEL_PROVIDER: Record<VideoModel, string> = {
  'gemini-omni-1.2-flash-1080p': 'google',
  'kling-v4.0':        'replicate',
  'wan-3.0-480p':      'alibaba',
  'wan-3.0-720p':      'alibaba',
  'wan-3.0-1080p':     'alibaba',
  'seedance-2.5-480p': 'bytedance',
  'seedance-2.5-720p': 'bytedance',
  'h3-max-768p':       'fal',
  'h3-max-480p':       'fal',
  'ray-3.2-720p':      'luma',
  'ray-3.2-1080p':     'luma',
};

// The ideal model FIRST, then what to fall back to when its provider has no credential. Each
// of these was a single value until 2026-09-17, and all five named an unconfigured provider —
// so every video type debited, failed at the provider and refunded, for everybody.
export const TYPE_MODEL_PREFERENCE: Record<VideoType, VideoModel[]> = {
  // An 8-second silent clip is not a walkthrough: Wan gives 30s, scored, multi-reference.
  walkthrough:          ['wan-3.0-720p', 'gemini-omni-1.2-flash-1080p', 'kling-v4.0', 'h3-max-768p'],
  floorplan_flythrough: ['wan-3.0-720p', 'gemini-omni-1.2-flash-1080p', 'kling-v4.0', 'h3-max-768p'],
  product_spotlight:    ['kling-v4.0', 'h3-max-768p', 'gemini-omni-1.2-flash-1080p', 'wan-3.0-720p'],
  // Only Ray3.2 and H3 Max land ON `endFrameUrl` (H3 measured 2026-11-26); the rest start from
  // the source and drift. Still better than refusing, and the response names the model that ran.
  before_after:         ['ray-3.2-720p', 'h3-max-768p', 'kling-v4.0', 'wan-3.0-720p', 'gemini-omni-1.2-flash-1080p'],
  // A reel is 15s on a phone, not 30 on a monitor — H3 Max with stereo audio for 25 credits.
  social_reel:          ['h3-max-768p', 'gemini-omni-1.2-flash-1080p', 'wan-3.0-480p', 'kling-v4.0'],
};
