# Google Ads

A workspace connects its own Google Ads account and works it from the agent (Edith, the `marketing` agent, and JARVIS) or from the `/google-ads` page. Issue: #643.

## What it does

| Step | Where | What happens |
|---|---|---|
| Connect | Google Ads → Settings | An owner or admin signs in with Google (`adwords` scope), picks the advertiser account, and sets the daily budget ceiling. |
| Read | `google_ads_report` · Overview, Keywords, Ads, Search Terms tabs | Live GAQL against the account. Nothing is mirrored. |
| Audit | `google_ads_audit` · Audit tab | Eleven controls answer Pass, Fail, Unknown or Not Applicable. |
| Draft | `google_ads_draft_campaign` · Drafts tab | A Search campaign stored in `google_ads_campaign_drafts`, validated against Google's limits. Nothing reaches Google. |
| Check | `google_ads_draft_campaign` `check` · "Check with Google" | Google validates the whole request (`validateOnly`) and creates nothing. |
| Launch | `manage_google_ads` `launch` · "Launch paused" | One atomic `googleAds:mutate`. The campaign is created **PAUSED**. |
| Enable and manage | `manage_google_ads` · row actions | Enable, pause, remove; budget; bidding target; keywords; negatives; ad status; conversion actions. |

## Rules

- **A campaign is always created paused, and enabling it is a second approval.** Launch and enable are never one step, in the agent or on the page.
- **Nothing spends above the ceiling.** `google_ads_connections.max_daily_budget` is set by a workspace admin. Launch is refused when the draft's budget exceeds it; enabling a campaign or raising a budget is refused when the total of all enabled daily budgets would exceed it. With the ceiling unset, nothing can be launched or enabled.
- **Every change from the agent waits for Approve or Decline.** `manage_google_ads` emits the approval card and returns; `confirm` is stripped from model-authored arguments by the approval gate.
- **A failed read is unknown, never zero.** Each audit evidence read is isolated. A read that fails makes its controls `unknown`. Health is `null` when less than 60% of the audit (by severity weight) had evidence, `provisional` from 60%, `graded` from 80%.
- **An unanswered change is `unknown`, not `failed`.** When Google does not answer, the change log records `unknown` and the caller is told to read the account first. A launch with no answer sets the draft to `launch_unknown`; the next launch looks the campaign up by name before creating anything, because Google refuses a duplicate campaign name.
- **Every change is logged** to `google_ads_change_log` with who, from where (`ui` or `agent`), what, and the outcome.

## Access

- Capability `marketing.seo` in the workspace, plus the `google-ads` module, for every action.
- Capability `workspace.manage` to connect, choose the account, set the ceiling or the linked website, and disconnect.
- The refresh token is in Vault (`google_ads_store_refresh_token` / `google_ads_refresh_token` / `google_ads_forget_token`, service role only). Clients read the connection row under RLS and never see a token.

## Code

| Piece | Path |
|---|---|
| Campaign shape, Google's limits, validation, launch operations | `src/modules/google-ads/campaignSpec.ts` (mirrored to Deno by `vocab:mirror`) |
| Audit evaluators | `src/modules/google-ads/audit.ts` (mirrored) |
| Edge function | `supabase/functions/google-ads-api/` (`index.ts` actions, `gads.ts` client, `reports.ts` GAQL) |
| Agent tools | `supabase/functions/_shared/tools/google-ads-tools.ts` |
| Skill | `supabase/functions/_shared/skills/google-ads-campaign-builder/SKILL.md` |
| Page | `src/modules/google-ads/` |
| Tests | `tests/unit/googleAds.test.ts` |

Audit controls and their thresholds are rows in `google_ads_audit_controls`; category weights are rows in `google_ads_audit_category_weights`. Changing a threshold is a row update, not a deploy. A new control needs a row and an evaluator in `audit.ts`.

## Platform configuration

| Setting | Where | Notes |
|---|---|---|
| OAuth client | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | The same client Search Console and Gmail use. Its consent screen needs the `adwords` scope and the redirect URI `<SUPABASE_URL>/functions/v1/google-ads-api`. |
| API access level | The Google Cloud project that owns that client | Developer tokens were retired on 2026-09-09; the access level and its daily operation quota belong to the project and are shared by every workspace. Explorer: 2,880 operations a day on production accounts. Basic: 15,000. Standard: unlimited, and requires Google's Required Minimum Functionality for a tool used by external advertisers. |
| API version | `GOOGLE_ADS_API_VERSION` (platform secret, default `v26`) | v26 sunsets in November 2027. Google retires a version about every quarter. |
| Developer token | `GOOGLE_ADS_DEVELOPER_TOKEN` (optional) | Sent when set; Google ignores it today. |

## Not built

Performance Max, and sending CRM conversions back to Google (Data Manager API). Keyword volume and cost-per-click come from DataForSEO (`seo_search_volume`, `seo_keyword_ideas`), because Google's Keyword Planner services are closed at the Explorer access level. Facebook, Instagram and TikTok ads are drafted in [Creative Studio](creative-studio.md); running them is planned in #746.
