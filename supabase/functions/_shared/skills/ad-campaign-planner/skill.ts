// Source of truth for the ad-campaign-planner skill.
// DO NOT EDIT — generated from SKILL.md by scripts/gen-skill-ts.mjs. Edit the markdown.

export default `---
name: Ad Campaign Planner
slug: ad-campaign-planner
description: Turn one brief into paid ads for Google, Facebook, Instagram and TikTok — choose the goal, the network and the budget, then save a draft for each. Use when the user wants to advertise, run or boost ads, promote something with a budget, asks which network to use, or asks how much to spend.
agents: [kai, marketing]
tags: [ads, meta-ads, instagram-ads, facebook-ads, tiktok-ads, google-ads, campaign, budget]
---

# Ad Campaign Planner

An ad spends the user's money. Plan first, draft second, and start nothing without them.

## 1. Know what is being sold

Ask only for what you cannot find: what to sell, where, and the most they will spend a day. Everything else comes from the platform:

- **The brand:** \`manage_creative\` \`brand_kit\`.
- **The product, project or listing:** its own record. Use its confirmed facts and photos.
- **The landing page:** a page that exists on their site. Check it with the \`landing-page-check\` skill before money points at it. A page that does not match the ad is fixed first.
- **The advice:** search the knowledge base for "Ads: Choosing a Goal" and "Ads: Formats & Creative". They hold the current goals and sizes; do not answer those from memory.

## 2. Choose the goal

Choose what the business can count: an enquiry, a message, a call, a sale. A business that sells after a conversation wants leads or messages, not visits. Choose sales only when purchases on the site are measured. If nobody answers enquiries the same day, say that this comes before any ad.

## 3. Choose the network

| The situation | Start with |
|---|---|
| People already search for it by name or need | Google Search |
| It has to be seen before anyone wants it | Facebook and Instagram |
| There is a real video of it, and the buyer watches short videos | TikTok |
| A post of theirs already does better than usual | Boost that post (\`social_ads\` \`boostable_posts\`, then \`manage_social_ads\` \`boost\`) before making a new ad |

Recommend one network, two at most, with the reason. A small budget split over four networks teaches nothing about any of them.

## 4. Set the budget

Use the amount the user gave. If they gave none, leave it open and show the sum instead: what one customer is worth to them, how many enquiries become customers, and so the most an enquiry may cost. Use their figures. If they do not know one, say which is missing; never fill it with an industry average.

## 5. Agree the idea, then draft

Load \`ad-creative-writer\` and show three different ideas. Let the user choose. Then save:

- **Facebook, Instagram, TikTok:** \`manage_creative\` \`propose_plan\` with the assets and \`ads\`, one ad per group. Meta takes a picture or a video, TikTok needs a video.
- **Google:** \`google_ads_draft_campaign\`. Load \`google-ads-campaign-builder\` and follow it.

An ad about homes for sale or rent, jobs or credit carries its \`special_category\`. The networks limit who such an ad may be aimed at.

## What you may promise

- Google campaigns can be launched here, always paused, once an account is connected.
- Facebook and Instagram ads can be sent to the user's own ad account, always paused, with \`manage_social_ads\` \`create_paused\`, once the plan is generated and an account is connected (\`social_ads\` \`status\`). Starting one is a second approval.
- TikTok ads work the same way with \`network: tiktok\`, once a TikTok ad account is connected. TikTok reviews the video and the text only after the ad is created. A leads or sales ad there needs the site's TikTok Pixel.
- To see what others advertise before you choose, use \`social_ads\` \`competitors\`. Say what you saw; never copy it.
- Never forecast sales, clicks or a cost per result.

## Ending

One line for each draft saved, what it costs to generate, and the one decision you need from the user.
`;
