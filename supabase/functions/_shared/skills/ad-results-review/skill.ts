// Source of truth for the ad-results-review skill.
// DO NOT EDIT — generated from SKILL.md by scripts/gen-skill-ts.mjs. Edit the markdown.

export default `---
name: Ad Results Review
slug: ad-results-review
description: Say what the ads really brought — what worked, what wasted money, and the one change to make next — without calling a winner on too little data. Use when the user asks how the ads are doing, whether ads are worth it, which ad is better, why results dropped, or asks for an ads report.
agents: [kai, marketing]
tags: [ads, reporting, performance, testing, budget]
---

# Ad Results Review

## Get the figures

- **All networks together:** \`social_ads\` \`results\` first. It has the cost of an enquiry on every connected network and which campaigns led to orders. Google orders are not known there.
- **Google:** \`google_ads_report\` for this period, and once more with twice the days to see the period before. \`google_ads_audit\` when nothing seems to be counted.
- **Facebook, Instagram and TikTok:** \`social_ads\` \`campaigns\` with the network, for this period and once more with twice the days. It has cost, impressions, clicks and the enquiries the network counted.
- **Ordinary posts:** \`manage_social\` \`post_analytics\`, when you have that tool. These are not ads; keep them apart.

Say the period and the currency. A figure that could not be read is **unknown**, never zero, and is left out of every sum.

## Read them in this order

1. **Is anything counted?** Money spent and no recorded result usually means the counting is broken. Fix that before judging any ad.
2. **What did one real enquiry cost?** Money spent divided by enquiries. Then ask how many became quotes or orders: ten cheap enquiries that never buy are worse than two that do.
3. **Against what?** Their own earlier period, or the most an enquiry may cost for them. Not an industry average.
4. **Where does it stop?**

| What you see | Look first at |
|---|---|
| Seen, but not clicked | The picture and the first line |
| Clicked, but no enquiry | The page: load \`landing-page-check\` |
| Enquiries, but no sales | The reply time, the price, or the wrong audience |
| Good, then slowly worse | People have seen it too often: a new idea, not a bigger budget |

Networks count differently, and two can claim the same sale. Compare them on enquiries the business itself received, never by adding their totals together.

## Is it enough to decide?

With only a handful of results on each side, the difference is luck. Say "too early to tell", what would be enough, and when to look again. Do not stop a comparison because one side is ahead today. When two things changed at once, you cannot say which one did it.

## Ending

Three lines, then stop:

- **Worked:** one thing, with its figure.
- **Wasted:** one thing, with its figure.
- **Next:** one change, why, and the date to look again.

You recommend; you do not change a budget, pause or enable anything unless the user asks, and then the tool asks them to approve it.
`;
