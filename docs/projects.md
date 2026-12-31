# Project Workspace

Container above moodboards, quotes, and tasks — one row per engagement. Tracks rooms, deadlines, budget vs. actual, presentation sheets, and **passwordless email invitations** so clients can view a curated read-only slice without creating an account.

---

## Overview

Before Projects, moodboards and quotes were standalone objects scoped to one user. There was no place to say *"these three moodboards + this quote + that pinboard + the tile-selection task all belong to the same client engagement."* Projects fixes that — it's an opt-in container that gathers all the related artifacts under one roof and adds the missing primitives: **rooms**, **budget vs actual**, **tasks** (with one-level GitHub-style subtasks), an **append-only timeline**, and **read-only collaborator invites** that work over plain email.

**Routes:**
- `/projects` — list of the user's active projects (card grid)
- `/projects/:id` — project detail. For the TEAM: one line of STAGES (Overview / Design / Specification / Commercial / Delivery / Client); the selected stage opens its sections in a rail. A stage with one visible section renders as that section. For a COLLABORATOR (client, architect, subcontractor): `ClientProjectHome`, one page with Updates / Requests / Design / Quotes (client role) / Documents / Progress — never the team's strip.
- `/projects/:id?tab=<section>` — every SECTION is deep-linkable. Retired ids still resolve through `PROJECT_TAB_ALIASES`: `takeoff` → Estimate on drawings, `client-view` → Presentations on client views (the stage is derived from it, never in the URL), and `?tab=requests&request=<id>` opens
  that thread (un-hiding it if it has been closed). The page validates the tab against what it
  renders **for this viewer**, so a link to an owner-only tab falls back to Overview instead of a
  blank panel. Guarded by [tests/unit/projectTabLinks.test.ts](../tests/unit/projectTabLinks.test.ts) —
  a link naming a tab that does not exist fails the build.
- `/projects/invite/:token` — public landing for invitees (no auth)
- `/projects/accept-invite?token=…` — post-OTP redirect target

**Categories:** the *Categories* button in the `/projects` header opens the category manager
(also reachable from the New Project modal, where you are most likely to notice a kind is
missing). It is a dialog, not a route.

**Top-level nav:** between Agent Hub and MoodBoards. Module-gated on `projects` (default-enabled).

**Module folder:** [`src/modules/projects/`](../src/modules/projects/) — manifest, ModuleDefinition, service, pages, components.

**External API:** [docs/projects-api.md](projects-api.md) (`/api/v1/projects/*` — Bearer `kai_*` partner integrations).

**Billing a quote by stage:** `public.get_quote_billing_progress(uuid[])` is the single source for
how much of a quote is already invoiced. Both `create_project_progress_invoice` and
`issue_invoice_from_quote` refuse a write that would take the total past 100%, and the Billing
dialog reads the same function to show the remainder and bound the input — so the two cannot
disagree. Void an invoice to release its share; a credit note does not release it.

**JARVIS agent surface:** four tools on the `kai` + `interior-designer` agents — `create_project`
(takes `kind` as an enum — the *New project* quick-start offers it via `autoFields` — and `category` by NAME, since the vocabulary is per workspace and cannot be a `z.enum`; an
unknown name is refused with the real options rather than dropped), `list_my_projects` (reports
each project's category), `find_project`, `add_task`, `update_task`. See [supabase/functions/_shared/tools/project-tools.ts](../supabase/functions/_shared/tools/project-tools.ts).

**Kind and sections (#549).** `projects.kind` — `general` / `design_supply` / `fit_out` / `construction` ([projectKindVocabulary.ts](../src/modules/projects/projectKindVocabulary.ts), mirrored to Deno, `projects_kind_check`) — decides which sections the page offers and which construction-only features show inside them: drawing takeoff (Estimate), tender packages (Purchases), valuations & retention (Invoicing), CVR columns (Costs). `projects.sections` is an explicit per-project list chosen under *… → Sections*; NULL means the kind's defaults ([projectKinds.ts](../src/modules/projects/projectKinds.ts)). **A section that holds records is always shown**, whatever the kind says: `get_project_setup(project)` (INVOKER) returns `sections_with_data`, so hiding a section can never hide data. The same RPC drives Overview's *Get Started* checklist (client, rooms, design/estimate, quote, tasks, invite), each step ticked by the data itself.

**One section per question.** Selections (`project_selections` — the old Products tab and Selections panel merged; order progress DERIVED by `project_selection_fulfilment` from the linked order line, never typed), Estimate (Plan + Takeoff as two inputs), Changes (the one variations register — a plan change order records its variation through `record_plan_change_order_variation`), Costs (`JobCostCard` + one `CostCodesCard` + stock), Presentations (sheets + client views; client-view feedback opens or appends to a client-visible request via `record_client_view_feedback`), Timeline (`get_project_activity`: project events + requests + site), Equipment & Warranties. Overview carries one money card (`ProjectMoneyCard`, from `get_project_command_centre`).

---

## Mental model

A project is the **engagement** — one client, one timeline, one budget. Everything else hangs off it:

```
workspace (tenant)
  └─ project ("Kavouri Villa Renovation")
       ├─ client (crm_company XOR crm_contact)
       ├─ rooms (optional — bedroom / bathroom / kitchen / …)
       ├─ moodboards (existing table, gains project_id + room_id)
       │    └─ presentation sheets (existing — roll up at project level)
       ├─ quotes (existing table, gains project_id + parent_quote_id + revision_number)
       ├─ tasks (with subtasks, max 1 level of nesting)
       ├─ events (append-only audit log — capped at 500 per project)
       └─ collaborators (passwordless email invites — read-only)
```

**Critical design call:** projects are an **opt-in overlay**. Existing moodboards and quotes keep working untouched; they just have no `project_id`. We do not backfill or force migration. (Per the [no dual-read transitions](../CLAUDE.md) rule, we add one new path — we don't try to maintain two semantics on the existing tables.)

---

## Tables

All four tables landed across migrations `projects_module_phase_1` → `projects_module_phase_4_collaborators` (applied via `mcp__supabase__apply_migration`). RLS is owner-only by default; Phase 4 adds permissive collaborator-read overlays.

### `projects`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid FK auth.users | Required. CASCADE on user delete. |
| `workspace_id` | uuid FK workspaces | Optional (nullable). |
| `name`, `description` | text | |
| `status` | text | `planning` / `in_progress` / `on_hold` / `completed` / `archived`. |
| `client_company_id` | uuid FK crm_companies | XOR with `client_contact_id`. Both nullable (no client yet). |
| `client_contact_id` | uuid FK crm_contacts | XOR with `client_company_id`. |
| `category_id` | uuid FK project_categories | Optional — the KIND of work. `ON DELETE RESTRICT`. |
| `deadline` | date | Optional. |
| `budget_amount` | numeric(12,2) | Optional. |
| `budget_currency` | text | Default `EUR`. |
| `cover_image_url` | text | Optional. |
| **Denormalised cache** | | Maintained by triggers — read directly, do not write. |
| `actual_amount` | numeric(12,2) | `SUM(grand_total)` of `accepted` quotes attached to the project. |
| `accepted_quote_count` | int | |
| `moodboard_count` | int | |
| `last_activity_at` | timestamptz | Bumped on every trigger fire. |

### `project_rooms`

`(id, project_id, name, room_type, sort_order, budget_amount, deadline, notes, created_at, updated_at)` — `room_type` is constrained to the enum `bedroom / bathroom / kitchen / living / dining / office / outdoor / hallway / other`.

Optional — single-space projects skip this table. The UI hides the room column when count = 0.

### `project_categories`

`(id, workspace_id, key, label, sort, is_active, created_by, created_at, updated_at)` — the answer
to "what KIND of job is this", which `projects` had no way to express: `status` is a lifecycle, and
the list could be narrowed by client, budget and deadline but never by the dimension an operator
actually thinks in.

**Two tiers, and the distinction is the whole point** — the shape is copied from `crm_deal_types`
because it is the same problem:

| `workspace_id` | Meaning |
|---|---|
| `NULL` | A **platform default**, shared by every tenant and read-only to them. Seeded: **Renovation, Trip, Warehouse, Real Estate**. |
| a workspace | That tenant's own, added from the category manager. |

There is **no per-workspace copy of the defaults**. That is deliberate: a copy means a fix to a
default stops reaching the workspaces that already forked it, and one workspace renaming "Trip"
would rename it for everyone. A tenant that wants different wording adds its own.

- **`key` is derived by a DB trigger, never sent by the client** (`_project_categories_derive_key`). A Greek or emoji label slugifies to the empty string, so the fallback is a hash, and a collision appends a counter — a client-side slugifier reintroduces both cases. `label` is what humans pick from; `key` is for code.
- **`ON DELETE RESTRICT` from `projects.category_id`**, so deleting a category still in use is refused with a sentence the admin can act on rather than silently blanking the kind on every project that had it. Surfaced by `projectCategoriesService` as "That category is still used by projects."
- **Cross-tenant binding is enforced in `_assert_project_client_same_workspace`**, alongside the client company/contact checks: a project may reference a platform default or its own workspace's category and nothing else. Without it, "two ids each individually valid, never checked against each other" (#358 PQ-4) leaks another tenant's label into this one's UI.
- Uniqueness: `(workspace_id, key)` and `(workspace_id, lower(label))` for a tenant's own; `(key)` alone for the defaults — NULLs are distinct in a plain UNIQUE, so the global tier needs its own partial index or a default could be seeded twice.

Guarded by [tests/unit/projectCategories.test.ts](../tests/unit/projectCategories.test.ts).

### `project_tasks`

`(id, project_id, parent_task_id, room_id, title, description, status, priority, assignee_id, assignee_employee_id, due_date, start_date, end_date, progress_pct, is_milestone, baseline_start_date, baseline_end_date, visibility, sort_order, cost_code_id, is_mandatory, skip_reason, created_by, created_at, updated_at, completed_at)`

**`priority`**: NULL (not set) or `low` / `medium` / `high` / `urgent` — `project_tasks_priority_check`, mirrored in `src/modules/projects/taskVocabulary.ts`.

**Subtask rule (enforced by `_project_tasks_enforce_depth_cap` trigger):** a task with `parent_task_id IS NOT NULL` cannot itself become a parent, and a task with children cannot become a subtask. Max nesting depth = 1 — same as GitHub sub-issues. Cross-project links are also rejected by the trigger.

**`status`**: `todo` / `in_progress` / `done` / `blocked`. Flipping to/from `done` auto-stamps `completed_at` via the `_project_tasks_sync_completed_at` trigger.

**`visibility`**: `internal` (default) or `client_visible`. The collaborator read policy (Phase 4) filters tasks down to `client_visible`-only.

### `project_task_comments`

`(id, task_id, project_id, author_id, body, created_at, edited_at)` — the internal discussion on a task. `project_id` is stamped from the task by a trigger, never taken from the client. Readable/writable by the project owner and by the task's assignee while they are an **active** member of the project's workspace (`_user_can_discuss_task`); a collaborator never sees it.

### Overview: Get Started, money, visits

**Money** (owner + `finance.manage`) is `ProjectMoneyCard`, reading `get_project_command_centre` and `get_project_finance_summary`. `get_project_dashboard(project, today)` remains for the agent's platform API. `materials_by_category` splits materials (supplier bills + uninvoiced order cogs) by product material category: a bill is spread over its purchase order's lines by net share, and whatever no product line explains is the `not_linked` row, so the rows always sum to the materials figure. It wraps `get_project_pnl` (the only cost derivation), adds open purchase orders by `supplier_eta` (late = ETA before the operator's today), crew per day from `time_entries` (people and minutes, never cost), and `budget_headroom`. Headroom is null when the budget and the costs are in different currencies. Against a contract, headroom IS `forecast_margin_amount`.

**Visits & meetings** reads `list_project_visits`, the union of `crm_meetings.project_id` (booked by the team) and `appointments.project_id` (requested by the client). The owner books through `crmMeetingsService.create({ projectId })` in one insert; `crm_meetings_project_guard` holds it to the meeting's workspace. A collaborator requests through `request_project_visit`, which takes an advisory lock and re-checks `get_project_visit_slots`: the owner's published hours minus pending/confirmed bookings and scheduled meetings, computed in the **owner's** zone (`appointment_availability.time_zone`, stamped by Availability settings). `appointments_project_guard` refuses a booking on a project unless it is with the project owner and made by the owner or an active collaborator. A booking stores the owner's wall-clock date + time AND the zone it was made in (`appointments.time_zone`); `get_project_visit_slots` and `list_project_visits` return `starts_at` (the instant), so a client in another zone sees slots in their own time with the team's time beneath. `appointment_availability.time_zone` is NOT NULL — Availability settings refuses to save hours without one.

### Commercial stage (#523)

One question per section; the priced schedule ("Bill") is gone — a takeoff feeds a draft quote line instead, so a job has one commercial document.

| Section (`?tab=`) | Component | Holds |
|---|---|---|
| Quotes (`quotes`) | `QuotesTab` + `TakeoffQuoteWarnings` | Quotes by revision chain; `get_project_takeoff_summary` warns when a newer drawing revision changed a quoted area. Updating a quantity is a person's choice, drafts only. |
| Changes (`changes`) | `ChangesTab` → `VariationsCard` | The one variations register (client in / subcontractor out, signed, never netted). |
| Invoicing (`billing`) | `InvoicingTab` | Invoices, `ApplicationsCard` (valuations + retention, when `applications` is offered), sales orders. |
| Purchases (`purchases`) | `PurchasesTab` | Made-to-order items, purchase orders (separate delivered / billed columns), `TenderPackagesCard` (when `tenders` is offered), supplier bills, expenses. Amounts only for a finance viewer. |
| Costs (`finance`) | `CostReportTab` | `JobCostCard` (job cost + labour), `CostCodesCard` (budget / spent / on order / draft orders / to complete / forecast / variance, plus Value + Margin when `cvr` is offered, from `get_project_cost_control`; budgets via `set_project_cost_budget`), `ProjectStockCard`. Read-only. |

Invoicing and Costs render only for `isManager && can('finance.manage')`, behind `ModuleTabGate('sales-finance')`.

**Signed approvals.** Approving a variation, certifying an application and confirming a project purchase order are refused server-side ("needs a signed approval") when an `approval_rules` row for `project_variation` / `project_application` / `project_purchase_order` applies. The UI catches that refusal and calls `raiseProjectApproval` ([services/projectApprovals.ts](../src/modules/projects/services/projectApprovals.ts)), which raises one pending `approval_requests` row unless one is already pending.

**Command centre.** `get_project_command_centre(project)` returns the contract, retention and the SQL-derived health `flags` the Overview's `ProjectMoneyCard` renders (`negative_forecast_margin`, `over_budget`, `billed_exceeds_contract`, `pending_variations_exposure` > 10% of contract, `certified_unpaid_overdue`, `late_deliveries`, `critical_snags_open`, `overdue_requests`, `mixed_currencies`, `revision_order_short`); each flag links to its section (`FLAG_SECTION`). The cost curve reads `project_cost_snapshots` (snapshot_date, actual_cost, committed_cost, billed_revenue, budget_cost; newest 365). `project_cvr` exposes an `early_warning` view reading the same function.

### Task views

List, Board (drag between status columns), Calendar (by due date, else end date) and Schedule (Gantt) are four views of one set of rows. List/Board/Calendar and the task drawer share `useProjectTasks`, which is the only place a status change passes the #437 mandatory-steps gate. `?tab=tasks&task=<id>` opens the drawer. `/projects/my-tasks` is `list_my_tasks(workspace)`: tasks assigned to the caller, plus unassigned tasks in projects the caller owns; an assignee moves status with `set_my_task_status`.

### `project_events`

Append-only audit log: `(id, project_id, event_type, actor_id, payload jsonb, occurred_at)`. Capped at **500 entries per project** by the `append_project_event` SECURITY DEFINER RPC (oldest pruned when overflowing).

**Emitted event types** (by triggers on the source tables):

| Source | Events |
|---|---|
| `projects` | `project.created`, `project.status_changed`, `project.budget_changed`, `project.deadline_changed` |
| `project_rooms` | `room.added`, `room.removed` |
| `moodboards` | `moodboard.attached`, `moodboard.detached` |
| `quotes` | `quote.attached`, `quote.detached`, `quote.status_changed`, `quote.revised` |
| `project_tasks` | `task.created`, `task.completed`, `task.deleted`, `subtask.created`, `subtask.completed`, `subtask.deleted` |

Each row carries a `payload jsonb` with the fields relevant to that event (e.g. `quote.status_changed` carries `quote_id, name, from, to, grand_total, currency`).

### `project_collaborators` (Phase 4 — passwordless invites)

`(id, project_id, email, user_id, share_token, role, invited_by, invited_at, accepted_at, revoked_at, expires_at, message, created_at)`

- `email` is the load-bearing identity (immutable from the moment of invite).
- `user_id` stays NULL until the invitee signs in via OTP and accepts.
- `share_token` is a UUID embedded in the public invite URL.
- `expires_at` defaults to `invited_at + 90 days`.
- `role` (`CollaboratorRole`): `client` sees quotes (customer view), moodboards, documents and progress, can raise requests and sign approvals; `architect` / `subcontractor` see no prices and only the requests they raise or are assigned (RFIs, submittals). All three land on `ClientProjectHome`. `editor` exists in the type but is not offered by `InviteCollaboratorsModal`.

---

## RLS model

**Owner-all** (Phase 1): `user_id = auth.uid()` gets full ALL on `projects` / `project_rooms` / `project_tasks` / (via parent project lookup) `project_events`.

**Team** (`project_members`): the owner puts chosen workspace teammates on a project, as `manager` or `member`. Not the whole workspace; clients stay in `project_collaborators`.
- `_user_is_project_team(project)` = owner, or a member who is still **active** in the project's workspace (suspend them and access ends). `_user_manages_project` = owner or manager.
- Every owner-only project table has four team policies (one per command), including children reached through a parent (revisions, markups, inspection items, request messages). The team reads moodboards, items and quotes filed on the project. Sheets, the event log and client invites follow the same rule.
- A member works on the content. A manager also sees Finance/Billing (with `finance.manage`), edits the project record, archives it, invites clients and manages the team. Only the owner transfers (`projects_owner_columns_guard`) or deletes it.
- DEFINER RPCs that checked `v_owner = auth.uid()` now check the team: inspections, RFIs, snags, baseline, assessment, dashboard, visits, My tasks.
- Adding someone emits `project_member_added` (`user_id` = the person added) from the AFTER INSERT trigger `_emit_project_member_added`, so every writer notifies, not only the UI. It is delivered by a seeded, locked, tenant-configurable default flow.
- A task comment emits `project_task_commented` once per recipient from the AFTER INSERT trigger `_emit_project_task_commented`: the assignee, the owner and earlier commenters, never the author, and only people still on the project team (a client or a removed teammate is never told). Delivered by a seeded, locked, tenant-configurable default flow.

**Assignee-read**: `project_tasks_assignee_read` still lets a workspace member who is NOT on the team read a task assigned to them (only that task).

**Storage**: `project-docs/<project>/…` and `project-site/{project-snags,project-site-logs}/<project>/<user>/…` in `pdf-documents` are readable, writable and deletable by the team, and readable by a client only when the document or snag is client-visible. Before 2026-09-30 no authenticated policy covered these paths, so no upload could land. `build_storage_reference_set()` now also keeps `project_snags.fix_photo_paths` and `project_inspection_items.photo_paths`.

**Collaborator-read** (Phase 4): five additional permissive SELECT policies on `projects` / `project_rooms` / `project_tasks` (filtered to `client_visible`) / `moodboards` / `moodboard_items` / `moodboard_presentation_sheets` / `quotes`, gated on the EXISTS predicate:

```sql
EXISTS (
  SELECT 1 FROM public.project_collaborators pc
  WHERE pc.project_id = <table>.project_id
    AND pc.user_id = auth.uid()
    AND pc.revoked_at IS NULL
    AND (pc.expires_at IS NULL OR pc.expires_at > now())
)
```

Tasks add the extra `visibility = 'client_visible'` filter so internal tasks stay hidden.

**`project_categories`** is scoped separately, one policy per command (a permissive `FOR ALL`
would also grant SELECT and OR away the read rule that deliberately exposes the defaults):

| Command | Predicate |
|---|---|
| SELECT | `workspace_id IS NULL OR is_workspace_member(workspace_id) OR is_platform_operator()` |
| INSERT / UPDATE / DELETE | `(workspace_id IS NOT NULL AND is_workspace_admin(workspace_id)) OR is_platform_operator()` |

So every member can *pick* a category, only an owner/admin can *change the list*, and nobody but a
platform operator can touch a default. The manager UI hides the write controls for non-admins, but
that is UX — the policies are the boundary.

**Note**: `quote_items` is intentionally **not** in the collaborator-read set. Collaborators can see that a quote exists (`name`, `status`, `grand_total`) but not its line items. That keeps the internal pricing surface hidden by default. Adjust deliberately if you need to expose it.

---

## RPCs

| Function | Returns | Notes |
|---|---|---|
| `append_project_event(project_id, event_type, actor_id, payload)` | uuid | SECURITY DEFINER. Caps the timeline at 500 events per project. |
| `accept_project_invitation(share_token)` | TABLE(project_id, project_name) | SECURITY DEFINER. Verifies the JWT `email` matches the invitation, stamps `user_id` + `accepted_at`. |
| `get_project_invitation_preview(share_token)` | TABLE(project_name, project_id, invited_email_masked, invited_by_name, expires_at, is_revoked, is_expired) | SECURITY DEFINER. Pre-auth lookup for the public landing page. Grant: `anon, authenticated`. |

---

## Triggers

| Trigger | When | Effect |
|---|---|---|
| `quotes_refresh_project_budget_iu` / `_d` | After INSERT/UPDATE OF (status, project_id, grand_total) / DELETE on `quotes` | Recomputes `projects.actual_amount` + `accepted_quote_count` + `last_activity_at`. Handles cross-project moves. |
| `moodboards_refresh_project_count_iu` / `_d` | Same for `moodboards` | Recomputes `projects.moodboard_count`. |
| `project_tasks_depth_cap` | Before INSERT/UPDATE OF parent_task_id | Enforces max 1 level of nesting + same-project constraint. |
| `project_tasks_completed_at` | Before INSERT/UPDATE OF status | Auto-stamps `completed_at` on flip to/from `done`. |
| `projects_log_events` | After INSERT/UPDATE on `projects` | Writes `project.created` / `status_changed` / `budget_changed` / `deadline_changed` to `project_events`. |
| `project_rooms_log_events` | After INSERT/DELETE on `project_rooms` | Writes `room.added` / `room.removed`. |
| `moodboards_log_project_events` | After INSERT/UPDATE OF project_id on `moodboards` | Writes `moodboard.attached` / `moodboard.detached`. |
| `quotes_log_project_events` | After INSERT/UPDATE OF (project_id, status) on `quotes` | Writes `quote.attached` / `detached` / `status_changed` / `revised` (the last when `parent_quote_id IS NOT NULL`). |
| `project_tasks_log_events` | After INSERT/UPDATE OF status / DELETE on `project_tasks` | Writes `task.created` / `completed` / `deleted` (or the `subtask.*` variants). |
| Trigger functions for `updated_at` | Before UPDATE on each of the new tables | Single shared `_projects_touch_updated_at()` function. |

---

## Service layer

[`src/modules/projects/services/projectsService.ts`](../src/modules/projects/services/projectsService.ts) — single class with three concerns:

1. **CRUD** for projects / rooms / tasks (`listProjects`, `getProject`, `createProject`, `updateProject`, `archiveProject`, `listRooms`, `createRoom`, …).
2. **Rollups**: `getRoomBudgetSummary(projectId)` aggregates `accepted` quote-item `line_total` per `room_id`.
3. **Collaborators**: `inviteCollaborator`, `listCollaborators`, `revokeCollaborator`, `resendCollaboratorInvite`, `getInvitationPreview`, `acceptInvitation`, `isCollaborator`.

It talks to Supabase directly (anon key for authenticated user reads/writes, RLS enforces ownership). The invite email is sent via the `email-api` edge function.

---

## Collaborator invitation flow (Phase 4 — passwordless)

1. **Owner** clicks **Invite client** on `/projects/:id`. Modal opens → owner types email + optional message → submit.
2. We `INSERT INTO project_collaborators (project_id, email, invited_by, message)`. The DB defaults `share_token` + `expires_at`.
3. We dispatch a branded HTML email via `email-api?action=send` with a link to `/projects/invite/{share_token}`.
4. **Invitee** opens the link → public [InviteLandingPage](../src/modules/projects/pages/InviteLandingPage.tsx). The page calls `get_project_invitation_preview` (no auth required) to render the project name + a masked email (`ba••••@gmail.com`) so the invitee can confirm they're at the right invite.
5. Invitee types their email → submit → we call `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: '/projects/accept-invite?token=…' } })`. Supabase sends a magic link.
6. Invitee clicks the magic link → Supabase auth exchanges the OTP for a session and redirects to [AcceptInvitePage](../src/modules/projects/pages/AcceptInvitePage.tsx).
7. AcceptInvitePage calls the `accept_project_invitation(share_token)` RPC. The RPC checks `auth.jwt() ->> 'email'` matches `project_collaborators.email`, then stamps `user_id = auth.uid()` + `accepted_at = now()`. RLS now grants read access.
8. Redirect to `/projects/:id`. The same `ProjectDetailPage` renders, but the `isOwner` check is false → collaborator-only UI (no Timeline tab, no budget, no internal tasks, no add/edit/delete controls).

**Security**: 2-factor — possession of the share-token link AND control of the matching email inbox. Either alone isn't enough. Revocation is immediate (RLS checks `revoked_at IS NULL` on every query).

---

## Quote revisions (Phase 2)

**Accepting a revision supersedes its parent (#549).** `tg_quote_accepted_create_order` calls `_supersede_parent_on_revision_accept` in the same transaction: the parent becomes `superseded` (the one exit `_freeze_decided_quote` allows from `accepted`, and only to an accepted revision of itself), its quote-backed variation is approved (the client's acceptance IS the approval), and — if the parent's sales order has not moved (no delivery, payment, or issued invoice) — that order is cancelled and its draft pre-invoice voided before the revision mints its own. If the parent order HAS moved it is kept as the vehicle, no second order is minted, and the money card raises `revision_order_short` (revision net minus the live order's net) until someone amends it. The contract is therefore the accepted, non-superseded quotes; only variations NOT backed by a quote add on top (`get_project_pnl` / `get_project_cvr` / `get_project_command_centre`).

`quotes.parent_quote_id` + `quotes.revision_number` form a per-quote revision chain. "Issue Revision" on `QuoteDetailAdminPage` clones the source quote + all items, links the new row to the chain root, bumps `revision_number`, status = `draft`. The project's `QuotesTab` groups quotes by chain root and renders them as `rev 1 → rev 2 → rev 3` so the audit trail of "what was sent, when, accepted by whom" stays intact.

---

## Structured rooms on quote items (Phase 2 — partially shipped)

`quote_items.room_id` (FK → `project_rooms`, ON DELETE SET NULL) co-exists with the legacy freeform `quote_items.room` text column. The `quote_items_with_room` view exposes `effective_room_name = COALESCE(joined room.name, freeform string)` so consumers can switch transparently.

**Status:** the column + view + service support are live. The structured-room-picker UI swap in `AddProductsSheet` is a deferred follow-up — the freeform text input still works.

---

## JARVIS agent integration

Four tools on the `kai` + `interior-designer` agents. Source: [supabase/functions/_shared/tools/project-tools.ts](../supabase/functions/_shared/tools/project-tools.ts). All are 0 credits (DB-only) and module-gated on `projects`.

| Tool | When the agent should call it | Notes |
|---|---|---|
| `create_project(name, description?, deadline?, budget_amount?, budget_currency?, rooms[]?)` | User says "start a project for X" | Rooms only when explicitly listed. |
| `list_my_projects(include_archived?)` | "what am I working on", "show my projects" | Returns budget + deadline + counts. |
| `find_project(query)` | Before any project-scoped action when project is referenced by name | Fuzzy name match, max 5 results. |
| `add_task(project_id ∣ project_name, title, parent_task_id?, room_name?, due_date?, visibility?)` | "remind me to X for [project]" | Resolves project + room by name internally. Pass `parent_task_id` for subtasks. |
| `update_task(task_id ∣ task + project, status?, due_date?, title?)` | "mark the plumber one as done", "move that task to Friday" | Finds the task by a few words of its title; several matches come back as candidates. |

A JARVIS toolkit guide (`prompts` row `tool / toolkit_guide / kai.projects`, sent only while the Projects toolkit is bound) teaches both agents the natural-language mappings to these tools.

---

## Frontend pages + components

| File | Purpose |
|---|---|
| [pages/ProjectsListPage.tsx](../src/modules/projects/pages/ProjectsListPage.tsx) | One panel: toolbar (search, filters, sort, grid/list toggle) → cover-card grid or `HubDataTable` → count footer. Moodboard covers come from ONE `project_cover_candidates` RPC for the page. |
| [components/ProjectCard.tsx](../src/modules/projects/components/ProjectCard.tsx) | The grid card: cover → category/name/client → budget → sunken footer (boards, quotes, deadline verdict). A real `<Link>`. |
| [components/ProjectCoverPanel.tsx](../src/modules/projects/components/ProjectCoverPanel.tsx) + [ProjectCoverDialog.tsx](../src/modules/projects/components/ProjectCoverDialog.tsx) | Top of Overview: the cover at full width, where it came from, and (owner) *Change cover* — from a moodboard, the library, an upload, or an AI render. See "Cover image" below. |
| [utils/projectCover.ts](../src/modules/projects/utils/projectCover.ts) + [utils/projectPresentation.ts](../src/modules/projects/utils/projectPresentation.ts) | The cover ladder and the library (import-free); the client/deadline/budget read-outs the card and the table share. `projectStatus.ts` is the one copy of the status vocabulary. |
| [pages/ProjectDetailPage.tsx](../src/modules/projects/pages/ProjectDetailPage.tsx) | 19 sections in 6 stages (`TAB_GROUPS`), filtered by kind/sections/data and permissions. A non-team viewer gets [ClientProjectHome](../src/modules/projects/components/ClientProjectHome.tsx). |
| [pages/InviteLandingPage.tsx](../src/modules/projects/pages/InviteLandingPage.tsx) | Public, no auth. Pre-auth invitation preview + email entry. |
| [pages/AcceptInvitePage.tsx](../src/modules/projects/pages/AcceptInvitePage.tsx) | Magic-link redirect target. Calls `accept_project_invitation`. |
| [components/CreateProjectModal.tsx](../src/modules/projects/components/CreateProjectModal.tsx) | Kind first, then name + client; description, category, rooms, deadline and budget under *More details*. A chosen template is applied WITH the form's fields (client, kind, rooms…), never instead of them. |
| [components/ClientPicker.tsx](../src/modules/projects/components/ClientPicker.tsx) | Admin mode: B2B/B2C tabs over full CRM. Simple mode: contact-only, scoped to user's own contacts, with inline "+ Add new client" form. |
| [components/ProjectPickerInline.tsx](../src/modules/projects/components/ProjectPickerInline.tsx) | Reusable picker embedded in `CreateQuoteModal` + `AddToMoodboardModal` so existing flows can attach to a project. |
| [components/InviteCollaboratorsModal.tsx](../src/modules/projects/components/InviteCollaboratorsModal.tsx) | Owner-only invite/list/revoke/resend/copy-link. |
| [components/tabs/](../src/modules/projects/components/tabs/) | One component per section. Each accepts `isOwner` for collaborator-aware rendering. |

---

## Cover image

Every project wears a picture — on its grid card and at the top of its Overview — and it is
resolved by ONE ladder in [utils/projectCover.ts](../src/modules/projects/utils/projectCover.ts),
guarded by [tests/unit/projectCover.test.ts](../tests/unit/projectCover.test.ts):

1. **`projects.cover_image_url`** — set by the owner in *Change cover*: an image from one of the
   project's moodboards, a library scene, an upload (`generation-images/u/{uid}/project-covers/…`,
   10 MB cap), or a render from a prompt through `generate-interior-gemini` (text-to-image, 16:9,
   fast tier — credits debited in the function, before the model runs). Persisted only on
   confirm; *Use automatic* clears it.
2. **A moodboard image** — `project_cover_candidates(p_project_ids, p_limit)`, SECURITY INVOKER
   so it is RLS-bound: newest board first (direct `project_id` or via a room), then item position;
   `media_url` images and catalogue products' primary photos alike. The list page calls it once
   for every project on the page; the detail page once per project, and passes the result down so
   the header thumbnail and the Overview panel cannot disagree.
3. **A library scene** — 17 static 16:9 WebPs under `public/covers/projects/`, picked from what
   the project is ABOUT: the name first (EN + Greek stems, accents folded), then the description,
   the category (`renovation`, `trip`, `warehouse`, `real_estate`), the most common room type,
   else the materials flat-lay. A room word beats a venue beats a dwelling beats the kind of work,
   so "Villa Kavouri — kitchen" is a kitchen. `/covers` is excluded from the Worker routes via
   `run_worker_first` in `cloudflare/app-worker/wrangler.jsonc`; without that every asset would 200 as `index.html`.

The storage half is registered in `build_storage_reference_set()` (absolute URLs only — a library
path is not a storage claim), see [storage-buckets.md](storage-buckets.md).

---

## Integration points with other modules

| Module | Integration |
|---|---|
| **Moodboards** | `moodboards.project_id` + `room_id` columns. `AddToMoodboardModal` shows the project picker on the new-moodboard branch. `MoodboardsTab` in the project lists every linked moodboard. |
| **Quotes** | `quotes.project_id` column. `CreateQuoteModal` shows the project picker. `QuotesTab` groups quotes by revision chain. Quote acceptance feeds `projects.actual_amount` via trigger. |
| **CRM** | `projects.client_company_id` XOR `client_contact_id` (mirrors `quotes` pattern). Owner picker hits the full CRM; non-admin picker is scoped to the user's own contacts with inline add-new. |
| **Presentation sheets** | `SheetsTab` rolls up `moodboard_presentation_sheets` across every moodboard attached to the project. |
| **JARVIS agent** | Four tools listed above + system-prompt addendum on `kai` + `interior-designer`. |
| **email-api** | Used by both the frontend service AND the MIVAA wrapper to send branded HTML invite emails. No template needed (HTML is rendered inline). |

---

## Drawing takeoff (#532) — Estimate → From Drawings

Uploads are **PDF only** (never DXF/DWG/IFC). A project can start from its drawings: drop the plan PDFs
and the engineer's study, confirm what they say, and add it to a quote.

| Step | Where | What runs |
|---|---|---|
| Read | `takeoff-from-drawing` `analyze` (1 credit, debited first, runs in the background; `project_document_revisions.takeoff_status`) | MIVAA `/api/internal/drawings/analyze` classifies each page **vector** (CAD-exported) or **scan**, reads the printed scale, room area labels, door swings and wall pairs on vector pages, and a 16×16 fingerprint per page. The model (`output_config.format`, prompt `extraction/drawing_takeoff`) only TRANSCRIBES printed tables — προμέτρηση, door/window/radiator schedules — and counts symbols on scanned pages. It has no field to put a length in. |
| Review | `TakeoffReviewer` | Every row is a `project_drawing_measurements` proposal with `source` (printed / detected / counted / vision / manual) and `confidence` (NULL = not AI). *Find all like this* = MIVAA `find-similar` count-by-example. A person confirms or rejects; re-analysis replaces only untouched AI proposals. |
| Scale | revision calibration (`scale_units_per_unit`) else a plausible printed scale (`project_drawing_pages.text_units_per_width`) | Detected and hand-measured lengths/areas are stored in **page-width units** (`value_norm`) and derived by `drawing_measurement_value()`. Recalibrating re-derives them. No scale = NULL, never 0, and confirming one is refused. |
| Quote | `takeoff_add_to_quote()` → a `quote_items` line with `added_from = 'takeoff'` and `pricing_status = 'call_for_price'` | The quantity is COPIED from `takeoff_quote_line_quantity()`, the sum of its confirmed rows. The rate is set on the quote, which cannot be accepted until it is. The link stays (`project_drawing_measurements.quote_item_id`), so `get_project_takeoff_summary` warns on the Quotes tab when the drawings disagree; nothing changes a quantity by itself, and `takeoff_refresh_quote_line()` is a person's choice on a draft. |
| Revise | `analyze` on a new revision | Fingerprints are diffed against the previous revision; confirmed measurements in changed cells get `needs_remeasure`, and the Quotes tab shows the lines they feed. |

The agent tool is `drawing_takeoff` (Construction toolkit): `status`, `analyze`, and `confirm_printed`
behind Approve/Decline. Counted and measured figures are confirmed only by a person on the sheet.
Not built yet: the item library and resource rates, so a confirmed takeoff does not yet derive a purchase
list, labour hours or a programme.

---

## What we deliberately don't do

- **No forced backfill.** Existing moodboards and quotes created before Projects shipped stay project-less.
- **Projects ≠ workspaces.** Workspace = tenant/org boundary. Project = one engagement inside the workspace.
- **No hard delete via API.** Archive only — the financial / audit history is load-bearing.
- **Quote line items are not exposed to collaborators.** They see quote name + status + total only.
- **No collaborator write access to the project record.** Collaborators raise and answer requests (RFIs, submittals, approval requests) and send client-view feedback; everything else is read-only. Task comments stay internal (owner + assignee).
- **No realtime collaboration.** Standard cache-invalidate-on-action; no presence channels.

---

## Operational notes

- The MIVAA wrapper at `/api/v1/projects/*` requires `PUBLIC_APP_URL` env var on the MIVAA host so the invite emails point at production (falls back to `https://app.materialshub.gr`).
- Frontend invite emails read `VITE_PUBLIC_APP_URL` (build-time env var, falls back to `window.location.origin`).
- After applying any migration touching projects, regenerate `src/integrations/supabase/types.ts` to drop the `as any` casts in `projectsService.ts` — non-blocking, runtime works without it.
- Edge functions touched: `agent-chat` (added 4 JARVIS tools) + `email-api` (used for invites, no changes). Deploy `agent-chat` to bring the agent tools live.

---

## Pending follow-ups (not shipped)

- **Structured room picker on `AddProductsSheet`** — DB column ready, UI swap not done. Freeform `quote_items.room` text still works.
- **AgentHub rich-card chunk renderer for `project_created`** — agent's text reply works fine, cards are polish.
- **External-API collaborator acceptance via partner credentials** — today the invitee MUST go through Supabase OTP. A future API could let a partner accept on the invitee's behalf via the share_token + a verified-email assertion.

---

## See also

- [docs/projects-api.md](projects-api.md) — full external API reference (Bearer `kai_*` partner endpoints).
- [docs/blueprint-estimating.md](blueprint-estimating.md) — Estimate → From Dimensions, kitchen zones, pricing from boards and ready-made cabinet lines.
- [docs/surface-visualizer.md](surface-visualizer.md) — room views (moodboard sheets started from a project room).
- [docs/installation-guides.md](installation-guides.md) — assembly guides from supplier PDFs, tile setting-out.
- [src/modules/projects/](../src/modules/projects/) — frontend source.
- [supabase/functions/_shared/tools/project-tools.ts](../supabase/functions/_shared/tools/project-tools.ts) — JARVIS agent tools.
- [mivaa-pdf-extractor/app/api/project_tracking_routes.py](../mivaa-pdf-extractor/app/api/project_tracking_routes.py) — Python MIVAA wrapper.
- Phase 1 → 4 migrations (apply order):
  - `projects_module_phase_1` — tables, columns, triggers, RLS.
  - `projects_module_phase_2` — quote revisions + `quote_items.room_id`.
  - `projects_module_phase_3` — `project_events` + timeline triggers.
  - `projects_module_phase_4_collaborators` — invitations + accept/preview RPCs + collaborator-read RLS.
