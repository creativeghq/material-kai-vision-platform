# Customer Account (#614)

Every customer of a workspace has an account page with no invitation step. It shows their quotes,
orders, invoices, receipts, credit notes, delivery notes, balance and payment links, one supplier
at a time.

## Who sees what

Access follows the customer's **confirmed login email**. Supabase confirms an address before it
signs anyone in (`mailer_autoconfirm` is off), so owning the address is the proof.
`my_customer_scope()` derives the parties at read time. Nothing is stamped on a CRM record:

| Party in scope | How |
|---|---|
| CRM contact | `crm_contacts.user_id = auth.uid()`, or `user_id IS NULL` and the contact's email equals the confirmed login email |
| CRM company | a company of one of those contacts (`crm_company_contacts`, same workspace), or a company whose own email equals the login email |
| CRM company (business on the platform) | `vat_norm` equals `workspace_proven_vat()` of a workspace the caller owns or administers, in any OTHER workspace |

`workspace_proven_vat()` is the issuer ΑΦΜ of the workspace's latest submission that AADE accepted
with a MARK. A typed `finance_settings.business_vat` never matches anything.

Every `my_customer_*` list takes `p_workspace_id`. That parameter is a **filter** inside the
caller's scope, never a grant. Drafts are never listed, and neither are procurement quotes.

## Signing in — `/account`

- **Email code** (private customers). `customer-account-login` mints a GoTrue code with
  `admin.generateLink` and emails it together with a sign-in link. The client verifies it with
  `verifyOtp`. The function is public and rate-limited per email (5 per hour) and per IP (20 per
  hour), keyed by hashes in `customer_login_code_requests`. A new address gets a `guest` workspace
  (`customer_account` in the signup metadata).
- **Business login** (traders): email and password, plus company details. The details become the
  trader's OWN workspace identity (`customer_business` → `finance_settings`) and never a match key.

Every customer email links to `/account?email=…&ws=…` next to the document link. The six are:
quote, invoice/receipt, credit note, delivery note, order confirmation and statement. Workspace
email templates can use `{{account_url}}`.

## Trade accounts

A trade account (`trade_portal_accounts`) is still enabled by the operator per company. Once one
is enabled, a signed-in person whose scope includes that company gets a `trade_portal_users` row
on their next visit (`claim_my_trade_access`). The first such person becomes the account's
`admin`, and everyone after that a `buyer`. A row the administrator deactivated is never
recreated. The administrator manages colleagues (role, per-order cap, active) from the account
page.

The same `trade-portal` edge function serves both entry points. The `/trade/:token` link is
resolved by `trade_portal_resolve`. A login sends `account_id` and is resolved by
`trade_portal_resolve_me` from the confirmed email. Both resolve to `_trade_portal_who`, and the
statement, stock and spend gate run as `*_for(portal_user_id)`.

## Warranties and problem reports

The **Warranties** section of `/account` lists the customer's units: brand, model, serial, quantity,
delivery date, source order number, every cover with its dates and state, coverage notes, and the
next service date. `my_customer_warranties()` derives the list through `my_customer_scope`, and
`warranty_cover_state()` is the one derivation of the state: `active`, `expiring` (60 days or less),
`expired`, `provisional` (the order is not delivered yet) and `upcoming`. Only units with status
`active` are listed.

Internal notes, our cost, policy numbers and the supplier are never returned. A provider name is
returned for a manufacturer cover only, and only when somebody typed it. Certificates are signed on
demand (`warranty_document`, five minutes) after the unit is matched against the caller's scope.

**Report a problem** opens a `warranty_claims` row with `source = 'customer'` in the workspace that
registered the unit:

- `my_customer_report_problem()` checks the unit, the text (10 to 2000 characters) and the rate limit
  in `system_settings.customer_problem_report_rate_limit`. One `client_token` makes one claim, so a
  double press or a retry returns the same claim.
- Photos follow one at a time (`report_photo`): JPEG, PNG or WebP by content, 5 MB, six per report,
  and only until the business picks the report up. A failed photo never loses the report.
- The team hears about it through `asset.problem_reported` (see
  [flows-notification-system.md](flows-notification-system.md)). `team_notified_at` is stamped only
  after the event was accepted, so a retry announces a report that was never announced.
- The customer reads the state in plain words: Received, Being Looked At, Visit Planned, Solved,
  Closed Without Repair. Claims the team raised itself are never shown.
