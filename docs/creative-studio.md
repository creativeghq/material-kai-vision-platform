# Creative Studio

Paid module `creative-studio` (#344). One brief becomes a campaign **plan**; nothing is generated until a person approves it; approval runs the plan through the generators that already exist.

## Flow

1. The agent (`manage_creative` on Edith and JARVIS) reads `brand_kit`, then `propose_plan` saves a `creative_plans` row (status `draft`) and its `creative_assets`.
2. Each asset carries `estimated_credits`, priced when the plan is proposed from the same tables the generators debit from: `ai_model_pricing` (`social-caption`, `gemini-nano-banana-3`) via `estimateServiceCredits`, and `CREDIT_COSTS` in `_shared/video-models.ts` for video. That is the one copy of video prices; `generate-interior-video-v2` imports it.
3. `approve` shows an Approve/Decline card with the total. On approval the plan runs: captions through `generate-social-content`, images through `generate-social-image`, videos through `generate-social-video`, all called AS the user so their own capability, tenancy and credit checks apply.
4. Every result is a **draft** social post. Publishing stays with `manage_social` publish/schedule.

## Rules the code relies on

- **Assets sharing a `group_key` are one post**: the caption opens the draft, the image lands on it, the video animates that image. `propose_plan` refuses a group with two of a kind, mixed channels, or a video with nothing to animate.
- **An asset is claimed before it runs** (`status planned → running` with a status predicate), so two concurrent runs never generate it twice. A run stops at the first 402 and says the workspace ran out of credits.
- **A claim older than ten minutes is released as `failed`, never re-run silently**: the generator may have finished, so the operator checks the draft first. `retry_failed` asks for approval again.
- A run stops after ~100s (agent-chat's wall clock); `run` again continues. A video still rendering is `rendering` and is collected by `status`.
- `creative_plans.status` is derived from the assets (`derivePlanStatus`) except the human states `draft` and `cancelled`.

## Branded creatives (the overlay)

A `creative` asset is the group's picture with the brand ON it: logo, headline, subheading, CTA button, price badge and the brand-kit disclaimer. It costs **0 credits** (no model runs) and is rendered by `compose-creative` through `_shared/creative-studio/compose.ts`.

- **The words never come from the image model.** Image prompts ask for no text and, when the group has a creative, for calm space under the overlay; the words are drawn by us, so they are spelled right in any language.
- **Text is drawn as glyph paths** (opentype.js) and rasterised by resvg-wasm with system fonts OFF, so the output is identical everywhere. The brand font comes from fontsource (`BRAND_KIT_FONT_SOURCES`); each character falls back to Inter / Noto Serif when the brand face has no glyph, which is how Montserrat or Playfair headlines still print Greek. An SVG logo's live `<text>` is not drawn: outline it.
- **Layouts are data**: `creative_layout_presets` (normalised 0..1 placements, the formats each suits). A new layout is a row. Formats are pixel sizes in `CREATIVE_FORMAT_PIXELS`.
- **Preview IS the output**: the editor (Plans → a plan → Edit overlay) calls the same function with `preview: true`, which stores nothing.
- Saving stores the PNG under `generation-images/creative-studio/<workspace>/<asset>/` and swaps it for the bare background on the group's draft post (or opens a draft post). The video still animates the bare picture.
- **Product → creative**: a product's **More → Create an ad** (shown when the workspace has the module) opens the agent with the product id. A `creative` or `video` asset carrying `product_id` gets the product's cover photo (`product_image_order`, read AS the user so RLS decides which products they may advertise) as its first reference image, so a creative needs no generated image at all and costs 0 credits. `creative_assets.product_id` keeps the link.
- A creative's background is the group's generated image, else its first `reference_image_url`, which must be a **public** object in this project's storage (fetched through the public endpoint and the SSRF guard — never read with the service role).

## Template videos

A `video` asset whose `layout.template` names a starter is drawn from the workspace's real photos and exact words instead of generated footage. No model runs; one render costs `creative-template-video` credits.

- **A template is data.** `creative_video_templates.scene` is a list of layers (photo, slides, compare, model, grid, frames, under, tags, calendar, stock, room, mosaic, hall, poster, shapes, panel, scrim, sizes, board, letters, quiz, fall, years, timeline, map, route, stack) that `mountVideoScene` in `src/modules/creative-studio/videoScene.ts` draws. It never holds code, so a new template is a row. `when_to_use` is what the agent reads to choose one.
- **One engine draws both.** The app preview mounts the scene live; `render-template-video` ships the same function (`mountVideoScene.toString()`) to the renderer. That is why the function may use nothing outside its own body.
- **The starters** are the rows of `creative_video_templates`. `photo.look` redraws a photo as a pencil sketch, a grey model or an evening; `under` lifts a floor into named layers; `tags` hangs two price tags; `frames` passes rooms as pictures and gathers them; `grid` fills the screen product by product. Several movements are rebuilt from ideas in [AI Video Library](https://github.com/Aaryan6/ai-video-library) (MIT); its code, fonts and presenters are not used.
- **Transitions are entrances.** `blinds`, `slats`, `diamond` and `light` work on any element. `tiles`, `bricks`, `columns` and `doors` cut a picture into pieces, so they need a still photo; AI footage falls back to `slant`. `beside: true` puts words left and the picture right on a wide video.
- **Four transitions fold the last picture away**: `fold` (herringbone), `curtains`, `accordion` and `page`. They draw the picture before them, so with nothing under them, or over footage, they fall back to `slant`.
- **Sizes to Scale is a measurement.** `sizes` draws each detail (`60×120`, centimetres) and a 175 cm person to one scale; `video_ideas` gives the product's real sizes.
- **Same Room, Different Tiles needs the same picture redrawn.** Its slots are `same_room`: never filled from the catalogue, because two rooms are not one room. The agent makes them first by editing one photo, and can print "Visualisation" in `note`.
- **A living photo moves in one place** (`photo.live`). It always needs a clip, so the plan includes the clip's credits. The still part is the clip's own first frame, and only a soft circle around `layout.focus` (a share of the photo) plays. Changing the photo makes a new clip.
- **Find Us draws real streets.** `street-map.ts` finds the `subhead` address with OpenStreetMap's Nominatim and Overpass, once, when the plan is proposed or the address changes, and keeps the drawing on `layout.map`. The credit "© OpenStreetMap contributors" is part of the picture and must stay. An address that is not found is refused before any charge. `route` is a drawing, not a map.
- **Company videos** (category `company`: holidays, new year, anniversary, team, story, address, delivery) belong to no record, so `subjects` is empty and `video_ideas` does not offer them for one; `video_templates` lists them.
- **Some templates need a fixed number of details.** `videoDetailsProblem` refuses price tags without two names and two prices, and a floor of fewer than three layers, before anything is planned or charged. An old price (`was`) takes exactly one detail, and `calendar` takes the last day and its month: a finished video cannot hold a running clock, so it turns pages to a date instead.
- **The agent starts from the record, not from the list.** `video_ideas` takes a product, project, listing or photos and returns every template that fits, the right photo per slot, the confirmed facts, and what is missing (`_shared/creative-studio/video-ideas.ts`, facts from `video_product_facts`). Each row says what it needs: `photo_roles` (what each slot shows), `subjects`, `details_from`, and `user_supplies` (what only the user can give: an offer, a review, an old price). An idea with a price or an offer is never `ready` until the user confirms it. A video uses one colour, so a room photo in another colour is never paired with a surface.
- **In the chat, templates are playable cards** (`VideoIdeasCard`), on the record's own photos when it has enough of them.
- **A listing photo is private.** The asset keeps `property-photo:<id>`; `render-template-video` checks the workspace and signs the address when it renders, and the app signs it for the preview. Never store the signed address. AI footage and other kinds refuse it.
- **Styles** (Calm, Editorial, Bold Offer), speed and sound are settings, not separate templates. Sounds are generated by `scripts/gen-video-sounds.mjs` into `public/static/video-sounds`.
- **Music.** `creative_video_music` lists the tracks; the file is `public/static/video-music/<slug>.mp3`. They are the AI-generated instrumentals of [AI Video Library](https://github.com/Aaryan6/ai-video-library) (MIT, licence kept beside the files), cut to 30 seconds and levelled. A template has a `default_music`; `none` turns it off.
- **Moving footage.** A media slot plays any `.mp4`/`.webm` stored on the platform. With `layout.footage` set to a video model, `start` first makes an AI clip of the photo through `generate-social-video`, stores it as `layout.clip_url`, then renders the template over it. A re-render reuses the clip. The clip is charged and refunded by its own generator; a failed render refunds only the render. A before/after slider takes no footage.
- **A product in 3D.** A `model` layer turns one subject in a studio and moves the camera close to its surface between the two `close` times (`mountVideoModel` in `src/modules/creative-studio/videoModel.ts`, three.js; the renderer's page loads the version the app bundles). `product_video_model(product, colour)` chooses the subject, read as the user: a ready GLB turns all the way round; otherwise a tile stands as a slab at its stated size, wearing a `swatch` picture whose shape matches that size within 5% and is at least 800 px long. The thickness is drawn, not stated. A product with neither is refused by name. The subject is stored on `layout.model` when the plan is proposed, so an edit renders the same colour.
- **A scene waits for its words.** `paceVideoScene` holds each part until its lines can be read one after the other (0.3 s a word or 17 characters a second, whichever is longer, and at least 1.2 s on screen) and moves everything after it. The preview, the plan and the render use the same call. Words that need more than 30 seconds are refused before anything is claimed or charged.
- **The finished file is checked before it is accepted.** The renderer (`problems` in `modal_app/video_render.py`) refuses a video that opens on an empty picture, stands still for more than 2.5 seconds, has a silent track when sound was asked for, or has the wrong size or length. A refused video is refunded through `giveUp`, like any failed render. A template must therefore start on a photo.
- **Endings and transitions are scene data.** Four endings: the photo stays, darkened (Product Price, Quick Tip); the photo stays above a brand block (Room Materials, Limited Offer); a light card (Material Close-up, Project Reveal); a brand card (Before and After, Collection Carousel). Entrances are the `VideoFx` list; a new one is a branch in `animate`, and the unit test checks that it ends exactly in place.
- **Sound.** A tap (`pop`, `thud`, `click`, `tick`, `ding`, `clink`) plays when the piece lands, a whoosh when it sets off. The renderer dips the music under each effect and brings the whole track to -14 LUFS; a video without music is not levelled, because a few taps on silence would become far too loud.
- **Text always fits, at a readable size.** A stack shrinks until every line is inside its box, but no line goes under 36 units (about 39 px on a 1080 px wide video); words that still do not fit are reported in the editor and refused by the renderer. Stacks stay clear of the area Reels, TikTok and Stories cover with their own buttons (`VIDEO_SAFE_AREA`).
- **A saved copy is settings only.** `workspace_video_templates` keeps a name, style, speed, sound and button text; the scene stays with the starter, so a fix there reaches every copy.
- **Rendering** runs on Modal (`modal_app/video_render.py` in the MIVAA repo, CPU, scale to zero, about 30 to 65 seconds). It may load only our storage and the pinned fonts. `platform_secrets.VIDEO_RENDER_KEY` is the bearer key; the Modal secret holds only its SHA-256, so rotating means updating both.
- **The asset is claimed before the debit** (`status → rendering`), and whoever clears `render_ref` settles it, so a video is charged, refunded and attached once. A failed re-render keeps the earlier video.
- A video's words are reviewed on Approve with everything else, and again when they are edited.
- **Photos can be changed after the fact.** The editor offers the product's or the listing's other photos and an upload; `start` takes the full ordered list as `photos`, checks each is ours, and keeps it on `layout.photos`, which then replaces the group image and the references. A finished AI clip is in that list like any photo.
- **Other shapes** (`shapes`) are new assets with `layout.shape_of` pointing at the original. They cost one render each, are made again in place when asked for a second time, and never touch the draft post unless `use_on_post` is called.
- **The cover picture** is a frame of the finished video (renderer `POST /cover`, free), taken automatically at `VIDEO_COVER_POINT` and changeable at any time (`cover`). It is stored as `<video>-cover-<ms>.jpg` and copied to `social_posts.video_cover_url/_ms`; publishing sends it only when the name matches the post's own video, so a cover of an earlier video is never used. Zernio field per network: `thumbnail`, `instagramThumbnail`, TikTok `videoCoverTimestampMs`, Pinterest `coverImageUrl`.
- **Make a video** sits in the menu of a product, a project and a listing (`MakeVideoMenuItem`) and opens the agent on `video_ideas` for that record. The agent edits an existing video with `edit_video`, `video_shapes` and `video_cover`.

## Compliance gate

Every plan is reviewed against Meta / TikTok / Google / LinkedIn ad rules (`_shared/creative-studio/compliance.ts`). Claude only LISTS issues from a fixed code set (`CREATIVE_REVIEW_CODES`) under a strict `output_config.format` schema; the verdict is derived in code (any issue = blocked). A refusal or unreadable reply is a failed review, never a parse target. Prompts are DB rows (`tool/creative_compliance_plan`, `tool/creative_compliance_image`); prices are `creative-compliance-plan` / `-image`.

- **On Approve, before any spend**: every prompt and every printed word. A blocked plan stays unapproved, the issues are stored on `creative_plans.compliance` and shown in the plan; it cannot be re-approved — propose a corrected plan.
- **After each image is generated**: a vision review. A blocked image is `held`: taken off the draft post and its generation credits refunded; the group's creative and video are skipped. A review that could not run also holds the image (fail closed) but refunds nothing; `retry_failed` regenerates and reviews again, and its Approve card names the earlier unrefunded charge. `retry_failed` refuses a cancelled or blocked plan.
- **Editing a creative's words after Approve** re-runs the plan review on that asset's new wording before the composite is stored (Edit overlay → Save); a blocked wording is refused and nothing is stored. `compose-creative` stores a composite only for an approved, non-blocked plan; a preview stores nothing and is not reviewed.
- Not reviewed: the branded composite with its approved words (reviewed on Approve; its picture already passed), product photos (the workspace's own catalogue), and video output (it animates a reviewed image from a reviewed prompt).

## Brand kit

`workspace_brand_kits` holds the VISUAL brand only: logos (`generation-images` paths), `color_primary/secondary/accent/text`, font, tagline, default CTA, disclaimer. Voice stays in `workspace_brand_profile`, the business name and fallback logo in `finance_settings.business_*`. Colour columns are `color_*` because `primary_color` is a retired product-registry field name. Brand colours reach image prompts; logo, font, CTA and disclaimer reach the branded creative. A brand face without Greek letters has a partner that does (`BRAND_KIT_FONT_SOURCES.greek`). An SVG logo is turned into a PNG in the browser, because the bucket refuses SVG, and the main colours can be read off the logo.

## Access

RLS on `marketing.seo` (as Google Ads). Clients read plans and assets; only the service role writes them. The brand kit is written by members holding `marketing.seo`. Both tables are in `build_storage_reference_set()`.

## Not built yet

Voice-over, captions burned over existing footage, brand films (phase 3); UGC and the performance loop (phase 4). See #344.
