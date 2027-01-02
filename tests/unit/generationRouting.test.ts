/** Guard for image-generation provider/price routing (#321). */
import { describe, it, expect } from 'vitest';
import {
  resolveGenerationRouting,
  GENERATION_CREDIT_COSTS,
  type GenerationTier,
} from '../../supabase/functions/_shared/generation-routing.ts';

const TIERS: GenerationTier[] = ['fast', 'grok', 'chatgpt', 'draft'];
const ALL_MODES = [
  'text-to-image', 'image-edit', 'redesign', 'copy-style',
  'floor-plan-render', 'floor-plan-3d', 'floor-plan-text', 'materials-selection-board',
  'product-shot', 'product-lifestyle', 'material-texture',
];
const PRODUCT_MODES = ['product-shot', 'product-lifestyle', 'material-texture'];

describe('generation routing', () => {
  it('bills for exactly the model it calls, in every mode and tier', () => {
    for (const mode of ALL_MODES) {
      for (const tier of TIERS) {
        const r = resolveGenerationRouting(mode, tier);
        expect(r.credits, `${mode}/${tier} credits`).toBe(GENERATION_CREDIT_COSTS[r.modelLabel]);
        // The label must name the provider that actually runs.
        const expectedPrefix = { gemini: 'gemini-', grok: 'grok-', openai: 'gpt-', muse: 'muse-' }[r.provider];
        expect(r.modelLabel.startsWith(expectedPrefix), `${mode}/${tier} label ${r.modelLabel} vs provider ${r.provider}`).toBe(true);
      }
    }
  });

  it('routes the product modes to Grok when Grok is asked for', () => {
    // The regression: these billed grok-aurora and ran Gemini.
    for (const mode of PRODUCT_MODES) {
      const r = resolveGenerationRouting(mode, 'grok');
      expect(r.provider, mode).toBe('grok');
      expect(r.modelLabel, mode).toBe('grok-aurora');
      expect(r.credits, mode).toBe(15);
    }
  });

  it('runs the product modes on Nano Banana 3 by default', () => {
    for (const mode of PRODUCT_MODES) {
      expect(resolveGenerationRouting(mode, 'fast').modelLabel).toBe('gemini-nano-banana-3');
      expect(resolveGenerationRouting(mode, 'fast').credits).toBe(6);
    }
  });

  it('runs and prices the retired pro tier as Nano Banana 3, in every mode', () => {
    // API callers and tabs opened before 2026-12-15 still send it.
    for (const mode of [...ALL_MODES, 'unstage']) {
      const r = resolveGenerationRouting(mode, 'pro' as GenerationTier);
      expect(r.modelLabel, mode).toBe('gemini-nano-banana-3');
      expect(r.credits, mode).toBe(6);
    }
  });

  it('runs redesign on Gemini whatever the tier, and prices it as Gemini', () => {
    for (const tier of TIERS) {
      expect(resolveGenerationRouting('redesign', tier).provider, tier).toBe('gemini');
    }
    expect(resolveGenerationRouting('redesign', 'fast').credits).toBe(6);
  });

  it('runs copy-style on Gemini, except Grok which does it in one step', () => {
    expect(resolveGenerationRouting('copy-style', 'fast').provider).toBe('gemini');
    expect(resolveGenerationRouting('copy-style', 'grok').provider).toBe('grok');
    expect(resolveGenerationRouting('copy-style', 'chatgpt').provider).toBe('gemini');
  });

  it('routes the single-image modes to ChatGPT when ChatGPT is asked for, and prices it as gpt-image-1', () => {
    // Restored 2026-09-05. The interior grid renders one tile per tier, so a tile that
    // silently ran Gemini would be a duplicate image at the ChatGPT price.
    for (const mode of ['text-to-image', 'image-edit', ...PRODUCT_MODES]) {
      const r = resolveGenerationRouting(mode, 'chatgpt');
      expect(r.provider, mode).toBe('openai');
      expect(r.modelLabel, mode).toBe('gpt-image-1');
      expect(r.pricingKey, mode).toBe('gpt-image-2.6');
      expect(r.credits, mode).toBe(GENERATION_CREDIT_COSTS['gpt-image-1']);
    }
  });

  it('collapses ChatGPT to Gemini exactly where Grok collapses — diagram modes and multi-reference', () => {
    for (const mode of ['floor-plan-render', 'floor-plan-3d', 'floor-plan-text', 'materials-selection-board', 'unstage']) {
      const r = resolveGenerationRouting(mode, 'chatgpt');
      expect(r.provider, mode).toBe('gemini');
      expect(r.credits, mode).toBe(GENERATION_CREDIT_COSTS[r.modelLabel]);
    }
    const multi = resolveGenerationRouting('text-to-image', 'chatgpt', { multiReference: true });
    expect(multi.provider).toBe('gemini');
    expect(multi.credits).toBe(GENERATION_CREDIT_COSTS[multi.modelLabel]);
  });

  it('runs the draft tier on Muse for single-image work, and on Gemini for everything else', () => {
    for (const mode of ['text-to-image', 'image-edit', ...PRODUCT_MODES]) {
      const r = resolveGenerationRouting(mode, 'draft');
      expect([r.provider, r.modelLabel, r.pricingKey], mode).toEqual(['muse', 'muse-image-2', 'muse-image-2']);
    }
    for (const mode of ['copy-style', 'redesign', 'unstage', 'floor-plan-render', 'scene-render']) {
      expect(resolveGenerationRouting(mode, 'draft').provider, mode).toBe('gemini');
    }
    expect(resolveGenerationRouting('image-edit', 'draft', { multiReference: true }).provider).toBe('gemini');
  });

  it('defaults to the cheap Gemini tier when no tier is given', () => {
    const r = resolveGenerationRouting('product-shot', undefined);
    expect(r.provider).toBe('gemini');
    expect(r.modelLabel).toBe('gemini-nano-banana-3');
    expect(r.credits).toBe(6);
  });

  it('maps Grok to its own ai_model_pricing key, and leaves the others identity', () => {
    expect(resolveGenerationRouting('product-shot', 'grok').pricingKey).toBe('xai-aurora');
    expect(resolveGenerationRouting('copy-style', 'fast').pricingKey).toBe('gemini-nano-banana-3');
  });

  it('never returns an unpriced model', () => {
    for (const mode of ALL_MODES) {
      for (const tier of TIERS) {
        const r = resolveGenerationRouting(mode, tier);
        expect(Number.isFinite(r.credits), `${mode}/${tier}`).toBe(true);
        expect(r.credits, `${mode}/${tier}`).toBeGreaterThan(0);
      }
    }
  });

  it('routes text-to-image to Grok when Grok is asked for', () => {
    // The regression that shipped with the interior grid: text-to-image was the last
    // generative mode with no `useGrok` branch, so the Grok tile would have billed
    // grok-aurora and rendered a second Gemini Flash image.
    const r = resolveGenerationRouting('text-to-image', 'grok');
    expect(r.provider).toBe('grok');
    expect(r.modelLabel).toBe('grok-aurora');
    expect(r.credits).toBe(15);
  });

  it('does NOT bill Grok for the diagram/board modes it cannot serve', () => {
    // Every branch for these calls Gemini unconditionally. Charging the Grok rate for
    // a Gemini render is a valid number, so nothing else can catch it.
    for (const mode of ['floor-plan-render', 'floor-plan-3d', 'floor-plan-text', 'materials-selection-board']) {
      const r = resolveGenerationRouting(mode, 'grok');
      expect(r.provider, mode).toBe('gemini');
      expect(r.modelLabel.startsWith('gemini-'), `${mode} → ${r.modelLabel}`).toBe(true);
      expect(r.credits, mode).toBe(GENERATION_CREDIT_COSTS[r.modelLabel]);
    }
  });

  it('falls back to Gemini when the prompt carries multiple reference images', () => {
    // Grok's image API takes ONE image. A multi-reference brief is Gemini's work, so
    // it has to be Gemini's price too — decided here, not re-decided at the call site.
    const r = resolveGenerationRouting('text-to-image', 'grok', { multiReference: true });
    expect(r.provider).toBe('gemini');
    expect(r.credits).toBe(GENERATION_CREDIT_COSTS[r.modelLabel]);
    // A single-reference edit still gets Grok.
    expect(resolveGenerationRouting('image-edit', 'grok', { multiReference: false }).provider).toBe('grok');
  });
});
