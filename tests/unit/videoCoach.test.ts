import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../helpers/stripComments';
import { pickVideoOpenings, readVideoCritiqueChange, unstatedFigures, videoCritiqueFields, videoCritiqueState, type VideoCritique } from '@/modules/creative-studio/videoCoach';
import { VIDEO_COPY_LIMITS, VIDEO_STYLES, VIDEO_TEMPOS, videoOpeningAt, type VideoScene } from '@/modules/creative-studio/videoScene';

const read = (p: string) => stripComments(readFileSync(join(__dirname, '..', '..', p), 'utf8'));
const rules = { facts: 'Rovere tile, 60x120 cm, 24,90 €/m²', avoided: (l: string) => (l.includes('cheap') ? ['cheap'] : []), max: 40 };
const line = (text: string, strength: number) => ({ text, why: 'because', strength });
const note = (over: Partial<VideoCritique> = {}): VideoCritique => ({ video_url: 'a.mp4', checked_at: '', note: 'n', keep: false, leave_at: 2, change: null, apply_credits: null, ...over });

describe('Video critic and first lines', () => {
  it('keeps the strongest three lines that add no number and no avoided word', () => {
    const picked = pickVideoOpenings([
      line('Save 30% today', 10), line('So cheap', 9), line('x'.repeat(41), 9), line('Oak that never swells', 8), line('OAK THAT NEVER SWELLS', 8),
      line('Now', 7), line('60x120, almost no joints', 6), line('Wood or tile?', 5), line('One more', 1),
    ], 'Now', rules);
    expect(picked.map((l) => l.text)).toEqual(['Oak that never swells', '60x120, almost no joints', 'Wood or tile?']);
    expect(pickVideoOpenings('nonsense', null, rules)).toEqual([]);
  });

  it('reads a decimal comma and a decimal point as the same number', () => {
    expect(unstatedFigures('24.90 €', rules.facts)).toEqual([]);
    expect(unstatedFigures('24.80 €', rules.facts)).toEqual(['24.80']);
  });

  it('makes only a change that can be made as it stands', () => {
    const change = (field: string, value: string) => readVideoCritiqueChange({ field, value }, { headline: 'Now', tempo: 'normal' }, VIDEO_COPY_LIMITS, { tempo: VIDEO_TEMPOS, style: VIDEO_STYLES }, rules);
    expect(change('headline', 'Wood or tile?')).toEqual({ field: 'headline', value: 'Wood or tile?' });
    expect(change('headline', 'Now')).toBeNull();
    expect(change('headline', 'Only 9 €')).toBeNull();
    expect(change('tempo', 'fast')).toEqual({ field: 'tempo', value: 'fast' });
    expect(change('tempo', 'warp')).toBeNull();
    expect(change('price', '10 €')).toBeNull();
  });

  it('never offers a second line that is an address, a deadline or a quote', () => {
    expect(videoCritiqueFields(['headline', 'subhead', 'cta'], ['headline'])).toContain('subhead');
    expect(videoCritiqueFields(['subhead', 'note', 'cta'], ['subhead', 'note'])).toEqual(['cta', 'tempo', 'style']);
  });

  it('gives a video one round, and a failed render its change back', () => {
    expect(videoCritiqueState(null, 'a.mp4')).toBe('none');
    expect(videoCritiqueState(note(), 'a.mp4')).toBe('current');
    expect(videoCritiqueState(note({ applied_at: 'now' }), 'a.mp4')).toBe('current');
    expect(videoCritiqueState(note({ applied_at: 'now' }), 'b.mp4')).toBe('spent');
    expect(videoCritiqueState(note(), 'b.mp4')).toBe('none');
  });

  it('knows when a design prints its first line, and when it prints none', () => {
    const scene = (layers: VideoScene['layers']): VideoScene => ({ duration: 9, background: 'dark', layers });
    expect(videoOpeningAt(scene([{ type: 'stack', x: 0, y: 0, w: 1, h: 1, anchor: 'top', align: 'left', gap: 0, at: 0, items: [{ type: 'text', field: 'subhead', size: 40, color: 'light', at: 0.2 }, { type: 'text', field: 'headline', size: 40, color: 'light', at: 5.3 }] }]))).toBe(5.3);
    expect(videoOpeningAt(scene([{ type: 'photo', x: 0, y: 0, w: 1, h: 1, photo: 0, at: 0 }]))).toBeNull();
  });

  it('charges before the model runs, refunds what gives nothing, and accepts only offered lines', () => {
    const turn = read('supabase/functions/_shared/creative-studio/paid-turn.ts').split('export async function paidTurn')[1];
    expect(turn.indexOf('await debitExternalServiceCredits(')).toBeGreaterThan(0);
    expect(turn.indexOf('await callClaudeMessages(')).toBeGreaterThan(turn.indexOf('await debitExternalServiceCredits('));
    expect(turn.split('catch (e)')[1]).toContain('refundCredits(');
    const fn = read('supabase/functions/render-template-video/index.ts');
    expect(fn).toMatch(/asked\.filter\(\(l\): l is string => offered\.has\(l\)\)/);
    const critique = fn.slice(fn.indexOf('async function critique('), fn.indexOf('async function applyCritique('));
    expect(critique.indexOf("state === 'spent'")).toBeLessThan(critique.indexOf('critiqueVideo('));
  });
});
