# Social Research

Research on public Instagram content, and A/B tests on a workspace's own posts (issue #555).
It is its own module, `social-research`, a satellite of `social-media`: a workspace needs both, and an
operator can switch Social Research off without touching publishing.

## Where the data comes from

Zernio, on an Instagram account the workspace connected **through Facebook Login**
(`_shared/social-research/instagram.ts`). Meta serves these reads only that way, so an account connected with
plain Instagram Login is refused (`409 code=facebook_login_needed`) and *Connect Instagram* on the Research tab
signs it in again (`zernio-api` `connect` with `login_method: facebook_login`). With no account the answer is
`409 code=instagram_not_connected`.

| Read | Zernio route | Limits |
|---|---|---|
| Hashtag | `/accounts/{id}/instagram/hashtag-search` | 30 different hashtags per account in 7 days; "recent" is 24 hours; no author, no views |
| Creator | `/accounts/{id}/instagram/business-discovery` | Business and creator accounts only; likes are null when the owner hides them; views on reels only |

There is no TikTok research, no keyword search and no reading of comments on other people's posts: no official
route exists for them. ScrapeCreators, a paid scraper, was the first source and was removed on 2026-12-31 before
anyone had connected a key.

## What costs what

Reads cost nothing. *Break It Down* debits `social-research-decode` (`ai_model_pricing`) before the model call and
refunds it on every failure path. A/B readings cost nothing.

## Data

| Table | Holds |
|---|---|
| `social_research_config` | Thresholds and limits: viral views, outlier multiple, posts read per creator, retention |
| `social_tracked_creators` | Creators a workspace follows, with the status of the last read |
| `social_research_posts` | Posts found by a hashtag search or a creator read, with the stored breakdown |
| `social_post_experiments` | A pair of the workspace's own `social_posts` as variants A and B |
| `social_experiment_readings` | One row per variant per checkpoint (1, 6, 24, 48 hours) |

Clients read; every write goes through the `social-research` edge function as the service role.
`upsert_social_research_posts` is the one post writer: figures refresh, but a row keeps its first source,
its saved flag and its breakdown. Unsaved search results older than `search_retention_days` are removed
during the next search.

## Derived, not stored

- `get_social_research_posts` derives `engagement_rate`, `is_viral`, `creator_median_views`, `vs_median`
  and `is_outlier`. A creator's median needs `median_min_posts` stored posts; below that the verdict is
  null, not false. Tracking a creator is what supplies the history.
- `get_social_experiments` derives the result: `waiting_to_publish`, `no_reading`, `in_progress` (a
  leader so far) or `final` (the 48-hour reading), with the leader and the lift.

A figure Instagram did not return is null. A hashtag search returns no view count and no author, so those
posts never get a viral or median verdict.

## A/B readings are taken on demand

There is no schedule. Reading a test records, for each variant, the latest checkpoint it has passed and
not yet recorded, with the real hours since publishing. A checkpoint nobody asked at is absent. A read the
connected account refused is stored as `collector_failed` with the reason and is never counted as zero.
A test only pairs two posts: each variant is still published from its own draft through the normal
approval.

## Analysis

Both prompts live in `prompts` (`tool` / `social_research_decode`, `tool` / `social_research_transcript`).
Post text and transcript are passed as delimited data, and the output is a strict schema. For a video the
file is read again (Instagram's links expire) and transcribed by `transcribeAudioWithGemini`, up to 18 MB.
Instagram withholds the file when the audio is licensed music; then the breakdown uses the written caption,
and `transcript_method` says so.

## Surfaces

- Profile → Social Accounts: **Research**, **Creators**, **A/B Tests** tabs (module + `marketing.seo`).
- Agent (Hermes), toolkit `social-research`: `find_viral_posts`, `decode_social_post`,
  `track_social_creator`, `social_ab_test`. Each asks `moduleGate`.
- Edge function `social-research`; shared value-sets in
  `src/modules/social-research/socialResearchVocabulary.ts` (mirrored to Deno).

Guarded by `tests/unit/socialResearch.test.ts`.
