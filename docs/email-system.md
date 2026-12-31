# Email System

Complete documentation for the Resend email system with domain management, template management, and delivery analytics.

> **Migration note (2026-03-11):** Email provider migrated from Amazon SES to **Resend**. AWS SES secrets (`AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `SES_CONFIGURATION_SET_NAME`) have been removed. Replace with `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET`.

> **📚 Related Documentation:**
> - [Campaign System](./campaign-system.md) - Email campaign management
> - [Deployment Guide](./deployment-guide.md) - Supabase Secrets configuration
> - [API Endpoints](./api-endpoints.md) - Complete API reference
> - [System Architecture](./system-architecture.md) - Platform overview

---

## 📋 Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Features](#features)
4. [Email design](#email-design)
5. [API Reference](#api-reference)
6. [Database Schema](#database-schema)
7. [Setup Guide](#setup-guide)
8. [Usage Examples](#usage-examples)
9. [Admin Dashboard](#admin-dashboard)
10. [Best Practices](#best-practices)
11. [Troubleshooting](#troubleshooting)

---

> **Inbound (2026-08-10, #342):** this document describes the **outbound** system. Receiving is a
> separate path and a separate vendor: **Cloudflare Email Routing** delivers to
> [`cloudflare/email-worker/`](../cloudflare/email-worker/README.md), which stores the raw `.eml`
> and hands it to the `email-webhooks` inbound branch, which resolves the workspace, thread and
> customer and files it in the Inbox. **Resend stays outbound-only.** Receiving is an MX record and
> sending authentication is TXT, so one domain does both. `email_logs.email_type` gained
> `agent_reply` so an assistant reply can never be mistaken for — or borrow the identity of — a
> finance document. See [inbox-system.md §11](inbox-system.md#11-order-intake-342).

## Overview

The Email System provides enterprise-grade email capabilities using **Resend** with comprehensive tracking, analytics, and template management. All email operations are handled through Supabase Edge Functions with the Resend API key stored securely as a Supabase Secret.

### Key Features

- **Domain Management** - DNS-based domain verification via Resend Dashboard
- **Template Management** - React Email components with variable substitution
- **Delivery Tracking** - Real-time tracking of sent, delivered, bounced, complained emails
- **Analytics Dashboard** - Delivery rates, bounce rates, complaint rates with charts
- **Webhook Integration** - Resend webhooks (Svix-signed) for automatic event processing
- **Admin Interface** - Complete management UI at `/admin/emails`
- **Security** - Resend API key stored as Supabase Secret (never in frontend)
- **Audit Trail** - Complete email logs with metadata and tags

### Use Cases

1. **Transactional Emails** - Order confirmations, password resets, notifications
2. **Marketing Campaigns** - Newsletters, product announcements, promotions
3. **System Notifications** - Alerts, reports, status updates
4. **User Communications** - Welcome emails, onboarding sequences

---

## Architecture

### System Overview

┌─────────────────────────────────────────────────────────────┐
│ FRONTEND (React)                                            │
│ ├─ Email Service (src/modules/email/services/emailService.ts) │
│ ├─ Admin Dashboard (/admin/emails)                         │
│ └─ React Email Templates (src/modules/email/services/templates/) │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ SUPABASE EDGE FUNCTIONS (Deno)                             │
│ ├─ email-api (Send, Domain Mgmt, Analytics)                │
│ └─ email-webhooks (Resend Event Processing)                │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ RESEND (Email Service)                                      │
│ ├─ Domain Verification (via Resend Dashboard)               │
│ ├─ Email Sending (REST API)                                 │
│ ├─ Bounce/Complaint Tracking                               │
│ └─ Webhook Events (Svix-signed)                             │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ DATABASE (PostgreSQL/Supabase)                              │
│ ├─ email_domains (Domain verification)                     │
│ ├─ email_templates (React Email templates)                 │
│ ├─ email_logs (Sent emails audit trail)                    │
│ ├─ email_events (Delivery events)                          │
│ └─ email_analytics (Daily statistics)                      │
└─────────────────────────────────────────────────────────────┘

### Components

#### 1. Frontend Service Layer
**Location:** `src/modules/email/services/emailService.ts`

- Calls Supabase Edge Functions (NO direct AWS SDK)
- Type-safe interfaces for all operations
- No AWS credentials in frontend code
- Handles domain verification, email sending, analytics

#### 2. Edge Functions
**Location:** `supabase/functions/`

**email-api** - Main email API with actions:
- `send` - Send emails with/without templates via Resend
- `add-domain` - Register a domain in the database
- `mark-domain-verified` - Mark domain verified after Resend dashboard confirmation
- `domains` - List domains from database
- `logs` - Get email logs
- `analytics` - Get email statistics

**email-webhooks** - Resend webhook handler:
- Process Resend events (bounces, complaints, deliveries, opens, clicks)
- Svix HMAC-SHA256 signature verification
- Auto-update email_logs table
- Track email lifecycle

#### 3. React Email Templates
**Location:** `src/modules/email/services/templates/`

- `BaseEmailTemplate.tsx` - Base layout with branding
- `WelcomeEmail.tsx` - Welcome email template
- `TransactionalEmail.tsx` - Generic transactional template
- Template registry in `index.ts`

#### 4. Admin Dashboard
**Location:** `src/modules/email/components/`

- **Analytics Tab** - Delivery rates, charts, recommendations
- **Email Logs Tab** - View all sent emails with filtering
- **Domains Tab** - Add/verify domains, monitor reputation
- **Templates Tab** - Manage React Email templates
- **Test Email Dialog** - Send test emails

---

## Features

### Detailed Feature List

| Feature | Description | Status |
|---------|-------------|--------|
| **Domain Management** | DNS verification via Resend Dashboard | ✅ Active |
| **Email Sending** | Send via Resend REST API with templates or raw HTML | ✅ Active |
| **Template Management** | React Email components with variables | ✅ Active |
| **Delivery Tracking** | Track sent, delivered, bounced, complained | ✅ Active |
| **Event Processing** | Resend webhooks (Svix-signed) for real-time updates | ✅ Active |
| **Analytics Dashboard** | Delivery rates, charts, recommendations | ✅ Active |
| **Email Logs** | Complete audit trail with filtering | ✅ Active |
| **Bounce Handling** | Automatic bounce detection and logging | ✅ Active |
| **Complaint Monitoring** | Track spam complaints | ✅ Active |
| **Test Email** | Send test emails to verify configuration | ✅ Active |
| **Multi-type Support** | Transactional, marketing, notification | ✅ Active |


---

## Email design

- **One layout.** `email-api` puts every body inside the shell in `_shared/email-layout.ts` (`wrapInLayout`). A body that is already a complete HTML page is sent as it is.
- **Whose look.** The platform's own mail (and the root workspace) uses the app's light theme: `OPERATOR_PALETTE` in `_shared/email-parts.ts`, held equal to `src/index.css` by `tests/unit/emailLayout.test.ts`. A workspace gets neutral greys with its own colour, logo, link and footer line, and never the platform's.
- **Where it is set.** Platform: Admin → Modules → Email → Email Design (`email_settings`). Workspace: Profile → Keys → Email → Email Design (`workspace_email_config`: `brand_color`, `brand_logo_url`, `brand_logo_dark_url`, `brand_url`, `brand_footer_note`, `layout_html`). Without a logo of its own it uses the company logo from Finance → Settings. An own layout must contain `{{content}}`; a CHECK refuses one that does not.
- **Writing a body.** Open with `emailHero` (icon, title, one line), then a greeting, `emailCards` for the two facts that matter, one wide `emailButton`, `emailSteps` or `emailNext` when something follows, and close with `emailThanks`. Smaller parts: `emailPanel`, `emailFacts`, `emailNote`, `replyLink`. In a stored template or a flow, use the same classes: `mk-hero`, `mk-icon`, `mk-cards`, `mk-cell`, `mk-steps`, `mk-dot`, `mk-on`, `mk-tear`, `mk-btn`, `mk-wide`, `mk-panel`, `mk-muted`, `mk-num`, `mk-code`. Never a colour, font or radius in a sender: the test fails on one.
- **What the send path fills in.** `src="mk:<icon>"` becomes a PNG from `public/email-icons/` (mail apps draw no SVG), light or dark to suit the button colour; `href="mk:reply?subject=…"` becomes a reply to the sender; `href="/…"` gets the app's address; a button in its own `<p>` whose link is empty or an unresolved `{{…}}` is left out.
- **Lines and totals.** `_shared/document-email-lines.ts` lists the first 8 lines of a document. Amounts, net and VAT are printed only when they add up to the stored total.
- **Templates.** Made in the visual builder, or uploaded as an HTML file and edited in the HTML editor. A template without a visual design always opens in the HTML editor. In Marketing → Email → Templates, "Use For…" makes a template the body of quotes, invoices, payment reminders, orders, purchase orders, credit notes, delivery notes or statements (`workspace_document_email_templates`); the required placeholders are checked by `document_email_required_tags`.
- **Preview.** `email-api` action `layout` renders through the send path, with unsaved values, for the platform operator or a member with `finance.operate` or `marketing.email`.

## API Reference

### Edge Function: email-api

**Endpoint:** `https://bgbavxtjlbvgplozizxu.supabase.co/functions/v1/email-api`

**Authentication:** Requires Supabase `anon` or `service_role` key in `Authorization` header

All requests are made by invoking the `email-api` edge function with a body containing an `action` string. Available actions: `send`, `add-domain`, `mark-domain-verified`, `domains`, `logs`, `analytics`.

---

### Action: send

Send an email with or without a template.

**Request parameters:** `to` (string or array of recipient emails), `subject`, optional `html` body, optional `text` body, optional `templateSlug`, optional `variables` for template substitution, optional `from` email, optional `fromName`, optional `cc` and `bcc` arrays, optional `emailType` ('transactional', 'marketing', or 'notification'), optional `tags`, and optional `metadata`.

**Response:** `success: true`, `messageId` (Resend email UUID), `logId` (email_logs record ID).

---

### Action: add-domain

Register a domain in the platform database (admin only). Verify the domain in the [Resend Dashboard](https://resend.com/domains) first, then mark it verified here.

**Request parameters:** `action: 'add-domain'`, `domain` (e.g., 'example.com').

**Response:** `success: true`, `domain` object, `message` with instructions.

---

### Action: mark-domain-verified

Mark a domain as verified after confirming DNS records in Resend Dashboard (admin only).

**Request parameters:** `action: 'mark-domain-verified'`, `domain`.

**Response:** `success: true`.

---

### Action: analytics

Get email analytics for a date range.

**Request parameters:** `action: 'analytics'`, optional `dateRange` object with `start` and `end` ISO date strings.

**Response:** `success: true`, `totalSent`, `totalDelivered`, `totalBounced`, `totalComplained`, `totalOpened`, `totalClicked`, `deliveryRate` (percentage), `bounceRate` (percentage), `complaintRate` (percentage), `openRate` (percentage), `clickRate` (percentage).


---

### Edge Function: email-webhooks

**Endpoint:** `https://bgbavxtjlbvgplozizxu.supabase.co/functions/v1/email-webhooks`

**Purpose:** Process Resend webhook events (delivery, bounce, complaint, open, click)

**Authentication:** Svix HMAC-SHA256 signature verification; a delivery is accepted if it verifies under `RESEND_WEBHOOK_SECRET` or `SENDIO_WEBHOOK_SECRET` (send.io signs with the same Svix scheme). Neither set → 503, fail closed.

**Supported Events:**

| Resend Event | Internal Type | Description |
|---|---|---|
| `email.sent` | `send` | Accepted by Resend |
| `email.delivered` | `delivery` | Delivered to recipient |
| `email.delivery_delayed` | `delivery_delayed` | Temporary delay |
| `email.bounced` | `bounce` | Permanent bounce |
| `email.complained` | `complaint` | Spam complaint |
| `email.opened` | `open` | Recipient opened |
| `email.clicked` | `click` | Recipient clicked a link |

**Auto-Processing:**
- Verifies Svix webhook signature before processing
- Updates `email_logs` status and timestamps
- Creates `email_events` records
- DB trigger propagates status changes

**Setup:**
1. Deploy `email-webhooks` edge function
2. In [Resend Dashboard → Webhooks](https://resend.com/webhooks), add endpoint: `https://bgbavxtjlbvgplozizxu.supabase.co/functions/v1/email-webhooks`
3. Select all event types
4. Copy signing secret → set as `RESEND_WEBHOOK_SECRET` in Supabase Edge Function secrets

---

## Database Schema

### Table: email_domains

Stores verified domains for sending emails.

| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `domain` | TEXT | Domain name (e.g., 'materialkai.com') |
| `verification_status` | TEXT | 'pending', 'verified', 'failed' |
| `verification_token` | TEXT | DNS TXT record reference (verification done via Resend Dashboard) |
| `dkim_tokens` | TEXT[] | DKIM token values |
| `is_default` | BOOLEAN | Default domain for sending |
| `reputation_score` | INTEGER | Domain reputation (0-100) |
| `created_at` | TIMESTAMPTZ | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | Last update timestamp |

**Indexes:** Unique on `domain`, Index on `verification_status`

**RLS:** Admin read/write, Service role full access

---

### Table: email_templates

Stores email templates with React Email components.

| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `slug` | TEXT | Unique template identifier |
| `name` | TEXT | Display name |
| `description` | TEXT | Template description |
| `subject_template` | TEXT | Subject with {{variables}} |
| `html_template` | TEXT | HTML body with {{variables}} |
| `text_template` | TEXT | Plain text version |
| `variables` | JSONB | Available variables schema |
| `is_active` | BOOLEAN | Template active status |
| `created_at` | TIMESTAMPTZ | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | Last update timestamp |

**Indexes:** Unique on `slug`, Index on `is_active`

**RLS:** Admin read/write, Service role full access

---

### Table: email_logs

Complete audit trail of all sent emails.

| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `template_id` | UUID | Reference to email_templates |
| `domain_id` | UUID | Reference to email_domains |
| `message_id` | TEXT | Resend email ID (UUID) |
| `from_email` | TEXT | Sender email address |
| `from_name` | TEXT | Sender display name |
| `to_email` | TEXT | Recipient email address |
| `cc_emails` | TEXT[] | CC recipients |
| `bcc_emails` | TEXT[] | BCC recipients |
| `reply_to` | TEXT | Reply-to address |
| `subject` | TEXT | Email subject |
| `html_body` | TEXT | HTML email body |
| `text_body` | TEXT | Plain text body |
| `status` | TEXT | 'queued', 'sent', 'delivered', 'bounced', 'complained' |
| `email_type` | TEXT | 'transactional', 'marketing', 'notification' |
| `priority` | INTEGER | Priority (1-10, default 5) |
| `scheduled_at` | TIMESTAMPTZ | Scheduled send time |
| `sent_at` | TIMESTAMPTZ | Actual send time |
| `delivered_at` | TIMESTAMPTZ | Delivery timestamp |
| `bounced_at` | TIMESTAMPTZ | Bounce timestamp |
| `complained_at` | TIMESTAMPTZ | Complaint timestamp |
| `opened_at` | TIMESTAMPTZ | First open timestamp |
| `clicked_at` | TIMESTAMPTZ | First click timestamp |
| `error_message` | TEXT | Error details if failed |
| `tags` | JSONB | Custom tags for filtering |
| `variables` | JSONB | Template variables used |
| `metadata` | JSONB | Additional metadata |
| `created_at` | TIMESTAMPTZ | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | Last update timestamp |

**Indexes:** On `message_id`, `to_email`, `status`, `email_type`, `created_at`

**RLS:** Admin read, Service role full access

---

### Table: email_events

Tracks all email delivery events from SES.

| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `log_id` | UUID | Reference to email_logs |
| `event_type` | TEXT | 'bounce', 'complaint', 'delivery', 'delivery_delayed', 'send', 'open', 'click' |
| `event_data` | JSONB | Full event payload from Resend |
| `timestamp` | TIMESTAMPTZ | Event timestamp |
| `created_at` | TIMESTAMPTZ | Record creation timestamp |

**Indexes:** On `log_id`, `event_type`, `timestamp`

**Triggers:** Auto-update `email_logs` on event insert

**RLS:** Admin read, Service role full access

---

### Table: email_analytics

Daily aggregated email statistics.

| Column | Type | Description |
|--------|------|-------------|
| `id` | UUID | Primary key |
| `date` | DATE | Analytics date |
| `domain_id` | UUID | Reference to email_domains |
| `total_sent` | INTEGER | Total emails sent |
| `total_delivered` | INTEGER | Total emails delivered |
| `total_bounced` | INTEGER | Total bounces |
| `total_complained` | INTEGER | Total complaints |
| `total_opened` | INTEGER | Total opens |
| `total_clicked` | INTEGER | Total clicks |
| `created_at` | TIMESTAMPTZ | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | Last update timestamp |

**Indexes:** Unique on `(date, domain_id)`, Index on `date`

**RLS:** Admin read, Service role full access


---

## Setup Guide

### Prerequisites

- [Resend account](https://resend.com) with a verified domain
- Supabase project (KAI - `bgbavxtjlbvgplozizxu`)
- Admin access to Material Kai platform

### Step 1: Create Resend API Key

1. Log in to [resend.com](https://resend.com)
2. Go to **API Keys** → **Create API Key**
3. Name: `material-kai-production`
4. Permission: **Full Access** (or Sending Access for sending only)
5. Copy the key — it starts with `re_`

### Step 2: Configure Supabase Secrets

**CRITICAL:** The Resend API key MUST be stored as a Supabase Secret, NOT an environment variable.

1. Go to [Supabase Dashboard](https://supabase.com/dashboard)
2. Select project: **KAI** (`bgbavxtjlbvgplozizxu`)
3. Navigate to **Edge Functions** → **Manage Secrets**
4. Add these secrets:

| Secret Name | Value | Description |
|------------|-------|-------------|
| `SENDIO_API_KEY` | `mx_xxxxxxxxxxxxxxxxxxxx` | send.io operator API key (primary). `RESEND_API_KEY` is used only if this is unset |
| `RESEND_WEBHOOK_SECRET` | `whsec_xxxxxxxxxxxxxxxxxxxx` | Resend webhook signing secret (add after Step 4) |

**Why Supabase Secrets?**
- ✅ Never exposed to frontend code
- ✅ Available to all Edge Functions
- ✅ No redeployment needed when updating
- ✅ Follows security best practices

> **Note:** Default sender email and name are configured through the Admin Panel at `/admin/email` → **Email Settings**, not as environment variables.

### Step 3: Supabase Auth mail goes through `auth-email-hook`

Signup confirmations, magic links, invites, password resets and email changes are sent by Supabase
Auth, which has its own setting and does not follow `ACTIVE_EMAIL_PROVIDER`. Auth calls the
`auth-email-hook` edge function (its **Send Email hook**), and the function sends through the same
send.io API, sender and layout as the rest of the app's mail.

- **Switch it on, or re-apply it:** GitHub Actions → *Auth email via send.io* (`auth-email.yml`, `scripts/sync-auth-email.py`). `check_only` reports without changing anything.
- **Secret:** `AUTH_EMAIL_HOOK_SECRET` in `platform_secrets`, created by that workflow. The function verifies the signature before parsing and fails closed.
- **Why not SMTP:** `smtp.send.io` accepts the login but answers `550 5.7.1 SMTP is not enabled for this workspace` on send until send.io approves the workspace (measured 2026-12-18).
- **Where to look:** `email_logs` rows tagged `feature = auth_email`. They never hold the body, because a logged reset link is a working login.
- **A refused email rolls the signup back** and Auth answers 500. From 2026-12-15 at the latest until 2026-12-18 every signup failed this way, because Auth was still on Resend after the app had moved.

After changing it, request a real password reset and check that the row reaches `delivered`.

### Step 3b: Deliverability — DMARC is the piece that is missing

Audited 2026-08-21 against the live DNS (two independent resolvers) and Resend's own record of
sent messages. Everything below is verified, not assumed.

| Control | State | Where |
|---|---|---|
| DKIM | **passes and aligns** | `resend._domainkey.mail.materialshub.gr`, signs `d=mail.materialshub.gr` |
| SPF (envelope) | **passes** | `send.mail.materialshub.gr` → `v=spf1 include:amazonses.com ~all` |
| Custom Return-Path | set | `send.mail` — this is what makes SPF *align* under relaxed mode |
| Bounce MX | set | `feedback-smtp.eu-west-1.amazonses.com` |
| Open / click tracking | **off** | keep it off — see below |
| **DMARC** | **ABSENT** | no record at `_dmarc.materialshub.gr` *or* `_dmarc.mail.materialshub.gr` |

Both authentication checks pass **and align with the From domain**, so the only thing missing is the
policy record. Gmail responds to that gap by showing recipients its "Be careful with this message /
Looks safe?" interstitial — which on a *password reset* is the worst possible place to ask a user
whether they trust the sender. One TXT record fixes it:

```
_dmarc.materialshub.gr   TXT   "v=DMARC1; p=none; rua=mailto:dmarc@materialshub.gr; fo=1"
```

DMARC resolves at the **organizational** domain, so this single record covers `mail.materialshub.gr`
and every other subdomain. Start at `p=none`, read the aggregate reports for a week or two, then
tighten to `p=quarantine` and finally `p=reject`. Do not start at `p=reject` — SPF and DKIM pass
today, but the reports are how you find the sender you forgot about.

**Never enable click tracking on this domain.** It rewrites every link through a tracking host, which
on an auth email means the recovery link no longer points at the project's own domain — bad for the
"is this phishing" signal and bad for the user reading the status bar.

**Historical (Resend).** The sender is now `email_settings.default_from_email` on `materialshub.gr`. `mail.materialshub.gr` has MX records pointing at
Cloudflare Email Routing, so that address genuinely *receives* mail. A sender address that accepts
replies is a positive reputation signal; a black-hole `no-reply@` is not.

> **A sender typo on a verified domain is invisible and it eats mail.** Resend accepts *any*
> local-part on a verified domain, relays it, and reports `last_event: delivered` — `delivered` only
> means the recipient's MX accepted the handoff. On 2026-08-21 the Auth SMTP sender was set to
> `fin@mail.materialshub.gr` (a typo for `find@`); Resend reported it delivered and it never appeared
> in the mailbox, while `find@` and `no-reply@` both landed in the inbox the same hour. Nothing
> errored anywhere. Verify a sender change by looking in the **mailbox**, and check the local-part
> character by character against `email_settings.default_from_email`.

### Step 4: Deploy Edge Functions

```bash
supabase functions deploy email-api
supabase functions deploy email-webhooks
supabase functions deploy email-webhook
```

### Step 5: Register Resend Webhook

1. Go to [Resend Dashboard → Webhooks](https://resend.com/webhooks)
2. Click **Add Endpoint**
3. URL: `https://bgbavxtjlbvgplozizxu.supabase.co/functions/v1/email-webhooks`
4. Select events: `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.opened`, `email.clicked`
5. Save → Copy the **Signing Secret** (starts with `whsec_`)
6. Add `RESEND_WEBHOOK_SECRET` to Supabase Edge Function secrets (Step 2)

### Step 6: Add & Verify Domain

1. In [Resend Dashboard → Domains](https://resend.com/domains), add your domain and complete DNS verification
2. Navigate to `/admin/emails` in Material Kai → **Domains** tab
3. Click **Add Domain**, enter your domain name
4. Once Resend shows the domain as verified, click **Mark Verified** in the admin panel

### Step 7: Test Email Sending

1. Go to `/admin/emails`
2. Click **Test Email** button
3. Fill in:
   - To: your-email@example.com
   - Subject: Test Email
   - Template: welcome (or leave blank)
4. Click **Send Test Email**
5. Check your inbox


---

## Usage Examples

### Example 1: Send Welcome Email

Invoke the `email-api` edge function with `action: 'send'`, the recipient email, subject, `templateSlug: 'welcome'`, the template variables (userName, loginUrl, supportEmail), and `emailType: 'transactional'`.

### Example 2: Send Order Confirmation

Invoke `email-api` with `action: 'send'`, the customer email, an order confirmation subject, raw HTML body content, `emailType: 'transactional'`, and custom tags containing the orderId and customerId.

### Example 3: Send Marketing Campaign

Loop through a list of recipient emails, invoking `email-api` for each with `action: 'send'`, the marketing template slug, per-recipient variables, `emailType: 'marketing'`, and campaign tags. Implement rate limiting between sends (e.g., 100ms wait between each invocation).

### Example 4: Get Analytics

Invoke `email-api` with `action: 'analytics'` and a `dateRange` object specifying start and end dates. The response contains `deliveryRate`, `bounceRate`, and `complaintRate` percentages.

### Example 5: Check Sending Quota

Invoke `email-api` with `action: 'sending-stats'`. Use the returned `sentLast24Hours` and `max24HourSend` values to calculate and monitor your quota utilization percentage.

---

## Admin Dashboard

Access the admin dashboard at `/admin/emails` (requires admin role).

### Analytics Tab

**Features:**
- Delivery rate chart (last 30 days)
- Bounce rate chart
- Complaint rate chart
- Total emails sent counter
- Recommendations based on metrics

**Metrics:**
- **Delivery Rate** - Percentage of emails successfully delivered
- **Bounce Rate** - Percentage of emails that bounced
- **Complaint Rate** - Percentage of spam complaints

**Recommendations:**
- Delivery rate < 95% → "Improve email list quality"
- Bounce rate > 5% → "Clean your email list"
- Complaint rate > 0.1% → "Review email content"

### Email Logs Tab

**Features:**
- View all sent emails
- Filter by status, type, date range
- Search by recipient email
- View email details (subject, body, timestamps)
- Resend failed emails

**Columns:**
- Recipient
- Subject
- Status (queued, sent, delivered, bounced, complained)
- Type (transactional, marketing, notification)
- Sent At
- Actions (View Details)

### Domains Tab

**Features:**
- Add new domains
- Verify domains
- Check verification status
- View DNS records
- Monitor domain reputation
- Set default domain

**Domain Status:**
- 🟡 Pending - Awaiting DNS verification
- 🟢 Verified - Ready to send
- 🔴 Failed - Verification failed

### Templates Tab

**Features:**
- View all templates
- Create new templates
- Edit existing templates
- Preview templates with test data
- Activate/deactivate templates

**Template Fields:**
- Slug (unique identifier)
- Name (display name)
- Subject template (with {{variables}})
- HTML template (with {{variables}})
- Text template (optional)
- Variables schema

### Test Email Dialog

**Features:**
- Send test emails to verify configuration
- Select template or use custom HTML
- Provide test variables
- View send status

**Usage:**
1. Click **Test Email** button
2. Enter recipient email
3. Select template (optional)
4. Fill in variables
5. Click **Send**
6. Check inbox


---

## Best Practices

### Email Deliverability

| Practice | Description | Impact |
|----------|-------------|--------|
| **Warm up domain** | Start with 50 emails/day, double every 3 days | High |
| **Monitor bounce rate** | Keep below 5% | Critical |
| **Monitor complaint rate** | Keep below 0.1% | Critical |
| **Use verified domains** | Always send from verified domains | Critical |
| **Implement DKIM** | Add DKIM DNS records | High |
| **Set up SPF** | Configure SPF records | High |
| **Use DMARC** | Implement DMARC policy | Medium |
| **Clean email lists** | Remove invalid addresses regularly | High |
| **Segment audiences** | Send relevant content to each segment | Medium |
| **Respect unsubscribes** | Honor unsubscribe requests immediately | Critical |

### Template Design

| Practice | Description |
|----------|-------------|
| **Mobile-first** | Design for mobile devices (60%+ opens) |
| **Simple layouts** | Avoid complex CSS and nested tables |
| **Alt text** | Add descriptive alt text to all images |
| **Plain text version** | Always include plain text alternative |
| **Test thoroughly** | Test in Gmail, Outlook, Apple Mail, etc. |
| **Unsubscribe link** | Include for all marketing emails |
| **Preheader text** | Add compelling preheader (50-100 chars) |
| **CTA buttons** | Use clear, action-oriented CTAs |
| **Brand consistency** | Match brand colors and fonts |

### Security

| Practice | Description | Priority |
|----------|-------------|----------|
| **Use Supabase Secrets** | Never expose Resend API key in frontend | Critical |
| **Validate inputs** | Sanitize email addresses and content | High |
| **Rate limiting** | Implement sending rate limits | High |
| **Monitor abuse** | Watch for unusual sending patterns | High |
| **Use HTTPS** | Always use HTTPS for webhooks | Critical |
| **Verify webhook signatures** | Validate Resend/Svix webhook signatures via `RESEND_WEBHOOK_SECRET` | High |
| **RLS policies** | Enable Row Level Security on all tables | Critical |
| **Audit logs** | Track all email operations | Medium |

### Performance

| Practice | Description |
|----------|-------------|
| **Batch processing** | Process emails in batches of 10-50 |
| **Async operations** | Use async/await for all I/O operations |
| **Connection pooling** | Reuse SES client connections |
| **Retry logic** | Implement exponential backoff for retries |
| **Queue management** | Use job queues for high-volume sending |
| **Monitor quotas** | Track SES sending limits |
| **Cache templates** | Cache rendered templates |

---

## Troubleshooting

### Issue: Emails Not Sending

**Symptoms:**
- Emails stuck in "queued" status
- No emails appearing in inbox
- Error in email_logs table

**Solutions:**

1. **Check Supabase Secrets:** Verify that `RESEND_API_KEY` is set — run `supabase secrets list` and confirm it appears.

2. **Check Domain Verification:**
   - Go to `/admin/emails` → Domains
   - Verify domain status is "Verified"
   - If pending, check DNS records

3. **Check Resend Dashboard:** Log in to [resend.com](https://resend.com) and confirm the domain is verified and the API key is active.

4. **Check Edge Function Logs:** Run `supabase functions logs email-api` to review function output.

### Issue: High Bounce Rate

**Symptoms:**
- Bounce rate > 5%
- Many emails in "bounced" status

**Solutions:**

1. **Validate Email Addresses:** Use a regex or email validation library to check address format before sending.

2. **Clean Email List:**
   - Remove hard bounces immediately
   - Remove soft bounces after 3 attempts
   - Use email verification service

3. **Check Domain Reputation:**
   - Use tools like MXToolbox
   - Monitor blacklist status
   - Improve email content quality

4. **Review Bounce Types:** Query the email_events table filtering by event_type 'bounce' and group by the bounceType field in the event_data JSON to identify patterns.

### Issue: Webhooks Not Working

**Symptoms:**
- email_events table not updating
- email_logs status not changing
- No delivery confirmations

**Solutions:**

1. **Check Resend Webhook Registration:**
   - [Resend Dashboard → Webhooks](https://resend.com/webhooks)
   - Verify the endpoint URL is correct
   - Check that all required event types are selected

2. **Check `RESEND_WEBHOOK_SECRET`:**
   - Run `supabase secrets list` to confirm the secret is set
   - The value must match the signing secret shown in Resend's webhook settings

3. **Test Webhook:** Send a test event from the Resend dashboard webhook page to verify the endpoint responds with 200.

4. **Check Edge Function Logs:** Run `supabase functions logs email-webhooks` to review function output.

### Issue: High Complaint Rate

**Symptoms:**
- Complaint rate > 0.1%
- Emails marked as spam

**Solutions:**

1. **Review Email Content:**
   - Avoid spam trigger words
   - Include clear unsubscribe link
   - Match subject to content
   - Use proper formatting

2. **Segment Audience:**
   - Send relevant content only
   - Respect user preferences
   - Honor unsubscribe requests

3. **Monitor Feedback Loop:** Query the email_events table filtering by event_type 'complaint' and group by event_data to identify patterns.

4. **Implement Unsubscribe:**
   - Add unsubscribe link to all marketing emails
   - Process unsubscribes immediately
   - Maintain suppression list

---

**Last Updated:** 2026-03-11
**Version:** 2.0.0 (Resend migration)
**Maintainer:** Material Kai Development Team
