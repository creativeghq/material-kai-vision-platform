# Product labs: interactive "How It Works" articles

_Added 2026-12-31 · issue #624_

A lab is a Knowledge Base article with an interactive figure above its text. It has no table, module or page of its own:
a `kb_docs` row in the public **How It Works** category, whose `metadata` carries the settings.

## Where it shows

- `/knowledge-base/<slug>`: the figure, then the article. Conditions may come in the address (`?outdoor=-5&emitter=underfloor`); values are held inside each control's range. Product figures never go in the address.
- The product modal's Knowledge tab, through the ordinary links: `kb_doc_category_links` for a material category, `kb_doc_attachments` for one product. `product_types` keeps a lab off other products in the same category.
- Every workspace's products, not only the platform's: `get_product_kb_docs` also returns the root workspace's published, public labs for the product's category, through `root_lab_docs`.
- The public quote page. Opening a line shows the labs of its product. `quote-public-share` sends only the fields in `field_map` that pass `redact_internal_product_fields`, and no lab when the product states none of them.
- The Heat-Pump Sizer links to it with the visitor's inputs.
- The agent tool `open_product_lab` answers from the same model and gives the link.

## `metadata`

| Key | Meaning |
|---|---|
| `doc_kind` | `product_lab` |
| `auto_generated` | `false`, so ingestion never overwrites it |
| `lab.key` | which figure and model; the list is `LAB_KEYS` in `src/lib/labs/labSpec.ts` |
| `lab.controls` | `label, unit, min, max, step, default` per input |
| `lab.stages` | the steps shown under the figure: `key, title, text` |
| `lab.field_map` | registry field names read from the product, best first |
| `lab.product_types` | words looked for inside the product's free-text `product_type`; empty means all linked products |
| `lab.model_notes` | what the model leaves out |

`parseLabSpec` refuses unusable settings as a whole. The reader then sees one sentence and the article text.
The document editor changes these settings in its **Interactive Figure** tab and does not save unusable ones.
The integrity check `catalog.lab_unknown_field` reports a `field_map` name that is not an active, public registry field.

## Figures and their source

Each figure says where it came from: Manufacturer, Estimate, Typical or Not stated. An unrecognised source reads
"Unknown". An estimate is never shown as the figure of a named product.

## The heat-pump model

`src/lib/labs/heatPump.ts`, mirrored to the edge by `npm run vocab:mirror`:

```
COP = 0.42 × frost × (water + 273.15) / max(28, water − outdoor)
frost = 1 − 0.12 × share, where share rises from 0 at 7 °C to 1 at 2 °C
```

Fitted on Panasonic Aquarea J and Vaillant aroTHERM plus EN 14511 sheets and checked on Econset GreenTherm, which was
not used in the fit. Every published point is within 20%. The points are in `tests/unit/heatPumpModel.test.ts`.

`seasonalCop` is a different figure, for yearly cost: the median declared SCOP of the models listed on
materialshub.gr, 4.7 at 35 °C (80 models) and 3.5 at 55 °C (73 models), on a straight line between them. The Heating Cost page
and `calculate_heating_cost_comparison` use it, by heating system, when no COP is given.

## The tile lab

`src/lib/labs/tileRatings.ts` reads slip, wear, frost and water absorption as makers write them: text, lists, or one
value per size or finish.

- Only a DIN 51130 class (R9 to R13) moves the ramp. DIN 51097 and UNE-EN 16165 results, and text that cannot be read, are shown as written with no class.
- A series with several ratings shows each one. A sales variant marked "Antislip version" is listed after the standard tile.
- The ramp angles are those published by BAuA and Villeroy & Boch. DIN 51130 itself is now part of EN 16165.
- The places beside each PEI class are guidance. Makers differ, so they are marked Typical.
- A stated `frost_resistance` decides the frost result. Water absorption is only an indication.

## The slider labs

Twelve labs share one component (`ModelLab`), one drawing file (`ModelFigures.tsx`) and one model file,
`src/lib/labs/labModels.ts`. Each entry there holds its choices, the sliders a product's own value replaces, the
fields that make the headline the product's own, and one `compute`.

| Key | Model | Checked against |
|---|---|---|
| `radiator` | EN 442 exponent law; a printed output is used as printed at its own temperatures | the 51.5% share at 55/45/20 for exponent 1.3 |
| `wall_insulation` | U = 1 ÷ ΣR with Rsi 0.13 and Rse 0.04 (ISO 6946); Magnus dew point | hand sums; dew point 9.3 °C at 20 °C and 50% |
| `window` | inside glass temperature from Ug, heat loss from Uw | same constants |
| `underfloor` | EN 1264-2, 16 mm pipe under 45 mm screed, 5 °C drop | Gaia's published 69 and 92 W/m², within 5% |
| `air_conditioner` | room load from the heat-pump insulation levels, plus sun and 10 W/m² | usual EER range at 35 °C |
| `heat_recovery` | 0.34 Wh per m³ and degree | hand sums |
| `room_light` | cosine-power beam, half intensity at the beam edge, inverse square | closed-form case |
| `water_use` | flow × minutes, one full and four reduced flushes each | hand sums |
| `pipe_flow` | Darcy-Weisbach with Swamee-Jain | Blasius, within 1% |
| `tile_adhesive` | EN 12004 letters; the class per job is common maker guidance | published class limits |
| `vinyl_layers` | wear layer makers usually offer per use | maker datasheets for 0.3, 0.55 and 0.7 mm |
| `sauna` | 1 kW per m³, 1.2 m³ per m² of glass, 1.5 for bare logs | Harvia's sizing guide |

- A product value outside its plausible range, or a range such as "3-5", counts as not stated.
- When a product states none of the fields that matter, the headline starts with "Example:".
- A heating output printed without its temperatures (`heat_output_w`) is not read.
- The typical wall, glass, covering and sun values are our own mid-range choices, always marked Typical or Estimate.
- The radiator and underfloor labs link to the heat-pump lab with the matching heating system.
- `tests/unit/labModels.test.ts` fails when performance physics appears outside `src/lib/labs/`.

## Adding a lab

1. The model: an entry in `labModels.ts` with a test against published figures, or its own import-free file and a mirror entry.
2. Its key in `LAB_KEYS`, which the agent tool reads too, and its figure in `ModelFigures.tsx`, or its own component in `ProductLab`.
3. The article, and its category links. The control and `field_map` names are the ones the model reads.
4. The settings it takes in the `open_product_lab` description, then `npm run tools:manifest`.
