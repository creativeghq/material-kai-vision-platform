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
