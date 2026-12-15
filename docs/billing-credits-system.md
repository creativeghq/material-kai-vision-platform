# Billing & Credits System

Subscription plans and credit-based usage billing via Stripe.

---

## Overview

The platform uses a two-track billing model:

1. **Subscriptions** — Monthly/annual plans that include a credit allowance and feature access

**Frontend Routes:**
- `/billing/subscriptions` — Manage subscription plan
- `/billing/credits` — View balance, purchase credit top-ups

**Edge Functions:**
- `crm-api` with `{ resource: 'stripe' }` — Subscriptions + credit purchases
- `stripe-api` with `{ action: 'checkout' }` — Creates Stripe Checkout sessions
- `stripe-api` with `{ action: 'customer_portal' }` — Opens Stripe's hosted billing portal
- `stripe-webhooks` — Processes Stripe webhook events (payment success, subscription changes)

---

## Credits

Credits are workspace-scoped. Each generation feature deducts a fixed amount.

### Credit Costs by Feature

| Feature | Credits | Edge Function |
|---|---|---|
| Interior image (Gemini flash) | 6 | `generate-interior-gemini` |
| Interior image (Gemini pro / 4K) | 15 | `generate-interior-gemini` |
| Region edit (Gemini) | 6 | `generate-region-edit` |
| Virtual staging | 15 | `generate-virtual-staging` |
| Social caption generation | 2 | `generate-social-content` |
| Social image (Nano Banana 3) | 6 | `generate-social-image` |
| Video (H3 Max 480p / 768p) | 15 / 25 | `generate-interior-video-v2`, `generate-social-video` |
| Video (Gemini Omni 1.2 Flash) | 30 | `generate-interior-video-v2`, `generate-social-video` |
| Video (Kling 4.0) | 45 | `generate-interior-video-v2`, `generate-social-video` |
| Video (Wan 3.0 480p / 720p / 1080p) | 30 / 55 / 110 | `generate-interior-video-v2`, `generate-social-video` |
| Video (Seedance 2.5 480p / 720p) | 60 / 125 | `generate-interior-video-v2`, `generate-social-video` |
| Video (Ray 3.2 720p / 1080p) | 20 / 70 | `generate-interior-video-v2`, `generate-social-video` |
| AI search re-ranking | Usage-based | `ai-rerank` |

### Credit Balance

Stored in `user_credits` table:

| Column | Description |
|---|---|
| `user_id` | Owner |
| `workspace_id` | Workspace scope |
| `balance` | Current credit balance |
| `total_purchased` | Lifetime credits purchased |
| `total_used` | Lifetime credits consumed |
| `stripe_customer_id` | Linked Stripe customer |

**Monthly statement.** Profile → Credits renders `CreditUsageHistory` from `get_my_credit_statement`: per month the starting balance, credits added (top-ups, monthly grant, bonuses, refunds), credits spent by category, ending balance, daily spend and the charged operations, with a CSV download. Spend categories are pinned by `tests/unit/creditSpendCategories.test.ts`.

---

## Subscriptions

Subscription plans are defined in the `subscription_plans` table and managed via Stripe Products + Prices.

### Database Tables

**`subscription_plans`**

| Column | Description |
|---|---|
| `id` | UUID primary key |
| `name` | Plan name (e.g., "Starter", "Pro", "Enterprise") |
| `price` | Monthly price |
| `description` | Plan description |
| `stripe_price_id` | Stripe Price ID for recurring billing |
| `credits_included` | Credits included per billing period |
| `features` | JSONB feature flags |

**`user_subscriptions`**

| Column | Description |
|---|---|
| `user_id` | User |
| `plan_id` | FK to `subscription_plans` |
| `stripe_subscription_id` | Stripe subscription ID |
| `status` | `active` \| `past_due` \| `cancelled` \| `trialing` |
| `current_period_start` | Billing period start |
| `current_period_end` | Billing period end |

**`credit_packages`**

| Column | Description |
|---|---|
| `id` | UUID |
| `credits` | Credit amount in package |
| `stripe_price_id` | Stripe Price ID for one-time charge |
| `price` | Display price |

---

## API Endpoints

### Create subscription checkout

```
POST /functions/v1/crm-api    # body: { resource: 'stripe', ... }
Content-Type: application/json

{
  "path": ["subscriptions", "create-checkout"],
  "method": "POST",
  "plan_id": "uuid",
  "success_url": "https://...",
  "cancel_url": "https://..."
}
```

Returns: Stripe Checkout session URL.

### Purchase credits

```
POST /functions/v1/crm-api    # body: { resource: 'stripe', ... }

{
  "path": ["credits", "purchase"],
  "method": "POST",
  "package_id": "uuid",
  "success_url": "https://...",
  "cancel_url": "https://..."
}
```

Returns: Stripe Checkout session URL.

### Get current subscription

```
POST /functions/v1/crm-api    # body: { resource: 'stripe', ... }

{
  "path": ["subscriptions"],
  "method": "GET"
}
```

Returns: Current subscription with plan details.

### Get credit balance

```
POST /functions/v1/crm-api    # body: { resource: 'stripe', ... }

{
  "path": ["credits"],
  "method": "GET"
}
```

Returns: `{ balance, total_purchased, total_used }`.

### Create Stripe Checkout session directly

```
POST /functions/v1/stripe-api    # body: { action: 'checkout', ... }
Authorization: Bearer <jwt>

{
  "type": "subscription" | "credit_purchase",
  "priceId": "price_...",
  "credits": 100,
  "price": 9.99,
  "successUrl": "https://...",
  "cancelUrl": "https://..."
}
```

### Open customer billing portal

```
POST /functions/v1/stripe-api    # body: { action: 'customer_portal', ... }
Authorization: Bearer <jwt>

{
  "return_url": "https://..."
}
```

Returns: Stripe Customer Portal URL for self-service plan changes and payment method updates.

---

## Webhook Processing

`stripe-webhooks` handles Stripe events:

| Event | Action |
|---|---|
| `checkout.session.completed` | Activates subscription or adds credits |
| `customer.subscription.updated` | Updates `user_subscriptions` status |
| `customer.subscription.deleted` | Cancels subscription |
| `invoice.payment_failed` | Marks subscription `past_due` |

---

## Stripe Customer Management

On first purchase, a Stripe Customer is created for the user and the `stripe_customer_id` is stored in `user_profiles` and `user_credits`. Subsequent purchases reuse the same customer.

---

**Last Updated:** March 2026
