# Units of measure & quantity pricing

Buying per m², counting per piece, selling per pallet — and the price breaks that go with it.

## The problem this solves

A 1200×2400 gypsum board is 2.88 m². A supplier may invoice it per square metre, the warehouse
counts it in pieces, and a customer orders it by the pallet. Until this landed, **nothing in the
platform related those three numbers.**

`record_stock_movement(p_item_id, p_direction, p_quantity, …)` takes a bare numeric with no unit.
So did `deliver_order_line`. A supplier line of **288 m² added 288 pieces** to the stock row, and
a dispatch of 28.8 m² removed 28.8 boards. The quantities were off by 2.88× and nothing could
tell: 288 is a perfectly ordinary number, so no CHECK constraint, no typecheck and no integrity
probe could see it. This is the platform's canonical failure shape — a wrong number that is a
valid number.

The two units were *allowed* to differ on purpose (`products.measurement_unit_code` is the
invoicing unit, `warehouse_items.unit` is the counting unit, and "buy by pallet, sell by m²" is a
real trade). What was missing was the factor between them.

## The ladder

`public.product_packaging` holds **only the irreducible facts**, one row per product:

| Column | Meaning |
|---|---|
| `base_unit` | what the product is COUNTED in — what `qty_on_hand` means |
| `pieces_per_box`, `boxes_per_pallet` | supplier packaging; not derivable from anything |
| `m2_per_piece_override`, `kg_per_piece` | escape hatches for when geometry can't answer |

Everything else is **derived in SQL** and never stored:

- `product_m2_per_piece(product)` — from the product's own dimensions
  (`products.metadata.dimensions[0]`, falling back to the stock row's parsed millimetres), or the
  override. NULL means a piece↔m² conversion is *not possible* for this product.
- `get_product_uom(product)` → `{ base_unit, factors, m2_per_piece, pieces_per_pallet, m2_per_pallet, … }`.
  `factors[unit]` is **how many base units are in one of that unit**.
- `convert_to_base_unit(product, qty, unit)` — the one conversion entry point.

TypeScript formats, SQL derives. There is no second place to type 2.88.

> **A unit absent from `factors` cannot be converted, and that is not the same as 1:1.**
> `convert_to_base_unit` returns NULL, `convertToBase` in [src/lib/uom.ts](../src/lib/uom.ts)
> returns `null`, and every caller must refuse rather than default. A silent 1:1 fallback *is*
> the bug. [tests/unit/uom.test.ts](../tests/unit/uom.test.ts) pins it.

### A rounding trap worth knowing

Factors are stored to 12 decimal places and rounding happens **once, on the result**. Rounding
the reciprocal first (1/2.88 to 6 dp) and then multiplying by 288 gives **99.999936 boards**. The
first implementation did exactly that.

## Where conversion is applied

Deliberately narrow — at the two points where a unit is actually *stated*, not as a blanket
rewrite of every stock movement:

1. **Inbound / expense intake.** When a document line's unit differs from the target stock row's
   unit, `ReceiveToWarehouseDialog` converts and **says so** in the result toast ("288 m² → 100
   pcs"). When the units differ and no factor exists it **refuses the receipt** and names the
   product to fix. Silently receiving the wrong count is the failure being prevented; a blocked
   receipt is recoverable.
2. **Pricing.** A break quoted per pallet is restated per the product's price unit by the
   resolver, so callers never mix units themselves.

Ordinary movements (manual issue, transfer, adjust) are untouched: they are entered in the stock
row's own unit, so there is nothing to convert.

### How many tiles — one derivation

`tile_line_quantity` (SQL) is the one answer to "how many tiles/boxes to order" for an area. The
quote-line tile calculator passes the line's size, and box size is read per size through
`product_pack_coverage` (an estimated box size is flagged). The agent's `plan_tile_installation`
takes a product (and size) plus rooms — stated sizes, areas read off an attached floor plan and
confirmed by the user, or the rooms confirmed on a project's floor-plan drawing — and takes its
order quantity from the same function; the guide engine supplies only adhesive, grout, spacers and
the laying steps. The visualizer's installation studio and the guide page show `computeCoverage`
(coverage, not an order quantity) with the workspace's per-pattern cutting allowance.

## Quantity discounts

`public.product_price_breaks` — "from 5 pallets, 15% off" or "from 5 pallets, €450 each".

A break is stored in **whatever unit the seller thinks in** and compared against the order after
both sides are converted to base units, so a threshold of *1 pallet* correctly fires on an order
of *288 m²*. A break whose unit cannot be converted for that product simply never matches — it is
never treated as base units, which would make "5 pallets" fire at 5 pieces. The UI shows the
threshold restated in base units, or says the break will never fire.

Resolution happens inside **`get_product_price_for_workspace`** — the same function quotes,
orders, the POS and the agent already call. A break is one more source in the existing discount
ladder, not a second pricing path.

### Precedence — discounts do not stack

| Source | |
|---|---|
| `customer_factory` | this customer's discount on one factory (with a category: the narrower row wins) |
| `customer_category` | this customer's discount on a category, nearest ancestor first |
| `customer_override` | the customer's one general discount |
| `level_category` → `level_all` → `level_default` | the customer's pricing tier |
| `quantity_break` | a percentage break, applied when it beats the above |
| `quantity_break_price` | a fixed unit price — **replaces** the computed sell outright |

A customer on 10% ordering a pallet that carries 15% pays **15%, not 23.5%**. The resolver takes
whichever is better for the buyer and reports which won in `discount_source`, because "why is
this price what it is" has to stay answerable. `price_unit` and the matched `price_break` come
back in the payload too.

### Quantity and unit travel together, or not at all

`get_product_price_break` resolves the threshold with
`coalesce(convert_to_base_unit(product, qty, unit), qty)`. A quantity passed **without** its unit
therefore does not fail — it falls back to the raw number and is compared against a threshold expressed
in base units, so "5 pallets" matches a break meant for 5 pieces. Every call site builds its
`p_quantity` / `p_unit` pair as one spreadable object that is `{}` when the unit is missing, and
[tests/unit/pricingChain.test.ts](../tests/unit/pricingChain.test.ts) fails the build if the two are
ever separated. A product with no `metadata.unit` consequently gets no break — silently, and correctly.

Whichever rung priced a line is recorded on it: `quote_items.price_source` and (since #332)
`order_items.price_source`. It is **evidence, never an input to money** — but without it no probe could
ask whether a configured break had ever actually reached a document, which is what
`finance.quantity_breaks_never_fire` now watches.

## Markup — cost becomes retail

Before any discount there is a **markup ladder**, and it has exactly one implementation:
`public._pricing_markup_ladder`. `_pricing_retail` is now only *"a pinned `product_prices.list_price`,
else the ladder"*, and the two preview entry points call the same function rather than a copy of it.

| Rung | `pricing_rules.scope` | matched on |
|---|---|---|
| 1 | `product` | the product itself |
| 2 | `brand` | `products.brand_company_id` |
| 3 | `supplier` | `products.supplier_company_id` |
| 4 | `category` | `products.metadata->>'material_category'`, nearest ancestor first |
| 5 | — | `finance_settings.default_markup_pct` |

Each rung is either a fixed `sell_price` or a `markup_pct` on cost; the first match wins outright.
Supplier sits **below** brand deliberately: a brand is what the customer is buying, a supplier is only
who we happen to buy it from, and the same brand arriving through two distributors should not move the
shelf price.

Editors are one card per rung under *Finance → Settings → Pricing* — `PricingRulesCard`,
`BrandMarkupCard`, `SupplierMarkupCard`. The scope vocabulary exists in three places at once (the
`pricing_rules_scope_check` CHECK, the `PricingRuleScope` union, and one card each), which is why
[tests/unit/pricingChain.test.ts](../tests/unit/pricingChain.test.ts) pins all three together: `brand`
was in the resolver and in the UI but **not in the CHECK** for months, so every brand-markup save
raised a constraint violation and that rung could never hold a row.

### Asking the ladder before a product exists

Two RPCs expose it so no caller ever re-implements a rung:

- `preview_pending_item_sell_price(pending_item_id, cost, material_category, manufacturer)` — the
  invoice queue's suggestion. For a matched line it prices the real product; for a new one the last
  two arguments are what makes the **brand** and **category** rungs reachable at all.

  They were added on 2026-08-20 because both were hardcoded `NULL` — along with the brand argument
  in `warehouse_intake_lines` — so a new product could only ever match the supplier rung or fall
  through to the workspace default. An EGGER worktop reported *"No pricing rule matches and the
  workspace default markup is 0% — this would be sold at cost"* while a `brand` rule for EGGER sat
  in the table unreachable. Worse, approval called `_pricing_retail` on the product it had just
  written, and *that* reads `metadata->>'material_category'` and `brand_company_id` off the row — so
  the preview and the approval could reach different rungs and show different numbers. Measured
  against the live functions: rung `unpriced` at €53.60 became rung `brand` at €76.11, and approval
  produced €76.11. Guarded by the "intake preview passes the maker and the material category" case
  in [tests/unit/pricingChain.test.ts](../tests/unit/pricingChain.test.ts).

  The brand rung also needs `products.brand_company_id`, which nothing on the intake path ever set.
  Approval now resolves it from the maker with **`_brand_company_match`** — the SELECT half of
  `resolve_brand_company`, split out so intake can match without minting. `resolve_brand_company`
  find-or-CREATEs, which is right for catalog ingestion (a PDF names its own maker) and wrong for a
  free-text field on an invoice line, where the value is as likely to be a typo, an abbreviation or
  the distributor. A maker the CRM does not know stays unresolved, and the queue says so with an
  "Add … as a manufacturer" action that goes through the usual duplicate probe.
- `preview_markup_ladder_price(workspace, cost, …)` — the generic form, used to seed the
  receive-to-warehouse form.

**Never fetch a markup policy and apply it in TypeScript.** Three copies of `cost × (1 + margin/100)`
existed at once — one reading `finance_categories.margin_pct` (a *second* markup system, keyed on the
accounting taxonomy; now dropped), one in the browser, one seeding from `default_markup_pct` alone.
All three produced a valid number, so nothing complained. Arithmetic on a markup the **operator typed**
is fine; fetching the policy is not.

## Factory price lists, customer terms and the cost floor

Three facts, one place each:

- **What we pay.** `kb_price_rules` holds our discount on a supplier's price list (`supplier_discount_cascade`,
  steps in order). A rule with `is_default` is the operator's own whole-list or whole-supplier discount; an item
  rule still wins over it. `resolve_purchase_prices` turns list price and steps into our net cost.
- **What we sell for.** `factory_price_terms` says per factory whether retail is the factory's list price or our
  cost plus the factory margin (the `brand` rung above), and which price level we buy at when a list prints
  several. `apply_factory_prices` saves cost and retail on the products. It only fills a size with exactly one
  matching price: several matches come back as `choose`, and a price typed by a person (`price_list_applied =
  false`) is never overwritten. Changing a discount re-applies only the rows that came from the list.
- **What a customer gets off it.** `customer_price_terms` holds one discount per factory and/or category for a
  CRM company, a CRM contact, or a sub-account. `_party_discount` is the one resolver.

**Cost is never a selling price.** A product with a cost and no margin, no list price and no rule has **no**
price (`rung = 'unpriced'`), not a price equal to cost. With *Block selling below cost* on
(`finance_settings.negative_margin_policy = 'block'`) a discount stops at our cost (`held_at_cost`), and the
`quote_items` price floor trigger refuses a typed price below it. The floor is per line: the paid-upfront
discount on a whole quote is not part of it.

Screens: *Finance → Settings → Pricing* (Factory Price Lists), the *Price Lists* section of a supplier in the
CRM, the customer's *Commercial* section, and *Discounts* on a sub-account in the Network page. Agent tools:
`factory_pricing`, `customer_discounts`. Guarded by
[tests/unit/priceTerms.test.ts](../tests/unit/priceTerms.test.ts).

## Supplier minimums (MOQ)

`supplier_products.moq` is the supplier's minimum. Whether it *bites* is a property of the product:
**`products.enforce_moq`**, `NOT NULL DEFAULT false`.

- **Off (the default)** — the MOQ is information. `resolve_sourcing_options` still reports `meets_moq`
  so the operator can see the order may be refused, and nothing changes the quantity.
- **On** — `raise_cover_purchase_orders` and `reorder_warehouse_item` round the quantity up to the next
  multiple, **and say so**: `moq_rounded` / `quantity_requested` / a `rounded[]` array, surfaced as
  *"Rounded up to 50 (supplier minimum 50)"*. A purchase order that quietly buys more than the operator
  asked for is its own bug.

`finance.moq_enforcement_mismatch` reports a confirmed purchase line whose quantity is not a multiple
of an enforced MOQ. The inverse — "rounded while the flag is off" — is deliberately **not** checked: a
quantity that happens to be a multiple of the MOQ is not evidence of rounding.

## Who can edit it

**Packaging & units** sits on the product modal's *Fiscal & Customs* tab (next to the invoicing
unit it relates to); **Quantity discounts** on the *Pricing* tab. Both follow the visibility
matrix in [warehouse-and-billing.md](warehouse-and-billing.md#who-sees-stock-on-the-product-record).
Writes require `is_workspace_finance_manager` at the RLS boundary.

## Integrity

`stock_unit_mismatch` fires when a product is invoiced in one unit and counted in another **with
no conversion between them** — the exact state in which document quantities move stock 1:1. It
does not fire merely because the units differ, which is legitimate.

## The unit of sale belongs to the piece (#580)

A tile series sells its field tiles per m² and its skirting, steps, trims and mosaic sheets per
piece, per metre or per sheet. Before #580 a product held one unit for the whole series, so a step
was quoted per m² and, with no step price of its own, at the field tile's per-m² price. Both are
valid numbers, so nothing raised.

- **Piece Type** (`piece_type`, identity axis for tiles, wood and vinyl) names the piece on the
  line. `Field` is the main piece; every other value is a special piece
  (`piece_type_is_special`).
- **Units by Piece Type** (`metadata.piece_units`, e.g. `{"Skirting": "pcs"}`) holds only units the
  supplier printed. Both fields' hints reach the extraction prompt through the field registry.
- **`product_sale_unit(product, variant_key, workspace)` is the one derivation.** Order: a price
  row keyed to the exact variant → for a special piece, its `piece_units` entry, else **NULL
  (`not_stated`)** → the product-wide price row → `metadata.unit` → packaging → `pcs`. A special
  piece never falls through to the field unit. A product whose only piece type is special is
  treated as that piece even when the line names no piece.
- **A special piece prices only from rows keyed to it.** `get_product_price_for_workspace`,
  `_pricing_cost` and `_pricing_retail_explain` skip the product-wide row and `products.cost` for
  it, so an unpriced step is `unpriced`, never the field tile's price. The resolver returns
  `price_unit`, `unit_source` and `piece_type`.
- **Geometry and stock follow the variant.** `product_m2_per_piece(product, variant_key)` uses the
  variant's own size (a field tile's too, not the series' first size), `get_product_uom` /
  `convert_to_base_unit` take the variant, a special piece is counted in its own unit with none of
  the field packaging, and `_resolve_warehouse_item` opens its stock row in that unit.
- **Line writers ask SQL.** Quotes, orders, invoices and the agent's quote tool set the line unit
  from `product_sale_unit`, never from `products.metadata.unit`; a not-stated piece leaves the unit
  blank for the operator. Lists and the quote PDF show the line's own `custom_unit`.
- `quote_items` is unique per **(quote, product, variant)**, not per product, so a quote can carry
  a series' tiles and its skirting as two lines.

Probes: `catalog.special_piece_line_unit` (critical — a piece line in the wrong unit, or carrying
m² when its unit is not stated), `catalog.special_piece_unit_not_stated` (warning) and
`catalog.special_pieces_untyped` (info — the product's own SKU list names special pieces its Piece
Type does not). Guarded by [tests/unit/unitOfSale.test.ts](../tests/unit/unitOfSale.test.ts).

## Product feeds never sell a square metre as an item

`product-feed` asks `product_feed_unit_facts(workspace, rows)` for each row's
`product_sale_unit` and its `product_pack_coverage`, and `feedOffer` (`_shared/commerce/feed-render.ts`)
decides what may be advertised:

- **Counted units** (pcs, box, set, pallet) are listed at their own price everywhere.
- **Google** gets the price with `unit_pricing_measure` / `unit_pricing_base_measure`: per m² as
  `1 sqm`, or per box as `<m² per box> sqm` when the box size is confirmed.
- **Skroutz / BestPrice** have no unit field, so an m² product is listed at its **box** price, and
  only when the box size is confirmed (an estimated box size does not count). Otherwise the product
  is withheld, never listed at a guessed box size.
- A row with no stated unit is withheld from every feed.

Withheld rows are counted in `product_feeds.last_gaps` under `unit_not_stated`, `unit_no_box` and
`unit_per_measure`. The feed card on Sales Channels shows them by name. Guarded by
[tests/unit/feedUnitOfSale.test.ts](../tests/unit/feedUnitOfSale.test.ts).

## A caution about the resolver's caller gate

`get_product_price_for_workspace` is SECURITY DEFINER and distinguishes a *buyer* payload from a
*seller* payload (which carries `cost_basis` and margin). Getting that gate right took three
attempts, recorded here because the trade-off is not obvious:

1. `(auth.uid() is null) => member` let an **anonymous** caller ask for the seller audience and
   receive cost and margin.
2. Demoting every NULL-uid caller fixed that — and also demoted **service-role** callers, which
   share the NULL uid. `quote-tools` and `finance-customer-documents` both ask for `'seller'` and
   read `suggested_sell` / `cost_basis`; they would have started writing NULL prices onto quote
   and invoice lines. A silent zero introduced by a security fix is worse than the hole.
3. `current_user` cannot be used at all: inside a SECURITY DEFINER function it is the function
   **owner**, not the caller.

The shipped version detects *anonymity* from `request.jwt.claims` and denies only that; every
other caller keeps its previous behaviour. The real control is that `anon` holds no EXECUTE
grant — the claim check is the second layer so a future re-grant cannot quietly reopen it.

## Not built

- **Unit-aware `record_stock_movement` / `deliver_order_line`.** Both still take a bare numeric.
  Intake now converts before calling them, but a dispatch whose document unit differs from the
  stock unit is still 1:1. That is the next step, and it needs the order and delivery-note paths
  to carry a unit through.
- **AADE codes for box/pallet.** `UNITS` gives them `mydataCode: null` by design; a line must be
  converted to a coded unit before transmission, and nothing enforces that yet.

## The product Pricing tab

One card holds **Our Cost**, **Retail Price** and the margin, for the whole product or one size.
`save_product_price` writes it: the product-wide cost lands on `products.cost`, a size's cost on
`product_prices.cost_basis`, and an untouched half is left alone so a markup-derived retail is never
pinned by accident.

- **A price saved for a size covers every line of that size**, whatever colour the line names
  (`_variant_key_covers`, most specific row first). A special piece is priced only by a row naming
  that piece type. A size with its own cost but no retail keeps the product's fixed retail.
- **Supplier Price List** comes from `product_supplier_prices`: rows of the product's factory matched
  by code, then name, then size, priced by `resolve_purchase_prices`. Net is our cost; the printed
  list price is the suggested retail. Picking a row fills the card and saves nothing.
- **A purchase price is never a selling price.** `PriceLookupDrawer` takes `purpose`; on a sale it
  warns that the figure carries no margin.
- **A customer sees their own price.** `get_catalog_prices_for_workspace` finds the party from the
  confirmed login (`_viewer_customer`), never from an argument. A product priced only per size shows
  the lowest with "From".

Fiscal fields nobody filled in are offered by `suggest_product_fiscal`, each with its source, and
stored only on save. A TARIC code is offered beside the field and never prefilled.
`get_product_warranty` states the warranty and which rule gave it, in the order `brand_cover_months` uses.
