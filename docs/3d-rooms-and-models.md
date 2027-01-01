# 3D Rooms, Renders and Generated 3D Models

Reference for the 3D and interior-visualisation stack as it runs today (2026-11-26).
User-facing pages: `public/documentation/3d-rooms.html`, `product-3d.html`.
Open work lives on GitHub (#617 generated furniture, #604 kitchen studio, #608 generators from geometry).

## 1. What exists

| Capability | Where | Runs on | Cost to the user |
|---|---|---|---|
| Read a plan / photo / render / drawing page into a 3D room | `scene-studio-read` | Claude `claude-fable-5-2`, strict `output_config.format` schema | `scene-studio-extract` ($0.25/image, `ai_markup` ×1.5) |
| 2D floor plan of a storey (walls by type, doors with swing, windows, rooms with areas, furniture, scale bar, legend, level switch, PDF), read-only | `PlanView2D` + `src/lib/scene/planDrawing.ts` (`levelPlan`), the editor's 3D / 2D toggle, `manage_scenes` `open` `mode: 'plan'` | browser, the same `floor_plan_*` rows | free |
| Edit the room (move, rotate, walk, finishes, colour plan, sun) | `SceneEditor` / `SceneCanvas` (browser) | three.js 0.178 | free |
| Clean seamless texture for a surface | `surface-texture` | Gemini | 6 credits |
| Photoreal render of the current view | `generate-interior-gemini` `mode: 'scene-render'`, `model_tier: 'fast'` | Gemini Nano Banana 3 | 6 credits |
| Object edit / area edit on a render | `generate-interior-gemini` `mode: 'image-edit'` + client mask composite | Gemini Nano Banana 3 | 6 credits |
| Make one object 3D / Make All Furniture 3D | `object-3d` → MIVAA `/api/internal/object3d/generate` | SAM 3D Objects on fal, for every product photo and room piece | 10 credits per NEW model (an existing one is placed free), refunded on failure |
| Make a piece from a description | the *Make with AI* card in the editor, `scene_library` `make` → `object-3d` with `description` → MIVAA `/api/internal/object3d/described` → Modal app `bob-build` (CPU) | Claude writes and checks, Bob builds; see §4e | 10 credits (`object-3d-described`), refunded when it does not pass |
| Make a material from a description | the same card, `scene_library` `make` → `scene-library` action `make` | Gemini draws, Claude checks; see §4e | 6 credits (`surface-texture`), free again for the same words, refunded when it does not pass |
| Find Something Similar (a room piece with no catalogue product) | `SimilarItem` in the editor → `catalog-image-search` → `object-3d` with `reference` | Google Images, Gemini Nano Banana 3, then SAM 3D | 1 credit a search, 10 per model, refunded on failure |
| Premium Generation (a product only, asked for) | `object-3d` with `quality: 'premium'` | Rodin 2.5 on fal | 15 credits (`object-3d-premium`); a photo not on white fails, refunds and keeps the standard model |
| Photo Mode picture | `PhotoMode.tsx` (browser) | MuTracer (`@meimu/mutracer`, WebGPU, its own OIDN) when a WebGPU device can be made; otherwise `three-gpu-pathtracer` 0.0.28 + Intel OIDN (`oidn-webgpu`) | free |
| Baked light | `bakedLight.ts` (browser) → `scene_lightmaps` | path tracer, 256 spp, 5 bounces | free |
| 360° view of a saved view | Edit views → Render 360° (`ViewPanoramas`, `panoramaRender.ts`) → `floor_plan_views.panorama_*`; the client tour's 360° button (`PanoramaTour` → `PanoramaViewer`) | MuTracer: six 768 px cube faces, 96 spp + OIDN, one exposure, stitched to a 3072 × 1536 JPEG; without WebGPU `three-gpu-pathtracer`'s `EquirectCamera`, 128 spp, no denoiser | free |
| Walkthrough / before-after video | `WalkthroughRecorder.tsx`, `beforeAfterVideo.ts` | frame-by-frame 24 fps, `mediabunny` MP4/AVC or WebM/VP9 | free |
| Kitchen drawings, cut list, assembly and tile sheets, kitchen price | `KitchenDrawings*`, `AssemblyDrawings`, `TileDrawings`, `price_kitchen` | browser + SQL | free |
| Open a door, drawer or flap by hand: hover shows an "Open drawer" pin, a double-click or the pin opens it; in the client tour a plain click does. Room doors swing the same way. The finished build in an assembly guide does too | `MovingFront` (shared), `cabinetPanels.generateCabinet` `motions` + per-board `front`, `GuideScene` `FrontPins`, `guideBuild` `opens` | browser | free |
| Client Choices | `ClientChoices` in the editor → `floor_plan_choices` → `WalkthroughChoices` on `/cv/:token` → a project request → Accept Choices (`apply_client_choices`) | browser + SQL | free |
| Client walkthrough link | `/cv/:token` (`walkthrough_floor_plan_id`), `/p/:token` | `_shared/scene-walkthrough.ts` | free |
| Tour controls: mini plan with position and heading, guided-walk scrubber, keyboard shortcuts, hide controls, save view, gallery with before/after | `PlanInset`, `WalkScrubber`, `TourShortcuts`, `ClientGallery` + `core/ui/before-after-slider` | browser | free |
| Bill of materials and Add to quote | `SceneQuote` (editor), `manage_scenes` `materials` / `add_to_quote` | `scene_material_quantities` + `add_scene_to_quote` (SQL) | free |
| Place a catalogue product at real size | editor "Product", `manage_scenes` `place_product` | `product_scene_fit` (SQL): measured model size, else stated size; draws the product's own GLB | free |
| Public "Plan your room" | `/embed/planner?key=&product=` (product widget) | `SceneCanvas` on an in-memory box room; `products-3d-api` `list` gives `model_url` and size | free, nothing saved |
| Virtual staging (furnish an empty photo) | `generate-virtual-staging` | Gemini Nano Banana 3 | `GENERATION_CREDIT_COSTS['gemini-nano-banana-3']` |
| Unstage (empty a photo) | `generate_gemini` mode `unstage` | Gemini Nano Banana 3 | same |

There is no standalone Scene Studio page. A 3D room opens on the agent canvas (`AgentHub` → lazy `SceneEditor`),
from the Vision / JARVIS `manage_scenes` tool, the Interior Design toolkit ("My 3D Rooms", "Editable 3D From a
Plan/Photo"), or "Open in 3D" on an image. Gate: module `scene-studio` (client `isModuleAvailable`, server `moduleGate`).

`manage_scenes` actions: create, status, list, open (view / plan / walk / make_3d / find_similar / drawings, fronts, sun_hour), finish,
price_kitchen, handles, cut_list, layout, price_line, share_walkthrough, render, renders, drawing_set,
assembly_sheets, choices, offer_choice, offer_layout, withdraw_choice, accept_choices (card first), walkthrough_video, photograph, bake_light, client_look, storeys, add_storey, add_stairs, and for the
outside: outside (the report), set_roof, set_facade, set_plot, add_zone, add_fence, add_plant; open with mode
`exterior` shows the house from outside, render with mode `exterior` renders it photo-real from outside. create takes
`pages` (several pages of a project drawing or a PDF link) or `image_urls` (several plan images) and reads a whole house. The editor's strip has Exterior / Open roof and the Roof & Garden dialog.

**Versions** (2027-01-01): React 19.3, React Three Fiber 10 beta and drei 11 alpha, pinned exactly because both are pre-releases; three r187. Import both from their `/legacy` entry, which keeps `WebGLRenderer`: the main entry renders with WebGPU and silently ignores `onBeforeCompile` and `ShaderMaterial`, which baked light, box-projected reflections, n8ao and the effects are made of. The new renderer was measured and is not faster here (530 objects: 7.3–8.1 ms of processor time per frame against 6.2–7.2 ms, and 13–14 ms against 9–11 ms with shadows redrawn), so a rewrite waits for a reason, see #754. `three-gpu-pathtracer` stays on 0.0.28: from 0.0.29 it has no WebGL path tracer, which Photo Mode falls back to and baked light needs. A floating label uses `SceneHtml`, never drei's own `Html`: on React 19 that one silently loses the first label of a scene.

**Shadows are redrawn when something changed, not every frame** (`shadowsOnChange.ts`): the renderer compares what casts, where it stands and the lights before each shadow pass. It cut a two-room home from 1,133 draw calls a frame to 365. A pass that draws the scene with things hidden sets `gl.shadowMap.autoUpdate = false` around itself, or it wipes the shadows for the next frame.

**Moving and measuring** (`placeSnap.ts`, `PlaceGuides.tsx`): a dragged object lines up with walls and neighbours within 12 cm, comes back out of a wall, shows the free space on its four sides and names what it overlaps; Shift places it freely. Measure takes two clicks. Mirrors we draw ourselves reflect the room live (`LiveMirror.tsx`); a mirror that is a downloaded model does not.

## 2. Data

`floor_plans` (the scene) · `floor_plan_rooms` · `floor_plan_walls` · `floor_plan_openings` · `floor_plan_objects`
(incl. `model_status`, `model_storage_path`, `model_source_url`, `model_error`, `model_finish`, `model_updated_at`,
`size_source`) · `floor_plan_surfaces` · `floor_plan_object_finishes` (`product_id` or `colour_hex`, per `slot`) ·
`scene_renders` · `scene_lightmaps` · `product_3d_models` (`source`, `format='glb'`, `generator`, `width_m/depth_m/height_m`)
· `product_3d_model_variants`.

**360° views.** A saved view (`floor_plan_views`) holds at most one panorama: `panorama_path` (under
`scene-studio/<workspace>/<scene>/panoramas/`, a CHECK keeps it there; claimed by the scene-folder prefix in
`build_storage_reference_set`), `panorama_sig` and `panorama_rendered_at`. The sig is `panoramaSignature(homeSignature, view
position)` (`src/lib/scene/panorama.ts`): moving a piece, changing a finish or moving the view makes it stale, and a stale
panorama is never offered (`currentPanoramas`, in the editor and on the client page). The public walkthrough payload carries
`panorama: {url, sig}` per view, through the same `buildSceneWalkthrough` gate as everything else. The stitched equirect uses
three's convention (column 0.5 looks along +X, top row +Y); each cube face is traced 4 px wider than 90° so the seams sample
real pixels, and one exposure is measured across all six faces before the final trace so no seam shows a brightness step.
The tour hides the 360° button while the client is trying Client Choices: a panorama shows the design. Resting on a saved
view in Walk Around fades the live 3D into that view's panorama after 1.8 s (`PANO_SETTLE_MS`, `WalkthroughExplore.tsx`), at
the live view's heading and lens, and back out on leaving; the Photo View toggle does it by hand.
**Room doors open by themselves** when the camera is within 2.2 m in front of or behind them, swinging away from it and
re-swinging when it crosses, so the leaf is never in the way; a hand click still wins until the person walks off. They stay shut while the light is baked, a Photo Mode picture is traced or a 360° view is rendered (`shutDoors`, `doorsShut.ts`), so all three see the same home. Rings in the viewer
point at the other panoramas within 12 m; they have no depth, so one behind a wall still shows.

A `scene_renders` row stores `capture_path` (the 3D view sent to Gemini), `id_pass_path`, `id_map`
(`#hex → object id`), `camera` and `layout_snapshot`. Photo Mode pictures are rows with `source='photo_mode'`,
`credits_used=0`.

**Storeys (#638).** `floor_plan_levels` (`level_index`, `name`, `elevation_mm`, `height_mm`) is optional: a scene
with no row is one Ground Floor at 0 mm, and any `level_index` a room, wall or object uses without a row is
synthesised as the storey below + its height + a 250 mm slab (`resolveLevels`, `src/lib/scene/levels.ts`, mirrored
to Deno). Rooms, walls and objects carry `level_index`; a room with `floor_void` is Open to Below (no floor, no slab,
no area). A wall with no height of its own stands to its storey's height, or to a taller room beside it (double
height). Stairs are `floor_plan_objects` of kind `stairs` with `stair_shape`, `stair_to_level`, `stair_going_mm`;
the rise is derived from the two storeys, never stored, and the stair cuts its footprint out of the slab above.
A stairs row with no `stair_shape` is a stand-in read from a picture and keeps its own height. Adding and deleting a
storey go through `add_scene_level` / `delete_scene_level` (one transaction each; level 0 cannot be deleted).

**The outside (#638).** The derivations live in `src/lib/scene/envelope.ts` (mirrored to Deno as
`sceneEnvelope.generated.ts`), so the canvas, the dialog and the agent measure the same house.
- `floor_plan_roofs`: one row per storey (`shape` flat/gable/hip/shed, `pitch_deg`, `overhang_mm`, `ridge_axis`,
  `parapet_mm`, a roofing `product_id` or `colour_hex`). Its footprint is DERIVED by `roofPlan`: the indoor rooms of that
  storey with no indoor room above their centre, unless the row stores its own `outline`. A pitched roof sits on their
  bounding box grown by the overhang; roofing m² is plan m² ÷ cos(pitch).
- `floor_plan_facades`: the outside-wall finish; `wall_id` NULL is the whole house, a wall id overrides one wall
  (unique with NULLS NOT DISTINCT). A wall is split into stretches by the rooms along each face (`wallRunsOf`, SQL twin
  `_scene_wall_runs`), so one wall past a T-junction belongs to every room it runs along. A stretch is outside when no
  INDOOR room is on that side, so a wall onto a terrace is a facade. Gables, parapets and low walls are not in the m².
- `floor_plans.site_outline`: the plot. Garden zones are `floor_plan_rooms` with `outdoor_kind` (lawn, paving, deck,
  gravel, planting, pool, terrace, driveway): they take a floor finish like any space but have no ceiling, never count
  in interior m² or Open to Below, and are never roofed. A pool is recessed 1.4 m and cut out of the ground.
- Fences, hedges, railings and low walls are `floor_plan_walls` with `wall_kind` ≠ `wall` (height floor 300 mm, not
  1500); a `gate` is an opening in one. They never bound a room.
- Plants come from `scene_models` (a platform library, readable by anyone, files in `generation-images/scene-models/`,
  listed in `build_storage_reference_set`): an object of kind tree / shrub / planter with no product draws the library
  mesh its label names (`pickModel`), else the kind's first choice, else a procedural stand-in. Pergola, parasol, sun
  lounger and garden light are procedural; garden lights glow at night.
- **Reading a whole house.** `scene-studio-read` takes a multi-page PDF (≤ 20 MB; images several plans are combined into
  one by the tool, PNG/JPEG only, ≤ 6 sheets). The strict schema is at the size limit of Claude's output grammar: ANY
  new top-level list fails every read with 400 "compiled grammar is too large" (measured 2026-12-08), while fields on an
  existing item fit. So storey facts ride on the rooms (`level`, `storey_height_mm`, `roof_shape`, `roof_pitch_deg`,
  `outdoor_kind`, `open_to_below`), the plot is a room of outdoor_kind `plot`, and `sanitizeSceneRead` derives `levels`,
  `roofs` and `site_outline` from them. It puts every outside zone and boundary on level 0, lets only a stairs object
  climb, and stores no storeys for a single-storey read. Test a schema change against the live API before shipping. `scene_studio_apply_read` writes `floor_plan_levels` (elevations stacked with a
  250 mm slab), upserts roofs per storey and keeps the existing plot when none was read. The prompt is the DB row
  `extraction/scene_studio/plan` (section STOREYS AND SITE).
- **Outside render.** `scene-render` with `scene_view: 'exterior'` loads `generation/scene_studio_render_exterior`;
  the editor sends it whenever Exterior is on, with roof, facade, zone and boundary lines and the roof and facade
  product pictures.
- **Tour and video.** A house with a roof, a garden zone or a plot opens the client walkthrough and the recorded video
  on an orbit from outside, roof on (`orbitPose`, `WalkFrame.exterior`), dipping to white into the first room; the
  editor's Play tour starts on an Outside stop.
- Walk mode never steps onto an Open to Below void or into a pool; Photo Mode's exposure and baked light's per-room
  gain read the storey the camera or surface is on; kitchen elevations group runs per storey and draw only that
  storey's windows.
- Outside looks come from `scene_materials` rows with roles `surface:facade`, `surface:roof`, `surface:roof_flat` and
  `zone:<kind>` (CC0 Poly Haven at 2k). `pickMaterial` never offers a material whose roles are all outside to an indoor
  surface, however its words match.

## 3. The ID pass — how an object is found in a picture

Every render saves an ID pass: the same camera, each object drawn in one flat colour (`idColour(index)`, golden-angle
hues). It is what lets an object edit change only that object and what cuts an object out for Make 3D.

- **The colours are exact.** Match with tolerance ≤ 8 (`objectMask` uses 6). Hues are spread by golden angle, so with
  30+ objects neighbours sit within ~48 of each other; a ±48 match took the anti-aliased EDGE pixels of other objects —
  the TV Unit's "mask" was the outline of the bed. Guarded by `tests/unit/object3dMesh.test.ts`.
- **`id_map` lists every object in the scene, visible or not.** Being in `id_map` says nothing about being visible.
- **Make 3D picks the render where the object covers the most pixels** (`mask.box.coverage`), across all renders with an
  ID pass, and refuses below `MIN_VISIBLE_COVERAGE` (0.04% of the frame) before any charge. Never "the render on screen":
  that cut living-room furniture out of the bedroom render.
- **Walls, floors and ceilings have ID colours too (2026-12-24).** After the objects, each `wall:<id>`,
  `floor:<room_id>` and `ceiling:<room_id>` gets the next golden-angle colour, capped at 120 colours in total (beyond
  that two colours would be close enough to share a mask). `id_map` therefore holds those keys beside object ids. Every
  consumer looks a value up by object id, so the extra keys are never mistaken for an object. Renders made before this
  date have black surfaces in their ID pass.

## 3b. Render fidelity check — did the AI render keep the design?

`scene-render` sometimes invents things: wainscoting under a plain wall, fluting on a flat wardrobe, a slatted teal
feature wall. `src/lib/scene/renderFidelity.ts` is a deterministic check with no model call. It compares each AI render
with its own `capture_path`, one region at a time through `id_pass_path`.

- **Alignment first.** Gemini answers in the nearest supported aspect ratio (a 886×638 capture comes back as 1200×896)
  and reframes slightly. `alignRender` grid-searches a uniform scale and shift on blurred gradient fields. When the
  correlation is below 0.3 the verdict is `unchecked` and no region is judged.
- **Light is not a change.** A robust gain/offset on L plus an a/b offset is fitted across all region means, because
  Gemini relights the whole picture. Each region also gets its own shift of up to ±2% of the width.
- **Per region:**
  - ΔE76 after the relight.
  - `chroma`: the share of pixels whose hue is found nowhere within 2 px in the capture.
  - `added`: the share of pixels with a strong edge in the render and none near it in the capture.
  - The mean gradient, capture → render.
- **Rules.** `colour` is ΔE ≥ 25, or chroma ≥ 0.12 with ΔE ≥ 10. `detail` is added ≥ 0.15, or a gradient gain ≥ 1.2
  that is also ≥ 1.8× the capture's. Some object kinds are only judged on colour: beds, sofas, armchairs and rugs, which
  are boxes in 3D, so creases are realism; and TVs, mirrors and lamps, which show reflections and light. Plants are not
  judged.
- **Untagged pixels** (the black part of older ID passes, or the outside of an exterior) are judged on a 4×3 grid.
  Flagged neighbouring cells merge into one region named like "Walls and Floor, Middle Right".
- **Stored** in `scene_renders.fidelity` (jsonb, CHECK on `verdict ∈ faithful|differs|unchecked`; NULL = never checked).
  It runs in a Web Worker after every full render and elevation, and the first time an older render is opened.
- **Shown** in the render's Materials panel as "Matches the Design" or "Differs from the Design: <regions>". Each flagged
  region has a **Fix** button, which the user presses; nothing runs on its own. Fix:
  1. Builds the region's mask from the ID pass and maps it onto the render through the stored alignment.
  2. Sends `image-edit` with the product or finish image, or else a crop of the capture, as the sample. The edge debits
     before the call.
  3. Composites the result back inside the mask only.
  4. Saves the result as a child `area_edit` / `object_edit` and checks it again.

**Calibration (2026-12-24, Demo Apartment, the five AI renders that existed; thresholds fitted on these five).**

| Render | Seen by eye | Verdict and flagged regions |
|---|---|---|
| 2efbf479 | wainscoting on the partition wall | differs: Walls and Floor, Middle Right (chroma 0.13, added 0.125, gradient 0.71→2.52) |
| a8759dd0 | perspective changed; kitchen base and island turned black and fluted; sofa recoloured | differs: Sofa, Wall Units, Rug, Coffee Table, Floor Lamp, two areas (the island itself was not flagged) |
| b9d050c4 | invented slatted teal wall | differs: Walls and Floor, Upper Across the Picture (ΔE 26.5, chroma 0.40, added 0.40); Curtains (likely false) |
| 05a11854 | faithful | faithful (closest call: Sofa chroma 0.11 against 0.12) |
| 4b73eb21 | the window behind the sheer curtain became fluted wardrobe doors | differs: Curtains (gradient 0.69→2.06); Walls and Floor, Middle Centre Right (borderline) |

Every invention seen by eye was flagged, apart from the island in a8759dd0, and the faithful render passed. Two flags
are probably false. Nothing has been held out, so treat the thresholds as a first fit to be revisited as renders
accumulate. All five verdicts survive moving `addedShare` to 0.12 or 0.18, `hueDe` to 8 or 12, and `colourDe` to 20 or
30. Lowering `hueShare` to 0.10 flags the faithful render's sofa. Raising the detail gain to 1.4 (with ratio 2.1)
misses the wardrobe. The curtain mesh is opaque in the ID pass, so anything invented behind it is reported as
"Curtains".

**At the source:**
- The `scene_studio_render` prompt (v3) forbids panelling, mouldings, fluting, slats and feature walls, and requires a
  region-by-region self-check.
- Pressing Render while Photo Mode has settled (24 or more samples) uses the Photo Mode frame as the capture, so the
  model starts from real light.
- When baked light is current it is already in the raster capture.

## 4. Generated furniture (`object-3d`)

1. Edge: claim the row, debit `object-3d` (10 credits) or, for `quality: 'premium'`, `object-3d-premium` (15), build the input.
   Premium is refused for a room piece (400) and a supplier model (409); it remakes a ready model whose `generator` is not
   premium (`rodin-`, or the older `tripo-` / `hunyuan-3d-`), passing that model as `previous_path` so a failed Premium restores it (`ready` + `error`) instead of losing it.
   - Scene object: crop of the best render + exact mask (`cropFromRender`), noun = the object kind.
   - Product: the product photo + `object_kind` (required; a product NAME is not a prompt — a box around the whole photo modelled the floor).
   - "In these materials": the photo is first repainted with Gemini (`object_3d/clean_shot_finish`, charged separately).
   - Similar item (`reference`: a web photo with a preview to fall back on, or an uploaded capture of the room): the photo gives the
     shape only. It is always redrawn alone on white in the object's own materials (else its `colour_hex`) with the same prompt.
   - A failed remake of a room piece puts back the model it had (`previous_path`).
2. MIVAA `object3d_routes.py` picks the engine (`choose_engine`) from what was PAID for, never on its own:
   - **SAM 3D Objects** (`fal-ai/sam-3/3d-objects`, $0.02) unless `premium`: every scene object (render crop + mask) and
     every product photo. `mask_urls` if given, else a `box_prompts` foreground box when the photo is a clean shot
     (`is_clean_shot` = ≥92% of a 4% border band is studio white, ≥235 grey), else `prompt`; `export_textured_glb`, seed 42.
   - **Rodin 2.5** (`fal-ai/hyper3d/rodin/v2.5`; tier `Gen-2.5-High`, `150K Triangle`, `material: PBR`, $0.40) only when
     `premium`. The stated size goes in as `bbox_condition` — an OBJECT `{width, height, length}` in whole cm (x = width,
     y = height, z = depth) — which is what holds Rodin to the piece's proportions. Models Tripo or Hunyuan made
     (`tripo-h35`, `hunyuan-3d-v36`, `hunyuan-3d-v31-pro`) keep their `generator` and still count as premium. It takes
     no mask and no noun, so a premium run on a room piece, a photo over 6 MB (fal's limit after conversion) or
     a photo that is not a clean shot raises `PremiumNotPossible` → refund. It is never quietly made with SAM instead.
   - Both: 13 min deadline (Rodin takes ~3 min; the edge's stale window is 15), 80 MB cap, `glTF` magic check; then
     `finish_glb` (`app/services/generation/glb_post.py`), in this order:
     1. **Shape gate.** The mesh's world bounding box against the size it will be drawn at (`size_m`, else the room
        object's `fit_size_m`). After the best uniform scale, any axis (5 cm or more) more than **2×** off refuses the mesh
        (`ModelRefused` → refund, the earlier piece or the parametric one stays). A floor lamp modelled as an 8 cm plank
        was being stretched to 38 × 38 × 160 cm; now it never reaches the room.
     2. **Not metal.** A material with no `metallicFactor` and no metallic-roughness texture gets `metallicFactor 0` (glTF
        reads absent as 1, so every SAM piece rendered as murky metal); an absent `roughnessFactor` gets 0.8. The browser
        applies the same rule to older files (`notMetal` in `meshModel.tsx`, `lib/scene/gltfMetalness.ts`).
     3. **Colour drift.** The object's pixels in the photo the model was made from (under the mask, else the non-white
        ones in a clean shot) against a flat front render of the model (painter's order, one texel per triangle, from
        ±30°, so a back panel the photo never showed does not count). Both are clustered in Lab with lightness weighted
        0.2 (one fabric in light and shade is ONE region, a black leg another); the model's largest region is paired with
        the nearest photo region. Over **ΔE2000 6** that region is moved onto the photo's (mean shift, a/b spread scaled
        0.75–1.33, L ±25, a/b ±40); texels nearer another region — legs, seams — are left alone. Still over **10**
        after → `colour.warning` "Colours may differ from the photo.", shown in the editor. A room piece made from a
        prompt with no mask has no clean photo of itself, so it is not measured (and says so).
     4. Opaque textures re-encoded as ≤2048 px JPEG.
     The measurements land in `quality` (product / variant rows) and `floor_plan_objects.model_quality`
     (`extent_m`, `metal_defaults_fixed`, `colour.{delta_e_before, delta_e_after, corrected, warning}`). Re-hosted to `generation-images`
     as `.glb`; `log_external_call` at that engine's `ai_model_pricing` row; `generator` records which engine made it.
     Failure → refund + `failed` with the provider message. Never a second engine after a failure.
3. Browser: `meshModel.tsx` + `lib/scene/modelFit.ts` stand the GLB in the object's box (y-up, front +Z, natural axes, max
   per-axis stretch 1.8).

**Size.** A SAM mesh has proportions, not metres. In a 3D room it takes the object's box. A generated product model gets
`width_m/depth_m/height_m` only from a size a PERSON stated (`size_mm` on the request, or a room object with
`size_source='manual'`). A product placed in a room or in the public embed takes, through `product_scene_fit`, that
measured size, else the product's stated size, else an ASSUMED 60 × 60 cm that the screen and the agent say out loud.

**One 3D system (#656).** Room Planner (`room_layouts`, `/room-planner`) was a second viewer of the same job and was
folded in: its quote became `add_scene_to_quote` over `scene_material_quantities` (floor and ceiling from the room
polygon; walls, one wall, splashback and painted areas from wall length × height, less the union of openings, bands
and zones, so an overlap is taken off once; roofing from the roof slope and outside walls net of openings; `waste_pct` per surface, roof
and facade, default 10), its product models and real size became `product_scene_fit`,
and its public embed became a 3D box room. `/room-planner` redirects to My 3D Rooms. Never add a second 3D viewer.

**Client tour controls.** The mini plan reads `SceneCanvasHandle.pose()` + `facing()` every frame (in Walk `pose().target` is stale, so heading comes
from the camera itself) and shows the storey of the room the camera stands in (`cameraInRoom`); a room on it is `go({type:'room'})`, the same
action as the room chips. The guided-walk scrubber does not have a clock of its own: play, drag, markers and keys all set the PAGE SCROLL,
which is what drives `walkthroughStage`, and its stops are sampled from that function's captions (`walkthroughStops`). Shortcuts are one
table, `TOUR_SHORTCUTS` in `src/lib/scene/tourShortcuts.ts`; the `?` sheet renders it. In Walk, W A S D / arrows / Q E are read by
SceneCanvas's walk controller, so the tour leaves them alone there. Nothing fires while typing in a field or with Ctrl/Cmd/Alt held.
Save View shows only to a signed-in visitor who can read the `floor_plans` row (the same `moodboards.use` capability the
`floor_plan_views` insert policy asks) and writes through `sceneStudioService.addView`. The gallery lists `currentRenders`. A picture
gets a before/after only when its camera carries `from_photo` (rendered from the photo's own camera) AND the scene was read from a photo
(`source_kind='photo'`); the before is that photo, sent as `source_photo_url` on the client view only (`buildSceneWalkthrough(..., clientView)`),
never on a property listing. No other pairing is made.

**Client Choices.** The designer sets a finish, or arranges a room, and offers it, with an optional price difference. The client tries the offers in the
shared tour (nothing is saved) and sends them; `record_client_view_feedback` words the request from the stored labels and prices, so
only ids come from the browser. The design changes when the designer presses Accept Choices in the project's Requests; the other
options are then repriced from the new design. Served only on a client view with feedback on, never on a property listing. A painted
feature wall is kept when Walls is chosen. A model made from a product instead of a plain colour cannot be recoloured, so its parts cannot be offered.
A layout (`floor_plan_choices.layout`, rules in `roomLayout.ts`, mirrored) is the places of one room's loose furniture; kitchen units and
stairs are fixed. Once a piece is added or removed the layout is hidden from the client and refused on accept. Baked light is not shown
while a layout other than the design is tried.

**On the quote.** `apply_client_choices` also records each accepted option in `floor_plan_accepted_choices`, with its difference against the
original design (`floor_plan_choices.price_delta` restarts on every accept). `add_scene_to_quote` puts the measured products and those
differences on a draft quote: the one named, or with none the project's draft, created when there is none (never a project plan's quote,
which is rebuilt from its plan). A catalogue floor, wall or ceiling is priced by its m², not by the difference. A reduction is a discount
on the room's own lines, because an invoice takes no negative line. `scene_quote_lines` remembers what each room put on each quote, so
adding it again updates that share only. A product laid AND placed as a piece goes on as its m² line plus a separate
"placed pieces" line with no price, as does any product whose sale unit is not the unit of the line. A choice the room no longer shows is left out and reported. Reached from Add to Quote on the
accepted request, Bill of Materials and Quote in the editor, and `manage_scenes` `add_to_quote`.

**Two tabs.** An object save sends only the fields that tab changed, each with the value it was changed from; `save_scene_objects`
refuses the whole save when another tab or person changed one of them, and never inserts, so a deleted object stays deleted.

**Showroom renders.** A variant's render is stored under the variant's own id. If the tab closes before it is attached, rendering the
variant again returns that image free; a charge that left no image is refunded first (`refund_lost_job`).

**Colour.** Generators drift: the Demo Apartment's sage sofa came back brown. `matchColours` (`lib/scene/colourMatch.ts`) moves the
baked texture onto the chosen colour of each part when the model loads, in the editor and on the client link, keeping its shading. A
new choice starts from the colour named in `model_finish`, so recolouring is free. A part that is a wholly different colour is left
alone: that model needs making again.

**Texture.** A mesh cut from a render carries that render's light: a sage sofa in a warm render came back taupe. A
product packshot gives truer colour than a room crop.

**Probe:** `object_3d.generation_failing` (registry, warning, autoheal off): ≥3 runs in 24h with <50% ready, or a row
stuck `processing` > 30 min.

## 4b. Picture finish and architectural trim

- **Photo Mode and 360° views develop with AgX** (`PHOTO_LOOK` in `src/lib/scene/photoFinish.ts`: contrast 1.14, saturation 1.1,
  a slightly warm white balance, exposure ×1.15 over `photoExposure`, because AgX sits darker than ACES at one exposure). A Photo
  Mode still also gets a vignette and window bloom (`PHOTO_LENS`, MuTracer's own display settings); a 360° view does not, since
  each cube face would carry its own and the seams would show. The live view (Walk, 3D View, client tour) stays on ACES, because
  on the Demo Apartment AgX greyed the anthracite fronts and the oak. While WALKING it adds `LIVE_FINISH`: the view outside is
  drawn ×1.7 brighter (an interior-exposed camera sees a bright window), and a bloom with threshold 1.3 catches only those windows,
  plus a light vignette. The 3D View overview gets neither: there the sunlit wall caps crossed the threshold and haloed. Walking
  fps on an Iris Xe stayed 27.8–37.5 against 28.8–33 before (measured 2026-12-24, headless Chrome).
- **Traced pictures and the baked light are lit by a daylight sky**, `public/env/sky.hdr` — Poly Haven "Kloofendal 48d Partly
  Cloudy" 1k by Greg Zaal, CC0 (https://polyhaven.com/a/kloofendal_48d_partly_cloudy, licence https://polyhaven.com/license). It
  replaced "Kloofendal Overcast" on 2026-12-24: an overcast sky has no direction, so the rooms lost their sun patches. In this file the
  sun is 0.6% of the pixels and 54% of the energy; `tameSky` clamps anything over 8× the sky median (that sun; the scene's own sun light stands
  in for it, so the light presets keep working) and scales the sky half to the mean of the gradient sky it replaced, so exposure lands
  where it did. If the file cannot be loaded the old gradient is used. Night scales the sky by the live view's night factor.
  The scene sun is drawn at `SUN_STRENGTH` (2.3× the sun preset, `sceneDetail.tsx`; 1.4× before 2026-12-25) because it also carries
  the sun that clamp removes: at 1.4× the partly-cloudy bake left the bedroom's window patch 16% dimmer than the overcast bake had.
- **The window sun patch is drawn live, not baked** (since 2026-12-25). A bake keeps the scene sun's light everywhere except its direct
  hit on the baked texel itself (`state.depth == 1u` skip in the tracer), so the sun's bounce stays in the map; the live shadow-mapped
  sun adds the direct patch on floors, walls and ceilings at the bake's exposure (`scene_lightmaps.sun_scale`, the median room
  exposure). A 1.6 cm texel could only draw the patch blurred (10–90% edge 21–35 px); the shadow map draws it crisp and in the
  place Photo Mode traces it. Window frames cast that shadow. From above (no room under the eye, no ceiling) the live sun fades out
  and the overview shows the roofed bake. A bake with `sun_scale` NULL is an older one that holds the direct sun in the map.
- **Trim is derived from the walls and openings** by `wallTrim` (`src/lib/scene/archTrim.ts`), never stored: skirting on each room
  face of a wall (not on the facade), door and cased-opening architraves on both faces, an inside window board under every window with a
  sill, a light switch on the latch side of each door at 1100 mm (the hinge side when there is no wall), and a floor socket at 300 mm on
  each wall stretch of 1.5 m or more, none in a room holding a WC, bath or shower. Kitchen base runs draw the sockets and isolators their
  electrical drawing (`runServicePoints`) places above the worktop. A window frame sits 20% of the wall thickness toward the outside,
  leaving the deeper reveal inside; its stone sill is outside only.
- **Edges are eased**: cabinet boards 1.5 mm (boards under 8 mm stay square), a one-piece worktop 3 mm, door leaves, linings, window
  frames and trim 3–4 mm. Walls, floors and ceilings stay square — the bake charts each flat face of those meshes, and a rounded edge
  would make a wall mesh unbakeable. Trim and boards are not baked surfaces, so adding them never changes `atlas_sig` or `home_sig`.

## 4c. Free library materials, models and styling props (`scene-library`)

ONE "find or make" flow per missing item, in a fixed order: (1) the workspace's own catalogue material or model always wins, see *Own products first*;
(2) a library item: materials from Poly Haven and ambientCG (searched live, CC0), models from our index `scene_library_models`; (3) made from a
description, a piece or a material (§4e, paid); (4) for an object, make it 3D from a photo (`object-3d`, paid, unchanged). A material that nothing fits and nobody describes stays as it is.

- **Furniture models come from Amazon Berkeley Objects (ABO), not Poly Haven** (2026-12-26). Poly Haven has 85 furniture models and
  put a coffee cart where a nightstand was asked. `scene_library_models` indexes about 14,100 vetted models (2026-12-27; the counts in this bullet are the first round): 3,556 ABO pieces (CC BY 4.0, credit
  "Amazon.com") plus 18 plants, vases, books, toilets, a vanity and a bath that ABO does not have (Aether Assets, Objaverse) 51 hosted kitchen and plant pieces and 1,013 hosted HSSD pieces (below; licence and
  author per row). Every row pins the Hugging Face revision it was read at, so a file cannot change under us. ABO and the Aether pieces
  face +Z and are in real metres; a source that faces another way carries `turn_deg` and is turned when stored.
- **A model is matched on kind, then proportions, real size and colour** (`judgeModel` in `scene-library/match.ts`). A piece that would
  be stretched by more than 1.45 between two sides, or scaled by more than 1.6, does not fit and is never picked by itself. `kinds` never
  crosses: a trolley is not a nightstand. Bed and seat heights only rank, and a piece whose size was estimated takes the model's height.
- **`main_hex` is measured, not named**: the largest colour cluster of the model's own texture, weighted by triangle area (for a bed,
  the frame rather than white bedding). The viewer recolours from it, so a new upholstery colour leaves the legs alone; a plant is never
  recoloured. Cushions and other props without a part are still dyed whole.
- **Credit is shown wherever the room is** (`ModelCredits`: the editor and the public walkthrough), because CC BY asks for it. Library
  models are styling pieces and are never offered as products. When a piece is remade with `object-3d`, the trigger
  `scene_object_library_link` drops the library link and the credit with it.
- **Nothing is mirrored.** Only the item used is
  downloaded, stored once under `generation-images/scene-library/{source}/{source_id}/{files_hash}/` and reused by every room.
  `scene_library_assets` (a platform cache, no tenant data, written only by the edge function) records the source, id, URL, SPDX
  licence, authors, `files_hash`, resolution or polycount, kept files and bytes; `scene_library_uses` records what each was put on,
  the query, the score and who picked it (auto / user / agent). The prefix is in `build_storage_reference_set()`.
- **The catalogue wins in three places**: `resolveFinish` draws a product before a library material; the edge function refuses
  (409) a surface or part with a product, or a catalogue piece with its own model, before it searches; and choosing a product or a
  colour clears `library_asset_id`. Pinned by `tests/unit/sceneLibraryPreference.test.ts`.
- **Auto-pick only when it clearly fits**: the category agrees and, where the surface has a colour, the colour agrees (ambientCG's
  hex, or Poly Haven's colour tags; no tag = unknown = not picked). Otherwise the list is shown and the person chooses.
- **What is kept**: materials as published at 1k (albedo, OpenGL normal, roughness; ~1.5–1.8 MB; AO is not used by the renderer and
  is not kept). ABO is read from a web-size copy (1024 px WebP, meshopt, ~290 KB each). ambientCG has
  no physical tile size, so its materials tile at 1 m. A stored model is cut to at most 20,000 triangles, a prop to 8,000 (`simplifyGlb` in `scene-library/simplify.ts`, meshoptimizer,
  each primitive in proportion); `polycount` records the stored copy. Book Encyclopedia Set 01 went 67,306 → 7,975 and the living
  room walk went back from ~24 to ~32 fps.
- **Honed or polished is read off the material's own roughness map** (`surfaceMaps.ts`). A map averaging under 0.3 is polished
  stone: floored at 0.08 and reflected box-projected (`boxProjection.ts`: the room's probe is re-aimed through the room's bounding
  box from where it was captured), so the island and the run reflect the same walls and the old seam across the island is gone.
  Any other map is honed and floored at 0.6. Marble012 (0.07) is polished.
- **Fetches** go only to the library hosts (`LIBRARY_HOSTS` in `scene-library/match.ts`), https, at most two redirects each to an
  allowed host, DNS-checked, size-capped. Free, so no debit; rate-limited per user by `system_settings.scene_library_rate_limit`.
- **Styling props** (plant, vase, books, cushion, throw) are `floor_plan_objects` placed in a room or on a piece (cushions toward
  the back of a sofa or bed). They are not products. The UI and the `scene_library` agent tool credit "Powered by Poly Haven".
- **A cushion or throw takes the room's colour.** Placed on a piece, it gets `colour_hex` = `textileAccent`: of the room's curtain,
  rug and artwork colours and the other pieces' upholstery / bedding / fabric finishes, the one furthest (CIELAB) from the piece it
  sits on, never near-black or near-white. A library prop with a colour is dyed whole (`WHOLE` in `colourMatch.ts`): every texel takes
  that colour and keeps 22% of its own lightness variation, so a patterned asset reads as a tone-on-tone weave; detail finer than 4
  texels (the weave, stitching) is added back at up to ±8 levels (`keepDetail`), so a dyed cushion is still fabric, not plastic. Demo: sofa cushions
  #cfc5b4 (the living-room curtains), bed cushions #8fa3ad (the bedroom artwork).

**Hosted copies.** 1,064 rows (`imagineio`, `simready`, `hssd`) carry `storage_prefix`: we prepared the file (upright, metres, facing +Z, about 20,000
triangles, 1024px WebP) and keep `model.glb` + `thumb.webp` in `generation-images/scene-library/index/…`, because the originals reach 79 MB, are
USD, or (HSSD) use KTX2 textures the cutter cannot read. `build_storage_reference_set()` lists that folder; without it the orphan cleanup would delete them. A hosted copy is never cut a second time.

**HSSD** (2026-12-27). 1,013 pieces from `hssd/hssd-hab`, chosen for the gaps in ABO: 107 wardrobes, 33 baths, 26 toilets, 21 cookers, 16 fridges
(eight about 60 cm wide or narrower) and 13 vanities, plus about 45 each of the common furniture. Every piece was looked at; hoods lying on
their back, toys, shop fridges and pieces with a visible brand were left out. The published files already face +Z, whatever `front` in their
config says. Labels are ours (type, colour, size), because the original names carry product brands. The dataset is CC BY-NC 4.0; we use it under
written permission that the platform owner confirmed on 2026-12-27 (the letter is not in this repo). The credit says so, the licence CHECK allows
NC for this source only, and `is_active = false` on `source = 'hssd'` withdraws the set from new picks.

**Style.** Every row carries `styles`, strongest first, out of eight (`src/config/roomStyles.ts`: modern, scandinavian, mid-century, industrial,
rustic, classic, boho, glam); empty means the piece suits any room (appliances, plants, bathroom ware). Claude Sonnet 5.6 tagged them from their
pictures after a 60-piece trial against Haiku 5.5 and Opus 5.6. The room's style is `floor_plans.room_style`: set by the **Style** select in the
room, the agent (`manage_scenes` action `room_style`) or the furnish designer when nobody chose one. With none, the room follows the library pieces already
in it once two agree (`styleOfPieces`). Style only ranks: it never makes a wrong size fit, and a wrong style can still be picked when nothing
better exists, which is then recorded as a gap. New rows need `styles`; NULL is treated as "any".

**Rugs, wall art and mirrors** are matched on their face (`faceOf`): a rug on its two sides, whichever way it lies, a picture or mirror on width and
height. `placeFlat` turns the rug when needed, gives the piece the model's thickness with its back still on the wall, and lets a piece whose size was
a guess take the model's proportions. Pictures and mirrors are never recoloured. Wall art comes from ABO only, because the pictures themselves are
covered by its licence; HSSD wall art was left out, and so were ABO pictures with slogans, maps, flags or patent drawings. Library mirrors show plain
glass, not a reflection.

**Gaps.** A piece (not an appliance) looked up with no good result is written to `scene_library_misses`, one row per piece, with its size, colour, style
and reason: nothing close, wrong size or wrong style. `/admin` → Agent Harness → Quality → **3D Library Gaps** (`scene_library_gaps`, operator only) lists them by
kind next to how many the library holds. That is the list to add models from.

**RoboCasa** (2026-12-27). Kitchen pieces (fridges, microwaves, ovens, dishwashers, hoods, cookers, toasters, coffee machines, kettles, stools, plants) from
`codepawl/robocasa365-glb`, CC BY 4.0, read from their own page at first use. The sizes the set lists do not match its meshes, so ours are measured, and
pieces of unreal size were left out.

**IKEA** (2026-12-27). 3,643 pieces from `T-K-233/ikea-furniture`, read from that page (pinned revision) at first use. The models are Inter IKEA Systems B.V.'s:
licence `Used-With-Permission`, on the platform owner's word of 2026-12-27; the wording of that permission is not in this repo. The licence CHECK allows it for
this source only, and `is_active = false` on `source = 'ikea'` withdraws the set. The files are Draco-packed, so `simplify.ts` decodes them and always writes
them back unpacked: the viewer has no Draco loader. Hanging lamps are stored upside down (`upside_down`). Beds are left out, because every one is a bare
frame with no mattress; so are pictures (third-party artists), flat-lying mirrors and pieces whose size is not believable.

**ArtVIP** (2026-12-27). 53 pieces from `X-Humanoid/ArtVIP` (Apache 2.0), converted from USD and hosted by us under `scene-library/index/artvip/`: lamps,
wardrobes, hoods, desks, microwaves, chairs. Its other pieces were too heavy, plain grey or oddly sized.

**3D-FUTURE** (2026-12-27, source `futuremodels`). 3,523 pieces, 707 of them beds that come made up, from the original zips in `JIAQI-CHEN/3D-Front`: real
metres, one picture per piece. Hosted by us under `scene-library/index/futuremodels/`. The GLB copies of this set elsewhere (InternScenes,
`mostafafaheem/furniture`) are scaled to 2 m and multiply each picture by its own average colour, so dark pieces turn black: do not use them. About one
piece in eight had a black shadow sheet under it, removed before upload (a ceiling light keeps its flat underside).

**GRScenes** (2026-12-27, source `grscenes`). 671 pieces from `InternRobotics/InternScenes`, for what was missing: 114 curtains and blinds, ceiling lights,
plants, wall art, washing machines, sinks. Its files mix millimetres and centimetres, so each was set to metres by what its type can measure.

**Coohom** (2026-12-27, source `coohom`). 380 pieces built by SAM 3D from the photos and sizes on Coohom's model pages; no file was taken from their viewer.
A photo is segmented by a box round the whole piece, not by a word: "shelf" took one shelf of a bookcase. Every result was compared with its photo and
133 were refused (a missing pot, basin or surround). `true_size = false` where its proportions differ from the listed size by more than 22%.

**Own products first** (2026-12-27). A search for a piece reads the workspace's own products of that kind before the free library. `scene_own_products` finds them;
`product_scene_kind` says what kind a product is, from its product type or else its name (English and Greek), by the patterns in `scene_kind_rules`. Kind `none` is
a part (a mixer, a lampshade cover), never a piece. A product counts as **ready** only with a GLB and a real size, so 200 sinks without models change nothing.
- `ownFirst` (`match.ts`) decides. From `system_settings.scene_library_own_first.min_ready` ready products of a kind (10; edited on the 3D Library Gaps panel in /admin)
  the free ones of that kind are no longer offered **in that workspace**, unless none of its own fits; then they are shown as not sold and a person picks. Furnishing by the agent still takes one.
- Free models are never deleted: the library is shared by every workspace, and a kind comes back by itself when its products go.
- Choosing an own product puts the product itself on the piece at its own size, back on the wall (`placeOwn`); it is then on the bill of materials like any product.
- Rooms already dressed with a free model are not changed. The piece says how many the workspace now sells and offers *See Yours* (`scene_own_kinds`).
- Products with a photo and a size but no model get *Make N in 3D*, ten at a time, at the normal `object-3d` price, for whoever does not want to wait for the nightly job.

**The nightly job** (2026-12-27, background agent `product-3d-models`, module `scene-studio`). Runs every 10 minutes between 01:00 and 05:00 UTC, a few products a run, until
`config.daily_limit` (50) are started that day. Switch, progress per kind and waiting photos: *Your Products in 3D* on /admin; schedule and limits: Agent Ops, Background Agents.
- `product_3d_due` lists the workspace's active products that have a scene kind, a stated size and a photo but no GLB row. Tiles, paint and flooring have no kind; rugs and artwork are drawn, so they are left out.
- One Claude turn (prompt `generation/object_3d/photo_check`, JSON-schema output) picks the best of up to four photos or refuses. A refusal is written to `product_3d_queue` with its
  reason and is not asked again until the product's photos change or a person presses *Use this photo*. A failed model waits in the same list; nothing is retried by itself.
- The model is made by the same code as Make 3D (`_shared/object-3d.ts`), without a debit: both costs are logged as platform work. The queue row is written before the paid call.
- Free models are never deleted by it. Once `min_ready` of a kind are ready, the rule above hides them.

**What the assistant picked** (2026-12-27). Every pick stores the next three candidates in `scene_library_uses.others`. The room's side panel lists the picks nobody has looked at under
*Picked for You*: a picture swaps it in, *Keep* stamps `reviewed_at`. A pick leaves the list by itself once the piece is changed or removed (`openPicks`), and the same pick on several pieces is one entry.

**The Materials tab** lists catalogue products and boards, then *Free, Not Sold by You* for library materials and models. A plain colour is never listed as a material.

**Where the files are** (2026-12-27). Every set is in our storage under `scene-library/index/<source>/<id>/`. ABO, IKEA, RoboCasa, Aether and Objaverse are copied as
published, so they are still cut to 20,000 triangles when first used (`COPIED_AS_IS`); the others were cut before upload.

**Curtains** are matched on width and drop only (`faceOf`), never on how deep the folds are.

**One search reads up to 3,000 rows of a kind** (`INDEX_PAGES`), because PostgREST returns 1,000 at most and sofas alone are past that.

**Appliances.** An `appliance` piece is matched by what its LABEL says (`applianceKind`: fridge, oven, microwave, dishwasher, washing machine, hood, cooker), so a
fridge never becomes an oven; a label that names none gets no automatic pick. An appliance or a plant from the library is never recoloured.

### Model sets looked at on Hugging Face (2026-12-26)

| Set | Licence | Verdict |
|---|---|---|
| `Optikan112/abo-furniture-glb`, `codepawl/abo-glb` (ABO, 7,953 products) | CC BY 4.0 | **Used**: furniture and lamps |
| `StarAtNyte1/aether-assets` (1,460, metres, credit per item) | CC0 / CC BY per item | **Used**: plants, vases, toilet, vanity |
| `codepawl/objaverse-clean-glb` (6,015) | CC0 / CC BY per item | **Used piece by piece**: toilets, bath, plants, books |
| `imagine-io/PhysicalAI-Simready-Kitchen-Assets` (575) | CC BY 4.0 | **Used**: 33 pieces (fridges, ovens, microwaves, hoods, cooker, dishwasher, pendants, stools, fruit bowls, toasters, coffee machine, plants), shrunk and hosted by us |
| `cfahlgren1/1955-suburban-house-objects` (1,628) | CC0 | Usable, but one 1950s American house style |
| `leejason2025/njc-household` (5,466), `nvidia/USDCraft-10K` | CC BY 4.0 / Apache 2.0 | Not used: AI-made or modelled by code, below ABO quality |
| `nvidia/simready-assets` (3,285) | CC BY 4.0 | **Used**: 18 home pieces converted from USD (plants, dishwashers, fridges, gas cooker, hood, kettle, toaster, vase, coffee table, stool). The rest is food, warehouse and car parts |
| `imagineio/PhysicalAI-SimReady-Assets` | All rights reserved | **Never** |
| `codepawl/robocasa365-glb` (RoboCasa, 1,576 kitchen pieces) | CC BY 4.0 | **Used**: 399 pieces |
| physicl, projectsim/Kaedim, ForgeCAD, UrbanVerse, Smithsonian | CC BY 4.0 or similar | Not used: shop, medical, industrial, street or museum pieces |
| `T-K-233/ikea-furniture` (36,447) | Inter IKEA Systems B.V. + permission | **Used**: 3,643 pieces. Without the permission this set may not be used |
| `X-Humanoid/ArtVIP` | Apache 2.0 | **Used**: 53 pieces |
| `JIAQI-CHEN/3D-Front` (3D-FUTURE originals, 16,563) | Alibaba + permission | **Used**: 3,523 pieces |
| `InternRobotics/InternScenes` (GRScenes, 8,936) | InternRobotics + permission | **Used**: 671 pieces |
| Yootta World-SimReady-Home | Own terms, gated | Not used: 500 whole rooms for robots, not separate pieces |
| Nfinite | Own terms, gated | Not used yet: access is approved by hand |
| Coohom model library | Coohom + permission | **Used**: 380 pieces built from its photos |
| ShapeNet | Per person, research | Not used: old simple models, no real sizes |
| InteriorAgent | Own terms, non-commercial | **Never** |
| `hssd/hssd-hab` (HSSD) | CC BY-NC 4.0 + written permission | **Used**: 1,202 pieces. Without the permission a paid platform is outside this licence |

## 4e. Made from a description (2027-01-01)

**Where a person does it.** The *Make with AI* button beside Render opens the card (`MakeWithAi.tsx`) at the top of the side column, where it adds the piece and makes it; with a piece selected it jumps to that piece's own card. The room panel is under Materials and Styles, so a card there is not seen. Paint has the card too. The free library card has no make step.

**A piece.** `described_model.py` in MIVAA: Claude Opus writes a build script in Bob's language from the words, the size and the colour; `bob-build` on Modal
compiles it in a closed container without network and draws four pictures; the size is measured in code; Claude Sonnet compares the pictures with the words.
Up to 3 tries, each told what was wrong. Otherwise the credits return and the panel says why. Prompts: `prompts` rows `described_model` / `write` and `judge`.

- It builds straight, round and repeated shapes: cabinets, shelves, radiators, tables, planters, lamps. Sofas, plants and carved pieces are refused by the writer, and `DESCRIBABLE_KINDS` does not offer them.
- Wood pictures are laid by our own code (`lay_grain`), along the long side of each board: Bob's own mapping turned the grain at random.
- A piece of a known kind is also filed in `scene_library_models` (`source = 'generated'`, off). The operator adds it or leaves it out on `/admin` → Agent Harness → the library panel. The room keeps its copy either way.

**A material.** `scene-library` action `make`: charged first, drawn by Gemini, edges closed in code (`tile.ts`), then checked by Claude Sonnet laid 2 × 2. Two tries.
It is stored as `source = 'generated'` with the workspace that paid (`scene_library_assets.workspace_id`) and no other workspace can read it. Flat colour only: no roughness or relief maps.

**Measured before launch.** First round: 15 of 16 possible pieces were made, all 4 impossible ones refused, all 3 deliberately broken pieces caught. The one failure, an oak shelf, had
its grain across the board; after the grain and walnut fixes the wooden pieces were run again with 3 new ones and all were made. The other pieces were not run again. Claude costs $0.03 to $0.07 when the first try passes, $0.18 at worst; the build on Modal costs about $0.001 (billed $0.0019 for two on 2027-01-01) and the container stops 2 seconds after it.

## 4d. Furnish from a brief (`manage_scenes` action `furnish`)

- **A model proposes, a deterministic checker corrects.** One Claude Fable 5.2 turn (prompt `generation/scene_furnish/propose`,
  JSON-schema output) places every piece of a brief on the measured plan. `src/lib/scene/furnishCheck.ts` (mirrored to
  `_shared/sceneFurnishCheck.generated.ts`) then backs wall pieces onto their wall facing in, swaps a long piece's width/depth when
  given the wrong way round, turns seats to the TV or table, moves pieces out of door swings and from in front of low windows,
  separates overlaps and widens gaps under 600 mm to 800 mm. Nightstands and what stands on a piece move with it, and a move that
  would push any of them through a wall is not made. Existing pieces are `fixed` and never moved.
- **One more pass, then honesty.** What the checker cannot fix goes back to the model once (`.../revise`); the revision is kept only
  if it leaves fewer problems. Whatever is still wrong is returned as `still_wrong` and must be said, never hidden.
- **`layoutProblems` is the yardstick** for any proposal (Claude, Astra, a person): outside the room, overlaps, facing a wall, off
  its wall, tight gaps, door and window blocked. Charged once per furnish (`scene-furnish`), refunded when no layout comes back.
- Free-standing pieces then try a free library model (`scene-library` use); the rest stay drawn and can be made 3D on request.
  The catalogue is not searched for furniture here: place a catalogue product with `place_product`.

## 5. Model choices and the measurements behind them

All on our own inputs (IKEA-style packshots, Demo Apartment renders), 2026-11-24 … 26. One sample per model per case.

### Image → 3D (furniture)

| Model | $/run | Time | Size / faces | Verdict |
|---|---|---|---|---|
| **SAM 3D Objects** (fal) — **standard, every model** | 0.02 | 33–41 s | ~1.3 MB / 10–16k | Faithful shape and colour; clean backs; soft on fine tufting; plants come out blobby |
| **Rodin 2.5** (fal) — **Premium Generation** (from 2026-12-24) | 0.40 | ~3 min | 13–16 MB raw at 500k; 150k asked for | Holds the stated size best through `bbox_condition` |
| Tripo H3.5 (fal) — Premium for a few hours on 2026-12-24 | 0.40 standard textures | 83–119 s | 41–49k faces, 2k PBR | Clean straight geometry (nightstand drawers, legs), keeps fabric colour; its `auto_size` metres are wrong (plant 0.6 m, bed 1.3 m long) |
| Hunyuan 3D 3.6 (fal) — Premium until 2026-12-24 | 1.30 textured | 222–323 s | 50–63k faces, 2k PBR | Same 5 packshots: warped drawer front and broken legs on the nightstand, bed fabric bleached to cream; sofa, plant, stool equal |
| Trellis 2 (fal) | 0.05 | 35–95 s | 16–20 MB / 470k | Good shapes; speckled mattress texture; best plant (keeps variegated leaves) |
| Tripo P2 (fal) | ~0.01/credit | ~70 s | 1.4–3 MB / 3–5k | Light; exports rotated 90°; bed colour drifted yellow, headboard wrong |
| Meshy 7.1 (fal) | 0.80 | ~95 s | 3.5 MB / 26k | Good, scribbled mattress texture; 40× SAM's price |
| Rodin Gen-2 (Replicate) | 0.40 | 2–9 min | 35–50 MB / 1M | Cleanest geometry, needs a size bbox; heavy |
| Idol (Modal splats) | — | — | — | **Retired** — splats, no mesh |

Decision (2026-11-27, revised the same day): SAM 3D is the standard for everything. Side by side on the same packshot
Hunyuan is visibly sharper only up close (tufting, seams, chrome legs) at ~26× the cost, so it is an opt-in
**Premium Generation** (15 credits). On 2026-12-24 Premium moved from Hunyuan 3.6 to Tripo H3.5 on the same 5 packshots: equal
or better on every one, 2.5× faster, a third of the price for a product photo on white, never chosen automatically.
The same day Premium moved again, to Rodin 2.5 at the same $0.40: Tripo's `orientation: align_image` returned the mesh yawed
to the photo's camera (a sofa came back ~2× too deep and was then stretched), and Rodin's `bbox_condition` holds the stated
size within a few percent.

### Remove one object (masked)

| Model | $ | Result on the sofa mask |
|---|---|---|
| fal Object Removal `/mask` | 0.006 | **Fails** — glassy smear, broke the lamp |
| Finegrain Eraser `/mask` | 0.045 | **Best** — sofa gone, rug and lamp kept, clean floor and wall |
| Bria Eraser | 0.04 | Clean, but also took the lamp and part of the rug |
| FLUX Pro Erase | ~0.004/MP | Clean, invented a wall socket |
| Nano Banana 2 / Pro (prompt, no mask) | 0.08 / pro | Good, but regenerate the whole frame — nothing pixel-exact outside the object |

Our current object edit uses Gemini + a client-side mask composite, which keeps the outside pixels exact. If a
dedicated eraser is added, Finegrain is the one to wire.

### Empty a room (unstage) and furnish it (virtual staging)

- **Both run on Nano Banana 3 (current), which replaced Nano Banana Pro on 2026-12-15.** Same prompts, six real room
  photos per job, one run each, judged by eye (`generation-images/bench/r2`):
  - **Unstage:** Nano Banana 3 emptied all six. Pro left a sofa and recoloured the walls in one, turned a black fridge
    white in another and invented a fireplace and ceiling fan in a third.
  - **Staging:** Nano Banana 3 kept room and camera in all six. Pro changed the camera and room shape in two.
  - **Known slips of Nano Banana 3:** invented wall sockets, furniture or curtains in front of a radiator, and on a 3D
    floor plan it drops the plan's labels and dimensions, which Pro kept.
- Earlier run: Nano Banana 2 left a floor lamp and a pendant when emptying and deleted a partition wall when staging;
  the FLUX 2 apartment-staging LoRA furnished the next room too.
- **Proplabs is not used.** `generate-virtual-staging` calls Gemini Nano Banana 3 directly; `PROPLABS_API_KEY` survives
  only in the model health-check key list.
- The old Replicate inpaint paths (`stable-diffusion-inpainting`, AnyDoor) are object INSERTION/fill helpers, verified
  working 2026-09-13; they are not a removal or staging path.

### Plants (library, 2026-12-08)

Generated once by the operator, never per user: Nano Banana Pro draws the plant alone on white, a TRELLIS mesh is made
from it, `slim_glb_textures` shrinks the textures and every material is set double-sided (thin leaves are seen from
both sides). The first three were made with `fal-ai/trellis-2` at `decimation_target` 40000, which shredded the
olive's and cypress's leaves into flecks; the rest (and those two again, 2026-12-08) were made on Replicate
`firtoz/trellis` (TRELLIS v1, `mesh_simplify` 0.9) because the fal balance was empty. That is NOT a model comparison:
the flecks were most likely the 40k decimation, and trellis-2 was never re-run at a higher target. Palm is the one
fal mesh kept. Crop the picture to the plant before meshing: a tall narrow plant small in a square frame (the
cypress) came back as a flat card. Library: olive, cypress, palm, shade (plane) tree; boxwood, oleander,
lavender, ornamental grass (shrub); lemon tree in a pot, agave (planter). `priority` picks the default for a bare
kind: olive, boxwood, lemon. A kind with no library mesh draws the procedural stand-in.

### Image editing / video (bench of 2026-11-26, other session)

Keep the MIVAA swatch restore on NB2 (NB 2.1 darkens swatches ΔE 14.8 vs 1.9); pin `aspect_ratio` on NB Pro with two
images; background removal providers are equivalent on white packshots; for room video H3 Max is the steadiest.

## 6. Retired — do not document as live

Gaussian splats / Spark.js · Idol on Modal · World Labs Atlas "photoreal rooms" (`scene_worlds` dropped) · VR World /
`generate-vr-world` / Marble · the standalone Scene Studio page · product-modal 3D cards (3D model card, scene card,
material maps, configurator, AR, Place in a room) · a Gemini "clean shot" before every Make 3D (finish variants only).

## 7. Known limits

- Photo Mode, baked light, 360° views and recording run in the browser: the tab must stay in front; OIDN needs WebGPU.
- A 360° view takes ~3–3.5 min on MuTracer on a laptop GPU (measured 2026-12-24 in headless Chrome: 189 s and 209 s for two views, 768 px faces, 96 spp + OIDN, about 15–30 s of that is start-up); the WebGL fallback has no denoiser and is noisier.
- Photo Mode on MuTracer drops hemisphere lights and a point light's `distance` cut-off; its picture sits on its own
  canvas under the live one, which goes transparent (except the view outside) once a denoised frame exists.
- Baked light is dropped from any surface whose geometry is replaced (that is how an edited wall goes back to live
  light), so a floor, ceiling or wall must keep the same geometry across React renders: build its shape from
  memoised inputs. A fresh holes array per render made every ceiling flash lamp-lit peach (fixed 2026-12-26).
- A read lines storeys up by their outer walls and stairs; a drawing whose pages are at different scales or rotated
  may land offset and is corrected in the editor.
- A pitched roof covers the bounding box of what it roofs: an L-shaped storey gets one roof over the whole L.
- Garden zones are placed as a strip along one side of the house; they cannot yet be drawn or dragged freely.
- An object hidden in every render cannot be made 3D — render a view that shows it.
- Credit labels in the UI ("10 credits", "6 credits") are text; the debit reads `ai_model_pricing`. Change both together.
- Finishes are a library product or a bare colour today; a named material (oak, black steel …) with colours per
  material is the next step.
