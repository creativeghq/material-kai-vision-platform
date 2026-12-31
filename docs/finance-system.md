# Finance System (Greek e-invoicing, AADE/myDATA, AR/AP)

> Module slug: **`sales-finance`** · category `core` · tier `pro` · `src/modules/finance/manifest.json`
> Multi-tenant: **tenant = workspace**. Every table, view, RPC, and edge function is scoped to a `workspace_id`.

The finance module is the platform's multi-tenant accounting and e-invoicing layer for Greek businesses. It issues legally-compliant documents to **AADE/myDATA** through the **Novus** provider connector, tracks AR/AP, and produces the reports a Greek business needs for VAT filing and bookkeeping. It replaced a removed legacy third-party ERP connector (see [§10](#10-removed-the-legacy-erp-connector)).

Related docs: [Orders](orders-system.md) · [POS / Retail](pos-retail-system.md) · [Online Storefront](online-storefront.md) · [Capabilities & Tenancy](capabilities-and-tenancy.md) · [Warehouse & Billing](warehouse-and-billing.md) · [Finance API reference](finance-system.md) · [myAADE module](../src/modules/myaade/README.md).

---

## 1. What the module covers

- **Orders** ([orders-system.md](orders-system.md)) — sales & purchase orders are the commercial hub that quotes, invoices, payments/receipts, dispatch, products and **profit** attach to. An accepted quote auto-creates an order + a draft **pre-invoice**; a POS sale auto-creates a fulfilled/paid order. Orders are the first **Documents** tab and replace the per-doc tabs on the CRM company page.
- **Outbound documents** — sales invoices (`1.x`), service invoices (`2.x`), retail receipts (`11.x`, see [POS](pos-retail-system.md)), delivery/dispatch notes (`9.3`), and customer credit notes (`5.1`/`5.2`). All submitted to AADE/myDATA via the Novus connector.
- **Inbound documents** — pulls **both** myDATA retrieval endpoints into `inbound_documents`: `RequestDocs` (what suppliers transmitted citing this workspace's VAT) and `RequestTransmittedDocs` (what **we** transmitted — every foreign purchase, plus rent and payroll). Convert to `supplier_bills` and/or receive into warehouse stock.
- **AP side** — supplier bills, supplier credit notes, planned payments, payment allocation.
- **Payments** — both cash-in (AR) and cash-out (AP) via `payments` + `payment_allocations`.
- **Reporting** — VAT analysis (ΦΠΑ), myDATA reconciliation, AR/AP aging, P&L, cash-flow forecast, ledgers (καρτέλα), and accounting export bridges (γέφυρες, CSV).
- **Digest** — scheduled email of the AR/AP snapshot + P&L + follow-up queue via the Flows engine.
- **Storefront + Stripe** — anonymous mini-store ([online-storefront.md](online-storefront.md)) + Stripe Checkout for online invoice payment.
- **Multi-branch** — `finance_branches` with branch codes surfaced on PDFs and submitted to AADE.

### Tenancy guard convention (from audit #208)

Every workspace-scoped `SECURITY DEFINER` RPC begins with:

```sql
PERFORM public.assert_workspace_member(p_workspace_id);
```

Edge functions enforce tenancy via `userCanAccessWorkspace()` / `listUserWorkspaceIds()` from `supabase/functions/_shared/auth.ts` — the post-#208 IDOR fix re-checks the authenticated user against the document's `workspace_id` on every document-touching path. See [Capabilities & Tenancy](capabilities-and-tenancy.md) for the guard RPC definitions.

---

## 2. Edge functions

All live under `supabase/functions/`. Full request/response detail in [finance-system.md](finance-system.md).

| Function | Auth | Purpose |
|---|---|---|
| `finance-issue-invoice` | `admin/super_admin/owner/finance/accountant` JWT | Create invoice from quote, issue (allocate series/AA), transmit to myDATA, POS card/IRIS two-phase flow, credit notes, delivery notes |
| `finance-invoice-pdf` | `admin/super_admin/owner/finance` JWT | Render A4 PDF for invoice / credit note / delivery note (`pdf-lib` + Noto Sans) |
| `finance-pay-invoice` | admin JWT **or** public `pay_token` | Mint pay link / create Stripe Checkout session (routes to workspace Connect account when configured) |
| `finance-send-invoice-email` | `admin/super_admin/owner/finance` JWT | Email the invoice PDF as attachment via `email-api` |
| `finance-send-statement` | finance JWT (single) or `x-cron-secret` (batch) | Party ledger (καρτέλα) PDF + email, with pay links; cron auto-statements |
| `finance-inbound-sync` | finance JWT (manual, free) or `x-cron-secret` (batch, 2 cr) | Pull `RequestDocs` **and** `RequestTransmittedDocs` from AADE myDATA into `inbound_documents`, every continuation page followed |
| `finance-fiscal-offline-recovery` | `x-cron-secret` | Backfill MARK on `fiscal_status='offline'` documents via `RequestTransmittedDocs` |
| `finance-digest-aggregate` | Flows / `x-cron-secret` / admin `mode:'now'` | Email AR/AP + P&L + follow-up digest; dispatch quote follow-up reminders |
| `finance-storefront` | none (public, slug-keyed) | Anonymous mini-store meta/products/checkout → draft retail receipt + pay link. **A draft paid online in FULL is issued automatically** by the provider-neutral payment path (`_shared/payments/record-payment.ts`, all providers): `issue_invoice_on_online_payment` runs BEFORE the allocation, re-derives the document type from buyer + lines (business → 1.1/2.1, consumer → 11.1/11.2), numbers through `_mark_invoice_issued_core`, then transmits via `finance-issue-invoice`. Same for a quote pre-invoice and a profile hire — see [professional-marketplace.md](professional-marketplace.md) § Hire Me Flow |
| `finance-customer-documents` | buyer session JWT (not a workspace member) | Customer self-service: list **their own** invoices / retail receipts / payment receipts with fresh signed PDF links |
| `parse-supplier-cost-list` | `admin/super_admin/owner` JWT | Apply a supplier price list (KB doc) → `products.cost` (procurement cost maintenance) |

### `finance-customer-documents` — customer self-service

A **buyer** with an app account (their `auth.users.id` linked to one or more `crm_contacts`) can see their own issued invoices, retail receipts, and payment receipts, each with a freshly-signed PDF link.

Why an edge function rather than direct table reads: `invoices` RLS is `is_workspace_member(workspace_id)`, and **a customer is not a workspace member** — so they cannot read the table at all. This function runs under the service role and scopes **strictly** to documents whose counterparty is one of the caller's own linked CRM contacts. That scoping is the entire security control: it is the "service-role client + must re-derive identity from the JWT" case from [invariant 1](../CLAUDE.md), so never let a body-supplied contact/company id widen it.

Frontend: [`MyDocumentsTab.tsx`](../src/components/core/Profile/MyDocumentsTab.tsx) (Profile) and [`ClientPortalPage.tsx`](../src/pages/ClientPortalPage.tsx), via [`customerDocumentsService.ts`](../src/services/customerDocumentsService.ts). PDF links are signed on read, never persisted (invariant 8 of the pipeline conventions).

### `finance-issue-invoice` — the central document engine

Request body flags (all optional, composable):

```
quote_id?          create invoice from quote (idempotent via issue_invoice_from_quote RPC)
invoice_id?        act on an existing invoice
credit_note_id?    act on a credit note
delivery_note_id?  act on a delivery note
issue_now?         flip draft → issued (allocates series/AA via mark_invoice_issued)
submit_fiscal?     transmit to AADE via Novus
skip_signature?    false = POS card/IRIS flow (Law 5155)
fiscal_overrides?  { series, aa, invoiceType, transmissionFailure }
pos_payment?       { type, terminalId, amount } — EFT-POS Law 5155
pos_complete?      { signatureToken } — finalize a held POS receipt
```

`issue_now` and `submit_fiscal` are **independent** — you can issue without transmitting, or transmit a pre-issued invoice. Credit cost: **2 credits per successful myDATA transmission** (`TRANSMISSION_CREDITS = 2`); root workspace transmits free; failure refunds.

---

## 3. The myDATA / AADE / Novus transmission flow

### 3.1 Connector resolution (master-key model)

`supabase/functions/_shared/fiscal/registry.ts → resolveWorkspaceConnector(supabase, workspaceId, capability)`:

1. Reads `workspace_fiscal_bindings WHERE workspace_id=? AND capability=?` for an explicit `connector_slug`.
2. No binding → defaults to `'novus'` for capabilities `legal_invoice` / `pre_invoice_notice` / `tax_submission`.
3. Loads Novus config: `NOVUS_API_KEY` + `NOVUS_SANDBOX` + `NOVUS_API_BASE_URL` via `resolveSecret()` (env-first, DB-second).

**This is a master-key model**: one platform-wide `NOVUS_API_KEY`. All sub-tenants transmit through it, distinguished by their own issuer VAT (`finance_settings.business_vat`). This is what makes it correct for multi-tenancy (unlike the removed legacy single-account ERP model).

### 3.2 Invoice payload construction

`supabase/functions/_shared/fiscal/invoice-builder.ts` — `buildInvoiceInputFromDb` / `buildCreditNoteInputFromDb` / `buildDeliveryNoteInputFromDb`:

- **Issuer** from `finance_settings` (name, VAT, address, tax office); branch address from `finance_branches` when `invoices.branch_code > 0`.
- **Counterpart** from `crm_companies` / `crm_contacts`. Retail receipts (`11.x`) emit **no counterpart** (AADE does not require it).
- **Per-line myDATA classification** from `products.mydata_vat_category` / `mydata_income_classification_type` / `mydata_income_classification_category`.
- **VAT category map** (canonical, post-#208): `{24:1, 13:2, 6:3, 17:4, 9:5, 4:6, 0:7, exempt:8}`. VAT amount is always recomputed as `net × pct/100` — the stored value is not trusted.
- **Series/AA**: `series = overrides.series ?? inv.series ?? finance_settings.invoice_number_prefix ?? 'A'`; `aa = overrides.aa ?? inv.series_number ?? inv.legal_number`.
- **Movement block** (`9.3` / shipping invoices) when `has_shipping=true`: dispatch date/time, vehicle number, `movePurpose`, loading/delivery address.
- Credit notes: `correlated_mark` set → `correlatedInvoices: [mark]` → myDATA **5.1** (correlated); unset → **5.2** (standalone).

### 3.3 Novus REST

`supabase/functions/_shared/fiscal/novus.ts`. Sandbox `https://provider-dev.timologisi.online`, production `https://provider.timologisi.online`.

| Endpoint | Use |
|---|---|
| `POST /api/v1/Provider/SendInvoices` | Transmit a document |
| `POST /api/v1/Provider/CompletionPosInvoices` | Finalize a POS card/IRIS receipt after the terminal charge clears |
| `GET /api/v1/Provider/RequestTransmittedDocs` | Poll for the MARK of an offline-queued document |
| `POST /api/v1/Provider/AskSignatureForOldInvoice` + `.../CompletionAskSignatureForOldInvoice` | Retroactive Law 5155 signature on an already-issued on-credit invoice (connector-only; no UI yet) |

Novus returns HTTP 200 on processed requests; branch on `response[0].statusCode`:

- `Success` → `{accepted, mark, uid, authenticationCode, qrUrl, invoiceUrl, providerCredits}`
- `Offline` → `{offline, uid, qrUrl, …}` — AADE down; Novus queues; MARK arrives later via `RequestTransmittedDocs`
- other → `rejected` (errorCode/errorMessage); 5XX → `error` (sets `transmissionFailure` on retry)
- `providerSignature[]` present → `awaiting_payment` (POS Law 5155 path)

### 3.4 State machine

```
draft
  → issue_now → issued                 (mark_invoice_issued allocates legal series/AA)
  → submit_fiscal → [2 cr reserved]
      → Novus SendInvoices
          accepted → fiscal_status='accepted', fiscal_mark stamped, credits kept
          offline  → fiscal_status='offline'  (offline-recovery cron backfills mark)
          rejected → fiscal_status='rejected', credits refunded
          error    → fiscal_status='error',   credits refunded, transmissionFailure on retry

POS card/IRIS (Law 5155):
  → pos_payment (skipSignature=false) → awaiting_payment, pos_signatures inserted, credits refunded
      → terminal charged → pos_complete
          → CompletionPosInvoices → accepted, 2 cr debited
```

Every attempt appends a row to `fiscal_submissions` (full request + response payload stored). The `finance-fiscal-offline-recovery` cron polls offline documents (50/batch, grouped by workspace so connectors resolve once) and stamps the MARK once AADE processes them.

---

## 4. Inbound document sync (`finance-inbound-sync`)

Pulls **both** of myDATA's REST retrieval feeds. They answer different questions and only one of them was ever wired (issue #377):

| endpoint | returns | lands as |
|---|---|---|
| `RequestDocs` | documents **other** businesses submitted citing this workspace's VAT as counterpart | `source='mydata'` |
| `RequestTransmittedDocs` | documents **we** submitted | `source='mydata_self'` |

A foreign supplier is not a myDATA obligor, so nobody files their invoice against us — we file it ourselves as a `14.x`, from the app (below) or in myAADE, which makes **us** the transmitter. Those documents therefore land on the second endpoint and are permanently invisible to the first. Polling only `RequestDocs` hid EUR 45,413.93 of foreign purchases across 12 suppliers and 5 countries for two years, plus EUR 104,750.07 of self-reported rent (`16.1`) and payroll (`17.x`). Nothing failed; the question was wrong.

- **Credentials** (per-workspace) in `workspace_inbound_credentials`: `aade_user_id`, `subscription_key` (Ocp-Apim-Subscription-Key, masked in browser via `get_inbound_creds_status` RPC), `base_url`, `enabled`. These are AADE myDATA **REST** "Special Access Code" credentials — **not** TaxisNet, **not** the SOAP creds the [myAADE module](../src/modules/myaade/README.md) uses.
- **Auth**: cron path (`x-cron-secret`, 2 cr/sync debited after success) loops all enabled workspaces; manual path (finance JWT, free) scoped to caller's workspaces. Entitlement-gated on `sales-finance`.
- **Pull**: `GET {baseUrl}/{RequestDocs|RequestTransmittedDocs}?mark={watermark}` with `aade-user-id` + `Ocp-Apim-Subscription-Key` headers. **Separate watermarks** — `finance_settings.inbound_last_mark` and `.inbound_last_transmitted_mark` — because MARKs come from one global AADE sequence and a shared watermark would let whichever branch ran first drag the other past documents it never saw.
- **Pagination is mandatory.** Both endpoints truncate at ~100 documents and return a `<continuationToken>` (`nextPartitionKey` + `nextRowKey`) that must be echoed back. Page one carries no marker distinguishing it from a complete result: the 2025 window returns 103 documents and a token, and page two holds 50 more. `fetchAllDocPages` follows every page and **reports** hitting its 40-page cap rather than truncating silently.
- **Transmitted branch takes expenses only** — families `13`/`14` (foreign, reverse-charged), `16` (rent), `17` (payroll). Everything else that endpoint returns is a sale we issued and already lives in `invoices`; those advance the watermark and are counted in the run summary under `skipped_own_sales`, never silently dropped.
- **Filing a foreign purchase from the app.** "File with ΑΑΔΕ" on an unfiled document opens a review form (`FileExpenseDialog`), and the agent tool is `file_foreign_purchase`, which always asks for approval. Both send the reviewed values to [`finance-mydata-send`](../supabase/functions/finance-mydata-send/index.ts): `prepare_expense_filing` validates them against ΑΑΔΕ's table of allowed combinations (`mydata_expense_combinations`) and stores them in `inbound_documents.mydata_filing`. That is a projection; the supplier's document stays as it arrived. Amounts are filed in EUR. A send that got no answer is not repeated: the next sync asks ΑΑΔΕ for everything we transmitted and either adopts the MARK or releases the document. The success answer names the MARK `invoiceMark`, not `mark`. A credit note from abroad is filed the same way, as `14.31` with positive amounts: the form can name the filed purchase it corrects, copies its VAT and categories, and sends its MARK in `correlatedInvoices`. ΑΑΔΕ does not publish whether 14.31 may carry that field, so a refusal with error 205 is sent once more without it. The supplier's credit is booked net, because the VAT was never owed to them.
- **The clock is per document.** `get_expense_filing_queue` returns what is not filed, with days since receipt. ViDA gives the acquirer 5 days from 1 July 2030 (`vida_rules()`); a month is only a filter. `get_eu_sales_reporting` is the 10-day clock on our own EU sales (Reports → EU Sales: Days to Report).
- **Peppol** runs on the workspace's own Storecove account through [`finance-peppol`](../supabase/functions/finance-peppol/index.ts). Received documents land as `source='peppol'` with no AI reading, from the Check Peppol button and from the daily sync. A document leaves Storecove's queue only after it is saved, and one that belongs to another legal entity stops the run. When ΑΑΔΕ already gave us the same document, the Peppol copy is attached to it. Sending needs the MARK first (rule GR-R-004) and works for invoices 1.1, 1.2, 1.3, 2.1 and 2.2 and credit notes 5.1 and 5.2 (`Send by Peppol` on the credit note's page). A retail credit note (11.4) is not a Peppol document. A credit note names the invoice it corrects by its Peppol number, and takes its VAT category from that invoice's type. The receiver is asked for `creditnote`, but the file is submitted as document type `invoice`: Storecove has one word for both. `peppol_transmissions` holds one live row per document, and a send without an answer is repeated under the same idempotency id. The document number states 1.1 or 2.1 for a cross-border sale, because Peppol's Greek rules know no other code; the VAT category (K, AE, G) says what the supply was.
- **Reverse charge is never a payable.** On `13.x`/`14.x` the acquisition is zero-rated at source and the VAT is self-accounted, so `_inbound_doc_to_supplier_bill_core` books `subtotal_net = total = net, vat_amount = 0`. The myDATA VAT figure stays on `inbound_documents.total_vat` for the VAT return. Guarded by `dic_detect__finance_reverse_charge_booked_at_gross`.
- **Payroll is never a supplier bill** — `17.x` is visible here but belongs to the HR module; the RPC refuses it and the row's action menu does not offer it.
- **Date-bounded manual pull**: the "Sync from myDATA" button opens a period dialog and posts `{date_from, date_to}` (ISO `yyyy-mm-dd`, both required together, `from <= to`) — sent to AADE as `dateFrom`/`dateTo` in `dd/MM/yyyy`. A dated pull requests `mark=0` (an already-advanced watermark would empty an older window) but the **stored** watermark still only moves forward. Cron pulls stay watermark-only; a dated body on the cron path is ignored.
- **Issuer name resolution.** AADE's `<issuer>` block carries `vatNumber`/`country`/`branch` and **no name** — measured on live data, 0 of 1,146 name-less documents contained a `<name>` tag, and all 412 type-2.1 documents lack both the name and any `itemDescr`. `_shared/finance/resolve-issuer-names.ts` fills it after each sync: platform cache (`greek_registry_companies`) → workspace `crm_companies` by VAT → **ΓΕΜΗ OpenData** (`GEMI_API_KEY`, ≤40 live lookups/run). **ΓΕΜΗ's budget is 8 requests per MINUTE** — published per response as `X-RateLimit-Limit-Minute: 8` / `X-RateLimit-Remaining-Minute` / `RateLimit-Reset`. Over budget it answers **HTTP 200 with `{"message":"API rate limit exceeded"}` and no `searchResults` key**, so status alone can't distinguish a throttle from a miss: any payload without an array `searchResults` is transient and must never be cached as `not_found`, or live companies get pinned unresolvable (this bit the first backfill — 152 of 166 ΑΦΜ, every one active). The resolver is therefore strictly sequential at one call per 8s, follows the remaining-header, and **stops on throttle instead of retrying** (a per-minute budget already spent cannot be retried into). Default `maxLookups` is 8 = one minute's budget; a backlog drains across runs. Cost of ignoring this, measured: ~600 requests to resolve 166 ΑΦΜ instead of 166. ΓΕΜΗ and **not** ΑΑΔΕ RgWsPublic2 on purpose — every RgWsPublic2 call notifies the looked-up ΑΦΜ's TAXISnet inbox under the caller's identity and burns their quota, which is right for "verify my own business" and wrong for bulk supplier resolution. `greek_registry_companies` is platform-wide by design (public registry data, one platform key).
- **Document number**: `series` + `aa` from `invoiceHeader` (e.g. `ΤΔΑ 5160`) — the number printed on the supplier's paper copy, shown next to the MARK in the Expenses list.
- **Lands in** `inbound_documents` (upsert ignore-duplicates on `(workspace_id, source, mark)`). `status`: `new` → `classified` → `received` (lines mapped to stock) / `dismissed`. `lines` jsonb holds per-line `{line_number, quantity, net_value, vat_amount, item_description}`.
- **`mark`/`uid`/`authentication_code`/`qr_code_url` are GENERATED columns** reading out of `source_ref jsonb`, which is the single writable home. A MARK is myDATA's way of naming a document, not the document's identity — post-2030 ViDA documents will not have one. `reported_to_mydata` is likewise derived from `mydata_mark`, never stored beside it.
- **Two provenance facts, kept apart.** `source` (where the money record came from — permanent) and `lines_source` (`mydata` | `user` | `document` | `none` — whether the lines name anything, and it changes). A `14.x` carries exactly one value-only line, and so does most `2.x` Greek service billing: 1,161 of 1,769 rows are `lines_source='none'`. That flag is what gates warehouse receive and AI product extraction, and it is why they correctly skip these documents rather than inventing stock.
- **In the UI these are FILTERS, not a second tab** — Source and Detail on the Expenses inbox. Once a `14.x` has lines it is indistinguishable from a `1.1` to warehouse, catalog, payables and P&L, so a provenance tab would partition the work queue by the wrong axis.
- **Two surfaces, one inbox.** *Documents → Expenses* is the DOCUMENT list (what arrived, filtered by source / detail / date). *Documents → By Supplier* (`?tab=expense_suppliers`) is the same inbox grouped by ISSUER, and it is a sibling tab rather than a panel on top of the list — as a panel it was the first thing on the Expenses screen and pushed the documents that tab exists to show below the fold. It reads `inbound_issuers_summary(workspace)`, the single derivation of per-issuer counts (`docs` / `unfiled` / `in_books`), money, span, the learned category **and** the CRM company the ΑΦΜ resolves to (matched on `crm_vat_norm`, #353 CRM-4 — 37 of 241 issuers today; the other 204 read **Not in CRM — add**, which opens `AddIssuerToCrmDialog`, the ONE add-issuer flow the document row menu also uses: duplicate probe on the normalised ΑΦΜ, then the ΑΑΔΕ → ΓΕΜΗ → web research chain. Never a silent create — the ΑΑΔΕ leg writes an audit entry into the issuer's own TAXISnet inbox, so it is opt-in per add. Filing is per supplier because that is the unit of the decision: 1,866 documents one at a time is 1,866 choices, by issuer it is 241, and the largest 45 carry 71% of the pile. `inbound_file_issuer` moves only documents still in a SYSTEM bucket and calls `remember_inbound_issuer_category`, so the next arrival files itself. Opening a row shows that supplier's whole run in a MODAL through `SupplierInboundDocs` — the same table, menu and dialogs their CRM record shows — and a document row inside it opens the AADE preview as a THIRD layer. - **Every action a received document has is wired ONCE, in `useInboundDocActions`.** The hook owns the state (`busy`, the receive / complete-lines / order / payment dialogs, the `ordered` set), constructs the menu, and returns `renderActions(doc)` + `dialogs`; both tables — the Expenses inbox and `SupplierInboundDocs` (CRM company card + the by-supplier modal) — render those and keep only their own COLUMNS and row source. The reason it is one place: several menu entries are gated on the handler existing (`!!onAddLineDetail`), so a table that spells the props out itself and forgets one DELETES that entry rather than disabling it. Both tables used to spell them out, they drifted, and **Add line detail** was unreachable from two of the three surfaces — on two thirds of received documents (value-only lines, 1,161 of 1,769 here) that was the only way to complete them. Pinned by [tests/unit/inboundDocActionsParity.test.ts](../tests/unit/inboundDocActionsParity.test.ts): the menu is constructed in exactly ONE file, that file passes every gating handler, and both tables actually use it — each half is defeatable alone. The list itself filters through the shared engine (`useFilters` + `FilterBar`, same as Parties): search, to-file, in-CRM, in-books, filing rule, first/last activity window, document count, net total. Inside the modal an **issue-date window** narrows the supplier's own run, applied SERVER-side so a narrow window reaches documents the 500-row cap would have cut off; it is EMPTY on open and bounded by the span the summary derived, because a prefilled window is a filter nobody set — it would drop any document carrying no issue date and put the header's all-time counts silently at odds with the table. A host that hides itself on an empty list must read `counts.windowed` (`PartyInboundDocsCard` does): narrowing to a quiet month otherwise deletes the panel, and with it the only control that could widen the window again. When the supplier is in CRM the modal also links their **account card** (`?tab=parties&party=company:<id>`) — bills, orders, payments, running ledger and the emailed statement; offered only once the ΑΦΜ resolves, since that page is keyed on the party. Above the table sit **Invoiced / In the books / Paid** for the window in force, derived by `inbound_issuer_money` — never summed from the loaded page, which is 20 rows wearing the label of a supplier's whole history. `paid` only exists for documents that became a bill, so `booked_documents` is returned beside it and rendered under it: 206 documents, EUR 37,525.96 invoiced and nothing paid is a to-do, not a debt, and a bare "EUR 0 paid" says the wrong one. A failed read renders as UNKNOWN, a mixed-currency window refuses to total, and the strip shows "Totalling…" on every refetch rather than pairing the previous window's money with the new window's label.
- **`inbound_invoiced_total(doc_type, net, gross)` is the one SQL statement of "what did this cost".** Reverse-charged 13.x/14.x carry no supplier VAT — the myDATA gross adds OUR self-assessed entry, money that never moves — so those count at NET. The rule was written twice (inline in `_inbound_doc_to_supplier_bill_core`, and as `invoicedTotal()` in TS); the booking writer now calls the function, verified equivalent across all 1,866 live documents before the swap. The TS twin stays because it formats a row the browser already holds, and is pinned to the same rule. Stacked, never swapped: both lists are long (241 suppliers, up to 206 documents each), so an inline expansion pushed the queue off screen, and every layer stays mounted so booking / receiving / paying a document returns to the same page of the same list. Closing the supplier modal refreshes the counts QUIETLY — work done inside it changes them, and a spinner there reads as the page reloading under the operator. - **Downstream**: `inbound_doc_to_supplier_bill(p_doc_id)` creates a `supplier_bills` row; `inbound_doc_receive_to_warehouse(p_doc_id, p_mappings)` records stock-in (see [warehouse doc](warehouse-and-billing.md)).

**Invoice a customer** (document ⋮) sells the received items on without an order: it opens `NewInvoiceDialog` seeded by `salesInvoiceLinesFromDetail`. The supplier's net goes to `unit_cost`, the selling price stays blank, and saving refuses a blank price. Nothing links the invoice back to the received document, and it is not booked as an expense by this. A sales order is invoiced from its own menu (`generate_invoice_from_order`).

**Load PDF.** New Invoice has a Load PDF button: `scan-receipt` action `read_rows` reads the rows of any priced document (PDF or image, 2 credits) and stores nothing. `documentRowsToInvoice.ts` maps them; a row's printed total wins over a price or discount that does not reproduce it. Loaded rows are added after the rows already typed. The customer is filled only when the document's buyer VAT matches exactly one CRM record. When the document is somebody else's, the net per piece also goes into Your Cost / Unit.

### Attaching a document to orders, payments and documents

The Detail column of the Expenses inbox holds what a received document is attached to, and **Attach** opens the picker (`InboundAttachDialog`). The agent tool is `attach_expense_document`. Candidates come from SQL (`suggest_orders_for_inbound_doc`, `suggest_payments_for_inbound_doc`).

- **Attaching an order or a payment books the document as an expense**, in the same transaction, after a confirmation. The myDATA code decides, never the amount: a 9.x shipping document can show 0 or the invoice's own figure, and it is refused on every path (`_inbound_doc_to_supplier_bill_core` included). It can only be linked to its invoice. ΤΔΑ is `1.1` with `is_delivery_note=true`, so it carries the invoice code and is the invoice.
- **A paid order means a paid invoice, in either sequence.** `_carry_order_payments_to_bill` moves the order's out-allocations onto the bill, and three triggers call it: a bill gets an `order_id`, a `supplier_bill_orders` row is added, or a payment lands on an order with an open bill. The moved row keeps `attributed_order_id`, which has no FK on purpose: a second `payment_allocations -> orders` key makes the `allocated_order:orders(...)` embed fail with PGRST201.
- **One invoice can cover several orders.** `supplier_bills.order_id` stays the primary. `supplier_bill_orders` holds the others with their net, and the primary absorbs the rest. `vw_supplier_bill_order_coverage` is the one read of who covers what, and it has a surrogate PK beneath it so PostgREST sees no many-to-many. `_multi_order_bill_settled` feeds `get_order_settlements`: money carried from an order counts for that order first, and anything else fills the remaining shares proportionally. Bills with one order read exactly as before.
- **One transfer can pay several invoices.** `attach_payment_to_supplier_bill` is the one writer, for the Attach dialog and the bank feed's `confirm-bill-match`. The line's status comes from what is left unallocated: `partial` until nothing is, then `matched`. Attaching the same payment and bill twice replays rather than allocating twice. `reconcile.ts` only reads `unmatched`, so automation never touches a part-matched line.
- **Detaching undoes it.** Removing an order first unlinks it and then returns its carried money to the order, in that sequence, because a bill still covering the order would count the money twice in the over-allocation guard. A carried payment cannot be removed on its own while the order is attached. Removing the last payment from a bank line returns the line to `unmatched` and deletes the payment. The expense stays booked.
- **Known limit:** project cost attribution still follows the primary order, so an invoice shared between two projects' orders reports under the first.

### Reverse charge in the reports

An intra-EU acquisition is booked at NET in payables — no VAT is owed to the supplier — but that is a different question from the VAT return, where the self-assessed VAT is emphatically not zero.

- **`finance_vat_report` emits `reverse_charge_output` and `reverse_charge_input`** — the VAT declared and the identical amount reclaimed in the same filing. They cancel in the payable, and **both are compulsory**; omitting them is an incomplete return, not a conservative one. AADE names the box itself: every one of these documents carries `expensesClassification` `VAT_364`. Keyed on `issue_date` (the tax point is the acquisition, not the day we booked it), and bills raised from a `13.x`/`14.x` are excluded from the `input` section so their net is not counted twice.
- Before this, the VAT figure sat only on `inbound_documents.total_vat`, the bill correctly said 0, and **no report read either** — €10,899.35 appeared nowhere at all, which is the silent-zero shape landing on a statutory filing.
- **`get_intrastat_lines('arrival')` counts them as unfileable rather than omitting them.** They are real arrivals (€45,413.93 from BG/IT/ES/PL/PT) but a myDATA document carries no commodity code or weight, so they land in `unclassified_lines` / `unclassified_value` and the UI banner states the amount. The return used to come back looking complete. Excluded once the document became a purchase order, or the arrival counts twice.
- **Not affected:** P&L, MYF and AP aging read `supplier_bills`, which now carries the net. What is missing from those is a *disposition* problem — the documents have to be booked first.

### Complete-the-document (`inbound_doc_set_lines`)

A `14.x` carries one value-only line; so does most `2.x` Greek service billing — **1,161 of 1,769** received documents name nothing at all. Every downstream consumer keys on `lines[].item_description`, so those documents are correctly skipped by warehouse receive and AI extraction, and the purchase never reaches stock. The document has no lines; the transaction did.

- **`total_net` is the anchor.** Supplier, issue date, total and MARK come from AADE and are not editable. Typed lines MUST foot to `total_net` (±0.01 — one rounding step off the supplier's PDF, never enough to hide a transcription error), or the document would state two different amounts for one purchase and both would be valid numbers.
- **Offered on `lines_source='none'` and nowhere else.** A `1.1`'s lines were transmitted under the supplier's own MARK; rewriting those makes our records diverge from the tax record. The RPC refuses it, not just the UI.
- **Paste, don't fill in.** `parseSupplierLine` reads `"AMALFI GRIS 80X80 A' -3 -1"` / qty 17.92 / net €295.86 into an 80×80 tile at €16.51/m², so the operator pastes the supplier's own rows.
- On success: `lines_source='user'`, `lines_reconciled=true`. **Nothing downstream changed** — measured, the document goes from absent to present in `inbound_docs_needing_extraction` and gains receivable lines with no code change anywhere in that chain.
- Payroll (`17.x`) and rent (`16.1`) are not offered it — there is nothing to itemise. Guarded by [tests/unit/lineFooting.test.ts](../tests/unit/lineFooting.test.ts).

### Supplier cost-list import (`parse-supplier-cost-list`)

Procurement-cost maintenance without editing product rows. An admin pastes a supplier's price list into a `kb_docs` row tagged `price_doc_type='supplier_cost_list'` (a Markdown table), then POSTs `{ kb_doc_id, dry_run? }`. The function parses SKU/cost/currency columns (case-insensitive header detection; strips `€$£`, handles comma separators), looks up `products` by `sku` (fallback `external_sku`) within the doc's `workspace_id`, and updates `products.cost` / `cost_currency` / `cost_updated_at` / `cost_source='kb_price_list'`. `dry_run:true` reports matched/unmatched without writing. Auth `admin/super_admin/owner`; 0 credits; manually invoked (no cron). Unmatched SKUs are reported, not errored.

---

## 5. Reports

### VAT analysis (ΦΠΑ)
RPC `finance_vat_report(p_workspace_id, p_from, p_to)` → rows of `{vat_rate, vat_category_code, output_vat, input_vat, net_sales, net_purchases, payable_vat}` — the shape needed for the Greek quarterly VAT return (Φ2). The canonical 8-code VAT table lives in `financeService.ts` (`VAT_CATEGORIES`):

| Code | % | Label | | Code | % | Label |
|---|---|---|---|---|---|---|
| 1 | 24 | Standard | | 5 | 9 | Island reduced |
| 2 | 13 | Reduced | | 6 | 4 | Island super-reduced |
| 3 | 6 | Super-reduced | | 7 | 0 | Zero-rated |
| 4 | 17 | Island reduced | | 8 | 0 | Exempt (needs `vatExemptionCategory`) |

### myDATA reconciliation
RPC `finance_mydata_reconciliation(...)` — every issued legal document bucketed by AADE state: `accepted` / `offline_pending` / `rejected` / `failed` / `not_transmitted`. Note what this does **not** answer: it reads `invoices`/`credit_notes`/`delivery_notes`, so it reports whether **our** paperwork was transmitted. It cannot see a supplier document at all, and it never asks AADE what AADE holds. That question is the myDATA book below.

## 5a. myDATA book (ΑΑΔΕ) — a read-only mirror

Finance → **myDATA Book (ΑΑΔΕ)**, the platform's copy of the taxpayer's own Συνοπτικό Βιβλίο at
`www1.aade.gr/saadeapps2/bookkeeper-web/bookkeeper/#!/bookAggregate`: month × direction × AADE's nine
money columns, plus the monthly income-less-expense balance.

**It is deliberately not merged with anything.** Every other figure in Finance is derived from our
tables; this one is derived from theirs, which is the only reason putting them side by side is a
check at all. Nothing joins it into `invoices`/`supplier_bills`/`inbound_documents`, no platform
report reads it, and no platform figure falls back to it — a number that reads the mirror can no
longer disagree with it. Held that way by
[tests/unit/mydataBookMirror.test.ts](../tests/unit/mydataBookMirror.test.ts).

- **Reader**: `get_mydata_book_aggregate(p_workspace_id, p_from, p_to)`, gated on `is_workspace_finance_viewer`. SQL derives the figures **and the verdict on them**; the client only formats. A month returns `ok` / `no_data` (AADE answered, genuinely nothing) / `collector_failed` (unknown — **not** zero) / `not_collected` / `not_connected`, with NULL money whenever the status is not one of the first two. `balance` is income net less expense net, on the income row, and only when both directions are known.
- **Collector**: `finance-mydata-book` (finance JWT or `x-cron-secret`), writing `mydata_book_months` + `mydata_book_sync_state`. Two tables on purpose — a failed refresh updates only the sync state, so the last good figures stay on screen and merely become stale. Overwriting them with zeros would be indistinguishable from a real empty month.
- **Three calls, not two.** `RequestMyIncome` / `RequestMyExpenses` return the book pre-aggregated as `<bookInfo>` rows — but a bookInfo row is keyed on `counterVatNumber`, so families that have no counterparty are absent: `11.x` (retail we issued) on income, `13.x` (retail we self-report) on expenses. Measured on this workspace for 01/01–30/08/2026, the book feed alone reports **EUR 42.658,42** of income where AADE's page says **EUR 54.329,85** — short by 21%, and nothing errors. The missing half is read off `RequestTransmittedDocs` and signed here.
- **Signs.** The book feed signs its own credit notes; the document feeds report them **positive**, so the supplement negates exactly `11.4` and `13.31`. `11.5` ("on behalf of third parties") and `13.30` ("as recorded by the entity itself") sit next to those codes and are **additions** — negating either halves the month it lands in, and the total stays a perfectly valid number. With the supplement, all eight months and every column tie to myAADE to the cent.
- **AADE rate-limits hard**, answering 429 with a retry-after around 150s — longer than an edge request may live. So a 429 is never slept through: it is recorded as `collector_failed` with `retry_after_s`, and the UI says when to try again. It also parses as valid XML with **zero rows**, which is exactly how a throttle becomes a confident "no income in March" — every response is status-checked before it is counted.
- **No cron.** Refresh is the button, deliberately: a nightly sweep would spend the same per-workspace quota the operator needs for an interactive refresh. The freshness banner names when the mirror was last confirmed, so staleness is visible rather than assumed away.
- **Per-document Income–Expense Book (Βιβλίο Εσόδων-Εξόδων).** The same tab's second view, read by `get_income_expense_book` (SQL derives rows, category columns, monthly subtotals and brought-forward; screen, print and `.xlsx` only format, and all three walk one line sequence). Its inputs are stored by the refresh: our own issued documents as AADE holds them (`RequestTransmittedDocs`) and the accountant's E3 classification per document (`RequestE3Info`), both window-replaced through `mydata_book_replace_documents`, so a reclassification or cancellation at AADE replaces what we held; a failure of either half is named in the sync state and leaves the previous rows. Columns are the E3 categories (goods, materials, services, expenses with/without VAT deduction, staff pay, fixed assets) plus intra-EU / non-EU acquisitions; an unclassified document lands in "Not classified in myDATA" so every row adds up. Income classifications are read from `<invoiceSummary>` only (reading the whole block double-counts the per-line ones), and non-deductible VAT is absorbed into the expense on the expense side only. Each month carries a check against `mydata_book_months`.
- **A document AADE holds twice is booked once.** AADE occasionally issues two MARKs for one UID and counts it once; `inbound_documents.duplicate_of_mark` (set on insert by trigger) flags the later one, and every SQL reader that skips a cancelled document skips a duplicate too. Probe `finance.inbound_duplicate_uid` (warning, never auto-healed). `finance-inbound-sync` re-reads the last 30 days nightly so a late cancellation on a MARK behind the watermark is recorded.
- **VAT Returns** — the tab's VAT view, one row per filing period (monthly or quarterly from `finance_settings.vat_filing_frequency`). AADE's per-document Φ2 figures come from `RequestVatInfo` and are window-replaced into `mydata_vat_info` by the same refresh (`mydata_book_replace_vat_info`, service role only; a failure is named as `book_documents.vat_info` in the sync state). `get_vat_return_timeline(ws, year, today)` derives everything with the Φ2 arithmetic of ΠΟΛ 1082/2015 on the 2025 form: 337 = 331–336; 387 = 381–386 plus unclassified purchase VAT, which AADE's pre-fill puts into 361/381 (Α.1058/2024); 430 = 387 + (402 + 407) − (411 + 422 + 423); period result = 337 − 430, then 401 (credit brought in) and 483 (debit of €30 or less brought in). A debit of €30 or less is not paid and moves to the next return; two instalments need more than €100 and an on-time filing (art. 43 §6 ν.5144/2024, also refused by `record_vat_return_filing`); deadlines are the last WORKING day of the following month (`_gr_last_working_day`: weekends, fixed holidays and the Orthodox Easter dates). Value boxes (30x, 36x, 342–310) are shown but never enter the result. A recorded filing (`record_vat_return_filing` on `vat_prefill_periods`: `declared_result`, `credit_carried_in`, payment code, due date, 1 or 2 instalments) replaces AADE's pre-fill for that period and its difference from the pre-fill is shown, never hidden. Recording a filing writes its payments as `planned_payments` (category `tax`, `obligation_kind='vat'`, one row per instalment, unique on `vat_period_id, instalment_no`) through `_vat_sync_obligation_plans`; re-recording replaces the open rows and keeps the paid ones. They are paid like any other payment, through `RecordPaymentDialog` (bank, cash, Revolut send-or-record, or settled outside the platform) and `settle_planned_payment`. The timeline reads paid/last-paid and each instalment from those rows. The RPC also returns `remaining`, `next_instalment`, `next_due_on` and a `state`; the client maps state to a label and fails closed to Unknown. With no opening credit recorded, the chain says it starts from none; it never invents one. `get_vat_period_detail` explains a period: the field sums, the purchases whose VAT is not fully deducted, unclassified documents, and documents AADE holds that the platform does not. Field labels follow the 2025 Φ2 form; a box with no label is shown by number. There is no AADE API for the pre-filled or filed Φ2 or the payment ID (myDATA API v2.0.2), so the filed result is entered by hand. Guarded by [tests/unit/vatTimeline.test.ts](../tests/unit/vatTimeline.test.ts).
- **Book vs ledger** is a dialog (`BookVsLedgerDialog`, toolbar button carrying the count of differing months), not a card.
- **Not a reconciliation, and should not become one.** Differencing the mirror against our own reports would be useful; folding either into the other would not. If a diff column is ever added it stays a *comparison* of two independently derived numbers, never a merge that picks a winner.

### Customer/Supplier ledger (Καρτέλα)
- **One derivation**: `_finance_party_entries(ws, include_orders, side?, company?, contact?)` (service role only) returns every entry for every party: invoices, credit notes, payments, supplier bills and credit notes, un-invoiced orders, **received AADE documents not yet booked**, and the **opening balance**. Each row carries `counted` and, for debts, `open_amount`. `finance_party_ledger`, `finance_party_opening_balance`, `finance_party_balances` (the Parties list: receivable / payable / net) and `finance-send-statement` (PDF + email) all read it. Never rebuild a party ledger from the tables again.
- **AADE documents** come from `_finance_inbound_ledger_rows`. They link to a CRM company by `crm_vat_norm(issuer_vat)` = `crm_companies.vat_norm`, and only when exactly one company carries that VAT; the rest are listed by `finance_unlinked_inbound_issuers`. A document booked as a bill (or supplier credit note) drops out and is counted once, as the bill. Dismissed, cancelled and delivery-note documents never count. A payment method that settles at issue (`mydata_payment_settles_at_issue`: cash, POS, IRIS) adds a `paid_at_issue` line; `settled_outside_at` adds a `settled_outside` line.
- **Opening balance** (`finance_party_opening_balances`, one per party and side): a dated starting point, not a document — no P&L, VAT or myDATA effect. Entries dated on or before `as_of` come back with `counted = false`: they are shown greyed and moved nothing, because the opening figure already contains them. Written only through `set_party_opening_balance` / `delete_party_opening_balance` / `import_party_opening_balances` (CSV by VAT number, previewed before commit). This is NOT the removed "Add receivable / Add payable" (2026-06-26): those were undated amounts beside documents and double-counted.
- **Receivables reads this ledger too.** `get_receivables_aging(ws)` (finance viewer; `_receivables_aging_core` for the service-role digest) returns the customer side's open items (invoice, un-invoiced order, opening balance; an order whose only invoice is a draft or void is still un-invoiced) with their aging, plus one `credit` row per party and currency whose ledger balance is below zero. A document tagged with both a company and a contact is taken once, under the company. Finance → Receivables, the dashboard AR tiles and the finance digest all read it, so none can disagree with a party's statement. Payables still reads `vw_ap_aging` + purchase orders: moving it here would add every unbooked AADE document to the payables total.
- **Open items**: explicit allocations first (a bill's own payments, an order's settlement), then every other reduction clears debts oldest-first. Only `open_amount` depends on this; the balance itself is the plain sum of counted debits and credits.
- **Payments with no document**: Record payment from the party statement (supplier side = "Paid to supplier (on account)"), or the bank feed's "on account" action (`revolut-api` `confirm-party-payment`, Revolut and imported-statement lines).
- **PDF + email**: `finance-send-statement` prints an 8-column running ledger with a carry-forward opening balance and "Pay now" links per open invoice, and leaves out uncounted rows. In cron mode it auto-sends per the `finance_settings.auto_statement_*` schedule, honouring `crm_companies.finance_statement_opt_out`.

### Accounting export bridges (Γέφυρες)
`src/modules/finance/services/accountingExportService.ts` (pure client-side, RLS-scoped — the `accountant` persona reaches it via Finance → Reports):
- `salesJournal(ws, from, to)` — `invoices` + `credit_notes` (sign-flipped).
- `purchasesJournal(ws, from, to)` — `supplier_bills` + `supplier_credit_notes` (sign-flipped).
- `summarize(...)` — groups by `(section × effective rate)`.
- **CSV**: 13 columns (`Date, Kind, myDATA type, Number, Series, Counterpart, VAT No, Net, VAT, Total, Rate %, MARK, Status`), UTF-8 BOM-prefixed for Excel Greek support. Imports into Epsilon Net / SoftOne / Megasoft via column mapping — plain delimited CSV, no proprietary format.

### When revenue counts — one derivation, one predicate
Not every sale becomes an invoice here: plenty are sold, delivered and paid straight off the order. So
**`vw_uninvoiced_sales_order_lines`** (line level) and **`vw_uninvoiced_sales_orders`** (its per-order
aggregate) hold the whole recognition rule: *a sales order counts as revenue once it leaves `draft`,
and stops counting the moment a live invoice exists for it* — the invoice takes over, so nothing is
counted twice. Moving recognition to fulfilment is a one-line edit to that predicate and every
consumer follows.

`vw_monthly_pnl`, `report_customer_profitability`, `report_pnl_per_category` and the six sales reports
all read it. They did not always: the rule was written out twice, missing from the rest, and a
workspace selling on orders therefore read a profitable month as a pure loss in *P&L by category*
(its costs were booked as supplier bills, its revenue existed nowhere) while the dashboard showed
the margin. Two rules for consumers adding themselves:
- **Take both halves, or neither.** Revenue without its cost is the same defect facing the other way: recognising a €3,000 order and leaving its €2,580 of goods on the supplier bill's own date reported €3,000 of profit for a month that made €420. Cost of goods follows the **sale**, not the bill.
- **Cost comes from the lines' `unit_cost` snapshot, never from the attached bills.** Every other margin surface uses the snapshot, and on live data the two disagree by thousands: a bill on a sales order is often a partial record of the same goods. Two sources for one money quantity is the rule this whole section exists to prevent.
- **Then exclude those bills from the expense side.** `report_pnl_per_category` drops any `supplier_bills` row sitting on a counted sales order, or on the purchase order raised to cover one — its cost has already arrived with the sale. The exclusion is deliberately *not* period-scoped, because the bill and the sale routinely fall in different months.
- **Never add order VAT to a VAT figure.** An order declares nothing to AADE; `vat_income` feeds the VAT return and stays document-only.

### Paying the owners — three built-in categories
Every workspace, whatever its legal form, has three protected categories for money that goes to a
partner, and **all three are P&L expenses** (a product decision, 2026-09-27):

| Category (`system_key`) | What it is |
|---|---|
| **Owner & partner pay** (`owner_pay`) | A fee or salary for working in the business, and the ΕΦΚΑ paid for them |
| **Profit split** (`profit_allocation`) | A share-out of profit (διανομή κερδών / dividend) |
| **Partner withdrawals** (`partner_withdrawal`) | Money a partner takes from the business (ανάληψη εταίρου) |

`finance_categories.is_owner_payment` is GENERATED from `system_key` and is the one test. Because a
distribution is not a cost under ΕΛΠ and the tax return is computed before it,
`get_finance_pnl_overview` returns the owners' share of the expenses (`owner_payments`) and
`net_before_owner_payments` beside `books_net`, so the pre-owner profit is never lost.
`report_owner_payments` is Reports → "Paid to owners (per partner)", from payments by payee. A
withdrawal is an expense in the category with the partner as payee, then paid or matched to its bank
line; never recorded by ignoring the bank line, which records nothing.

### VAT return — by line rate, in EUR
`finance_vat_report` groups output and credit notes by each LINE's rate (`mydata_vat_rate_for_category`), never the header rate, so a mixed-rate invoice is split. Every document converts to EUR at its own `fx_rate_to_base` (`_vat_amount_eur`); a foreign document with no rate is excluded from every figure and counted on an `unconverted` line, and `get_vat_return_period` then reports `status = mixed_currency_unconverted` with `unconverted_docs`. `finance_vat_by_code` nets credit-note lines under their codes the same way.

### Dashboard P&L chart and the revenue pipeline
- **Daily P&L**: `get_finance_pnl_daily` (DEFINER, `is_workspace_finance_viewer`, withheld from the generic agent reader like `vw_monthly_pnl`) feeds `PnlTrendCard`, bucketed daily up to 45 days, every 3 days up to 100, weekly beyond. Our side reads `_finance_pnl_parts`; the AADE side plots expenses only (by issue date of received documents) because AADE publishes income only as a month total. The ΑΑΔΕ strip labels VAT "on sales / on purchases" (filed, not cash) and a running period states no direction ("VAT return … so far").
- **Pipeline**: `_revenue_opportunities_core` derives one row per opportunity (open/won/lost quote or deal). A deal with a live sales quote is represented by its quotes, so it is never counted twice, and a quote on a lost deal is lost with it; deal close dates come from `crm_deal_stage_events`; stage probability is `_deal_effective_probability` (shared with `get_deal_forecast`). `get_revenue_pipeline` feeds `RevenuePipelineCard` and is withheld from the generic reader (it carries quote profit); `get_lost_revenue` / `get_lost_revenue_by_reason` back the Reports group "Pipeline (Lost Quotes & Deals)" and are open to it.

### Exclude from P&L
`exclude_from_pnl` on invoices, expenses/supplier bills, orders, quotes, released customer credit, trip expense items, time entries, recurring expense templates, received myDATA documents and standalone supplier credit notes. An excluded record **and the payments that settle it** leave every total: P&L, cash flow, receivables, payables, forecast, party balances and dashboards. VAT, myDATA, the bank account balance and the record's own page still count it. Cash reports read `vw_counted_payments` (each payment at the part that counts), never `payments`. On the P&L side it is left out of `_finance_pnl_parts`, `vw_monthly_pnl`, the sales/spend reports, project P&L / CVR / command centre, channel margin and expense analysis. Inheritance: a credit note follows its invoice; a received document and the bill booked from it are kept in step; a quote's flag flows to its orders and invoices, an order's to its invoices, cost bills and covering POs; a recurring template stamps every bill it generates. The uninvoiced-order views carry the flag rather than filter, so an excluded order stays on the "to invoice" list. Settable after a MARK. One setter, `set_document_pnl_exclusion`; one UI, `PnlExclusionToggle` (on an order: Actions → Exclude from P&L).

### Editing one order line
`update_order_line(item, patch)` changes a line in place. Cost can change at any time (not on a cancelled order). Description, quantity, unit, price and VAT can change until an invoice is ISSUED (sale) or a supplier bill exists (purchase); a draft invoice does not lock the line, it receives the same change in the same transaction. `record_supplier_proforma` fills the cost of the sold lines a proforma covers, with the supplier's own total for the line, spread over the quantity sold, so the cost total always equals the document. The purchase line names the sold lines it covers (`order_items.covers_item_ids`), and the order shows the supplier's printed price and quantity from there. A cost already typed is kept.

### What a part delivery is worth
`get_order_delivered_value(order)` prices the delivered part of every line and says how much of it is paid. Payments are not tagged to lines: money received covers delivered goods first, shared between the delivered lines by value.

### Additional reports
All backed by `assert_workspace_member`-guarded RPCs: sales per day/customer/product/category/factory/designer; purchases per product; receipts per product; spend per supplier; payments in/out per counterparty; top customer/supplier outstanding; open tasks/follow-ups; customer top products. Plus views `vw_ar_aging`, `vw_ap_aging`, `vw_cash_flow_forecast`, `vw_monthly_pnl` (used by the digest + dashboard).

The per-day / per-customer / per-designer three summed the INVOICE's `subtotal_net` across a join to
`invoice_items`, so a 3-line invoice reported 3× its revenue. The count had been guarded with
`COUNT(DISTINCT)` and the margin is per line, so revenue was the one number nobody watched. Margin is
now folded per document *before* the sum — keep it that way when editing them.

---

## 6. Credit notes

### Customer credit notes (`credit_notes`)
Issued via `issue_credit_note(p_invoice_id, p_reason, p_lines, p_document_type)` RPC. Transmitted via `finance-issue-invoice` with `credit_note_id`. `correlated_mark` (source invoice's MARK) → myDATA **5.1** (correlated); absent → **5.2** (standalone). PDF at `pdf-documents/credit-note-output/{id}/cn-{id}.pdf`.

**Draft numbers.** Every draft is numbered when it is saved, by its own type, and the legal number replaces it at issue: `draft_document_prefix` gives PRE, INV, RCP, RENT, CLT, POS, EXP, SELF and CTR for `invoices.display_number`; `_assign_draft_number` gives DN and GRN to `delivery_notes` and CN to `credit_note_drafts`; a quote takes its MK number on insert.

**Drafts.** `credit_note_drafts` holds intent only (RLS + grants), so nothing unissued takes a legal number, is allocated or is counted by any SQL reader of `credit_notes`. `save_credit_note_draft` / `delete_credit_note_draft` refuse once issued; `issue_credit_note_draft` runs the unchanged `issue_credit_note` and stamps the draft with the note it became, so a replay returns that note (anti-regression rule 4). Pages: `/finance/credit-notes/drafts/:id` (Edit, Issue, Delete) and `/finance/credit-notes/:id` (PDF, Receive returned goods, Send to myDATA). `creditLinesForAmount` builds the whole-amount fallback line for both paths.

### Supplier returns (no credit note from us)
A buyer's return is a **9.3 with movePurpose 5** to the supplier (checked against the Novus + AADE delivery-note spec v2.0.2). `create_supplier_return_draft` (from Expenses ⋮ / the CRM supplier-document list via `useInboundDocActions`) drafts it addressed to the issuer's CRM company citing the invoice number and MARK; `delivery_notes.return_of_inbound_document_id`, `delivery_note_items.source_line_number`, one open draft per document. Caps (invoiced − already returned; received into that stock item − already returned from it) are enforced on create and re-checked after `update_delivery_note_draft` by `_assert_supplier_return_caps`; `supplier_return_lines` returns the same figures for the dialog. Issuing takes each linked line out of the stock item it was received into. The refund is the SELLER's 5.1: `supplier_return_credits` reads the AADE-stated link (`inbound_document_links`) for the return page's Received / Not received yet panel; `delivery_note_to_invoice` refuses a return.

### Supplier credit notes (`supplier_credit_notes`)
Issued via `issue_supplier_credit_note(p_bill_id, p_reason, p_amount, p_lines)`. **NOT transmitted to AADE** — they are the supplier's document (already in AADE under the supplier's VAT). `external_mark` captures the MARK the supplier reported, for reconciliation against `inbound_documents`. Recorded for AP ledger accuracy and the purchases journal only.

---

## 6a. A MARK makes the document immutable (#328)

Once AADE returns a MARK, the document is a filed tax record. It **cannot be edited and cannot be
deleted** — a correction is a credit note, never an `UPDATE`. Enforced in the database, not in the
UI, because the UI is one of several writers:

| Table | Trigger |
|---|---|
| `invoices`, `credit_notes`, `delivery_notes` | `_fiscal_document_immutability_guard()` (BEFORE UPDATE **OR DELETE**) |
| `invoice_items` | `_invoice_items_immutability_guard()` |
| `credit_note_items`, `delivery_note_items` | `_fiscal_line_item_mark_guard()` |

**Two tiers.** Below a MARK, the old status-based rule is unchanged: an issued invoice freezes its
eight financial fields. Once `fiscal_mark IS NOT NULL` it flips to an **allowlist** —
everything is frozen except the operational fields in `fiscal_mutable_after_mark()`: settlement
(`amount_paid`, `paid_at`, `status`…), rendering artefacts (`pdf_*`), payment links, and the #193
post-transmission bookkeeping (`fiscal_error`, `fiscal_alerted_at`, `fiscal_credits_refunded_at`).

The allowlist direction is the point. The previous guard was a **denylist of 8 columns**, and it
had silently gone stale: `series` / `series_number` (the myDATA legal identity — `legal_number` was
frozen, these were not), `issued_at`, all five tax-total columns transmitted in `invoiceSummary`,
`document_type`, `branch_code`, the whole transport block that prints on a 9.3, and **`fiscal_mark`
itself** were all editable. `credit_notes` and `delivery_notes` had no guard at all, and nothing
blocked `DELETE`. With an allowlist, a column added tomorrow is frozen by default and whoever needs
it mutable has to say so.

Verified by probe against the live database rather than asserted — changing the total, the series
number, the MARK, a tax total, the issue date or the frozen counterparty, adding a line item, and
deleting the document are all rejected, while recording a payment, attaching the PDF and writing
recovery bookkeeping still succeed.

### The counterparty is frozen too

`invoices.counterparty_snapshot` / `delivery_notes.counterparty_snapshot` record **who the document
was issued to**, captured by `trg_*_freeze_counterparty` the moment the document stops being a
draft. Before this, every document resolved its customer live from `crm_companies`, so renaming a
customer silently rewrote who every past invoice was addressed to.

- Captured by a **trigger, not by `mark_invoice_issued`** — the POS page inserts rows with
  `status='issued'` directly and would never have been snapshotted.
- Stores an **allowlisted** set of fields, not the row: an immutable legal record must not
  accumulate PII (`lead_score`, `marketing_consent`) that nothing reads.
- `capture_counterparty_snapshot` resolves an attached contact **up to its primary company**, the
  same rule as `resolveContactBillingSource`, because that is the identity the document showed.
- Credit notes deliberately have **no** snapshot of their own — they resolve from the invoice they
  correct, snapshot included.
- The **transmission** reads it through `resolveCounterparty` in `_shared/fiscal/invoice-builder.ts`,
  which feeds the snapshot to the same `partyFromCrm` used for live rows, so the billing-identity
  precedence rules exist once and cannot drift between frozen and live documents.
- The **printers** read it through `resolvePrintedCounterparty`
  ([src/modules/finance/invoice-templates/counterparty.ts](../src/modules/finance/invoice-templates/counterparty.ts),
  mirrored to `_shared/finance/invoice-party.ts` by `npm run finance:mirror`). Until 2026-08-21
  they did not: both the React preview and the pdf-lib generator re-read `crm_companies` live, so
  the paper and the envelope could name different parties — a renamed customer rewrote every past
  PDF, a party with a separate billing identity was transmitted under it and printed under its
  visiting address, and a re-homed customer rendered with no name at all.
- A party panel prints **only** fields the allowlist above actually freezes. A field outside it
  (`gemi_number`, `kad_primary_description`) would render on a draft, which reads the live row, and
  vanish the moment the document is issued.

---

## 6b. Editable until a MARK, sent by default, emailed once

- **Edit verdict.** `get_invoice_edit_verdict` / `_invoice_edit_block` derive, in SQL, whether an issued invoice can still change: no MARK, no accepted/offline/awaiting submission, no payments or credits, not self-billed or order-delivered. `update_unfiled_invoice` rewrites header, lines (kept by id) and document taxes in one transaction, keeps legal number, type, series and issue date, re-captures the counterparty snapshot, clears the rejection, and returns and re-takes the stock the old lines moved. The immutability triggers yield only to it (transaction-local flag); direct writes are still refused. `NewInvoiceDialog` has an edit mode (`editInvoiceId`).
- **Auto-send.** `finance_settings.auto_send_to_aade` (default on): the New Invoice box follows it, Mark Issued on a draft and the server `issue_now` path transmit unless it is off; drafts are never sent. The same switch covers issuing a delivery note or credit note (`fiscalAutoSend` / `transmitAfterIssue`); a failed send leaves an ISSUED document, the toast names the half that failed, and the page can retry. A failed invoice send raises the seeded `fiscal_document_rejected` notification.
- **Customer links.** `mint_document_share_token` is the one mint for invoice, credit note, delivery note and order, authorised on workspace capability (or service role); `mint_invoice_pay_token` delegates to it. The `public-document` edge function resolves a token to one document and returns an allowlisted projection of exactly what `buildInvoiceRenderData` reads (no settings credentials, no cost columns) — `publicDocumentAllowlist.test.ts` fails when the builder reads a field the projection does not return. `/d/:token` renders credit notes, delivery notes (movement-only, no money) and orders; `/pay/:token` shows the full invoice under the payment panel. Share-token columns are mutable after a MARK.
- **Automatic emails.** `_emit_document_flow_event` (DB trigger) raises a server-only flow event and a seeded locked `system-default` flow calls `finance-send-document-email`: invoices and receipts on issue, credit and delivery notes when the MARK arrives, sales and purchase orders on confirmation. Once per document (skips when the email log already holds a send); a party with no email is a recorded skip, not a failed run; goods-receipt notes (10.x) are not emailed.
- **Shipping invoice = ΤΔΑ.** An invoice with `has_shipping` on 1.1 / 11.1 carries `isDeliveryNote: true` + `otherDeliveryNoteHeader`; movement-only facts are sent only on a movement document or a ΤΔΑ. Loading/delivery places are structured (street / number / postal / city, `ShipAddressFields` shared with delivery notes); an incomplete or legacy one-line place is refused rather than guessed. `dispatchTime` goes as `HH:MM:SS`.
- **Invoicing delivery notes.** Goods shipped on a 9.3 are invoiced afterwards (Ν.4308/2014 art. 11: by the 15th of the following month). `delivery_notes_to_invoice(uuid[])` turns one or more issued dispatch notes of ONE customer (purpose 1 or 2, not cancelled, not already billed, not via an order that already has an invoice) into one draft invoice, and claims them (`status='invoiced'`, `invoice_id`) in the same transaction; `delivery_note_to_invoice` is its one-note form. Delivery Notes → tick the rows → Create invoice. On transmission the builder sends their MARKs as `multipleConnectedMarks` (refused, not dropped, on 1.6 / 2.4 / 5.1 / 8.4, and refused while a note has no MARK); the PDF lists them under Correlated Documents. Deleting or voiding the draft releases the notes back to `issued`. A note created FROM an invoice keeps `issued` and is not sent as a connected MARK. Novus accepted `multipleConnectedMarks` on 1.1 and 11.1 in the sandbox on 2026-12-18 (it returned XML 101 on every type on 2026-09-27).
- **Who transports an outgoing movement (ΨΔΑ Β1).** `delivery_notes.transported_by` is `own` (our driver scans, we file loading and delivery) or `carrier` (the carrier files them; AADE identifies the filer by its login, so `record_delivery_event` refuses a carrier leg from us). It is set on the delivery note form or under Lifecycle until the first leg exists. What a carrier or customer files lives only at AADE: *AADE Status* on one note and *Check with AADE* on Warehouse → Dispatch (`finance-mydata-delivery` actions `status` / `sync_movements`) read the history back through `import_movement_history`, keyed on AADE's MARK, so repeating it adds nothing. On demand only. A movement whose loading nobody filed two days after its transport date is reported by `fiscal.movement_lifecycle_incomplete`.
- **Receiving supplier movements on the phone (ΨΔΑ Β1, `/warehouse/scan`).** The receiver can only confirm a movement in FULL or reject it (PARTIAL is the carrier's), so a shortage is a COUNT, not a different answer: `confirm_inbound_receipt` records the per-line count (`record_inbound_receipt_counts`) and the ConfirmOutcome leg in one transaction, on the phone and at the desk, and the difference then waits in Warehouse → Inbound for a 10.x receiving note within 15 days. The scan index carries each movement's lines, so counting works offline. A QR that the 05:00 sync has not brought yet is fetched on the spot: `finance-inbound-sync` with `{workspace_id, qr_url}` (needs `movement.record`) asks AADE `GetDeliveryNoteStatus?qrUrl=` for the MARK and pulls just that document with `RequestDocs` `mark`/`maxMark`; it never moves the watermark and skips the paid extraction. When our own vehicle collects a supplier's goods we are the carrier: `record_inbound_collection` records a `RegisterTransfer` leg (actor `carrier`) that must be filed before the receipt. Group QRs: Delivery Notes → tick 2+ transmitted notes → Group QR calls `GenerateGroupQRCode` (`finance-mydata-delivery` action `group_qr`, stored in `delivery_note_qr_groups`); a scanned group is expanded with `RequestGroupQRDetails` and every member is answered as its own leg. AADE does not publish the group URL's shape, so the groupId is tried from each query value and the last path segment; the XML follows the v2.0.2 XSDs.
- **Foreign buyers.** For an export / intra-community buyer the dialog sets lines to 0% (category 7) with the regime's cause (goods: art. 29 = 8, art. 33 = 14; a service line leaves the cause to the operator); intra-community only with a buyer VAT. A hand-set line rate is pinned. Invoices (1.x/2.x) and their credit notes search only businesses (VAT number or `contact_type = company`).
- **KADs.** `finance_settings.business_activities` holds every KAD (ΑΑΔΕ prefill fills all; one primary); `invoices.activity_kad` records a non-default choice and the Activity line prints it.
- **From the count to stock, in one step.** The count is the quantity: `record_inbound_receipt_counts` writes the good units (counted − damaged) onto the document's waiting `warehouse_pending_items`, a trigger does the same for rows prepared later, and `inbound_doc_outstanding` nets count and already-approved rows, so the receive dialog opens at what is really left. `inbound_stock_proposal(doc)` is the one read behind "Put It in Stock" (phone, after the receipt is filed, and Warehouse → Inbound); a person ticks the lines and `bulk_approve_pending_warehouse_items` books them. Nothing is booked by itself, more than was counted good is refused, and a line received through one door cannot be received again through the other. Unit cost still divides by the BILLED quantity. "Everything arrived" on a group QR records every line as counted in full.
- **A collection AADE did not take.** `list_inbound_movements` carries `collection` (recorded / filing / unclear / filed). Until it is filed or withdrawn the receipt is not offered, because AADE takes the legs in order; send again, withdraw and check are on the phone and in Warehouse → Inbound.
- **Van runs.** Warehouse → Dispatch groups issued notes still on their way by transport date and plate (`vanRuns`), with one Group QR per run (2–30 notes) that can be printed. Scanning it offers "All loaded" and "All delivered": one leg per note, filed in turn.
- **Evidence.** `record_delivery_proof` (outcome, recipient, signature, photos; replay-safe on `client_token`) after a delivery, `attach_inbound_photos` on a supplier movement. Files live in `pdf-documents/delivery-evidence/<workspace>/…`, signed on read. It is our own record and is never sent to AADE.
- **Daily routine from 1/1/2027.** (1) The 05:00 sync brings the suppliers' movements; one that arrives earlier is fetched by scanning its QR. (2) At the door: Warehouse → Scan, count every line, photograph damage, confirm or reject. (3) Same screen: tick the lines and add them to stock. (4) Before loading: Warehouse → Dispatch → Van Runs → Group QR; the driver scans it, "All loaded", then "All delivered" with the signature. (5) End of day: Warehouse → Inbound must show nothing Awaiting for goods that arrived, and nothing "Not Filed" or "Answer Unclear". (6) Weekly: Receiving Differences before each 15-day deadline, and Delivery Notes → tick a customer's notes → one invoice. The agent answers the same questions through `manage_receiving` (waiting, differences, uninvoiced_notes, invoice_notes with approval).
- **EN 16931.** A second serialiser over `FiscalInvoiceInput` (UBL 2.1, invoices and credit notes), reached through `finance-invoice-pdf` with `format=en16931`; what the standard cannot express (movement docs, withholding / fees / stamp duty, document-level taxes) is refused with reasons, BR-CO drift is returned as warnings. Inbound: `inbound-structured-fetch` pulls `<viewer>/EN16931` from supplier providers that serve one (invoiceportal.gr and others, through the SSRF guard), stores it as `en16931_ubl` on `delivery_channel = provider_link`, parses it and stores an agrees/differs verdict (`raw.en16931_check`, comparing supplier VAT, totals and MARK — not line count). A fetched file is a pull, counted apart from structured delivery, and never books, receives or moves stock.

---

## 7. Key DB tables

All workspace-scoped; RLS enforces `is_workspace_member` for read and `is_workspace_finance_manager` for write on document tables.

**Documents:** `invoices` (78 cols — `internal_number`/`legal_number`/`series`/`series_number`, `document_type`, `status`, `fiscal_status`, `fiscal_mark`/`uid`/`qr_url`, `subtotal_net`/`vat_amount`/`total`/`amount_paid`/`amount_due`, per-line tax totals, `has_shipping`+movement fields, `pay_token`, `stripe_*`, `project_id`, `invoice_kind`, `pos_session_id`), `invoice_items`, `credit_notes`+`credit_note_items`, `delivery_notes`+`delivery_note_items`, `supplier_bills`, `supplier_credit_notes`(+items).

**Payments:** `payments` (AR cash-in + AP cash-out), `payment_allocations` (M2M to invoices/bills — its insert fires the status-keeper that derives `invoices.status`), `planned_payments`.

**Fiscal:** `fiscal_submissions` (one row per attempt, full payloads), `workspace_fiscal_bindings` (capability → connector), `fiscal_connectors` (registry; currently `novus`), `pos_*` (see [POS doc](pos-retail-system.md)).

**Inbound:** `inbound_documents`, `workspace_inbound_credentials`.

**AADE mirror (read-only, never joined to the above):** `mydata_book_months` (workspace x month x direction, AADE's nine money columns + `doc_count` + `status`), `mydata_book_sync_state` (last attempt/success, covered window, `retry_after_s`). Written only by `finance-mydata-book` under the service role — there is deliberately no client write policy, so nothing in the app can edit what AADE said.

**Config:** `finance_settings` (~80 cols — business identity incl. EN variants, invoice numbering, banking, myDATA defaults, statement/digest schedules, template paths, FX), `finance_branches`, `finance_categories`.

**Views:** `vw_ar_aging`, `vw_ap_aging`, `vw_cash_flow_forecast`, `vw_monthly_pnl`, `vw_finance_parties`, `vw_customer_account_summary`, `vw_supplier_account_summary`, `vw_quote_followup_queue`.

---

## 8. Frontend

Module root `src/modules/finance/` (manifest slug `sales-finance`). Route `/finance` is double-gated: `CapabilityGuard capability="finance.manage"` then `EntitlementGuard moduleSlug="sales-finance"`.

- **Taxes & Contributions** — Planning's `taxes` pane (`?tab=planning&pane=taxes`) and the dashboard's Next Tax Payment tile, both from `get_tax_obligations(ws, from, to, today)`: every `planned_payments` row with an `obligation_kind` (`vat`, `withheld_income_tax`, `efka`, `income_tax`, `enfia`, `other_tax`; the vocabulary is `src/modules/finance/taxObligations.ts`, mirrored to Deno) plus, for VAT periods with no recorded filing, AADE's pre-fill as `to_file` / `not_recorded`. Status is derived in SQL, never stored. Sources: a recorded VAT filing, `hr_post_payroll_to_finance` (stamps `payroll_run_id`, kind and period; HR's Prepare Period writes the slip's `payment_code` onto the run's own rows), or a manual entry with a kind, period and payment ID. `bank_tx_plan_candidates` ranks a plan first when the bank reference carries its `payment_code`. "Read accountant's slip" is `scan-receipt` action `scan_tax_slip` (prompt `extraction/tax_slip_scan`, priced as one `receipt-scan`, schema-constrained output): it returns the slip's figures and writes nothing; the operator checks them, then a VAT slip records the filing and any other slip becomes planned payments. There is no TAXISnet or e-EFKA API for filed returns, debts or payment IDs, so a slip or a hand entry is the only source.
- **Pages**: `DocumentsPage` (Invoices / Credit Notes / Delivery Notes / Supplier Bills / Inbound / Parties / Planning / Reports / Settings), `PosPage` (see [POS doc](pos-retail-system.md)). Record pages on `HubRecordPage`: `InvoiceDetailPage` (`/finance/invoices/:id` — the row's full `InvoiceActionsMenu` in record mode, `FiscalRecordPanel`, `CustomerLinkPanel`, `LinkedRecordsPanel` via `get_linked_records`), `DeliveryNoteDetailPage` (`/finance/delivery-notes/:id`), `CreditNoteDetailPage` (`/finance/credit-notes/:id` and `/finance/credit-notes/drafts/:id`). The rail is declared once in `sections.ts` (Settings' Approvals card now lives under Team).
- **Tabs**: `ReportsTab` (18 report kinds + `AccountingExportCard`), `MydataBookTab` (the read-only AADE book mirror — its own rail entry on purpose, since everything in Reports is derived from *our* tables and this one is AADE's answer), `PartiesTab` (ledgers + send statement), `SettingsTab` (identity, numbering, banking, myDATA defaults, digest/statement schedules, inbound creds, branches, POS terminals, storefront), `PlanningTab` (cash-flow/aging/planned payments), `TimeBillingTab` (see [billing doc](warehouse-and-billing.md)).
- **Services**: `financeService` (single merged service, ~1700 lines — all document CRUD, fiscal, payments, reports, statement, pay, digest, canonical VAT constants), `accountingExportService`, `inboundService`, `mydataBookService`, `posSessionService`, `timeTrackingService`, `warehouseService`, `deliveryNotesService`.

---

## 9. Secrets & environment

| Key | Where | Purpose |
|---|---|---|
| `NOVUS_API_KEY` | `platform_secrets` / env | Master Novus key (one for the platform). Issuer identity comes from each tenant's `finance_settings.business_vat`. |
| `NOVUS_SANDBOX` | `platform_secrets` / env | `'true'` → `provider-dev.timologisi.online` |
| `NOVUS_API_BASE_URL` | `platform_secrets` / env | Override base URL |
| `AADE_MYDATA_BASE_URL` | `platform_secrets` / env | Inbound REST endpoint, default `https://mydatapi.aade.gr/myDATA` |
| `aade_user_id`, `subscription_key` | `workspace_inbound_credentials` (per tenant) | AADE myDATA REST creds (not TaxisNet) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `platform_secrets` / env | Tenant invoice/storefront payments (workspace Connect account via `get_workspace_payout_account`) |
| `CRON_SECRET` | `platform_secrets` / env | `x-cron-secret` for inbound-sync / offline-recovery / digest crons |
| `PUBLIC_APP_URL` | env | Pay links (`/pay/:token`), default `https://app.materialshub.gr` |

Resolution is env-first, DB-second via `resolveSecret()`. Admin manages keys at `/admin/modules?tab=platform-keys`. Note `STRIPE_BILLING_SECRET_KEY` is a **separate** dedicated account for platform SaaS revenue (#200) — see [online-storefront.md §5](online-storefront.md).

---

## 10. Removed: the legacy ERP connector

The legacy third-party ERP connector was **removed entirely (2026-06-07)**: its module folder, edge functions, shared client, API docs, the `push_to_*` path in `finance-issue-invoice`, its `platform_secrets` rows + `modules` row, and all of its columns (0 data rows). It used a single platform-wide API key — architecturally wrong for multi-tenancy (every tenant's pre-invoices would land in the one operator account). Its purpose is fully replaced by the per-tenant Novus → AADE/myDATA path.

---

**Last updated**: 2026-06-09 · Covers #207, #208, #185, #206, #193, #200, #174.

## Invoices from logged time, trip expenses and service visits

`bill_time_entries_to_invoice`, `bill_trip_expenses_to_invoice` and `bill_service_visits_to_invoice`
write a DRAFT whose lines carry `vat_category`, `vat_amount` and, at 0%, `vat_exemption_category`.
The line VAT adds up to the header VAT to the cent. The type follows the buyer: 2.1 for a business and
11.2 for a consumer, or 1.1 / 11.1 when a service visit includes parts. A 0% rate is refused with
`vat_exemption_required` unless the customer record states the reason, and a rate AADE does not have
is refused with `vat_rate_required`.
