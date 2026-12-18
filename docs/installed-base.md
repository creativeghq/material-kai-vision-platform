# Installed base — customer equipment, warranties and recurring service

_Added 2026-08-11 · issue #343_

The platform used to forget a product the moment its order was delivered. For tiles that is
correct. For an HVAC unit, a boiler, a water heater or a TV it is not: the customer still owns it,
it is still under warranty, and it still needs its filters cleaned every three months.

This is the subsystem that remembers.

---

## What it is not

Two things already in the schema look adjacent and are not this:

- **`company_assets` + `asset_assignments`** — *our own* fixed-asset register. Acquisition cost,
  `useful_life_months`, depreciation method, assignment to an employee. That is accounting.
- **`property_maintenance`** — reactive ticketing against a real-estate listing. Someone reports a
  leak, a contractor fixes it. No recurrence, no warranty, no product.

The installed base is the **customer's** equipment, and its defining feature is that it is
*scheduled* rather than reported.

---

## The model

```
customer_assets                    one physical unit at one customer
├── customer_asset_warranties      0..n cover periods (manufacturer / extended / installer / insurance)
└── customer_asset_service_plans   0..n recurring plans ("Clean the filters, every 3 months")
    └── customer_asset_service_events    the occurrences — exactly ONE open per plan

product_service_defaults           per-product / per-category defaults, copied in at registration
products.is_serviceable            the switch that turns on auto-registration
products.default_warranty_months   copied onto the unit's manufacturer warranty
```

A unit belongs to a `crm_companies` **or** a `crm_contacts` row (at least one), and optionally to a
`projects` row and a `project_rooms` row inside it — which is how "the AC in the second-floor
bedroom of the Kolonaki renovation" is addressable.

### There is no `next_due_on`. Anywhere.

This is the single most important thing to know before changing anything here.

"When is this next due" is **the `due_on` of the plan's one open service event**. A partial unique
index makes that single-valued:

```sql
create unique index uq_case_one_open_per_plan
  on customer_asset_service_events (plan_id) where status = 'due';
```

No column caches it, no view recomputes it, and the client formats the server's answer rather than
deriving its own. This is the money-derivation rule (`CLAUDE.md`) applied to a date, and for the
same reason: **a wrong date is a valid date.** Typecheck cannot see it, an integrity probe cannot
see it, and the only thing that would ever notice is a customer whose AC was serviced on the wrong
month. "How much is settled on an order" was implemented five times before that lesson landed.

The one place the arithmetic lives is `next_service_due(from, interval_months, interval_days)`, and
the only thing that calls it is `open_next_service_event(plan_id, from)`.

Guarded by [tests/unit/installedBaseDerivation.test.ts](../tests/unit/installedBaseDerivation.test.ts),
which fails on any `next_due*` / `nextDue*` identifier in the feature's sources and on any
client-side date arithmetic. It has been watched to fire.

### Completing an occurrence is the only thing that advances a plan

`complete_asset_service(event_id, …)` closes the occurrence and opens the next one in the same
transaction. It anchors the next date on **when the work actually happened**, not on when it was
nominally due — a service done three weeks late moves the whole cycle, which is what maintenance
physically means. `p_skip => true` records a skip and still advances, one interval on from the due
date, or from today when the visit was already late. A completion date in the future and a negative
cost are refused. Changing a plan's interval re-dates its open occurrence.

There is deliberately no client path that writes `customer_asset_service_events` directly; doing so
would close an occurrence without opening its successor and the schedule would silently end.

### History outlives the schedule that produced it

`plan_id` on an occurrence is `ON DELETE SET NULL`, **not** cascade, and the event carries its own
`plan_title`. It shipped as cascade for a few hours, which meant the bin icon next to a schedule in
the Equipment UI deleted every service ever performed under it — who came, when, what it cost —
and the only visible symptom was a row count getting smaller.

Deleting a plan now runs `tg_close_open_event_before_plan_delete`, which removes **only** the open
occurrence (work nobody will now do) and leaves the completed and skipped ones orphaned but
readable. A `case_open_needs_plan` CHECK stops the inverse mistake: an occurrence can only be
`due` while its plan exists, so a detached row can never sit on the worklist with nothing able to
complete it. Renaming a plan updates its open occurrence and leaves history under the title the
work was actually done as.

`customer_asset_service_history` is the customer-level ledger — every completed or skipped service
across their whole installed base, with `plan_removed` flagging entries whose schedule is gone. The
per-unit view of the same data is in the asset dialog.

---

## How a unit gets registered

**Automatically.** An `AFTER UPDATE OF quantity_delivered` trigger on `order_items`
(`tg_register_asset_on_delivery`) fires on the 0 → delivered transition when the order is a
`sales` order and the product is `is_serviceable`. Customer, project, purchase date and supplier
are inherited from the order. A partial unique index on `source_order_item_id` makes it idempotent,
so a later quantity correction does not register a second unit.

**Manually.** "Add equipment" on the CRM contact/company or project, via
`register_customer_asset(...)`, for units we did not sell or that predate the register.

Both paths call `apply_asset_service_defaults(asset_id)`, so "an AC always gets its cleaning
schedule" has exactly one implementation. Product-specific defaults win; category defaults fill in
whatever title the product-specific ones did not claim.

`product_service_defaults` is deliberately **not** an `entity_templates` type. That system is for a
reusable starting point a user *picks* from the Templates hub; these are product master data
applied automatically and never chosen.

---

## Warranty programs and certificates

A **warranty program** (`warranty_programs`, Finance → Settings → Warranties) is what we promise for one brand: the knowledge base
text it uses, who guarantees it, the months of cover, the logos, the product details and the recurring check. One text serves many
brands. It is an ordinary knowledge base document in the "Warranties" category, written with placeholders:

| In the text | Meaning |
|---|---|
| `{{product.model}}` | Required. A document is refused, naming the detail, while nobody has stated it |
| `{{limit.water?}}` | Optional. The whole line goes when it is empty, and numbered clauses renumber |
| `{{limit.water ?? as the maker states}}` | Prints the words after `??` when nobody stated a figure, so a new brand needs only its name, logo, guarantor and years |
| `{{#certificate}}…{{/certificate}}`, `{{#terms}}…{{/terms}}` | Text for the sold unit only, or for the quote only |
| a table row with `{{year.number}}` / `{{year.due}}` | Repeats once per year of cover |

`seller.*` comes from Business Identity and `guarantor.*` from the CRM record; the program may print something else.
The product name and code come from the sold unit unless the program states them. `cover.*`,
`dates.*`, `customer.*`, `year.*` and `product.serial` belong to one sale, so a program can never state them. The document's
`metadata.field_labels` names the fields on the form and `metadata.open_value` is what the quote prints in their place.

- **Matching** is `match_warranty_program(workspace, text)`: the brand and one of the models must appear as whole words. The longest model wins.
- **Quotes**: `get_quote_documents` adds a `warranty` row for every active program a line matches, so the quote page, the email and the
  documents panel all carry the terms with no step for the operator.
- **Sales**: `apply_asset_service_defaults` gives a matching unit the program's years and guarantor, and `tg_register_asset_on_delivery`
  registers a matching line even with no catalog product.
- **Certificate**: `certificate.issue` in `customer-assets-api` renders the PDF and `record_warranty_certificate` writes the purchase date,
  the cover and the recurring check in one transaction. The stored PDF is frozen: editing the text later changes new documents only.
  A certificate we issued before is replaced; a document somebody uploaded is kept in its own row.
- **Years of cover** come from one function, `brand_cover_months`: the product, its program, the brand's company (`crm_companies.warranty_months`,
  CRM → company → Details → Warranty), then `finance_settings.warranty_default_months` (5 years, Finance → Settings → Warranties). A delivered
  unit gets the brand or standard years only when its product has a known brand.
- **Brand logo** is the program's own, else the logo of `brand_company_id`. A company's logo (`crm_companies.logo_path`, one trimmed transparent
  PNG in `generation-images/company-logos/`) is read from its website by `company-enrich` `logo-find`: by itself when a website is saved
  (trigger `trg_crm_company_find_logo`), or on request. A logo a person uploaded or removed is never changed by the automatic search.
- **Agent**: `manage_warranties`. Issuing waits for approval. Nothing is emailed.

Guarded by [tests/unit/warrantyCertificates.test.ts](../tests/unit/warrantyCertificates.test.ts).

## Reminders

`asset-service-reminders-cron` runs daily (`30 6 * * *`, `x-cron-secret`) and **emits flow events**.
It never writes a `user_notifications` row and never calls `email-api`.

| Event | Fires when |
|---|---|
| `asset.service_due` | `current_date >= due_on - lead_days` |
| `asset.service_overdue` | `due_on` has passed and the occurrence is still open |
| `asset.warranty_expiring` | each configured offset in `remind_days_before` before `ends_on` |
| `asset.problem_reported` | a customer reports a problem from their account (emitted by `finance-customer-documents`, not by the cron) |

Each has a seeded, locked `system-default` flow and a `flow_area_registry` row, so an admin can
pause, retarget or add a channel from the Flows admin without a deploy.

**Recipients** resolve in order: the plan's `assignee_user_id` → the customer's
`responsible_sales_user_ids` → the workspace owners/admins. The last step is unconditional, because
an empty recipient list is a reminder that fires into nothing.

**The customer** is a separate audience. Every event carries `customer_email` and the plan's
`notify_customer` flag; a flow that should also mail the customer adds a Filter node on
`notify_customer` and a Send Email to `{{trigger.data.customer_email}}`. Keeping that in the flow
rather than in the cron is what makes "who hears about this" an admin decision.

One event is emitted per internal recipient, and only **one** of them carries `notify_customer: true`.
The flow mails the customer on that flag, so setting it on every event would mail the customer once
per colleague.

**Each seeded flow has two gated branches**, because either recipient can legitimately be
absent:

```
trigger ─┬─ internal_gate (user_id is_not_empty)      ─→ create_notification
         └─ customer_gate (notify_customer == true
                           AND customer_email is_not_empty) ─→ send_email
```

Both gates are needed. A customer-only plan (`notify_internal = false`) emits `user_id: null`,
which `create_notification` rejected with `invalid input syntax for type uuid: "null"` — and
because a failed node **aborts the run**, opting out of the internal notification silently
disabled the customer email downstream of it. Every gate edge carries
`sourceHandle: 'output'`; without it the branch routes nowhere and the run still reports
`completed` (see §8a of the flows doc).

The warranty flow has the internal gate only — `asset.warranty_expiring` carries no
`customer_email`, since an expiring warranty is a prompt to call the customer about renewing,
not a notice to send them.

**De-duplication** is stamped on the row — `reminded_at` / `overdue_reminded_at` on the occurrence,
and a jsonb `offset -> timestamp` map on the warranty. A stamp is written **only after the emit
succeeded** for at least one recipient; a run where every emit failed leaves the row unstamped so
the next tick retries. Changing a warranty's `ends_on` clears its stamps, so a renewed cover is
reminded again. When several warranty windows have opened at once, all of them are
stamped but only the earliest applicable one is sent, so a late-entered warranty produces one
reminder rather than a burst.

### The silent-zero probe

Per `CLAUDE.md`, a new cron gets a probe on the mess it is supposed to clear.
`ops.asset_reminders_silent_zero` flags occurrences more than `lead_days + 2` past their reminder
window with `reminded_at` still null — the cron ran, exited 0, and told nobody. The two-day grace
absorbs one missed daily tick.

---

## Security

- Every RPC is `SECURITY DEFINER` with `SET search_path = ''`, `REVOKE EXECUTE FROM anon,
  authenticated, PUBLIC`, then a targeted grant. Only `register_customer_asset` and
  `complete_asset_service` are `authenticated`-executable, and both open with
  `assert_workspace_member`. The trigger-body function has no grant at all.
- `register_customer_asset` verifies that **every** id the caller supplied — company, contact,
  project, room, product, order, order line, supplier — lives in the asserted workspace. A
  mismatch raises `P0002`, which `customer-assets-api` maps to **404, never 403**, so the endpoint
  is not an id-enumeration oracle.
- All five tables have RLS with a `is_workspace_member(workspace_id)` policy;
  `customer_asset_service_due` is `security_invoker = on`.
- `customer-assets-api` runs reads and writes on the caller's RLS-bound client and builds
  allowlisted payloads (`ASSET_WRITABLE`, `WARRANTY_WRITABLE`, `PLAN_WRITABLE`,
  `DEFAULT_WRITABLE`) rather than spreading the request body.

---

## Surfaces

| Where | What |
|---|---|
| CRM contact → **Equipment** | units, warranty state, next service, mark done/skip, and the full service history across all their equipment |
| CRM company → **Equipment** | the same, for a company customer |
| Product → **Service** | `is_serviceable`, `default_warranty_months`, the default plans |

A notification deep-links to `/crm/companies/{id}?tab=equipment` (or `/crm/contacts/{id}?…`); both
detail pages read `?tab=` so the link lands on the right tab rather than on Activity.

### When cover starts

A warranty nobody typed runs from the delivery date of its order line. Until the line is delivered
it runs from the order date and `start_source = 'order_date'` marks it provisional; delivery
re-derives the start, the end and the first service date. A start a person typed
(`start_source = 'typed'`) is never moved. "Today" is the day in Athens, in SQL and in the cron.

### Warranty claims

Raised on a company or a contact, under **Callbacks**. Read by `crm.view`, `workspace.manage` and
`warehouse.manage`; written by the CRM side only. A product failure needs the order line, a batch
(a recorded pool, or the code printed on the box in `batch_code`) and photos of the failure and of
the goods receipt. Photos go through `customer-assets-api` to
`warranties/{workspace_id}/claims/{claim_id}/` in `pdf-documents`; `warranty_claim_photos` is in
`build_storage_reference_set()`.

A customer can raise one from their account page (`source = 'customer'`, `asset_id` set). It shows
here as **Reported by the Customer**. See [customer-account.md](customer-account.md).

### Charging and invoicing a visit

`customer_asset_service_events.cost` is **our** cost. What the customer pays is separate:
`charge_lines` (labour and parts, net unit prices) with `charge_net` generated from them, or a
`no_charge_reason`, never both. `price_net` on a service plan (copied from the product default) only
prefills the dialog.

`customer_asset_service_history.billing_status` is the one verdict:

| Status | Meaning |
|---|---|
| `unpriced` | done, not covered, and nobody set a charge |
| `unbilled` | has a charge and no invoice |
| `no_charge` | a reason was given, or the unit was under a manufacturer, extended or installer warranty on the day of the visit |
| `billed` | on an invoice |
| `not_applicable` | skipped |

An insurance cover never makes a visit free, because somebody still pays for the work. It shows as a
hint (`insured_by`, `insured_until`).

Recording a visit never creates an invoice. A person with `finance.operate` presses **Invoice visit**
(Warranties tab, or Finance → Time & Billing → Unbilled Service Visits), for one visit or several
visits of one customer. `bill_service_visits_to_invoice()` writes a DRAFT in one transaction and
claims the visits with `billed_invoice_id is null`. It refuses mixed customers and 0% VAT with no
exemption reason. Labour only gives a service document (2.1 / 11.2), and parts make it a goods
document (1.1 / 11.1). Voiding or deleting the invoice releases the visits.

The agent tool is `manage_service_visits`. Every change goes through the approval card.

### Warranty certificates

Attached from the Equipment tab, one per warranty. The file goes to the **private**
`pdf-documents` bucket under `warranties/{workspace_id}/{asset_id}/{warranty_id}-{filename}` —
feature identity in the top-level folder, not the bucket name.

Uploads go **through `customer-assets-api`**, not the browser's storage client: the bucket is
service-role-write, so ownership is proven server-side on the RLS-bound client before the
service-role write, rather than by widening client storage policies to a
caller-supplied folder segment. PDF or image, 5 MB.

The row stores `document_bucket` + `document_path` and **never a URL** (pipeline convention 7) —
reads mint a 5-minute signed URL on demand, so a link can never rot.

`customer_asset_warranties` is registered in `build_storage_reference_set()`. That is not
optional: `storage-orphan-cleanup-cron` reaps every object not in that set, so an upload feature
shipped without it would work perfectly and then lose every certificate overnight. It was
appended programmatically rather than by retyping an 11k-character function, because a
hand-copied rewrite is how you silently drop somebody else's branch and start reaping their files.

### Deleting a unit is refused once it has been serviced

`tg_block_asset_delete_with_history` raises when a `customer_assets` row has any non-open service
event. `status = 'removed' | 'replaced' | 'decommissioned'` already says "this unit is gone" while
keeping the record, and the Equipment dialog offers exactly that; the API surfaces the refusal as
**409** with a message naming the alternative.

A genuine purge (GDPR erasure, seeded test data) sets `app.allow_asset_purge` for the transaction.
Nothing in the application does — it exists so the guard never becomes the reason a legal request
cannot be honoured.
