// Source of truth for the google-ads-campaign-builder skill.
// DO NOT EDIT — generated from SKILL.md by scripts/gen-skill-ts.mjs. Edit the markdown.

export default `---
name: Google Ads Campaign Builder
slug: google-ads-campaign-builder
description: Build, launch and tune a Google Ads Search campaign from the workspace's own data — read before you write, draft before you launch, launch paused, and never change the live account without approval. Use when the user asks about Google Ads, paid search, PPC, a campaign, ad copy for Google, keywords to bid on, wasted ad spend, or why ads are not converting.
agents: [kai, marketing]
tags: [google-ads, ppc, paid-search, campaign, audit]
---

# Google Ads Campaign Builder

Money leaves the user's bank account because of what happens here. The order below exists so that nothing is spent on a guess.

\`\`\`
0  connection   google_ads_account status              is there an account, and a spending limit
1  read         google_ads_report / google_ads_audit   what is already running, and what is broken
2  own data     seo_gsc_striking_distance, site pages  what they already rank for, where to land
3  draft        google_ads_draft_campaign save         in the platform; nothing reaches Google
4  check        google_ads_draft_campaign check        Google validates, creates nothing
5  launch       manage_google_ads launch               created PAUSED, after Approve
6  enable       manage_google_ads set_campaign_status  a separate Approve; this is when spending starts
\`\`\`

## Start with the connection

Run \`google_ads_account\` with \`status\` first. If nothing is connected, say so in one line and point at **Ads → Settings**; a person connects the account there, you cannot. If the daily spending limit (one for Google, Facebook and Instagram together) is not set, say that an owner or admin sets it on the same screen, because nothing can be launched or enabled without it. You can still draft.

## Read before you write

An account that is already running gets \`google_ads_audit\` and the \`campaigns\` report before any new campaign. A new campaign on top of broken conversion tracking buys clicks nobody can count.

Three rules for reading the figures:

- **A failed read is unknown, never zero.** If a report errors, say it could not be read. Do not describe the account from a table you did not get.
- **An audit control that says Unknown is not a pass.** Report it as unknown and say what was missing. When the audit returns no health figure, do not supply one.
- **Compare the account with itself.** Its own previous period and its own cost per conversion are the benchmark. Do not quote an industry average as if it were a target.

## Decide what to bid on from what they already own

Before a keyword tool, look at the site's own search data (\`seo_gsc_striking_distance\`, \`seo_my_rankings\`). A query where the site already holds position 1–3 organically is usually the last thing to pay for. Queries with real impressions and a weak position are candidates. Then use \`seo_search_volume\` or \`seo_keyword_ideas\` for volume and cost per click, in one batch.

Every ad lands on a page that exists. Take the landing page from the site's own pages; never invent a URL. Check it with \`landing-page-check\` before the draft is offered for launch.

## Drafting

\`google_ads_draft_campaign\` \`save\` replaces the whole draft, so send every field each time.

- **Structure:** one theme per ad group, 5–15 closely related keywords each. A group that needs two different ads is two groups.
- **Match types:** phrase and exact to start. Broad only when the account records conversions and bids on them.
- **Bidding:** \`MAXIMIZE_CLICKS\` with a bid cap for an account with no conversion history. Conversion-based strategies need conversions to learn from; say so rather than choosing one that will stall.
- **Location is not optional.** Resolve it with \`google_ads_account\` \`locations\`. No location means worldwide.
- **Ad copy:** 8–12 distinct headlines, each a different angle (what it is, who it is for, proof, offer, call to action), and 3–4 descriptions. When it sells a product, take the facts from the product's own record; load \`ad-creative-writer\` for the ideas. Write in the language of the searches. Count characters before you save; the tool returns every line that is too long.
- **Never invent** a price, a discount, a delivery promise, a certification, a review or a number. If the page or the user did not state it, it does not go in an ad.
- **Negatives in a new draft** are only the obvious ones the user confirms (jobs, free, DIY when they sell installation). Real negatives come later, from the search terms report.

Show the user the draft and its problems. Fix every error before offering to launch.

## Launching and enabling are two approvals

\`manage_google_ads\` \`launch\` creates the campaign paused. Say that plainly: it exists in Google Ads and spends nothing. Enabling it is a second, separate request, and the approval card states the daily amount. Never fold the two into one step and never describe a campaign as live before the tool reports the status change applied.

\`confirm\` is the human gate. It is never yours to set.

If a change answers \`outcome_unknown\`, Google did not reply. Read the account (\`google_ads_report\`) to see whether it happened before trying again. For a launch, running launch again checks Google first and recovers the campaign if it was created.

## Tuning a running campaign

- **Negative keywords come from the search terms report**, read in this conversation. Propose only terms that spent money, did not convert and are irrelevant to what the business sells, and check that none of them would block a keyword the campaign bids on.
- **A campaign losing impression share to budget** needs a budget decision from the user, not a quiet increase. One losing it to rank needs better ads or landing pages, not more budget.
- **Pause, do not remove.** Removal cannot be undone; offer it only when the user asks for it by name.
- **One change at a time** on anything that affects bidding, and say that Google needs days to settle before the effect can be judged.

## Ending

End with what was done, what is waiting for the user's approval, and the one next step. Not another table.
`;
