---
type: Reference
title: Design System
description: How every screen of the platform looks and behaves, and what a redesign may not touch.
timestamp: 2026-12-26
status: active
---

# Material KAI Vision Platform: Design System

> **Single source of truth for visual decisions.** The values live in `src/index.css`; a component reads a
> token (`--table-head`, `--nav-active`, `--radius-panel`) and never a hardcoded value.

---

## 0. What is fixed

The look applies to the whole app, in **light and dark**.

### The drawing: open it before you build a page

The design system is drawn in one private artifact, **KAI platform redesign 2027**:
<https://claude.ai/artifact/MbDigPta3SaDXPfVsSJBjj> (slug `a6bde645-a128-4352-8c78-ad30702b918e`). Anyone who builds a
page, person or agent, works from it:

1. Open the board **Design System** (`project/System.dc.html`, light: `project/SystemLight.dc.html`). It shows every
   colour, size, button, tab, header, figure row, table and "not this" example.
2. Open the board closest to your page and copy its layout. Each board has a light twin with `Light` in its file name.
3. Build it with the components in this file. An agent reads a board with
   `read_file(slug, path: "project/<Board>.dc.html")` on the Artifacts server.

| Your page is | Copy the board |
|---|---|
| A list | `Crm` |
| A record: company, contact, deal, project, property | `Company` |
| Offers or orders sized by value | `Quotes` |
| Money | `Finance` |
| Analytics | `Website` |
| Settings, account, a person's page | `Profile` |
| The start page | `Main` |
| The Apps menu | `Apps` |
| Agent Hub (layout locked) | `Agent` |
| Inbox | the live page (§10); the `Inbox` board shows the older layout |

This file gives the rules and the component names; the drawing gives the layout. If they disagree, the newer one
wins and the other is corrected in the same change. The names and figures in the drawing are samples, never data.

### What a redesign may not touch

| Locked | Meaning |
|---|---|
| **Top menu, Apps launcher, phone bar** | Same items, order, gates and names. Source: `src/config/nav-items.ts`. |
| **Agent Hub** | Chat, canvas, inspector, toolkit picker and composer keep their places and behaviour. |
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
6d. [The page frame](#6d-the-page-frame)
7. [The three screen archetypes](#7-the-three-screen-archetypes)
8. [Navigation](#8-navigation)
8b. [Phone](#8b-phone)
9. [Do / Don't](#9-do--dont)
10. [New page checklist](#10-new-page-checklist)
11. [Image optimization](#11-image-optimization)
12. [Reference files](#12-reference-files)

---

## 1. Colour

Two themes, `html.dark` (the default) and `html.light`, owned by `ThemeContext` and saved per user. Every
surface must work in both. The colours are the public website's: its button beige (`#cbb490`), its brown (`#604734`) and
its warm page (`#fcfaf4`). There is no choice of accent.

**Beige is what you press, brown is where you are and what needs you.** Beige is only ever a fill with dark text on it:
as text, an icon, a line or a bar on a light page it cannot be seen, and there the brown is used.
Everything else is neutral. A second bright colour on a screen is a mistake, with one exception: red for
an error, a failure or a delete.

### Core tokens

| Token | Dark | Light | Meaning |
|---|---|---|---|
| `--background` | `0 0% 8%` | `45 57% 97%` | The page. One flat colour. |
| `--card` | `60 1% 12%` | `0 0% 100%` | A panel. |
| `--surface-sunken` | `60 1% 10%` | `36 43% 95%` | Toolbars and footers inside a panel. |
| `--surface-hover` | `60 1% 15%` | `36 43% 94%` | Hover on a row or a pressable panel. |
| `--tile` | `60 2% 17%` | `36 38% 90%` | Icon tiles, plain tags, the track of a joined switch. |
| `--table-head` | `60 3% 18%` | `37 36% 84%` | The header band of every table. |
| `--hairline` | `60 2% 21%` | `35 22% 83%` | **Every** rule and border. |
| `--primary` | `37 36% 68%` | `37 36% 68%` | The website's button beige, as a **fill** with `text-primary-foreground` (dark) on it. |
| `--accent-text` | `37 38% 72%` | `26 30% 29%` | The accent as **text, an icon, a line, a bar, a tick**. `text-primary`, `border-primary`, `fill-primary` and `stroke-primary` resolve to it. |
| `--accent-soft` | `28 18% 19%` | `37 38% 88%` | A soft accent ground. |
| `--track` | see CSS | see CSS | Border of an outline button, empty part of a bar, rule under a table header. |
| `--foreground` | `45 12% 93%` | `23 45% 10%` | Text. |
| `--muted-foreground` | `48 4% 62%` | `26 15% 36%` | Captions, secondary text. |

### Part tokens

Each names one part of one component:
`--nav-active`, `--nav-active-foreground`, `--segment-active`, `--segment-active-foreground`,
`--table-head-foreground`, `--section-icon`, `--cell-link`, `--delta-good`, `--text-failed`,
`--mark-neutral`, `--mark-attention`.

### Rules

- ✅ `bg-card`, `bg-tile`, `text-muted-foreground`, `border-hairline`, `bg-surface-sunken`
- ❌ `bg-gray-800`, `text-white`, `border-white/10`, `#1f2937`: wrong in one theme by construction.
- ❌ **Off-scale opacity** (`bg-white/8`, `border-white/12`): compiles to nothing. Use a token, or
  `bg-primary/[0.08]`.
- A raw palette shade is always a light/dark **pair**, and its contrast is measured, not judged by eye.
- **Never colour alone.** A tag carries a word, a change carries an arrow, a failed field carries text.
  A rising number is not automatically good: see `upIsGood` on `HubStatTile`.
- Text needs 4.5:1. [tests/unit/designTokens.test.ts](../tests/unit/designTokens.test.ts) measures the pairs
  above in both themes.

---

**Charts** use `--chart-1` to `--chart-5`, in that order: brown, gold, blue, clay, teal (gold first in dark). One series
is one colour, and bars of the same measure all share it. Never two vertical axes: draw two small charts. Two or more
series get a legend.

## 2. Surfaces and shape

```
page      bg-background       flat, no gradient, no texture
panel     bg-card             + border-hairline + --radius-panel (24px)
sunken    bg-surface-sunken   inside a panel: toolbar, footer
```

**One frame.** A table is its own frame and never sits inside a second bordered box; a card never sits inside a card.
`index.css` removes the inner border when it happens, but the fix is to drop the outer box.

**Numbers are not boxes, and one of them leads.** A page or tab with a number that matters opens with `HubLead`: that
number large on the left, the others as ruled columns on the right. `HubFigures` is the columns alone. The totals a page
opens with sit on the title's own row (`PageHeader figures`, or `HubFiguresInHeader` from inside a tab).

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
| `--radius-panel` | 24px | panel, table container, stat tile |
| `rounded-full` | | avatars, dots, status pips, and nothing else |

A hand-written panel uses `rounded-[var(--radius-panel)]`, or better, `<Card>`.

---

## 3. Typography

**Geologica** for everything, page titles included, with Averta as the fallback. Self-hosted from
`public/fonts/` with Latin, Greek and Cyrillic files, weights 300–700.

It draws Greek, so a record name in any script is safe in a title. Check a new face for U+0370–U+03FF before
adopting it.

### Casing

A **name** on screen is Title Case: field label, table column, dropdown option, tab, section title,
and every platform vocabulary row in the database ("Product Sales Income"). A **button** or menu
action is Title Case too ("Save & Issue"); an empty state, question or message is sentence case ("No invoices yet"). Small words
stay lowercase inside a name; acronyms, units and `(optional)` keep their own form.
`scripts/lib/labelCase.mjs` is the one definition. It leaves RPC arguments, stored error messages and
HTTP headers alone: `p_description`, `error_message` and `user-agent` are not names on screen, even
when they look like one. A stored value shown on screen goes through `labelizeValue` or `humanizeLabel`.

### Scale

| Role | Token | Size | Weight |
|---|---|---|---|
| Page title | `--text-page-title` | 22–26px, by screen width | 500, tracking -0.035em, one per screen, no icon beside it |
| Section | `--text-section-title` | 19px | 500, `SectionHeader`, always with an icon |
| Panel title | `--text-panel-title` | 21px | 500, `CardTitle`, do not override its size |
| Body | `text-sm` | 15px | 400 |
| Caption, label | `text-xs` | 13px | 400–600 |
| Tag | `--text-tag` | 15px | 400 |
| Table header | `--text-table-head` | 14px | 600, **never uppercase** |

Weight is the hierarchy. There is no global weight override; do not add one. **An active state never
changes weight** in a horizontal row, because a heavier label pushes everything after it.

---

## 4. Spacing and density

| What | Size |
|---|---|
| Page side padding | `--page-gutter`: 16px on a phone, growing with the screen to 44px |
| Between sections of a page | 28–30px |
| Between panels in a row | 16–22px |
| Panel padding | 26px (18px on a phone); a small panel 16–20px |
| List row | at least 52px tall, 58px when it has two lines |
| Table cell | 13px × 16px; header cell 14px × 16px |

**Control height is 38px**: button, menu item. `sm` is 34px, inside a table row or a panel. `lg` is 44px, for the
JARVIS bar and a phone.

---

## 5. Primitives

`src/components/core/ui/*`, Radix + CVA.

### Button

| Variant | Use |
|---|---|
| `default` | The **one** main action on a screen. Solid accent. |
| `secondary`, `outline` | Everything else. Neutral outline, no fill, normal text colour. |
| `ghost` | Icon buttons, row and toolbar actions. |
| `destructive` | Delete or void. Solid, and rare. |
| `link` | Inline text action. |

- **An icon before the label**: `<Button><Plus /> Add Product</Button>`. The icon says what the action
  does, not what the page is about. Guarded by `designTokens.test.ts`: the recorded count per file only falls.
- **Only as wide as its label.** Never `w-full` in a card or a toolbar. A full-width button belongs in a
  phone sheet or a sign-in form.
- Two solid buttons on a screen means one of them is wrong.
- **At most three labelled buttons in one row**, then `HubMoreMenu`: the main action, the two used most, and everything else
  under **More**. Delete, disconnect and other rare actions always go in the menu. Several ways of adding one thing are one
  solid menu (`solid`, e.g. Add expense). Do not hide a single leftover action: a menu of one is worse than a button.
- **A chosen option is soft, never solid**: `bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]`. This covers a
  filter that is on, a chosen chip, the Note / Call / Meeting switch and an item in the Apps menu. A solid accent fill
  is only for the main button.

### Tag (`Badge`)

**A tag must never look like something to press.** A status is a small coloured square and plain text:
no box, no fill, no border.

| Variant | Mark | Meaning |
|---|---|---|
| `success`, `info` | neutral | Fine, nothing to do. |
| `warning`, `medium` | accent | Needs you. |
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

**A page's sections are the floating card** (`HubSectionTabs`, `.section-menu`): one white card, the open section a
solid brown tab, and a group's own sections attached beneath it in the same brown with the open one in beige. It
stays at the top while the page scrolls. A page built on Radix tabs gets the same card with
`<TabsList className="page-tabs">`, and one on `HubTabNav` with its `page` prop. Never both on one screen: an operator page
already has the card from its shell, so its own tabs stay underlined.

**Every tab strip inside a page is an underline**, from `index.css` on `[role="tab"]`: icon, label, 28px apart, no side
padding, 44px tall, and a 3px accent line exactly as wide as the label. Every tab has **one light weight and one
size**, active or not; the active one takes the normal text colour. Never a filled pill, which is what a button
looks like. A row too long for the screen scrolls sideways with a fade at the edge.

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

### Joined switch (`HubSegmented`, `.segment-strip` + `.segment`)

One control for a few views of the **same** list, a short set of filters, or the sections of a group. A soft track
(12px corners, 3px padding) with 34px parts; the selected part is filled in the text colour, so it never competes
with the accent button beside it. It sits next to what it scopes.

### On/off switch

Square, 46×26 with a 20px knob. Accent when on, track colour when off.

A setting that is on or off is `FormSwitchRow` (`form-layout.tsx`): name and one line of detail left, switch right, a
hairline under it. Never a box per setting.

### Section tabs (`HubSectionTabs`)

**A page has no left sidebar.** Its sections are one row of icon tabs under the heading, so the content always has
the full width. A page with many sections groups them: each **group is one tab**, and the sections of the open
group sit in a joined switch right under the row.

```tsx
<HubSectionTabs
  aria-label="Finance sections"
  groups={[
    { items: [{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }] },          // its own tab
    { label: 'Documents', icon: Files, items: [{ id: 'orders', label: 'Orders' }, …] },   // one tab, opens a strip
  ]}
  activeId={tab}
  onSelect={setTab}
/>
```

- Items with `to` are real links and the route decides which is active; otherwise pass `activeId` + `onSelect`.
- Every section keeps its name, order, permission and `?tab=` link when it moves into a group.
- **One row of section tabs per screen.** A record opened from a section is its own page (`/websites/:id`).
- A section's own views are a joined switch (`HubSegmented` / `HubSubViews`), never a second tab row that looks
  the same as the first.

---

## 5b. Icons

An icon is there so a reader can recognise a row before reading it.

- **Section titles** carry an accent icon (`SectionHeader icon`, or the icon in a `CardTitle`).
- **Rows in a list or feed** carry a neutral icon in a soft tile: 36px, `bg-tile`, no border, so it cannot
  be mistaken for a button. The icon says what KIND of thing the row is.
- **The accent in a row only when it needs you.**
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
| `HubFigures` | A row of numbers on the page itself. The default for totals. |
| `HubLead` | The page's one number, large, with the other figures in columns beside it. |
| `HubHeaderFigures` / `HubFiguresInHeader` | The page's two to four totals, on the title's row. |
| `HubStatTile` / `HubStatGrid` | Only for a number with a change or a chart in it. KPI tile with a meaning-coloured delta; auto-fitting grid (no orphan tile on the last row). |
| `HubSectionTabs` | A page's sections: icon tabs, with a grouped tab's own sections beneath. See §5. |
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

Inside a settings card nothing is boxed again: groups are `FormSection`s or a hairline and space, and list entries are
ruled rows. A `CardTitle` takes no size class; it is the same everywhere.

## 6d. The page frame

Every screen in the app follows the same frame, top to bottom:

```
top menu        logo · grouped menu in the middle · alerts, avatar                        74px, no line under it
page heading    small caption · title · one sentence            actions bottom right
section tabs    icon tabs, with a joined switch under a grouped tab
the content     full width
lower band      the secondary half, darker ground, can be hidden
JARVIS bar      one line, on every page except Agent Hub and Inbox
```

| Part | Component | Measurements and rule |
|---|---|---|
| Page heading | `PageHeader` (`GlobalAdminHeader` wraps it) | Caption 16px muted above, title 22–26px, sentence 19px under it, at most 34 characters-em wide. No band, no rule, no icon beside the title |
| Spoken headline | the page's own `h1` inside `page-head` | A sentence made from real figures ("Three decisions, then the day is yours."). Never a sample number |
| Big number | `HubMosaicNumber` | One per page, for the figure the page is about. 8px squares, 2px apart |
| Section | `HubSection` + `HubListRow` | 20px accent icon, 19px heading, rows separated by a hairline. No box around it |
| Records waiting on somebody, beside a list | `HubQueueButton` | One outline button with the count, `Needs Action (5)`, in the list's own actions; the table and its hide or restore controls open in a dialog. Never a second table stacked above the list. A count that could not be read says "unknown", never 0 |
| Icon in front of a row | `HubIconTile` | 36px, 10px corners, 18px icon. `attention` tone only when the row needs somebody |
| Stages | `HubStageBar` | 12px tall, 4px apart. Done stages in the accent, the rest in the track colour |
| Two sides of a balance | `HubSplitBar` | 22px tall, 3px corners |
| Material pictures | `HubMaterialImage`, `HubMaterialWall` | 4px corners. A picture identifies one record: a thumbnail in its row, or the wall that picks an order on the Dashboard. Never a strip above the list it repeats. A missing picture gets the empty tile, never a stock photo. Label: dark, 3px corners, on the picture |
| Something JARVIS noticed | `HubNotice` | Dark in both themes, 24px corners. One per screen |
| Columns side by side | `columns-ruled` | 56px apart with a hairline down the middle, so each column reads as its own block |
| Secondary half of a page | `HubLowerBand` | Its sections use `columns-ruled`; the choice to hide it is remembered |
| Closing bar | `AskJarvisBar` | Mounted once in `Layout` |

A part of the drawing with no data behind it is left out, never filled with an example.

### The reference pages

Every other page copies its closest one.

**Dashboard.** Left: date, headline, the first decision as a card, the next ones as rows. Right: open orders as a
wall of materials sized by value, and the selected order with its stages. Then the start buttons. Lower band: what
came in, bank, latest records.

**Money screens copy Finance.** Tabs · headline and the big number · what-if switches · thirteen weeks of cash as a
chart beside the selected week · lower band with Waiting for You, Who Owes Whom, Tax and myDATA · Open Documents as
a table with a joined switch above it and a total row under it.

**Lists copy Quotes.** Title with the one main button · where money matters, the big number with its figures beside it (`HubLead`) · section tabs with the filter bar · the table straight
under them, first column a small picture and a two-line name. What needs attention is said in the row itself ("in 2
days" under the expiry date), never by repeating the records in a strip above the table.

**Records copy the CRM company.** Picture or logo on a material, name, one-sentence
summary, contact facts, buttons, a row of figures · the running order as a split bar, paid and still to be paid · tabs · activity on the left (icon, date, what happened) · on the right what JARVIS noticed and how
reliably they pay.

**Analytics copy the Website page.** Headline and two 34px figures · tabs · pages as rows with their visits, beside
the dark AI panel · things to fix beside the searches table.

**Settings and account copy Profile.** Cover picture, name, one line, facts, buttons · services as tiles · tabs ·
bookable hours beside reviews · panels of rows.

**Boards and brands** (moodboard, brand page) open with one picture on the left; name, one line, buttons and a row
of figures on the right. Their items follow as a picture grid with the name always visible and actions in one menu.

**The public knowledge base** is lists on rules: search beside the title, topics beside popular articles, an article in
a 52rem column with its contents on the right. `KbPublicBar` is the bar above every one of these pages.

**Agent Hub** keeps its own layout (§0) and takes only the parts: colours, type, buttons, rows, pictures.

**Inbox** (rebuilt 2026-12-27) is `InboxFrame`, shared by the platform, WhatsApp, Gmail and Viber: `PageHeader compact`
with the channels (each with its mark, `ChannelIcon`), one search and Compose on the first line; the folder menu
(`INBOX_VIEWS`), Assigned, Labels and Filters on the second, every choice with an icon (`FilterOption.icon` / `dot`); then ONE panel holding the list, the conversation and, from 1536px, the
customer's details. There is no left column on a computer; `InboxSidebar` is the phone's drawer. A list row says only
what is true of that conversation: no "Unassigned", no repeated channel name.

---

## 7. The three screen archetypes

Almost every screen here is one of three. Build the archetype, don't reinvent it.

### List screen

```
PageHeader (+ HubTabNav for saved views)
├── tabs
├── search · filters · actions      on the page, no box
└── HubDataTable                    the only frame, with its footer inside
```

The totals sit on the title's row. No card goes around the table, and no second heading repeats the tab's name.

### Record screen

Use `<HubRecordPage>` — it IS this tree (PageHeader with breadcrumbs, then
HubRecordLayout), so a record page cannot ship without the header or the gutter.

```
PageHeader
└── HubRecordLayout
    ├── centre  WHAT HAPPENED           tabs + timeline                       (fluid, first)
    └── side    WHO/WHAT + CONNECTIONS  `left` then `right`, one column       (fixed, on the right)
```

The work comes first and the facts sit in one side column. Below `lg` the side column stacks under the work.

### Dashboard / report screen

```
PageHeader
├── HubFigures     the numbers
└── panels         charts and tables, each with a CardHeader
```

---

## 8. Navigation

**The top menu, the Apps launcher and the phone bar are locked in structure** (§0). On a desktop the bar is 74px tall
on the page's own ground, with no line under it. The menu sits in the middle in one bordered group: 13px corners,
38px items with an icon. The active item is filled in the text colour with inverted text, at the **same weight and
size** as the rest, so the row does not shift from page to page. Search is the last item of the group and opens the search box in the
middle of the screen. The avatar is round and accent coloured; its menu holds Prices (shown or hidden) and
Workspaces, which opens a dialog to change workspace, add one or manage the network.

**The operator HQ (`/admin/*`).** Every admin route renders inside `AdminLayout`
(`src/components/Admin/HQ/AdminShell.tsx`): `Layout` plus one row of section tabs built from `ADMIN_NAV`
(`adminNav.ts`), the single list of operator destinations, read by both the tabs and the Overview's Explore cards.
A page's own sections are `HqTabbedPage` (tabs in `?tab=`, only the active pane mounts) or `HubTabNav`. `/admin` is
the attention-first Overview, fed by `admin_hq_attention()` (one SQL read, shared with the tabs' counts).

---

## 8b. Phone

- Check at 320 and 390 wide. Nothing is cut off and the page itself never scrolls sideways.
- The main area starts high: the page's own name is not repeated in the breadcrumb, buttons sit beside the title while
  they fit, and opening figures are one row you swipe, never stacked blocks.
- A page about one brand, board, person or company opens with `HubPhoneOpening`: the picture edge to edge with the name and
  its counts on it, or, without a picture, the portrait beside the name. A count of zero is left out. Never a picture, a
  name, a button and numbers stacked as four separate things.
- Every other page opens the same way through `PageHeader`: its icon in a square tile (`HubOpeningIcon`), the name and one
  description beside it, the actions in one row under them, then the figures band. A public page without `PageHeader` uses
  `HubPhoneOpening icon=`. No loose buttons above the title: pass them as `actions`.
- Anything pressed with a thumb answers a 44px touch (`tap-area` on `Button`, `Switch` and `Checkbox`).
- A table hides its secondary columns before it scrolls, and the money column is never the one hidden. `HubDataTable`
  shows each row as a block when more than three columns remain or one is `longText`.
- List and detail become two steps with a way back, never one long stack.
- Buttons keep their own width and wrap; they do not stretch.

---

## 9. Do / Don't

**Surfaces**
- ✅ `bg-card` + `border-hairline` + `--radius-panel`
- ❌ blur, translucent panels, shadow on a resting card, hover lift

**Colour**
- ✅ tokens; the accent only for action, place and "needs you"
- ❌ green for "fine", blue for "info", hex values, off-scale opacity

**Shape**
- ✅ `rounded-full` only for avatars and dots
- ❌ a pill button, tab or tag; a tag with a border; a stretched button

**Tabs and menu**
- ✅ a page's sections as `HubSectionTabs`, the floating card with an open group's list attached; underline for tabs inside a page
- ❌ a left sidebar inside a page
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

1. Copy the closest reference page (§6d). `<PageHeader icon title subtitle breadcrumbs actions />`, one per page. A record page uses
   `<HubRecordPage>`, which renders it. Enforced by `tests/unit/pageShell.test.ts`.
2. Pick an archetype from §7 and use its `hub/` components.
3. Every colour from a token.
4. One solid button. Every button has an icon and its own width.
5. Every section title and every list row has an icon (§5b).
6. Tables: sortable headers, right-aligned numbers, an empty state that offers something (§6b).
7. Both themes, dark first.
8. 320, 390, 768 and 1440 wide (§8b).
9. `npm run check`, then watch the Deploy run go green.

**Restyling an existing page:** list its actions, fields, filters and tabs before you start, and check
every one is still there after.

---

## 11. Image optimization

A public Supabase Storage picture goes through [`getOptimizedImageUrl()`](../src/utils/imageUrl.ts) before rendering. It returns an `/img/<size>/…` address on the app Worker, which resizes with Cloudflare Images. Never use Supabase's own `transform` or `/render/image/`: that allowance is 100 pictures a month.

```ts
import { getOptimizedImageUrl } from '@/utils/imageUrl';

<img src={getOptimizedImageUrl(product.image_url, 'thumbnail')} /> // 256px: lists and tables
<img src={getOptimizedImageUrl(product.image_url, 'preview')} />   // 600px: cards and grids
<img src={getOptimizedImageUrl(product.image_url, 'display')} />   // 1200px: large pictures and covers
```

**Behaviour**:
- These three sizes are the only ones. Each picture in each size counts once a month, so do not add one casually.
- A picture is never enlarged. If resizing fails, the Worker redirects to the original.
- Any other address (another site, a signed URL, `data:`, `blob:`) is returned untouched.
- Full screen shows the original itself.
- Contact avatars are not resized: `avatars/cast/small/` holds a 128px copy of each of the 24 characters.

Guarded by [tests/unit/imageResizing.test.ts](../tests/unit/imageResizing.test.ts).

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
| [tailwind.config.ts](../tailwind.config.ts) | Radius scale, shadow scale, surface/hairline colours |
| [src/components/core/ui/](../src/components/core/ui/) | Primitives |
| [src/components/core/hub/](../src/components/core/hub/) | Patterns |
| [src/components/shared/PageHeader.tsx](../src/components/shared/PageHeader.tsx) | Page identity band |
| [src/components/shared/SectionHeader.tsx](../src/components/shared/SectionHeader.tsx) | Section lead-in |
| [tests/unit/designSystem.test.ts](../tests/unit/designSystem.test.ts) | The guard — what would silently undo this |
| [tests/unit/designTokens.test.ts](../tests/unit/designTokens.test.ts) | Contrast in both themes, a menu that does not move, buttons with icons |
| [src/utils/imageUrl.ts](../src/utils/imageUrl.ts) | `getOptimizedImageUrl` + `IMAGE_PRESETS` (§11) |

### When a load fails

`HubEmptyState` reads `useReadFailed()`: if any read on this page failed, its `empty` variant says "This did not load"
with Try again, never "none yet". A record page with no record renders `HubRecordMissing`. Database wording is
replaced once, in `src/integrations/supabase/readFailures.ts`, and an unknown error becomes text only through
`getErrorMessage` (`src/utils/errorText.ts`).

A `Card` that also carries `.dashboard-card` pads once. A wide table keeps its last column in view while it can still
scroll, so the row's buttons stay reachable. On a phone `HubHeaderFigures`, and the figures beside a
`HubLead` (`HubOpeningFigures`), are one row you swipe, with the note beside its number.
