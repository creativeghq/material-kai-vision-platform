# Sales Portal, Marketplace Catalog Access & Procurement Routing

Three related B2B surfaces that sit on top of the [capability system](capabilities-and-tenancy.md) and the workspace hierarchy:

1. **Sales Portal (#201)** — a stripped-down quote/order surface for invited sales reps.
2. **Catalog access** — which shared products each account sees.
3. **Master-request parent inbox (#177)** — procurement routing/escalation up the workspace tree.

> ⚠️ Naming caution: there are **two unrelated "catalog access" concepts** — which shared products an account sees (§2) and the public presentation-catalog **email gate** (`catalog-access` edge function, §3). They share a word but nothing else.

---

## 1. Sales Portal (#201)

A rep sees only their own orders (RLS: `quotes.user_id = auth.uid()`), picks or quick-creates a CRM customer, names the order, and is handed off to the standard quote detail page to add catalog line items. No finance, pricing, warehouse, or network surfaces.

### Persona & access
- Workspace role `sales` resolves to persona `'sales'` (`resolvePersona`, checked **before** the member/staff fallback). Capabilities: `sales.portal`, `quotes.use`, `crm.view`, `marketplace.browse`, `agent.use` — see the [capability matrix](capabilities-and-tenancy.md#13-personacapability-matrix). `usePermissions()` also exposes `isSalesRep`.
- **Onboarding**: workspace owner invites from **Profile → Team** (or Finance → Settings → Team) via `TeamPanel` — by email (bound to that address) or by link. Roles come from `src/auth/workspaceRoles.ts` (`member | accountant | sales | sales_manager | employee | realestate_agent`); the invitee signs up at `/auth?mode=signup&invite=CODE` and auto-joins with that role. `sales_manager` gets the same portal as a rep but reads the whole team's quote book (RLS: `is_workspace_sales_manager`).

### Routes
| Path | Guard | Component |
|---|---|---|
| `/sales` | `CapabilityGuard capability="sales.portal"` | `SalesPage` |
| `/crm/contacts/:id` | `CapabilityGuard capability="crm.view"` | `CrmContactDetailPage` |
| `/crm/companies/:id` | `CapabilityGuard capability="crm.view"` | `CrmCompanyDetailPage` |

Nav item `{ id:'sales', path:'/sales', requireCapability:'sales.portal' }` (visible only to the `sales` persona).

### `SalesPage` (`src/pages/Sales/SalesPage.tsx`)
- Stats (total / submitted / accepted / drafts) + orders table (RLS scopes to the rep's rows).
- `NewOrderDialog`: debounced customer search across `crm_contacts`/`crm_companies` (6 each), "Quick add" inline contact create, required order name → `quotesService.createQuote({ name, workspace_id, customer_* })` (writes `user_id = auth.uid()`) → navigates to `/quotes/:id`.

### CRM access for reps
The CRM contact/company detail pages render an **Account** tab mounting `CustomerAccountOverview` (`src/modules/finance/components/CustomerFinanceTabs.tsx`): reads `vw_customer_account_summary` + payments + `report_customer_top_products`, renders KPI tiles (Owed / Total sales / Revenue / Open orders / Last payment), a "top products to push" table, and an "Email account info" button (`financeService.sendStatement()`). Gated only by route-level `crm.view`.

### Quotes RLS
`consolidated_quotes_select_public`: `auth.uid() = user_id OR is_workspace_admin(workspace_id)`. Reps see only their own quotes; can only UPDATE while `status='draft'`.

---

## 2. Catalog access: which shared products an account sees

Products belong to one workspace. Any other account sees them only through **one rule in SQL**, `workspace_shared_products` (built on `_catalog_scope`). The assistant, Discover, product pages, Compare and dealer listings all ask it. Never decide visibility anywhere else.

### What an account can be given
| Choice | Stored as |
|---|---|
| Full Catalog (default for a new account) | `workspaces.catalog_access = 'operator_catalog'` |
| Chosen Brands and Categories | `own_products_only` + granted rows in `workspace_catalog_grants` |
| Own Products Only | `own_products_only`, no granted rows |

One row is one line: a brand, a category, or both. Both on one line must both match; separate lines add up. Limits pass down: every limited account above also applies, so an account below can never see more than its parent. Only active products are shared, and never cost, margin, supplier prices or drafts.

### Who decides
The owner or admin of the parent workspace, on **Network** (`CatalogAccessDialog` → `set_workspace_catalog_access`). The options offered are only what the parent itself can see (`catalog_access_options`).

An account asks from a brand's profile (`RequestFactoryAccessButton`) or the dealer product form (`request_catalog_access`). The request shows on Network and in Admin → Approvals (`CatalogAccessRequests`), and `decide_catalog_request` turns it into a line.

### Search
- MIVAA search takes `include_shared_catalogue`. `shared_catalogue_sources` returns the allowed product ids per owner, and each owner is searched only within them. Rows carry `shared_from`.
- The assistant sets it when the person's role has `marketplace.browse`. **A turn answering a customer (Inbox, website chat) never does**: it uses only the business's own products.
- The operator workspace searches only its own catalogue.
- Public brand pages on the website are separate and visible to everyone.

---

## 3. Presentation-catalog email gate (`catalog-access` edge function)

A **customer-facing** email gate for published marketing catalogs shared at `/c/:slug` — unrelated to §2. Edge function `supabase/functions/catalog-access/index.ts`, service-role, anonymous.

Actions: `public_meta` (landing meta, no body), `request` (`{slug, email}` → email match → 30-day token), `verify` (`{slug, token}` → full payload incl. 7-day signed PDF URL), `track_view`, `track_download`.

**Email matching** (priority): platform user who is a workspace_member of the owner → CRM contact → CRM company → `catalog_email_grants` allowlist → denied (no catalog-existence leak). Token: 48 hex chars, 30-day TTL, stored in `catalog_access_log.cookie_token`.

Tables: `catalog_access_log` (one row per attempt), `catalog_email_grants` (admin allowlist), `catalog_view_events` (page_view/pdf_download). All admin-read-only RLS; writes service-role. RPCs `catalog_bump_unique_email_count`, `catalog_increment_view_count`. Per-catalog analytics live on the builder's Visitors tab.

> Gaps: tokens stored plaintext; no rate limiting on `request` (unlike the Turnstile-gated [public tools](../CLAUDE.md)); `pdf_view` enum value defined but never emitted.

See also [presentation-catalogs.md](presentation-catalogs.md).

---

## 4. Master-request parent inbox (#177)

Procurement routing for marketplace networks: a child workspace submits a quote to its parent node for pricing; the parent prices it or escalates it further up the tree (to the root operator). The "inbox" is a tab on `/quotes` gated on `network.manage`.

All writes go through SECURITY DEFINER RPCs (`master_requests` has a `false`-for-ALL direct-write policy):

- **`submit_procurement_request(p_quote_id)`** — validates `is_workspace_member(quote.workspace_id)`; targets `workspaces.parent_workspace_id` (falls back to the root workspace); idempotent for `new`/`in_review`; inserts `master_requests`.
- **`return_priced_request(p_request_id, p_note?)`** — only the receiving parent (`is_workspace_member(parent_workspace_id)`) sets `status='priced'`.
- **`escalate_request(p_request_id)`** — the current parent escalates to its own parent (or root); marks the original `escalated`, inserts a new row with `escalated_from` (audit chain).

Status: `new → in_review → priced | escalated`.

`master_requests`: `quote_id`, `requester_workspace_id`, `parent_workspace_id`, `status`, `note`, `amount`, `currency`, `priced_by/at`, `escalated_from`. RLS SELECT: member of requester OR parent.

**Frontend**: `RequestsInboxPanel` (`src/modules/quotes/components/RequestsInboxPanel.tsx`) mounts as `/quotes?tab=requests` when `can('network.manage')` — incoming (with Return-priced / Escalate buttons) + sent-upward sections. Child side: "Submit to parent" button on `QuoteDetailAdminPage`. `/requests` redirects to `/quotes?tab=requests`.

> Gaps: `in_review`/`cancelled` statuses have no write path; escalation copies a possibly-stale `amount` from the original request; the inbox "open quote" link targets the admin route `/admin/quotes/:id`.

---

**Last updated**: 2026-06-09 · Covers #201, #196, #177.
