# Social Research

Research on public TikTok and Instagram content, and A/B tests on a workspace's own posts (issue #555).
It is its own module, `social-research`, a satellite of `social-media`: a workspace needs both, and an
operator can switch Social Research off without touching publishing.

## Whose key

Every provider call runs on the **workspace's own ScrapeCreators key**. There is no platform key and no
fallback: without a key the feature answers `409 code=key_not_configured` and the UI links to
Profile → Keys → Social & Messaging.

- The key is verified against `GET /v1/account/credit-balance` (free) before it is stored.
- It is stored in Vault. `workspace_social_research_credentials` holds only the secret id, a hint, the
  remaining credits at the last check and the last key error.
- `social_research_store_credentials` and `social_research_credentials` are `service_role` only.

## What costs what

| Action | ScrapeCreators credits (tenant's account) | Platform credits |
|---|---|---|
| Search, one page | 1 | none |
| Track or refresh a creator | 1 for the profile + 1 per page of posts | none |
| Look up a post by link | 1 | none |
| Break a post down | 0–1 for the transcript | `social-research-decode` |
| Analyse comments | 1 per page of comments | `social-research-comments` |
| Measure a hashtag (when an Instagram caption is drafted) | 1 per tag not measured in the last 30 days | none |
| A/B readings | none (read from the connected account) | none |

The two platform prices are `ai_model_pricing` rows. The debit happens before the model call and is
refunded on every failure path, including "the post had no comments".

## Data

| Table | Holds |
|---|---|
| `social_research_config` | Thresholds and limits: viral views, outlier multiple, default search filters, comment sample, retention |
| `social_tracked_creators` | Creators a workspace follows, with the status of the last read |
| `social_research_posts` | Posts found by search, creator read or lookup, with the stored breakdown and comment analysis |
| `social_post_experiments` | A pair of the workspace's own `social_posts` as variants A and B |
| `social_experiment_readings` | One row per variant per checkpoint (1, 6, 24, 48 hours) |

Clients read; every write goes through the `social-research` edge function as the service role.
`upsert_social_research_posts` is the one post writer: figures refresh, but a row keeps its first source,
its saved flag and its analyses. Unsaved search results older than `search_retention_days` are removed
during the next search. Raw comments are never stored, only the analysis.

## Derived, not stored

- `get_social_research_posts` derives `engagement_rate`, `is_viral`, `creator_median_views`, `vs_median`
  and `is_outlier`. A creator's median needs `median_min_posts` stored posts; below that the verdict is
  null, not false. Tracking a creator is what supplies the history.
- `get_social_experiments` derives the result: `waiting_to_publish`, `no_reading`, `in_progress` (a
  leader so far) or `final` (the 48-hour reading), with the leader and the lift.

A figure the platform did not return is null. Instagram's reel search returns no view count, so those
posts show "Views Unknown" and are not filtered out by the view minimum.

## A/B readings are taken on demand

There is no schedule. Reading a test records, for each variant, the latest checkpoint it has passed and
not yet recorded, with the real hours since publishing. A checkpoint nobody asked at is absent. A read the
connected account refused is stored as `collector_failed` with the reason and is never counted as zero.
A test only pairs two posts: each variant is still published from its own draft through the normal
approval.

## Analysis

Both prompts live in `prompts` (`tool` / `social_research_decode`, `tool` / `social_research_comments`).
Post text, transcripts and comments are passed as delimited data, and the output is a strict schema.
The model labels each comment; the counts per tag are computed from those labels in the edge function.
The breakdown records how the words were obtained: native captions, a machine transcript, or the written
caption only.

## Surfaces

- Profile → Social Accounts: **Research**, **Creators**, **A/B Tests** tabs (module + `marketing.seo`).
- Profile → Keys → Social & Messaging: the ScrapeCreators key card.
- Agent (Hermes), toolkit `social-research`: `find_viral_posts`, `decode_social_post`,
  `track_social_creator`, `social_ab_test`. Each asks `moduleGate`.
- Edge function `social-research`; shared value-sets in
  `src/modules/social-research/socialResearchVocabulary.ts` (mirrored to Deno).

Guarded by `tests/unit/socialResearch.test.ts`.
