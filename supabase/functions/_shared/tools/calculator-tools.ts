/** Calculator tools — deterministic, free, no upstream API. */

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { countOf } from '../countOf.generated.ts';
import { kitchenServices } from '../kitchenComposition.generated.ts';
import { computeBlueprint, resolveSelection } from '../blueprint/compute.ts';
import { absorbedGroups, deriveComposition, hasComposition, rateChoices, type ZoneDef } from '../blueprint/composition.ts';
import { foldOverheadsForAnon } from '../blueprint/anon-pricing.ts';
import { compositionFromLengths } from '../blueprint/run-lengths.ts';
import {
  computeHeatPumpSizing, emitterFlowTempC, heatLossWPerK,
  type ClimateZone, type EmitterType, type GlazingExposure, type InsulationLevel,
} from '../calculators/heatPumpSizing.generated.ts';
import { computeHeatingCostComparison, HEATING_COST_DEFAULTS, type AcType } from '../calculators/heatingCostComparison.generated.ts';
import { computeHeatPumpLab, seasonalCop } from '../labs/heatPump.generated.ts';
import { isModelLab, labChoices, runLabModel } from '../labs/labModels.generated.ts';
import { LAB_KEYS, labInputsFrom, parseLabSpec, type LabKey } from '../labs/labSpec.generated.ts';
import { SLIP_CLASSES, WEAR_CLASSES, type SlipClass } from '../labs/tileRatings.generated.ts';
import { computeInteriorDesignCost, type InteriorPackage, type InteriorPropertyType } from '../calculators/interiorDesignCost.generated.ts';
import { computeTileQuantity, TILE_LAYOUTS, TILE_OVERAGE_PCT, tilePriceBand, type TileLayout } from '../calculators/tileQuantity.generated.ts';
import {
  buildTileFloorPlan, DEFAULT_TILE_FLOOR, floorMaterialsKg, suggestBackButter, suggestedTrowelNotchMm, TILE_FLOOR_LIMITS, tileSetOut, type TileCheck,
} from '../installation/tileFloorTemplate.generated.ts';
import { callerDbClient } from '../caller-client.ts';
import { serviceClient } from '../supabase-client.ts';
import { resolveProjectId } from '../assessment.ts';
import { PATTERNS, PATTERN_LABELS, type Pattern } from '../surfacePatterns.generated.ts';

type ChunkSink = ((chunk: any) => void) | undefined;

export const createHeatPumpSizingTool = (onChunk: ChunkSink) => {
  return tool(
    async (input: {
      floor_area_m2: number;
      ceiling_height_m?: number;
      insulation_level: InsulationLevel;
      climate_zone?: ClimateZone;
      design_outdoor_temp_c?: number;
      emitter: EmitterType;
      glazing_exposure?: GlazingExposure;
      include_dhw?: boolean;
      occupants?: number;
    }) => {
      const result = computeHeatPumpSizing({
        floorAreaM2: input.floor_area_m2,
        ceilingHeightM: input.ceiling_height_m,
        insulationLevel: input.insulation_level,
        climateZone: input.climate_zone,
        designOutdoorTempC: input.design_outdoor_temp_c,
        emitter: input.emitter,
        glazingExposure: input.glazing_exposure,
        includeDhw: input.include_dhw,
        occupants: input.occupants,
      });

      try {
        onChunk?.({ type: 'heat_pump_sizing', input, result });
      } catch {
        /* stream may be closed */
      }

      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'calculate_heat_pump_sizing',
      description:
        'Estimate the heat-pump capacity (kW) a space needs. Deterministic, free, instant — no external API. ' +
        'Use when a user asks how big a heat pump they need, or to size space heating for a room/home. ' +
        'Returns space-heating load, optional DHW allowance, a recommended unit-output range, the required flow temperature for the chosen emitter, and caveats. ' +
        'Always present the result as a first-pass estimate, not a substitute for a ΕΛΟΤ ΕΝ 12831 / ΤΟΤΕΕ study. ' +
        'Ask the user for missing key inputs (area, insulation, climate zone, emitter) rather than guessing.',
      schema: z.object({
        floor_area_m2: z.number().positive().describe('Heated floor area in square metres.'),
        ceiling_height_m: z.number().positive().optional().describe('Clear ceiling height in metres (default 2.7).'),
        insulation_level: z
          .enum(['none', 'medium', 'modern', 'passive'])
          // Spelling out the everyday synonyms because the model reaches for them: it sent
          // "average" and the call was rejected by zod before the calculator ever ran.
          .describe('One of exactly: none | medium | modern | passive. none = pre-1980 no insulation; medium = post-1980 partial (use this for "average", "typical", "standard", "some insulation"); modern = KENAK well-insulated; passive = passive house / nZEB.'),
        climate_zone: z.enum(['A', 'B', 'C', 'D']).optional().describe('Greek climate zone: A south/islands (warmest) … D mountainous (coldest). Default C.'),
        design_outdoor_temp_c: z.number().min(-30).max(10).optional().describe('Advanced override: exact winter design outdoor temperature in °C. Supersedes climate_zone when given.'),
        emitter: z
          .enum(['underfloor', 'fan_coil', 'low_temp_radiator', 'high_temp_radiator'])
          // "radiators" on its own is NOT mappable and must not be guessed: low-temp runs at
          // ~50 °C and high-temp at ~70 °C, which changes the flow temperature, the COP and the
          // recommended unit. Guessing here produces a confident number for the wrong system —
          // so the model is told to ask instead. (It sent bare "radiators" and zod rejected it,
          // which is the correct outcome; this makes the next attempt land.)
          .describe('One of exactly: underfloor | fan_coil | low_temp_radiator | high_temp_radiator. Drives required flow temperature and COP context. "Underfloor heating" → underfloor; "fan coils" → fan_coil. If the user just says "radiators", ASK whether they are sized for low-temperature (~50 °C) or conventional high-temperature (~70 °C) operation — do not pick one.'),
        glazing_exposure: z.enum(['low', 'normal', 'high']).optional().describe('low = compact/few windows; normal; high = large glazing / many exposed walls. Default normal.'),
        include_dhw: z.boolean().optional().describe('Include a domestic-hot-water allowance in the combined sizing.'),
        occupants: z.number().int().positive().optional().describe('Occupant count — only used when include_dhw is true.'),
      }),
    },
  );
};

export const createHeatingCostComparisonTool = (onChunk: ChunkSink) => {
  return tool(
    async (input: {
      floor_area_m2: number;
      specific_energy_kwh_m2_yr: number;
      electricity_price_per_kwh?: number;
      oil_price_per_litre?: number;
      gas_price_per_kwh?: number;
      wood_price_per_kg?: number;
      heat_pump_cop?: number;
      emitter?: EmitterType;
      ac_type?: AcType;
      distribution_factor?: number;
      oil_calorific_kwh_per_litre?: number;
      wood_calorific_kwh_per_kg?: number;
      energy_fireplace_efficiency?: number;
      open_fireplace_efficiency?: number;
    }) => {
      // The canonical model owns the defaults AND the physical constants; passing an
      // `undefined` through is what lets it keep owning them. The old copy re-declared every
      // default here, which is how the two started answering differently.
      const result = computeHeatingCostComparison({
        floorAreaM2: input.floor_area_m2,
        specificEnergyKwhM2Yr: input.specific_energy_kwh_m2_yr,
        electricityPricePerKwh: input.electricity_price_per_kwh ?? HEATING_COST_DEFAULTS.electricityPricePerKwh,
        oilPricePerLitre: input.oil_price_per_litre ?? HEATING_COST_DEFAULTS.oilPricePerLitre,
        gasPricePerKwh: input.gas_price_per_kwh ?? HEATING_COST_DEFAULTS.gasPricePerKwh,
        woodPricePerKg: input.wood_price_per_kg ?? HEATING_COST_DEFAULTS.woodPricePerKg,
        heatPumpCop: input.heat_pump_cop ?? seasonalCop(emitterFlowTempC(input.emitter ?? 'low_temp_radiator')),
        acType: input.ac_type ?? 'inverter',
        // Physical constants the ΠΕΑ may state differently for a given building. The web
        // calculator has always accepted these; the agent silently could not.
        distributionFactor: input.distribution_factor,
        oilCalorificKwhPerLitre: input.oil_calorific_kwh_per_litre,
        woodRawCalorificKwhPerKg: input.wood_calorific_kwh_per_kg,
        energyFireplaceEfficiency: input.energy_fireplace_efficiency,
        nonEnergyFireplaceEfficiency: input.open_fireplace_efficiency,
      });

      try {
        onChunk?.({ type: 'heating_cost_comparison', input, result });
      } catch {
        /* stream may be closed */
      }

      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'calculate_heating_cost_comparison',
      description:
        'Compare the ANNUAL RUNNING COST of six heating methods (heating oil, natural gas, A/C, heat pump, energy fireplace, open fireplace) for one dwelling. Deterministic, free, instant — no external API. ' +
        'Use when a user asks which heating method is cheapest to run, or to compare heating running costs. ' +
        'Requires floor area + the building energy intensity (kWh/m²·yr, from the ΠΕΑ). Unit prices have Greek-market defaults and the heat-pump COP follows the emitter; override either when the user gives it. ' +
        'Returns each method ranked by yearly cost with consumption per year. Running cost only — excludes equipment + installation.',
      schema: z.object({
        floor_area_m2: z.number().positive().describe('Heated floor area in m².'),
        specific_energy_kwh_m2_yr: z.number().positive().describe("Building energy intensity in kWh/m² per year (from the ΠΕΑ energy certificate). Typical ~40–60 well-insulated, ~70–90 partial, ~90–120 uninsulated."),
        electricity_price_per_kwh: z.number().optional().describe(`€/kWh electricity (default ${HEATING_COST_DEFAULTS.electricityPricePerKwh}).`),
        oil_price_per_litre: z.number().optional().describe(`€/litre heating oil (default ${HEATING_COST_DEFAULTS.oilPricePerLitre}).`),
        gas_price_per_kwh: z.number().optional().describe(`€/kWh natural gas (default ${HEATING_COST_DEFAULTS.gasPricePerKwh}).`),
        wood_price_per_kg: z.number().optional().describe(`€/kg firewood (default ${HEATING_COST_DEFAULTS.woodPricePerKg}).`),
        heat_pump_cop: z.number().optional().describe('Heat-pump seasonal COP (SCOP), only when the user or the product states it. Left out, it is the typical figure for the emitter.'),
        emitter: z.enum(['underfloor', 'fan_coil', 'low_temp_radiator', 'high_temp_radiator']).optional().describe('What the heat pump would feed. Sets its seasonal COP when none is stated. Default low_temp_radiator; say so when you rely on it.'),
        ac_type: z.enum(['inverter', 'simple']).optional().describe('A/C type: inverter (COP 3) or simple (COP 2). Default inverter.'),
        distribution_factor: z.number().optional().describe('Distribution/emission losses multiplier on useful demand (default 1.16286).'),
        oil_calorific_kwh_per_litre: z.number().optional().describe('Heating-oil calorific value in kWh/litre (default 10.71).'),
        wood_calorific_kwh_per_kg: z.number().optional().describe('Raw firewood calorific value in kWh/kg (default 6.0101).'),
        energy_fireplace_efficiency: z.number().optional().describe('Energy-fireplace efficiency, 0–1 (default 0.85).'),
        open_fireplace_efficiency: z.number().optional().describe('Open-fireplace efficiency, 0–1 (default 0.3).'),
      }),
    },
  );
};

export const createProductLabTool = (supabase: any) => {
  return tool(
    async (input: {
      lab: LabKey; settings?: Record<string, string | number>; slip_class?: SlipClass; pei_class?: number;
      outdoor_temp_c?: number; emitter?: EmitterType; room_temp_c?: number;
      floor_area_m2?: number; insulation_level?: InsulationLevel;
    }) => {
      const { data, error } = await supabase.from('kb_docs').select('slug, title, metadata')
        .eq('metadata->lab->>key', input.lab).eq('status', 'published').eq('visibility', 'public')
        .order('published_at', { ascending: true }).limit(1).maybeSingle();
      const linked = (query: URLSearchParams) => ({
        link: data?.slug ? `[${data.title}](/knowledge-base/${data.slug}?${query})` : null,
        ...(error && { link_error: 'The interactive article could not be looked up.' }),
      });
      if (isModelLab(input.lab)) {
        const spec = parseLabSpec(data?.metadata);
        if (!spec) return JSON.stringify({ success: false, error: error ? 'The article could not be looked up. Try again.' : 'This lab is not published yet.' });
        const asked = new URLSearchParams(Object.entries(input.settings ?? {}).map(([k, v]) => [k, String(v)]));
        const values = labInputsFrom(spec, asked);
        const choices = labChoices(input.lab);
        const known = [...Object.keys(values), ...choices.map((c) => c.key)];
        const { label, value, text, readouts } = runLabModel(input.lab, values, Object.fromEntries(asked), null);
        return JSON.stringify({
          success: true,
          result: `${label}: ${value}`, meaning: text, readouts, values_used: values,
          assumed: known.filter((k) => !asked.has(k)),
          ignored_settings: [...asked.keys()].filter((k) => !known.includes(k)),
          settings_available: {
            ...Object.fromEntries(Object.entries(spec.controls).map(([k, c]) => [k, `${c.label}, ${c.min} to ${c.max} ${c.unit}`])),
            ...Object.fromEntries(choices.map((c) => [c.key, c.options.map((o) => o.value)])),
          },
          basis: spec.modelNotes,
          ...linked(asked),
        });
      }
      if (input.lab === 'tile') {
        const wear = WEAR_CLASSES.find((w) => w.pei === input.pei_class);
        return JSON.stringify({
          success: true,
          ...(input.slip_class && { slip: { class: input.slip_class, ramp_angle_deg: SLIP_CLASSES[input.slip_class] } }),
          ...(wear && { wear: { class: `PEI ${wear.pei}`, use: wear.use } }),
          basis: 'Slip angles are the DIN 51130 ramp test, in work boots on oil. The places of use are typical guidance. A product can have a different class per size, colour or finish.',
          ...linked(new URLSearchParams({
            stage: !input.slip_class && wear ? 'wear' : 'slip',
            ...(input.slip_class && { slip: input.slip_class }), ...(wear && { pei: String(wear.pei) }),
          })),
        });
      }
      if (input.outdoor_temp_c === undefined || input.emitter === undefined) {
        return JSON.stringify({ success: false, error: 'heat_pump needs outdoor_temp_c and emitter. Ask the user for the missing one.' });
      }
      const area = input.floor_area_m2 ?? 100;
      const insulation = input.insulation_level ?? 'medium';
      const room = input.room_temp_c ?? 20;
      const flowC = emitterFlowTempC(input.emitter);
      const result = computeHeatPumpLab({
        outdoorC: input.outdoor_temp_c, roomC: room, flowC,
        heatLossWPerK: heatLossWPerK({ floorAreaM2: area, insulationLevel: insulation }),
      });
      const query = new URLSearchParams({
        outdoor: String(input.outdoor_temp_c), room: String(room), area: String(area), insulation, emitter: input.emitter,
      });
      return JSON.stringify({
        success: true,
        cop: result.cop, water_temp_c: flowC, heat_needed_kw: result.heatKW, electricity_kw: result.electricKW,
        assumed: {
          ...(input.floor_area_m2 === undefined && { floor_area_m2: area }),
          ...(input.insulation_level === undefined && { insulation_level: insulation }),
          ...(input.room_temp_c === undefined && { room_temp_c: room }),
        },
        basis: 'Estimate for a typical air-to-water unit, within about 20% of published test figures. Not the figure of a named product.',
        ...linked(query),
      });
    },
    {
      name: 'open_product_lab',
      description:
        'Work out how a product performs in given conditions and link the interactive article that shows it. Free, instant. ' +
        'heat_pump: "what COP will I get at −10 °C with radiators?", "how does a heat pump work?"; needs outdoor_temp_c and emitter. ' +
        'tile: "what does R10 mean?", "is PEI 3 enough for a shop?"; pass slip_class or pei_class. ' +
        'Every other lab answers a "how does it work / how much do I need" question from `settings`: radiator, wall_insulation, window, underfloor, air_conditioner, heat_recovery, room_light, water_use, pipe_flow, tile_adhesive, vinyl_layers, sauna. ' +
        'Pass what the user told you; the reply lists every setting it takes, so call again if a needed one was ignored. ' +
        'Answer in one or two sentences with the figures, say when it is an estimate, name anything in `assumed`, and give the link once. Never present it as the figure of a specific model. ' +
        'To choose a size use calculate_heat_pump_sizing; for yearly cost use calculate_heating_cost_comparison.',
      schema: z.object({
        lab: z.enum(LAB_KEYS).describe('Which lab.'),
        settings: z.record(z.string(), z.union([z.string(), z.number()])).optional().describe(
          'Any lab except heat_pump and tile. Names and values: radiator {flow °C, room °C, size W at 75 °C}; wall_insulation {thickness cm, outdoor, room, humidity %, wall, material}; ' +
          'window {outdoor, room, humidity, area m², glass}; underfloor {flow, spacing cm, room, cover}; air_conditioner {outdoor, room, area m², sun, insulation}; heat_recovery {outdoor, room, airflow m³/h, efficiency %}; ' +
          'room_light {lumens, beam °, distance m}; water_use {flow L/min, minutes, people, flush}; pipe_flow {flow L/min, bore mm, length m, material}; tile_adhesive {size cm, place, class}; vinyl_layers {wear mm, traffic 1-5, thickness mm}; sauna {volume m³, glass m², walls}.',
        ),
        slip_class: z.enum(['R9', 'R10', 'R11', 'R12', 'R13']).optional().describe('tile only: the slip class asked about. Drop a trailing letter, as in R10B.'),
        pei_class: z.number().int().min(1).max(5).optional().describe('tile only: the PEI wear class asked about.'),
        outdoor_temp_c: z.number().min(-20).max(20).optional().describe('heat_pump, required: outdoor air temperature in °C.'),
        emitter: z.enum(['underfloor', 'fan_coil', 'low_temp_radiator', 'high_temp_radiator']).optional().describe('heat_pump, required: what the heat pump feeds. For plain "radiators", low_temp_radiator is ~50 °C and high_temp_radiator is existing radiators at ~60 °C: ask, or answer for both.'),
        room_temp_c: z.number().min(15).max(25).optional().describe('Room temperature in °C (default 20).'),
        floor_area_m2: z.number().min(30).max(400).optional().describe('Heated floor area in m² (default 100).'),
        insulation_level: z.enum(['none', 'medium', 'modern', 'passive']).optional().describe('none = pre-1980; medium = post-1980 partial (default); modern = well insulated; passive = nZEB.'),
      }),
    },
  );
};

export const createInteriorDesignCostTool = (onChunk: ChunkSink) => {
  return tool(
    async (input: { project_area_m2: number; property_type: InteriorPropertyType; design_package: InteriorPackage }) => {
      const result = computeInteriorDesignCost({
        areaM2: input.project_area_m2,
        propertyType: input.property_type,
        pkg: input.design_package,
      });

      try {
        onChunk?.({ type: 'interior_design_cost', input, result });
      } catch {
        /* stream may be closed */
      }

      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'calculate_interior_design_cost',
      description:
        'Estimate the DESIGN FEE of an interior design project from its area, property type and package. Deterministic, free, instant — no external API. ' +
        'Use when a user asks what an interior designer or an interior design project costs. ' +
        'Returns the starting price of the chosen package, the other packages for the same area, and the design timeline in weeks. ' +
        'A house or villa has no rate: say it is quoted individually and give no number. ' +
        'Present every price as a "from" figure. It covers design only, not construction or furniture; for renovation works use estimate_project_plan.',
      schema: z.object({
        property_type: z.enum(['apartment', 'commercial', 'house']).describe('Property type. commercial = restaurant, café, hotel, shop or office; house = house or villa, quoted individually.'),
        project_area_m2: z.number().positive().describe('Area to be designed in m².'),
        design_package: z.enum(['basic', 'full', 'supervised']).describe('Project package. basic = layouts and visualizations; full = plus construction drawings and specification; supervised = plus supervision of the client\'s own contractor (we do not build).'),
      }),
    },
  );
};

export const createTileQuantityTool = (onChunk: ChunkSink) => {
  return tool(
    async (input: {
      tile_width_cm: number; tile_length_cm: number; laying_pattern: TileLayout; area_m2?: number;
      tile_count?: number; overage_percent?: number; price_per_m2?: number; hexagon?: boolean;
    }) => {
      const result = computeTileQuantity({
        size: { widthCm: input.tile_width_cm, lengthCm: input.tile_length_cm, ...(input.hexagon ? { hexagon: true } : {}) },
        areaM2: input.area_m2,
        pieces: input.tile_count,
        overagePct: input.overage_percent ?? TILE_OVERAGE_PCT[input.laying_pattern],
        price: tilePriceBand(input.price_per_m2 ?? 0),
      });
      if (!result) {
        return JSON.stringify({ success: false, error: 'Give the area in m² or the number of tiles.' });
      }

      try {
        onChunk?.({ type: 'tile_quantity', input, result });
      } catch {
        /* stream may be closed */
      }

      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'calculate_tile_quantity',
      description:
        'Work out how many tiles and m² to order for an area, from the tile SIZE alone, with the cutting overage of the laying pattern. Deterministic, free, instant. ' +
        'Converts both ways: m² to tiles, or a number of tiles to m². With a price per m² it also returns the cost of the tiles. ' +
        'Use when the user gives a size and an area and no catalogue product. For a product in the catalogue, whole boxes, rooms or a floor plan use plan_tile_installation. ' +
        'Never invent a price: pass price_per_m2 only when the user or the catalogue gave one.',
      schema: z.object({
        tile_width_cm: z.number().positive().describe('Tile width in cm.'),
        tile_length_cm: z.number().positive().describe('Tile length in cm.'),
        laying_pattern: z.enum(TILE_LAYOUTS).describe('Laying pattern. Sets the overage: straight or offset 10%, diagonal or herringbone 15%, none 0%.'),
        area_m2: z.number().positive().optional().describe('Net area to cover in m².'),
        tile_count: z.number().positive().optional().describe('Number of tiles, when the area is not known.'),
        overage_percent: z.number().min(0).max(100).optional().describe('Overage in %, only when the user states one.'),
        price_per_m2: z.number().positive().optional().describe('Price per m² in EUR.'),
        hexagon: z.boolean().optional().describe('True for a hexagonal tile.'),
      }),
    },
  );
};


const KITCHEN_PROJECT_TYPE = 'kitchen_cabinets';

export const createKitchenCostTool = (supabase: any, onChunk: ChunkSink) => {
  return tool(
    async (input: {
      run_length_m: number;
      wall_run_length_m?: number;
      worktop_length_m?: number;
      options?: string[];
      extras?: string[];
    }) => {
      const { data: bp, error: bpError } = await supabase
        .from('blueprints')
        .select('id, title, source_currency, dimensions_schema, composition_schema, indicative_rate')
        .eq('project_type', KITCHEN_PROJECT_TYPE)
        .eq('is_platform_starter', true)
        .eq('status', 'active')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (bpError) return JSON.stringify({ success: false, error: `The kitchen price list could not be read: ${bpError.message}` });
      if (!bp) return JSON.stringify({ success: false, error: 'The kitchen price list is not configured yet.' });

      const { data: items, error: itemsError } = await supabase
        .from('blueprint_items').select('*').eq('blueprint_id', bp.id).order('sort_order');
      if (itemsError) return JSON.stringify({ success: false, error: `The kitchen price list could not be read: ${itemsError.message}` });
      const rows = (items ?? []) as Record<string, any>[];
      if (!rows.some((r) => r.kind === 'task')) {
        return JSON.stringify({ success: false, error: 'The kitchen price list has no priced lines yet.' });
      }
      const currency = bp.source_currency || 'EUR';

      const schema = (bp.dimensions_schema ?? []) as { key: string; label?: string; unit?: string; default?: number }[];
      const dims: Record<string, number> = {};
      for (const d of schema) dims[d.key] = Number(d.default ?? 0);
      // Lengths are FORMULA variables, not schema dims — the schema stopped declaring them when zones
      // arrived, and gating on `k in dims` dropped every supplied length, so each line silently fell
      // back to its default_quantity (a 2.5 m run priced as 6 m). An unstated length is 0, and said.
      const num = (v: unknown) => (v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
      const run = num(input.run_length_m) ?? 0;
      const lengths: Record<string, { value: number; assumed: string | null }> = {
        run_length: { value: run, assumed: null },
        wall_run_length: num(input.wall_run_length_m) != null
          ? { value: num(input.wall_run_length_m)!, assumed: null }
          : { value: 0, assumed: 'No wall units priced (none stated).' },
        worktop_length: num(input.worktop_length_m) != null
          ? { value: num(input.worktop_length_m)!, assumed: null }
          : { value: run, assumed: `Worktop priced at the base run length (${run} m).` },
        tall_run_length: { value: 0, assumed: null },
        island_length: { value: 0, assumed: null },
        highboard_length: { value: 0, assumed: null },
      };
      for (const [k, v] of Object.entries(lengths)) dims[k] = v.value;
      const assumptions = Object.values(lengths).map((v) => v.assumed).filter(Boolean) as string[];

      const extraLines = rows.filter((r) => r.kind === 'task' && !r.option_group);
      const { selected, unmatched } = resolveSelection(rows, { options: input.options, extras: input.extras });

      const zones = (hasComposition(bp.composition_schema) ? bp.composition_schema : []) as ZoneDef[];
      const stated = { run_length: run, wall_run_length: lengths.wall_run_length.value, worktop_length: lengths.worktop_length.value };
      const zoned = (ids: Set<string>) => compositionFromLengths(zones, rows as any[], stated, ids);
      const computed = computeBlueprint(rows, dims, selected, zones.length ? zoned(selected) : null);
      const allTasks = computed.sections.flatMap((s) => s.tasks).concat(computed.ungrouped);
      const byId = new Map(allTasks.map((t) => [t.id, t]));

      // What each alternative would cost for THIS kitchen — unit_price is per metre for a
      // measured line, so the agent needs the resolved total to compare finishes honestly.
      const priceOf = (t: { is_allowance: boolean; unit_price: number; quantity: number }) =>
        Math.round((t.is_allowance ? t.unit_price : t.unit_price * t.quantity) * 100) / 100;

      const options: Record<string, { label: string; unit_price: number; unit: string | null; total_for_this_kitchen: number }[]> = {};
      for (const t of allTasks) {
        if (!t.option_group) continue;
        (options[t.option_group] ||= []).push({
          label: t.label,
          unit_price: t.unit_price,
          unit: t.is_allowance ? null : t.unit,
          total_for_this_kitchen: priceOf(t),
        });
      }

      const zoneChoices: { group: string; label: string }[] = [];
      for (const group of absorbedGroups(zones)) {
        const members = rateChoices(rows as any[], group);
        const bound = new Set(zones.filter((z) => (z.globals ?? []).some((g) => g.option_group === group)).map((z) => z.key));
        const inUse = members.filter((m) => selected.has(m.id));
        const current = inUse.length === 1 ? inUse[0] : members.find((m) => m.tier === 'good') ?? members[0];
        if (current) zoneChoices.push({ group, label: current.label });
        options[group] = members.map((m) => {
          const { schema: s, config } = zoned(new Set([m.id]));
          const total = deriveComposition(s, config, rows as any[]).zones.filter((z) => bound.has(z.key)).reduce((sum, z) => sum + z.total, 0);
          return { label: m.label, unit_price: m.unit_price, unit: m.unit, total_for_this_kitchen: Math.round(total * 100) / 100 };
        });
      }

      const availableExtras = extraLines
        .filter((r) => r.default_selected === false)
        .map((r) => {
          const t = byId.get(r.id);
          return {
            label: r.label,
            unit_price: t?.unit_price ?? 0,
            unit: t?.is_allowance ? null : (t?.unit ?? null),
            total_for_this_kitchen: t ? priceOf(t) : 0,
            included: !!t?.selected,
          };
        });

      const typical = kitchenServices([{ kind: 'kitchen_base', label: 'Base Run', width_mm: Math.round(run * 1000), height_mm: 900, kitchen_layout: null }]);
      const services = typical && {
        electrical: typical.electrical.points,
        plumbing: typical.plumbing.points,
        priced: allTasks.some((t) => t.selected && t.line_total > 0 && /electric|socket|plumb|water supply|waste connection/i.test(t.label)),
      };
      if (services) assumptions.push(`Electrical and plumbing points are counted from an automatic layout of the ${run} m run${services.priced ? '' : ' and are NOT in the price'}; the real ones come from the kitchen drawing.`);

      const rate = bp.indicative_rate as { low: number; high: number; vat_included?: boolean } | null;
      const indicative_range = rate && run > 0
        ? {
          low: Math.round(run * rate.low),
          high: Math.round(run * rate.high),
          per_metre_low: rate.low,
          per_metre_high: rate.high,
          vat_included: rate.vat_included === true,
          basis: 'Published indicative range for a whole fitted kitchen per running metre. Quote this range to a member of the public; `subtotal` prices only the lines of the starter list.',
        }
        : null;

      const result = {
        currency,
        indicative_range,
        services,
        dimensions: schema.map((d) => ({ label: d.label ?? d.key, value: dims[d.key], unit: d.unit ?? null })),
        subtotal: computed.subtotal,
        chosen: [...zoneChoices, ...allTasks.filter((t) => t.selected && t.option_group).map((t) => ({ group: t.option_group, label: t.label }))],
        sections: computed.sections
          .filter((s) => s.tasks.some((t) => t.selected && t.line_total > 0))
          .map((s) => ({
            section: s.label,
            total: s.total,
            lines: s.tasks.filter((t) => t.selected && t.line_total > 0).map((t) => ({
              label: t.label, quantity: t.quantity, unit: t.unit,
              unit_price: t.unit_price, line_total: t.line_total,
            })),
          })),
        available: { options, extras: availableExtras },
        unmatched,
        assumptions,
        price_basis: 'Platform starter price list for INDOOR fitted kitchens (per running metre). Appliances, sink, tap and delivery are not included.',
      };

      try {
        onChunk?.({ type: 'kitchen_cost', input, result });
      } catch {
        /* stream may be closed */
      }

      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'calculate_kitchen_cost',
      description:
        'Price an INDOOR fitted kitchen from its running metres and finishes, using the live price list. Deterministic, free, instant — no external API. '
        + 'Use when someone asks what a new kitchen costs, or to compare finishes and worktops. '
        + 'NEVER use it for an outdoor kitchen, an aluminium/stainless carcass, or a package that includes appliances: the list holds none of those, so the total would describe a different kitchen. Say there is no price list for it instead. '
        + 'Report every entry in `assumptions` alongside the figure, and always the electrical and plumbing points in `services` and whether the price includes them. '
        + 'Call it FIRST with only run_length_m: the result lists every available model, worktop and add-on with what each would cost for that kitchen. Then call again with the ones the user picked — never guess a model name. '
        + 'ALWAYS check `unmatched` in the result: anything listed there was NOT applied and the standard default was priced instead, so correct the user rather than presenting the total as the spec they asked for. '
        + 'Present the figure as a ballpark excluding VAT, with appliances and sink not included, subject to a survey.',
      schema: z.object({
        run_length_m: z.number().positive().describe('Total length of the base cabinet run, in metres — add up the walls the kitchen runs along.'),
        wall_run_length_m: z.number().nonnegative().optional().describe('Length of the wall/hanging unit run, in metres. Defaults to the price list default.'),
        worktop_length_m: z.number().nonnegative().optional().describe('Worktop length, in metres. Defaults to the price list default.'),
        options: z.array(z.string()).optional().describe('Single-choice selections by name, e.g. a cabinet model ("Fenix") or a worktop ("HPL laminate"). At most one per choice group; omit to price the standard default.'),
        extras: z.array(z.string()).optional().describe('Optional add-ons to include, by name, e.g. "Le Mans corner unit — eco" or "Removal & disposal of old kitchen".'),
      }),
    },
  );
};

type TileRoom = { label: string; area_m2: number; width_m: number | null; depth_m: number | null; source: string };
type TileProduct = { id: string; name: string; size_keys: string[] | null };

/** "60x120", "60 × 120 cm", "600x1200 mm" → mm, long side first. A bare pair is centimetres. */
function parseSizeMm(text: string | null | undefined): { lengthMm: number; widthMm: number } | null {
  const m = String(text ?? '').match(/(\d+(?:[.,]\d+)?)\s*[x×X]\s*(\d+(?:[.,]\d+)?)\s*(mm|cm)?/);
  if (!m) return null;
  const f = m[3] === 'mm' ? 1 : 10;
  const a = Number(m[1].replace(',', '.')) * f;
  const b = Number(m[2].replace(',', '.')) * f;
  return a > 0 && b > 0 ? { lengthMm: Math.max(a, b), widthMm: Math.min(a, b) } : null;
}

export const createTileInstallationTool = (
  onChunk: ChunkSink,
  ctx: { userId: string; workspaceId: string | null; jwt?: string },
) => {
  return tool(
    async (input: {
      product_id?: string;
      product_name?: string;
      size?: string;
      tile_length_mm?: number;
      tile_width_mm?: number;
      rooms?: { label?: string; width_m?: number; depth_m?: number; height_m?: number; area_m2?: number }[];
      surface?: 'floor' | 'wall';
      project_id?: string;
      project_name?: string;
      pattern?: Pattern;
      joint_mm?: number;
      wastage_percent?: number;
      tile_thickness_mm?: number;
      trowel_notch_mm?: number;
      back_butter?: boolean;
    }) => {
      if (!ctx.workspaceId || !ctx.jwt) {
        return JSON.stringify({ success: false, error: 'Tile quantities need a signed-in workspace session.' });
      }
      const db = callerDbClient(ctx.jwt, ctx.userId, ctx.workspaceId);

      // The product and its size: the box size is recorded per size, so a multi-size series needs one named.
      let product: TileProduct | null = null;
      if (input.product_id || input.product_name) {
        let q = db.from('products').select('id, name, size_keys').eq('workspace_id', ctx.workspaceId).limit(5);
        q = input.product_id ? q.eq('id', input.product_id) : q.ilike('name', `%${(input.product_name ?? '').trim()}%`);
        const { data: found, error: pErr } = await q;
        if (pErr) return JSON.stringify({ success: false, error: `Product lookup failed: ${pErr.message}` });
        if (!found?.length) return JSON.stringify({ success: false, error: `No product matches "${input.product_name ?? input.product_id}". Ask which product, or run material_search first.` });
        if (found.length > 1 && !input.product_id) {
          return JSON.stringify({ success: false, error: 'Several products match; ask the user which one.', candidates: found.map((p: any) => ({ id: p.id, name: p.name })) });
        }
        product = found[0] as TileProduct;
      }
      const sizes = product?.size_keys ?? [];
      const sizeText = input.size ?? (sizes.length === 1 ? sizes[0] : null);
      if (product && sizes.length > 1 && !input.size) {
        return JSON.stringify({ success: false, needs_size: true, error: `${product.name} comes in several sizes; ask which one.`, sizes });
      }
      const tileMm = parseSizeMm(sizeText)
        ?? (input.tile_length_mm && input.tile_width_mm
          ? { lengthMm: Math.max(input.tile_length_mm, input.tile_width_mm), widthMm: Math.min(input.tile_length_mm, input.tile_width_mm) }
          : null);
      if (!tileMm) {
        return JSON.stringify({ success: false, error: product ? `${product.name} records no size; ask for the tile size.` : 'Name a product, or give the tile size.' });
      }

      // The rooms: typed, or the areas a person confirmed on the project's drawings. Never measured here.
      let rooms: TileRoom[] = [];
      let roomsFrom: string;
      const notes: string[] = [];
      if (input.rooms?.length) {
        const bad = input.rooms.findIndex((r) => !(r.width_m && (input.surface === 'wall' ? r.height_m ?? r.depth_m : r.depth_m)) && !(r.area_m2 && r.area_m2 > 0));
        if (bad >= 0) return JSON.stringify({ success: false, error: `${input.rooms[bad].label ?? `${input.surface === 'wall' ? 'Wall' : 'Room'} ${bad + 1}`} needs a width and ${input.surface === 'wall' ? 'height' : 'depth'}, or an area.` });
        rooms = input.rooms.map((r, i) => {
          const across = input.surface === 'wall' ? r.height_m ?? r.depth_m : r.depth_m;
          const sides = r.width_m && across ? { width_m: r.width_m, depth_m: across } : { width_m: null, depth_m: null };
          return {
            label: r.label?.trim() || `Room ${i + 1}`, area_m2: sides.width_m ? sides.width_m * sides.depth_m! : r.area_m2!,
            ...sides, source: 'stated',
          };
        });
        roomsFrom = 'the room sizes given';
      } else if (input.project_id || input.project_name) {
        const projectId = await resolveProjectId(serviceClient(), ctx.userId, ctx.workspaceId, input.project_id, input.project_name);
        if (!projectId) return JSON.stringify({ success: false, error: `No project matching "${input.project_name ?? input.project_id}" in this workspace.` });
        const { data: rows, error: tErr } = await db.rpc('project_takeoff_room_areas', { p_project_id: projectId });
        if (tErr) return JSON.stringify({ success: false, error: `The drawing takeoff could not be read: ${tErr.message}` });
        const all = (rows ?? []) as { drawing: string; label: string | null; source: 'schedule' | 'plan'; area_m2: number | null }[];
        // A printed room schedule and the measured plan count the SAME rooms two ways: use one, never both.
        const useSource = all.some((r) => r.source === 'schedule') ? 'schedule' : 'plan';
        const chosen = all.filter((r) => r.source === useSource);
        const unscaled = chosen.filter((r) => r.area_m2 == null);
        if (all.some((r) => r.source !== useSource)) notes.push(`The drawings also carry measured room areas; the printed room schedule was used, not both.`);
        if (unscaled.length) notes.push(`${countOf(unscaled.length, 'confirmed room has', 'confirmed rooms have')} no scale on their sheet and were left out: ${unscaled.map((r) => r.label ?? r.drawing).join(', ')}.`);
        rooms = chosen.filter((r) => r.area_m2 != null).map((r) => ({
          label: r.label || r.drawing, area_m2: Number(r.area_m2), width_m: null, depth_m: null, source: `drawing ${r.drawing}`,
        }));
        if (!rooms.length) {
          return JSON.stringify({
            success: false, needs_rooms: true,
            error: 'This project has no rooms marked on its floor-plan drawing yet. Give the room sizes (or attach the plan so they can be read off it), or mark the rooms on the drawing in the project.',
            url: `/projects/${projectId}?tab=documents`,
          });
        }
        roomsFrom = 'the confirmed drawing takeoff';
      } else {
        return JSON.stringify({ success: false, needs_rooms: true, error: 'Give the room dimensions, or the project whose drawings have confirmed room areas.' });
      }
      const areaM2 = Math.round(rooms.reduce((s, r) => s + r.area_m2, 0) * 100) / 100;
      const pattern = input.pattern ?? DEFAULT_TILE_FLOOR.pattern;
      const surface = input.surface ?? 'floor';

      // The cutting allowance: stated, else the workspace's rate for this pattern, else the product/category default in SQL.
      let wastage: number | null = input.wastage_percent ?? null;
      if (wastage == null) {
        const { data: rate } = await db.from('surface_pattern_wastage').select('percent')
          .eq('workspace_id', ctx.workspaceId).eq('pattern', pattern).maybeSingle();
        if (rate?.percent != null && Number.isFinite(Number(rate.percent))) wastage = Number(rate.percent);
      }

      let order: Record<string, unknown> | null = null;
      if (product) {
        const { data: q, error: qErr } = await db.rpc('tile_line_quantity', {
          p_product: product.id, p_requested: areaM2, p_wastage_percent: wastage, p_format: sizeText,
        });
        if (qErr) return JSON.stringify({ success: false, error: `The order quantity could not be derived: ${qErr.message}` });
        order = q as Record<string, unknown>;
      } else {
        notes.push('No product was named, so there is no box size: the quantity is in m² only.');
      }

      // Installation materials and steps. The tile COUNT is the order's, above — never this engine's.
      const longSide = tileMm.lengthMm;
      const setting = {
        tileLengthMm: tileMm.lengthMm,
        tileWidthMm: tileMm.widthMm,
        tileThicknessMm: input.tile_thickness_mm ?? DEFAULT_TILE_FLOOR.tileThicknessMm,
        jointMm: input.joint_mm ?? DEFAULT_TILE_FLOOR.jointMm,
        trowelNotchMm: input.trowel_notch_mm ?? suggestedTrowelNotchMm(longSide),
        backButter: input.back_butter ?? suggestBackButter(longSide),
      };
      const materials = floorMaterialsKg(areaM2, setting);
      let spacers: number | null = 0;
      let steps: { title: string; instruction: string; wait: string | null }[] = [];
      const warnings = new Set<string>();
      const setOut: Record<string, { full: number; cut_pieces: number; edges_mm: Record<string, number | null>; checks: TileCheck[] }> = {};
      for (const r of rooms) {
        if (r.width_m == null || r.depth_m == null) { spacers = null; continue; }
        const plan = buildTileFloorPlan({ ...DEFAULT_TILE_FLOOR, ...setting, areaWidthM: r.width_m, areaDepthM: r.depth_m, pattern });
        const errors = plan.issues.filter((i) => i.level === 'error').map((i) => i.message);
        if (errors.length) return JSON.stringify({ success: false, error: `${r.label}: ${errors.join(' ')}` });
        for (const w of plan.issues.filter((i) => i.level === 'warning')) warnings.add(w.message);
        if (spacers !== null) spacers += plan.quantities.spacers;
        const so = tileSetOut(plan, { sizesStated: r.source === 'stated', surface });
        setOut[r.label] = { full: so.full, cut_pieces: so.cuts.reduce((n, c) => n + c.count, 0), edges_mm: so.edges, checks: so.checks };
        if (!steps.length) steps = plan.steps.map((s) => ({ title: s.title, instruction: s.instruction, wait: s.wait ?? null }));
      }

      const result = {
        product: product ? { id: product.id, name: product.name, size: sizeText } : null,
        tile: { length_mm: tileMm.lengthMm, width_mm: tileMm.widthMm },
        pattern: PATTERN_LABELS[pattern],
        surface,
        rooms: rooms.map((r) => ({ label: r.label, area_m2: Math.round(r.area_m2 * 100) / 100, source: r.source, width_m: r.width_m, depth_m: r.depth_m, set_out: setOut[r.label] ?? null })),
        pattern_key: pattern,
        rooms_from: roomsFrom,
        area_m2: areaM2,
        wastage_percent: (order?.wastage_percent as number | null | undefined) ?? wastage,
        order,
        adhesive_kg: Math.round(materials.adhesiveKg * 10) / 10,
        grout_kg: Math.round(materials.groutKg * 10) / 10,
        spacers,
        trowel_notch_mm: setting.trowelNotchMm,
        joint_mm: setting.jointMm,
        steps,
        warnings: [...warnings],
        notes,
      };

      try {
        onChunk?.({ type: 'tile_installation', input, result });
      } catch {
        /* stream may be closed */
      }
      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'plan_tile_installation',
      description:
        'How much of a TILE PRODUCT a floor needs, in whole boxes, plus adhesive, grout and the laying steps. Deterministic, free — no external API. '
        + 'The order quantity is the platform\'s own derivation (the same one a quote line uses), so never compute tiles or boxes yourself. '
        + 'Rooms come from EITHER `rooms` (width × depth, or a floor area) OR a project whose floor-plan drawing has rooms marked and confirmed. '
        + 'When the user ATTACHES a floor plan: read the room dimensions or areas PRINTED on it, list them back and get the user\'s OK, then pass them as `rooms`. '
        + 'Never estimate a size that is not printed (do not measure by eye or from the drawing\'s scale) — ask the user for that room instead. '
        + 'To also SHOW the tile on the plan, call generate_gemini with the plan and the tile attached (its floor-plan render / 3D modes). '
        + 'Name the product (product_name or product_id); a series with several sizes needs `size`. Report `order.reason`, `order.box_m2_estimated` and every entry in `notes` and `warnings`. '
        + 'A room given as width × depth also gets a setting-out drawing (start lines, every cut, edge pieces per wall) on the result card; name every failed check in its `set_out.checks` before anyone lays tiles. '
        + `Rooms typed as dimensions are ${TILE_FLOOR_LIMITS.areaM.min}–${TILE_FLOOR_LIMITS.areaM.max} m per side; split a larger floor into rectangles.`,
      schema: z.object({
        product_id: z.string().optional().describe('The tile product id, when known.'),
        product_name: z.string().optional().describe('The tile product name to match (partial is fine).'),
        size: z.string().optional().describe('The size, e.g. "60x120" (cm). Required when the product comes in several sizes.'),
        tile_length_mm: z.number().min(TILE_FLOOR_LIMITS.tileMm.min).max(TILE_FLOOR_LIMITS.tileMm.max).optional().describe('Only without a product: tile long side in mm.'),
        tile_width_mm: z.number().min(TILE_FLOOR_LIMITS.tileMm.min).max(TILE_FLOOR_LIMITS.tileMm.max).optional().describe('Only without a product: tile short side in mm.'),
        rooms: z.array(z.object({
          label: z.string().optional().describe('Room name, e.g. "Kitchen".'),
          width_m: z.number().min(TILE_FLOOR_LIMITS.areaM.min).max(TILE_FLOOR_LIMITS.areaM.max).optional().describe('Room width in metres.'),
          depth_m: z.number().min(TILE_FLOOR_LIMITS.areaM.min).max(TILE_FLOOR_LIMITS.areaM.max).optional().describe('Room depth in metres.'),
          height_m: z.number().min(TILE_FLOOR_LIMITS.areaM.min).max(TILE_FLOOR_LIMITS.areaM.max).optional().describe('surface wall only: the tiled height in metres (floor or worktop to the top of the tiling).'),
          area_m2: z.number().positive().optional().describe('Floor area in m², when the plan prints an area rather than sides.'),
        })).optional().describe('Rooms as stated or as printed on an attached plan (confirmed by the user). Omit when using a project drawing.'),
        project_id: z.string().optional().describe('Use the confirmed room areas on this project\'s drawings.'),
        project_name: z.string().optional().describe('The project name, when the id is not known.'),
        surface: z.enum(['floor', 'wall']).optional().describe('floor (default) or wall. For a wall each entry in rooms is one wall: width_m across and height_m up; its setting-out starts from a level batten one course up.'),
        pattern: z.enum(PATTERNS).optional().describe(`Laying pattern, one of: ${PATTERNS.join(' | ')}. Default stack.`),
        joint_mm: z.number().min(TILE_FLOOR_LIMITS.jointMm.min).max(TILE_FLOOR_LIMITS.jointMm.max).optional().describe(`Grout joint width in mm (default ${DEFAULT_TILE_FLOOR.jointMm}).`),
        wastage_percent: z.number().min(0).max(50).optional().describe('Cutting allowance %, only when the user states one; otherwise the workspace and product defaults apply.'),
        tile_thickness_mm: z.number().min(TILE_FLOOR_LIMITS.thicknessMm.min).max(TILE_FLOOR_LIMITS.thicknessMm.max).optional().describe(`Tile thickness in mm (default ${DEFAULT_TILE_FLOOR.tileThicknessMm}).`),
        trowel_notch_mm: z.number().min(TILE_FLOOR_LIMITS.notchMm.min).max(TILE_FLOOR_LIMITS.notchMm.max).optional().describe('Trowel notch in mm. Omit to use the size suggested for the tile.'),
        back_butter: z.boolean().optional().describe('Back-butter each tile. Omit to use the suggestion for the tile size (yes from 60 cm).'),
      }),
    },
  );
};

export const createProjectPlanEstimateTool = (supabase: any, onChunk: ChunkSink) => {
  return tool(
    async (input: {
      project_type?: string;
      dimensions?: Record<string, number>;
      options?: string[];
      extras?: string[];
    }) => {
      const { data: starters, error } = await supabase
        .from('blueprints')
        .select('id, title, project_type, source_currency, dimensions_schema')
        .eq('is_platform_starter', true)
        .eq('status', 'active')
        .neq('project_type', KITCHEN_PROJECT_TYPE)
        .order('title');
      if (error) return JSON.stringify({ success: false, error: `The renovation price lists could not be read: ${error.message}` });
      type Dim = { key: string; label?: string; unit?: string; default?: number; role?: string };
      const list = (starters ?? []) as { id: string; title: string; project_type: string; source_currency: string | null; dimensions_schema: Dim[] | null }[];
      const templates = list.map((s) => ({
        project_type: s.project_type,
        title: s.title,
        dimensions: (s.dimensions_schema ?? []).map((d) => ({ key: d.key, label: d.label ?? d.key, unit: d.unit ?? null, default: d.default ?? 0 })),
      }));

      if (input.project_type === KITCHEN_PROJECT_TYPE) {
        return JSON.stringify({ success: false, error: 'A fitted kitchen is priced by calculate_kitchen_cost, not by this tool.' });
      }
      const bp = list.find((s) => s.project_type === input.project_type);
      if (!bp) {
        return JSON.stringify({
          success: true,
          needs_project_type: true,
          message: input.project_type
            ? `There is no price list for "${input.project_type}". Pick one of these and call again.`
            : 'Pick one of these project types and call again with its dimensions.',
          templates,
        });
      }

      const { data: items, error: itemsError } = await supabase
        .from('blueprint_items').select('*').eq('blueprint_id', bp.id).order('sort_order');
      if (itemsError) return JSON.stringify({ success: false, error: `The ${bp.title} price list could not be read: ${itemsError.message}` });
      const rows = foldOverheadsForAnon((items ?? []) as Record<string, any>[]);
      if (!rows.some((r) => r.kind === 'task')) {
        return JSON.stringify({ success: false, error: `The ${bp.title} price list has no priced lines yet.` });
      }

      const schema = bp.dimensions_schema ?? [];
      const dims: Record<string, number> = {};
      const assumptions: string[] = [];
      const ignored: string[] = [];
      for (const d of schema) {
        const given = input.dimensions?.[d.key];
        if (given != null && Number.isFinite(Number(given)) && Number(given) >= 0) {
          dims[d.key] = Number(given);
        } else {
          dims[d.key] = Number(d.default ?? 0);
          if (d.role !== 'budget') assumptions.push(`${d.label ?? d.key} not stated — priced at the default ${dims[d.key]}${d.unit ? ` ${d.unit}` : ''}.`);
        }
      }
      for (const k of Object.keys(input.dimensions ?? {})) if (!schema.some((d) => d.key === k)) ignored.push(k);

      const { selected, unmatched } = resolveSelection(rows, { options: input.options, extras: input.extras });
      const hasPicks = (input.options?.length ?? 0) + (input.extras?.length ?? 0) > 0;
      const computed = computeBlueprint(rows, dims, hasPicks ? selected : null);
      const allTasks = computed.sections.flatMap((s) => s.tasks).concat(computed.ungrouped);
      const currency = bp.source_currency || 'EUR';

      // An unselected line has line_total 0, so an alternative is priced from its own rate.
      const priceOf = (t: { is_allowance: boolean; unit_price: number; quantity: number }) =>
        Math.round((t.is_allowance ? t.unit_price : t.unit_price * t.quantity) * 100) / 100;
      const options: Record<string, { label: string; total_for_this_project: number; selected: boolean }[]> = {};
      for (const t of allTasks) {
        if (!t.option_group) continue;
        (options[t.option_group] ||= []).push({ label: t.label, total_for_this_project: priceOf(t), selected: t.selected });
      }
      const extras = allTasks
        .filter((t) => !t.option_group && rows.find((r) => r.id === t.id)?.default_selected === false)
        .map((t) => ({ label: t.label, total_for_this_project: priceOf(t), included: t.selected }));

      const result = {
        project_type: bp.project_type,
        title: bp.title,
        currency,
        dimensions: schema.map((d) => ({ key: d.key, label: d.label ?? d.key, value: dims[d.key], unit: d.unit ?? null })),
        subtotal: computed.subtotal,
        sections: computed.sections
          .filter((s) => s.tasks.some((t) => t.selected && t.line_total > 0))
          .map((s) => ({
            section: s.label,
            total: s.total,
            lines: s.tasks.filter((t) => t.selected && t.line_total > 0).map((t) => ({
              label: t.label, quantity: t.quantity, unit: t.unit, unit_price: t.unit_price, line_total: t.line_total,
            })),
          })),
        available: { options, extras },
        unmatched,
        ignored_dimensions: ignored,
        assumptions,
        price_basis: `Platform starter price list for ${bp.title}, at standard rates. Excludes VAT; your own rates will differ.`,
      };

      try {
        onChunk?.({ type: 'project_plan_estimate', input, result });
      } catch {
        /* stream may be closed */
      }

      return JSON.stringify({ success: true, ...result });
    },
    {
      name: 'estimate_project_plan',
      description:
        'Price the full scope of works for a RENOVATION (e.g. full home renovation, bathroom, repaint) off the live platform price lists, section by section. Deterministic, free, instant — no external API. '
        + 'Call it FIRST with no project_type: the result lists every available project type with the dimensions it needs. Then call with a project_type and the dimensions the user gave — never invent one. '
        + 'A fitted kitchen is NOT priced here; use calculate_kitchen_cost. '
        + 'Report every entry in `assumptions` (a dimension priced at its default), `unmatched` (a choice not in the list) and `ignored_dimensions` alongside the figure. '
        + 'Present the total as a ballpark at standard rates, excluding VAT. The editable version lives at Tools → Project Plan Estimator (/tools/project-plan).',
      schema: z.object({
        project_type: z.string().optional().describe('The project_type of one template from the first call, e.g. "full_home_renovation". Omit to list the templates.'),
        dimensions: z.record(z.number()).optional().describe('Dimension values keyed by the template\'s dimension key, e.g. { "floor_area": 85, "n_bathrooms": 1 }. Unstated keys use the template default.'),
        options: z.array(z.string()).optional().describe('Single-choice selections by name, as listed under available.options in an earlier result.'),
        extras: z.array(z.string()).optional().describe('Optional add-ons to include, by name, as listed under available.extras in an earlier result.'),
      }),
    },
  );
};
