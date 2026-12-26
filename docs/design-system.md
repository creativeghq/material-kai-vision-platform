---
type: Reference
title: Design System
description: How every screen of the platform looks and behaves, and what a redesign may not touch.
timestamp: 2026-12-26
status: active
---

# Material KAI Vision Platform: Design System

> **Single source of truth for visual decisions.** Change a token here, it changes everywhere.
>
> **Live specimen: [`/design-system`](../src/pages/DesignSystemPage.tsx)**, every surface below with the
> real components and tokens, plus switches for dark/light, the three accents and the new design.
> When this file and that page disagree, the page is right and this file is stale.

---

## 0. Where the redesign stands (#703)

This document describes the **2027 look**. Its values live in
[src/look-2027.css](../src/look-2027.css) under `html[data-look='2027']` and are off by default. The
operator turns them on in Profile → Appearance → New Design Preview, for that browser only. Until it is
approved, everyone else sees the values in `src/index.css`.

On approval the values move into `index.css`, and the preview switch, the `data-look` attribute and
`look-2027.css` are deleted in the same change.

**The rule that makes this work:** a component never knows which look is on. It reads a token
(`--table-head`, `--nav-active`, `--radius-panel`), and the look sets the token. Do not write
`data-look` in a component, and do not hardcode a value from this page.

### What a redesign may not touch

| Locked | Meaning |
|---|---|
| **Top menu, Apps launcher, phone bar** | Same items, order, gates and names. Source: `src/config/nav-items.ts`. |
| **Agent Hub** | Chat, canvas, inspector, toolkit picker and composer keep their places and behaviour. |
| **Inbox** | Folders, conversation list, conversation and details rail keep their places and behaviour. |
| **Names and logo** | JARVIS, every menu, tab and section name, `mh-logo.png` / `mh-logo-white.png`. |
| **Functions** | Every action, field, filter, tab and `?tab=` link a page had, it still has. |

---

## Table of Contents

1. [Colour](#1-colour)
2. [Surfaces and shape](#2-surfaces-and-shape)
3. [Typography](#3-typography)
4. [Spacing and density](#4-spacing-and-density)
5. [Primitives](#5-primitives)
5b. [Icons](#5b-icons)
6. [Patterns (the `hub/` library)](#6-patterns-the-hub-library)
6b. [Empty states](#6b-empty-states)
6c. [Forms](#6c-forms)
7. [The three screen archetypes](#7-the-three-screen-archetypes)
8. [Navigation](#8-navigation)
8b. [Phone](#8b-phone)
9. [Do / Don't](#9-do--dont)
10. [New page checklist](#10-new-page-checklist)
11. [Image optimization](#11-image-optimization)
12. [Reference files](#12-reference-files)

---

## 1. Colour

Two **modes** (`html.dark` / `html.light`) × three **accents** (`html[data-accent='green'|'blue'|'orange']`),
owned by `ThemeContext` and saved per user. Six combinations, and every surface must work in all six.
**Orange on dark is the reference**: design there first, then check the others.

**One accent, and it means something.** Orange marks what to press, where you are, and what needs you.
Everything else is neutral. A second bright colour on a screen is a mistake, with one exception: red for
an error, a failure or a delete.

### Core tokens (orange accent)

| Token | Dark | Light | Meaning |
|---|---|---|---|
| `--background` | `0 0% 8%` | `36 33% 97%` | The page. One flat colour. |
| `--card` | `60 1% 12%` | `0 0% 100%` | A panel. |
| `--surface-sunken` | `60 1% 10%` | `37 35% 95%` | Toolbars and footers inside a panel. |
| `--surface-hover` | `60 1% 15%` | `37 35% 94%` | Hover on a row or a pressable panel. |
| `--tile` | `60 2% 17%` | `37 33% 90%` | Icon tiles, plain tags, the track of a joined switch. |
| `--table-head` | `60 3% 18%` | `36 33% 82%` | The header band of every table. |
| `--hairline` | `60 2% 21%` | `37 27% 83%` | **Every** rule and border. |
| `--primary` | `15 63% 60%` | `15 63% 44%` | The accent. |
| `--foreground` | `45 12% 93%` | `29 37% 12%` | Text. |
| `--muted-foreground` | `48 4% 62%` | `31 16% 36%` | Captions, secondary text. |

### Part tokens

Each names one part of one component, so a look can change it without touching the component:
`--nav-active`, `--nav-active-foreground`, `--segment-active`, `--segment-active-foreground`,
`--table-head-foreground`, `--section-icon`, `--cell-link`, `--delta-good`, `--text-failed`,
`--mark-neutral`, `--mark-attention`.

### Rules

- ✅ `bg-card`, `bg-tile`, `text-muted-foreground`, `border-hairline`, `bg-surface-sunken`
- ❌ `bg-gray-800`, `text-white`, `border-white/10`, `#1f2937`: wrong in most themes by construction.
- ❌ **Off-scale opacity** (`bg-white/8`, `border-white/12`): compiles to nothing. Use a token, or
  `bg-primary/[0.08]`.
- A raw palette shade is always a light/dark **pair**, and its contrast is measured, not judged by eye.
- **Never colour alone.** A tag carries a word, a change carries an arrow, a failed field carries text.
  A rising number is not automatically good: see `upIsGood` on `HubStatTile`.
- Text needs 4.5:1. [tests/unit/look2027.test.ts](../tests/unit/look2027.test.ts) measures the pairs
  above in all six themes.

---

## 2. Surfaces and shape

```
page      bg-background       flat, no gradient, no texture
panel     bg-card             + border-hairline + --radius-panel (20px)
sunken    bg-surface-sunken   inside a panel: toolbar, footer
```

**A panel is separated by a hairline, not a shadow, and does not move on hover.** Shadow
(`shadow-overlay`) is only for what really floats: dropdown, popover, dialog, sheet, toast. A panel that
is itself pressable gets `panel-interactive`.

```tsx
<Card>…</Card>                              // the primitive
<div className="dashboard-card">…</div>     // the CSS class, identical material
<div className="panel-interactive …">…</div>// a panel you click through on
```

| Token | Size | For |
|---|---|---|
| `--radius-xs` | 4px | tag, checkbox |
| `--radius-sm` | 9px | button, input, select, joined switch |
| `--radius-md` | 10px | small boxes inside a panel (`rounded-md`, `rounded-lg`) |
| `--radius-lg` | 14px | dropdown, popover |
| `--radius-xl` | 18px | dialog, sheet |
| `--radius-panel` | 20px | panel, table container, stat tile |
| `rounded-full` | | avatars, dots, status pips, and nothing else |

A hand-written panel uses `rounded-[var(--radius-panel)]`, or better, `<Card>`.

---

## 3. Typography

**Geologica** for everything, page titles included, with Averta as the fallback. Self-hosted from
`public/fonts/` with Latin, Greek and Cyrillic files, weights 300–700.

- Until approval the current look keeps Aleo for page titles and Averta for the rest.
- While Aleo is in use, `--font-display` is `'Aleo', 'Averta', Georgia, …` and **Averta stays second**:
  Aleo has no Greek.
- **The display face never renders a string from the database.** Fonts match per character, so a name
  mixing scripts would change face mid-line. `PageHeader` takes `recordTitle`; an `h1`/`h2` holding a
  record name takes `font-sans`.

### Casing

A **name** on screen is Title Case: field label, table column, dropdown option, tab, section title,
and every platform vocabulary row in the database ("Product Sales Income"). A **button**, menu
action, empty state or message is sentence case ("Add product", "No invoices yet"). Small words
stay lowercase inside a name; acronyms, units and `(optional)` keep their own form.
`scripts/lib/labelCase.mjs` is the one definition. It leaves RPC arguments, stored error messages and
HTTP headers alone: `p_description`, `error_message` and `user-agent` are not names on screen, even
when they look like one. A stored value shown on screen goes through `labelizeValue` or `humanizeLabel`.

### Scale

| Role | Token | Size | Weight |
|---|---|---|---|
| Page title | `--text-page-title` | 26–38px, by screen width | 500, `PageHeader` only, one per screen |
| Section | `--text-section-title` | 21px | 500, `SectionHeader`, always with an icon |
| Panel title | `--text-panel-title` | 19px | 500, `CardTitle`, do not override its size |
| Body | `text-sm` | 15px | 400 |
| Caption, label | `text-xs` | 13px | 400–600 |
| Tag | `--text-tag` | 14px | 500 |
| Table header | `--text-table-head` | 14px | 600, **never uppercase** |

Weight is the hierarchy. There is no global weight override; do not add one. **An active state never
changes weight** in a horizontal row, because a heavier label pushes everything after it.

---

## 4. Spacing and density

Page padding 24px (12px on a phone), grid gap 16px, panel padding 24px (18px on a phone), table
cell 16px × 14px, table header 46px tall.

**Control height is 36px** (`h-9`): button, input, select. `sm` is 32px, inside a table row. `lg` is 40px,
for a page's single main action.

---

## 5. Primitives

`src/components/core/ui/*`, Radix + CVA.

### Button

| Variant | Use |
|---|---|
| `default` | The **one** main action on a screen. Solid accent. |
| `secondary` | Its partner. Accent outline. |
| `outline` | Everything else. |
| `ghost` | Icon buttons, row and toolbar actions. |
| `destructive` | Delete or void. Solid, and rare. |
| `link` | Inline text action. |

- **An icon before the label**: `<Button><Plus /> Add product</Button>`. The icon says what the action
  does, not what the page is about. Guarded by `look2027.test.ts`: the recorded count per file only falls.
- **Only as wide as its label.** Never `w-full` in a card or a toolbar. A full-width button belongs in a
  phone sheet or a sign-in form.
- Two solid buttons on a screen means one of them is wrong.

### Tag (`Badge`)

**A tag must never look like something to press.** A status is a small coloured square and plain text:
no box, no fill, no border.

| Variant | Mark | Meaning |
|---|---|---|
| `success`, `info` | neutral | Fine, nothing to do. |
| `warning`, `medium` | orange | Needs you. |
| `error`, `high` | red, red text | Failed, rejected, lost. |
| `neutral`, `low` | neutral, muted text | Quiet: draft, archived. |
| `secondary`, `outline` | none, soft tile | A category or a count, not a status. |
| `default` | solid accent | A count on a menu item, nothing else. |

A tag that already holds an icon colours the icon instead of adding a square.

### Input / Select / Textarea

Identical height, radius, fill, border and focus. Focus is an accent border plus a 3px accent halo.

### Checkbox

Neutral outline when unchecked, accent fill when checked, and a **dash, not a tick, when indeterminate**:
"some rows" and "all rows" must not look the same just before a bulk delete.

### Tabs

**Underline, platform-wide**, from `index.css` on `[role="tab"]`: accent line, normal text colour, same
weight as the others. Never a filled pill, which is what a button looks like. A vertical list gets the
marker on its leading edge.

### Table

Header band in `--table-head` with dark, semibold text · hairline row separators · no zebra stripes ·
right-aligned `tabular-nums` for numbers · an explicit empty state · `—` for a missing value. Every table
gets the band, hand-written ones included; a document preview (`.document-surface`) is exempt.

The first column carries what identifies the row: an icon, or the picture of the material.

**Every table scrolls horizontally.** `<main>` is `overflow-x-hidden`, so a table wider than the
viewport is not pushed off-screen — it is CLIPPED: the right-hand columns are simply absent, with no
scrollbar and no swipe to recover them. On a phone the column that goes is usually the money.

- The `<Table>` primitive carries its own scroller. Use it and there is nothing to do.
- A hand-rolled `<table>` goes in `<div className="table-scroll">` (index.css).
- Never wrap either in `overflow-hidden`.
- `.table-scroll` also pins `thead th` to one line. That half is not cosmetic: without it the browser
  resolves the overflow by wrapping every header into three lines, so nothing overflows, no scrollbar
  appears, and the table "fits" while being unreadable.
- If the table already sits in a `max-h-… overflow-y-auto` box with a sticky header, put
  `table-scroll` on THAT box rather than nesting a second scroller inside it — a nested scroll
  container re-parents the sticky `<thead>` to a box with no height and silently kills it.

Guarded by [tests/unit/responsiveTableOverflow.test.ts](../tests/unit/responsiveTableOverflow.test.ts).

### Joined switch (`HubSegmented`)

One control for two to five views of the **same** list, and for a short set of filters. Not a tab (which
changes the section) and not a button. A soft track with the selected part filled in the text colour, so
it never competes with the orange button beside it. It sits next to what it scopes, and each part takes an
icon when the words alone are slow to tell apart.

### Section rail

A settings/section rail is a COLUMN on `lg`+ and a horizontal strip below it. Both `HubSideNav` and a
vertical Radix `TabsList` carry **`.section-rail`**, which is the whole mobile behaviour: one
swipeable row of content-width chips, group captions hidden, the active chip scrolled into view, and
a fade on whichever edge still has sections on it (`useStripAffordance` stamps `data-overflow`).

Without it a rail on a phone is 11–19 full-width rows stacked above the page, so the section the
reader selected renders below the fold and the page reads as empty — which is exactly how it was
reported. `flex-wrap` is the same bug with fewer rows.

The collapse breakpoint is `lg`, in the CSS **and** in the utilities. A rail that goes `sm:flex-col`
spends 640–1023px with the media query forcing a row and the utilities asking for a column.

**One rail per screen.** A rail is *the page's* section nav, so a second one beside it gives the
reader two columns of navigation that each claim to say where they are — and the page header
describes only the outer one. Profile → Websites opened a site's 23-section rail next to the
profile's own fourteen, under a band reading "My Profile · Manage your account, credits, and
billing". The fix is never a third nav:

- A drill-down into a **record** becomes its own page. A website is `/websites/:id`, with the domain
  in the `PageHeader` (`recordTitle` — a stored string, and Aleo has no Greek) and breadcrumbs back
  to the list. The rail it carries is then the only one on screen.
- A **settings section** with a handful of panes uses `HubTabNav`, the horizontal underline strip.
  Schedule (3) and Social Accounts (up to 11) went that way.

Flattening a grouped rail into a strip drops the group captions, so any label that relied on its
caption to be unambiguous has to say its own subject: Social Accounts has two analytics panes, and
one of them is now "WhatsApp analytics".

A horizontal tab strip above a rail is *not* this bug — the CRM record pages put their sub-rails in
mutually exclusive `TabsContent` panes, so one is ever on screen. Guarded by the "a rail never
contains another rail" case in
[tests/unit/responsiveTableOverflow.test.ts](../tests/unit/responsiveTableOverflow.test.ts), whose
exemption list is shrink-only with a reason per entry.

---

## 5b. Icons

An icon is there so a reader can recognise a row before reading it. The whole
set in use, together: `/design-system` → Example Screen.

- **Section titles** carry an accent icon (`SectionHeader icon`, or the icon in a `CardTitle`).
- **Rows in a list or feed** carry a neutral icon in a soft tile: 36px, `HubIconTile`, no border, so it cannot
  be mistaken for a button. The icon says what KIND of thing the row is.
- **Orange in a row only when it needs you.**
- **One thing, one icon, everywhere.** Before picking one, look at how the same thing is drawn in
  `nav-items.ts`, `searchKinds.ts` and the activity feed, and reuse it.
- `lucide-react` only, 16–18px in rows and buttons, 20px in titles. No emoji.
- A decorative icon is `aria-hidden`; an icon-only button has an `aria-label`.
- Where the row is about a material, its picture replaces the icon.

---

## 6. Patterns (the `hub/` library)

`src/components/core/hub/` holds what the primitives compose into. The split matters: a `<Table>`
cannot know that money aligns right, that a filtered-empty list must not offer a create button, or
that a record page has three columns with three different jobs. Those rules live here, once.

| Component | What it is |
|---|---|
| `HubToolbar` | The sunken band above a list: search left, filters left, actions right. |
| `HubFilterSelect` | A filter chip. **Turns accent when active**: a list showing 3 of 400 rows otherwise just looks like a list with 3 rows. |
| `HubDataTable` | Selection, sorting, skeleton rows, empty state, footer band. Generic over the row type. |
| `HubCellLink` / `HubCellEmpty` | The one accent entry point per row; and the em dash that says "no value" rather than "render failed". |
| `HubRecordLayout` | The three-column record shell. |
| `HubRecordIdentity` | Avatar + name + role + quick actions, top of the left rail. |
| `HubPanel` | A rail panel, optionally collapsible. 12px semibold header — a record page carries 8–12 of these. |
| `HubProperty` / `HubPropertyList` | Stored fields. Stacked by default: a side-by-side pair in a 300px rail truncates every email address. |
| `HubTimeline` + `Group` + `Item` | The activity feed. Grouped, because 200 undifferentiated events answer "what happened here" with "everything, equally". |
| `HubIconTile` | The soft square that says what kind of thing a row is. See §5b. |
| `HubStatTile` / `HubStatGrid` | KPI tile with a meaning-coloured delta; auto-fitting grid (no orphan tile on the last row). |
| `HubSideNav` | The settings / section rail. Active row = tint + leading accent bar. Below `lg` it is a horizontal strip, not a column — see §5, Section rail. |
| `HubTabNav` | Underline tabs for routes and saved views. Route tabs are real `<a>`s — middle-click and ⌘-click are how people use a tab strip. |
| `HubSegmented` | Two or three views of the SAME list — customer side vs supplier side, all vs mine, EN vs GR. **Squared, and the selected segment's radius matches the track's.** |
| `HubEmptyState` | Two variants, because "you have none" and "your filters excluded all 4,000" need opposite offers. **Always pass `action`** — see §6b. |

---

## 6b. Empty states

**An empty surface must offer the way out of being empty.** This is the most common defect in the
platform's UI, and the most invisible one: the text is correct, the component renders, the types
are fine, and the screen only looks wrong to somebody who has no data — which is never the person
writing the code and rarely the person reviewing it.

`ContractsSection` rendered a bare `No contracts yet.` eight lines below its own `canCreate` and
`openCreate`. The button the user needed was in scope the whole time, unused. That shape repeated
**116 times across 74 files**.

There are three kinds of empty, and they need three different offers:

| Kind | Reads as | Offer |
|---|---|---|
| **Nothing yet** | "You have no contracts" | The create action. |
| **Filtered out** | "No contacts match these filters" | *Clear filters*. **Never** the create action — offering "New contact" to somebody with 4,000 contacts and a stage filter set is how duplicates get made. |
| **Not enabled** | "Finance is a paid module" | Enable / buy / ask the owner. Already handled at route level by `EntitlementGuard` — do not hand-roll it. |

```tsx
{rows.length === 0 ? (
  activeFilters > 0 ? (
    <HubEmptyState
      variant="filtered"
      icon={FileSignature}
      title="No contracts match your filters"
      description="Widen the search or clear a filter to see the rest."
      action={<Button variant="outline" onClick={resetFilters}>Clear filters</Button>}
    />
  ) : (
    <HubEmptyState
      icon={FileSignature}
      title="No contracts yet"
      description="One sentence on what a contract is FOR — not what the button does."
      action={canCreate ? <Button onClick={openCreate}><Plus /> New contract</Button> : undefined}
    />
  )
) : ( … )}
```

**One size, and it is set in the component.** The action slot normalises every button inside it to
the standard 36px / 14px button, whatever `size` the caller passed. Billing's `size="sm"`
"Go to quotes" sat on the same project page as a Quotes tab whose hand-rolled empty state used the
standard button, and the page showed two sizes of the same offer. Do not pass `size="sm"` — it is
overridden, and it reads as intent. A button that opens a **project section** takes its label from
`goToSectionLabel(tab)` (`src/modules/projects/projectSections.ts`), the registry the page's strip
renders from; everywhere else a "Go to …" is title-cased, because a destination is a name
([tests/unit/destinationLabels.test.ts](../tests/unit/destinationLabels.test.ts)).

Write the `description` as *what the thing is for*, not *how to make one*. "Contracts are signable
agreements — draft one, send a signing link, and the signed PDF is stored against the record" tells
a new user why they would want one; "Click New contract to add a contract" tells them nothing they
could not read off the button.

Ratcheted by [tests/unit/emptyStates.test.ts](../tests/unit/emptyStates.test.ts) against
`.github/empty-state-baseline.json`. A new actionless empty state fails the build; the recorded
count may only go down.

---

## 6c. Forms

A form is three primitives from `src/components/core/ui/form-layout.tsx`, and the reference is
`RecordExpenseDocumentDialog`:

- **`FormSection`** — a titled group ("Document", "Supplier", "Amounts", "Classification"). A dialog
  with **8 or more fields** is split into 2–5 of them; a flat grid of twelve inputs gives the reader
  no way to see where one subject ends and the next begins.
- **`FormGrid`** — the columns (1/2/3/4/6). `4` auto-fits to the dialog's own width (`sm:`/`md:` measure
  the window, which is wider than any dialog). Width follows content: a two-letter country code takes one
  column of six, a name takes three. Never leave a lone field orphaned beside an unrelated one.
- **`FormField`** — label ABOVE the control at the 12px caption size, `hint` below it. A long
  explanation goes in `hint`, never in the label.

Rules:

- **Mark the optional fields; an unmarked field is required.** "Optional" is said in the label
  (`optional` prop, or `OptionalTag` beside a plain `Label`), never as placeholder text — a placeholder
  reading "Optional" looks like a value already chosen. No required asterisks: two conventions in one
  app means a reader cannot tell which a form is using.
- **`htmlFor` is generated when omitted**, so a `FormField` with one control still labels it.
- **Labels are `text-xs`.** No `text-[10px]`/`text-[11px]` on a `Label`.
- **Derive what can be derived.** VAT from net × rate, totals from their parts — editable where a
  document can legitimately differ, disabled where it cannot (0% categories).
- **The footer wraps.** `DialogFooter`/`AlertDialogFooter`/`SheetFooter` carry `gap-2 sm:flex-wrap`,
  so four buttons on a narrow dialog wrap instead of pushing the first one off the left edge. A
  secondary utility action (e.g. "Check my ΑΑΔΕ rights") is a `ghost` button with `sm:mr-auto`.

Guarded by [tests/unit/formLayout.test.ts](../tests/unit/formLayout.test.ts); its unsectioned-dialog
allowlist is shrink-only with a reason per entry.

---

## 7. The three screen archetypes

Almost every screen here is one of three. Build the archetype, don't reinvent it.

### List screen

```
PageHeader (+ HubTabNav for saved views)
└── one bordered panel
    ├── HubToolbar   search · filters · actions
    ├── HubDataTable
    └── footer       count / bulk actions / pagination
```

The toolbar and the table are **one object**, not two stacked cards. Three cards down a list screen
gives you three white boxes with two gutters of dead space between them.

### Record screen

Use `<HubRecordPage>` — it IS this tree (PageHeader with `recordTitle` + breadcrumbs, then
HubRecordLayout), so a record page cannot ship without the header or the gutter.

```
PageHeader
└── HubRecordLayout
    ├── left    WHO/WHAT is this        identity + property panels   (300px)
    ├── centre  WHAT HAPPENED           tabs + timeline              (fluid)
    └── right   WHAT IT CONNECTS TO     deals, files, companies      (300px)
```

Rails are fixed-width because they hold label/value pairs; the centre is fluid because it holds
prose. Below `lg` it stacks in that order, which is also decreasing usefulness on a phone.

### Dashboard / report screen

```
PageHeader
├── HubStatGrid    the numbers
└── panels         charts and tables, each with a CardHeader
```

---

## 8. Navigation

**The top menu, the Apps launcher and the phone bar are locked in structure** (§0). The active item is
filled in the text colour with inverted text, at the **same weight and size** as the rest, so the row does
not shift from page to page. The bar is opaque and 48px tall.

Side rails (`HubSideNav`, `.sidebar-item`) mark the active row with a tint and a 3px leading accent bar.

**The operator HQ (`/admin/*`).** Every admin route renders inside `AdminLayout`
(`src/components/Admin/HQ/AdminShell.tsx`): `Layout` plus one HQ rail built from `ADMIN_NAV`
(`adminNav.ts`) — the single list of operator destinations, read by both the rail and the Overview's
Explore cards. The rail is the screen's only rail, so a page's own sections are **top tabs**:
`HqTabbedPage` (tabs in `?tab=`, only the active pane mounts) or `HubTabNav`. `/admin` is the
attention-first Overview, fed by `admin_hq_attention()` (one SQL read, shared with the rail's counts).
Guarded by the "no page routed inside the admin HQ shell brings a rail of its own" case in
[tests/unit/responsiveTableOverflow.test.ts](../tests/unit/responsiveTableOverflow.test.ts).

---

## 8b. Phone

- Check at 320 and 390 wide. Nothing is cut off and the page itself never scrolls sideways.
- Anything pressed with a thumb is at least 44px tall.
- A table hides its secondary columns before it scrolls, and the money column is never the one hidden.
- List and detail become two steps with a way back, never one long stack.
- Buttons keep their own width and wrap; they do not stretch.

---

## 9. Do / Don't

**Surfaces**
- ✅ `bg-card` + `border-hairline` + `--radius-panel`
- ❌ blur, translucent panels, shadow on a resting card, hover lift

**Colour**
- ✅ tokens; orange only for action, place and "needs you"
- ❌ green for "fine", blue for "info", hex values, off-scale opacity

**Shape**
- ✅ `rounded-full` only for avatars and dots
- ❌ a pill button, tab or tag; a tag with a border; a stretched button

**Tabs and menu**
- ✅ underline for tabs, same weight in every state
- ❌ a filled tab; an active item that is bolder than its neighbours

**Tables**
- ✅ header band, hairline rows, right-aligned money, an explicit empty state
- ❌ zebra stripes, `overflow-hidden` wrappers, a `<table>` with no `.table-scroll`, an empty `<td>`

**Type**
- ✅ weight for hierarchy; one font everywhere
- ❌ a global weight override; `text-*` on `CardTitle`; uppercase table headers

**Empty states**
- ✅ `<HubEmptyState>` with an `action`; `variant="filtered"` when filters emptied it
- ❌ a bare `<p>No X yet.</p>`; a create button on a filtered-empty list

**Money and dates**: `formatMoney` from `@/utils/decimal`, `todayLocalISO()` from `@/utils/datetime`,
always.

---

## 10. New page checklist

1. `<PageHeader icon title subtitle breadcrumbs actions />`, one per page. A record page uses
   `<HubRecordPage>`, which renders it. Enforced by `tests/unit/pageShell.test.ts`.
2. Pick an archetype from §7 and use its `hub/` components.
3. Every colour from a token.
4. One solid button. Every button has an icon and its own width.
5. Every section title and every list row has an icon (§5b).
6. Tables: sortable headers, right-aligned numbers, an empty state that offers something (§6b).
7. All **six** themes at `/design-system`, orange on dark first.
8. 320, 390, 768 and 1440 wide (§8b).
9. `npm run lint:fast && npm run typecheck`, then watch the Deploy run go green.

**Restyling an existing page:** list its actions, fields, filters and tabs before you start, and check
every one is still there after.

---

## 11. Image optimization

All Supabase Storage image URLs should be passed through [`getOptimizedImageUrl()`](../src/utils/imageUrl.ts) before rendering. This appends Supabase imgproxy query params (`width`, `quality`, `format=origin`) so the storage layer returns a transformed image instead of the full original.

```ts
import { getOptimizedImageUrl } from '@/utils/imageUrl';

// Thumbnail / list view
<img src={getOptimizedImageUrl(product.image_url, { width: 400, quality: 80 })} />

// Card / preview
<img src={getOptimizedImageUrl(product.image_url, { width: 800, quality: 85 })} />

// External URLs (Pinterest, Replicate, etc.) pass through unchanged
<img src={getOptimizedImageUrl('https://example.com/x.jpg', { width: 400 })} />
```

**Behaviour**:
- URL contains `/storage/v1/object/public/` → transform params appended
- Any other URL (CDN, data URI, blob) → returned untouched
- Defaults: `quality = 75`, `width` omitted (= no resize)
- Existing query strings on the URL are preserved (the function appends with `&`)

**When to use which width**:

| Context | Width | Quality |
|---------|-------|---------|
| List/table thumbnail | 200–400 | 75–80 |
| Card preview | 600–800 | 80–85 |
| Modal hero / detail | 1200–1600 | 85–90 |
| Full-screen / lightbox | omit width | 90 |

Used by: `ProductCard`, `SearchResultCard`, `MoodBoardDetailPage`, `ProgressiveImageGrid`, both `ImagesTab` admin views, `ProductStrip`.

---

## 12. Reference files

| File | Holds |
|---|---|
| [src/index.css](../src/index.css) | Tokens, surface classes, tab treatment, canvas |
| [src/look-2027.css](../src/look-2027.css) | The 2027 values, until they move into `index.css` |
| [tailwind.config.ts](../tailwind.config.ts) | Radius scale, shadow scale, surface/hairline colours |
| [src/components/core/ui/](../src/components/core/ui/) | Primitives |
| [src/components/core/hub/](../src/components/core/hub/) | Patterns |
| [src/components/shared/PageHeader.tsx](../src/components/shared/PageHeader.tsx) | Page identity band |
| [src/components/shared/SectionHeader.tsx](../src/components/shared/SectionHeader.tsx) | Section lead-in |
| [src/pages/DesignSystemPage.tsx](../src/pages/DesignSystemPage.tsx) | The live specimen sheet |
| [tests/unit/designSystem.test.ts](../tests/unit/designSystem.test.ts) | The guard — what would silently undo this |
| [tests/unit/look2027.test.ts](../tests/unit/look2027.test.ts) | Contrast in six themes, a menu that does not move, buttons with icons |
| [src/utils/imageUrl.ts](../src/utils/imageUrl.ts) | `getOptimizedImageUrl` + `IMAGE_PRESETS` (§11) |
