# Ads (Google, Facebook and Instagram)

A workspace connects its own ad accounts and works them from the agent (Edith, the `marketing` agent, and JARVIS) or from **Ads** (`/google-ads`; the address and the module slug kept their first name). Issues: #643, #746.

## One spending limit for every network

`workspace_ads_settings.max_daily_budget` is the most all networks together may have live per day. `_shared/ads/limit.ts` is the one check, and both edge functions call it before anything is started or a running budget is raised:

- It reads what is live **on every connected network at that moment**, never a stored total.
- A connected network that cannot be read stops the change. Unknown is never counted as zero. Disconnecting a network takes it out of the sum.
- An account in another currency than the limit is refused, because the two cannot be added.
- No limit set means nothing can be started.
- A lifetime budget counts with everything it has left, the most it could spend in a day.

It cannot stop a campaign someone starts directly in Google or Meta, and the networks may spend more than the daily budget on a busy day.

## Facebook and Instagram

Through Zernio's v2 API (`_shared/zernio-v2.ts`, the same key as social posting), in `supabase/functions/social-ads-api/`.

- **Connect** (Ads → Settings → Facebook & Instagram): an admin signs in with Facebook, chooses the ad account and the Page, and fills in the advertiser name, which EU law requires on the ad. The account id that comes back in the address bar counts only when it sits on the workspace's own Zernio profile.
- **Create**: an ad drafted in a [Creative Studio](creative-studio.md) plan becomes a campaign, **always paused**, with the parts under it switched on, so one switch starts it. `_shared/ads/metaAd.ts` builds the request and lists what is missing: places, a lead form for leads, a Pixel for sales.
- **Never twice**: `social_ads_launches` holds one row per plan ad. It is claimed before the call and keeps the request and its key; a retry replays both. When Meta may have created something, the row is `unknown` and a person confirms they looked before another attempt.
- **Results**: `report` joins the live campaign list with Zernio's synced figures, which can be a few hours old.
- **Not built**: boosting an existing post, TikTok, interest targeting, and conversions sent back to Meta.
- **Not yet tried on a real account** (2026-12-31): no workspace has connected one. The request shapes come from Zernio's documentation. Ads need Zernio's usage-based billing; without it the call answers `ads_addon_required`.

## Google Ads

## What it does

| Step | Where | What happens |
|---|---|---|
| Connect | Ads → Settings → Google | An owner or admin signs in with Google (`adwords` scope) and picks the advertiser account. |
| Read | `google_ads_report` · Overview, Keywords, Ads, Search Terms tabs | Live GAQL against the account. Nothing is mirrored. |
| Audit | `google_ads_audit` · Audit tab | Eleven controls answer Pass, Fail, Unknown or Not Applicable. |
| Draft | `google_ads_draft_campaign` · Drafts tab | A Search campaign stored in `google_ads_campaign_drafts`, validated against Google's limits. Nothing reaches Google. |
| Check | `google_ads_draft_campaign` `check` · "Check with Google" | Google validates the whole request (`validateOnly`) and creates nothing. |
| Launch | `manage_google_ads` `launch` · "Launch paused" | One atomic `googleAds:mutate`. The campaign is created **PAUSED**. |
| Enable and manage | `manage_google_ads` · row actions | Enable, pause, remove; budget; bidding target; keywords; negatives; ad status; conversion actions. |

## Rules

- **A campaign is always created paused, and enabling it is a second approval.** Launch and enable are never one step, in the agent or on the page.
- **Nothing spends above the limit.** See above. A launch is refused when the draft's own budget exceeds it.
- **Every change from the agent waits for Approve or Decline.** `manage_google_ads` emits the approval card and returns; `confirm` is stripped from model-authored arguments by the approval gate.
- **A failed read is unknown, never zero.** Each audit evidence read is isolated. A read that fails makes its controls `unknown`. Health is `null` when less than 60% of the audit (by severity weight) had evidence, `provisional` from 60%, `graded` from 80%.
- **An unanswered change is `unknown`, not `failed`.** When Google does not answer, the change log records `unknown` and the caller is told to read the account first. A launch with no answer sets the draft to `launch_unknown`; the next launch looks the campaign up by name before creating anything, because Google refuses a duplicate campaign name.
- **Every change is logged** to `google_ads_change_log` with who, from where (`ui` or `agent`), what, and the outcome.

## Access

- Capability `marketing.seo` in the workspace, plus the `google-ads` module, for every action.
- Capability `workspace.manage` to connect, choose the account, set the limit or the linked website, and disconnect.
- The refresh token is in Vault (`google_ads_store_refresh_token` / `google_ads_refresh_token` / `google_ads_forget_token`, service role only). Clients read the connection row under RLS and never see a token.

## Code

| Piece | Path |
|---|---|
| Campaign shape, Google's limits, validation, launch operations | `src/modules/google-ads/campaignSpec.ts` (mirrored to Deno by `vocab:mirror`) |
| Audit evaluators | `src/modules/google-ads/audit.ts` (mirrored) |
| Edge function | `supabase/functions/google-ads-api/` (`index.ts` actions, `reports.ts` GAQL); the client is `_shared/google-ads/client.ts` |
| Agent tools | `supabase/functions/_shared/tools/google-ads-tools.ts`, `social-ads-tools.ts` |
| Skill | `supabase/functions/_shared/skills/google-ads-campaign-builder/SKILL.md` |
| Page | `src/modules/google-ads/` |
| Tests | `tests/unit/googleAds.test.ts`, `tests/unit/socialAds.test.ts` |

Audit controls and their thresholds are rows in `google_ads_audit_controls`; category weights are rows in `google_ads_audit_category_weights`. Changing a threshold is a row update, not a deploy. A new control needs a row and an evaluator in `audit.ts`.

## Platform configuration

| Setting | Where | Notes |
|---|---|---|
| OAuth client | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | The same client Search Console and Gmail use. Its consent screen needs the `adwords` scope and the redirect URI `<SUPABASE_URL>/functions/v1/google-ads-api`. |
| API access level | The Google Cloud project that owns that client | Developer tokens were retired on 2026-09-09; the access level and its daily operation quota belong to the project and are shared by every workspace. Explorer: 2,880 operations a day on production accounts. Basic: 15,000. Standard: unlimited, and requires Google's Required Minimum Functionality for a tool used by external advertisers. |
| API version | `GOOGLE_ADS_API_VERSION` (platform secret, default `v26`) | v26 sunsets in November 2027. Google retires a version about every quarter. |
| Developer token | `GOOGLE_ADS_DEVELOPER_TOKEN` (optional) | Sent when set; Google ignores it today. |

## Not built

Performance Max, and sending CRM conversions back to Google (Data Manager API). Keyword volume and cost-per-click come from DataForSEO (`seo_search_volume`, `seo_keyword_ideas`), because Google's Keyword Planner services are closed at the Explorer access level. TikTok ads are drafted in [Creative Studio](creative-studio.md) and cannot be started here yet (#746).
