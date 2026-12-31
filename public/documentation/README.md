# MaterialsHub — User Documentation

A self-contained, static HTML guide to the end-user areas of the MaterialsHub platform.
No build step — open `documentation/index.html` in any browser (or serve the folder).

## Structure

- `index.html` — landing page + section grid.
- One HTML file per functional area (e.g. `dashboard.html`, `finance.html`, `quotes.html`).
- `assets/style.css` — shared styles (light docs theme with the brand gradient).
- `assets/nav.js` — single source of truth for the sidebar + prev/next pager.
  Each page only contains its `<main class="content">`; the sidebar is injected by `nav.js`,
  so navigation lives in **one** place.

## Screenshots

Screenshots are **not** committed to the repo. They live in the public Supabase Storage
bucket **`documentation`** and are referenced by their public URL:

```
https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/documentation/<area>/<file>.png
```

Folder layout in the bucket mirrors the docs (e.g. `dashboard/`, `finance/`, `tools/`).

## Training videos

`training.html`, one page per category (`training-*.html`), one page per video (`video-*.html`),
their menu entries and the video at the top of each guide are written by
`python scripts/training-videos/page.py`; do not edit those parts by hand. The voice and the
captions are Greek, the rest is English. To add or change a video:

1. Write its steps in `scripts/training-videos/videos/<name>.json`.
2. `node scripts/training-videos/record.cjs <name> <folder>` plays the steps in the live app with
   sample data (never a real account) and saves the screens.
3. `compose.py` runs on the MIVAA server (`/var/tmp/training`), adds the voice and makes the MP4
   and its cover picture. Speech is paid once per sentence and reused after that.
4. On the server, `stills.py` makes one picture per step (`<name>-<step>.jpg`) and `times.py` prints
   when each step starts. Save its output as `scripts/training-videos/times.json`.
5. Upload the files to the `documentation` bucket under `training/`, describe the video in
   `scripts/training-videos/catalog.json` (category, title, what it teaches, guide), and run `page.py`.

## Adding or editing a page

1. Copy any existing page (e.g. `dashboard.html`) as a template.
2. Add an entry to the `GROUPS` array in `assets/nav.js` so it appears in the sidebar/pager.
3. Upload any new screenshots to the `documentation` bucket under a matching `<area>/` folder
   and reference them with the public URL above.

## Scope

This guide covers **end-user** pages only. Admin (`/admin/*`) screens are intentionally
out of scope.

## Keeping it current

The guide is refreshed in sweeps. Each sweep records the last commit it covered here, so the
next one starts from exactly that point:

```
git log <last-synced>..HEAD --no-merges --format="%h %s" | grep -E " (feat|fix)"
```

Read each change against the page that describes its area, correct what moved or was renamed,
add what is new, then update the marker below in the same commit as the page edits.

**Last synced through:** `4b7887701` (2026-12-31)
