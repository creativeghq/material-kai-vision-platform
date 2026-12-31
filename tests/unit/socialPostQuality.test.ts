import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../../supabase/functions/_shared/zernio.ts', () => ({ zernioApi: vi.fn() }));
vi.mock('../../supabase/functions/_shared/entitlement.ts', () => ({ isWorkspaceEntitled: vi.fn() }));

import { titleCoverProblems, videoLengthNote, type VideoPostRule } from '@/config/videoPostRules';
import { analyticsRow, youtubeWatchFigures } from '../../supabase/functions/_shared/social-metrics.ts';
import { checkAccountIdentity } from '../../supabase/functions/_shared/social-account-identity.ts';
import { pickMeasuredHashtags } from '../../supabase/functions/_shared/social-research/hashtags.ts';

const rule: VideoPostRule = {
  label: 'YouTube', video_min_seconds: 20, video_max_seconds: 25, photo_reel_seconds: 15, title_max_chars: 60, title_subject_chars: 40, cover_max_words: 3,
};

describe('watch figures', () => {
  it('keeps a real zero like and drops a zero the platform never reported', () => {
    const row = analyticsRow('p', 'w', { likes: 0, views: 0, reelsSkipRate: 0, igReelsAvgWatchTime: 0, completionRate: 0 });
    expect(row.likes).toBe(0);
    expect([row.views, row.skip_rate_pct, row.avg_watch_seconds, row.avg_watched_pct, row.completion_pct]).toEqual([null, null, null, null, null]);
  });
  it('turns milliseconds and length into a watched share, and leaves replays above 100', () => {
    expect(analyticsRow('p', 'w', { igReelsAvgWatchTime: 18_000, videoDurationSeconds: 15 }).avg_watched_pct).toBe(120);
    expect(analyticsRow('p', 'w', { igReelsAvgWatchTime: 18_000 }).avg_watched_pct).toBeNull();
  });
  it('weights YouTube days by their views', () => {
    const w = youtubeWatchFigures({ durationSeconds: 20, dailyViews: [
      { views: 90, averageViewPercentage: 100, averageViewDuration: 20 }, { views: 10, averageViewPercentage: 50, averageViewDuration: 10 },
      { views: 0, averageViewPercentage: 0, averageViewDuration: 0 },
    ] });
    expect(w).toMatchObject({ avg_watched_pct: 95, avg_watch_seconds: 19, skip_rate_pct: null });
  });
});

describe('the account a post goes to', () => {
  it('refuses another account, a missing one, and accepts a renamed one', () => {
    expect(checkAccountIdentity({ platform_user_id: '1', handle: 'shop' }, { platformUserId: '2', username: 'shop' }).ok).toBe(false);
    expect(checkAccountIdentity({ platform_user_id: '1', handle: 'shop' }, null).ok).toBe(false);
    expect(checkAccountIdentity({ platform_user_id: '1', handle: 'shop' }, { platformUserId: '1', username: 'new_shop' }).ok).toBe(true);
    expect(checkAccountIdentity({ platform_user_id: null, handle: '@Shop' }, { platformUserId: '9', username: 'shop' })).toEqual({ ok: true, platformUserId: '9' });
    expect(checkAccountIdentity({ platform_user_id: null, handle: 'shop' }, { platformUserId: '9', username: 'other' }).ok).toBe(false);
  });
  it('is checked before anything is sent', () => {
    const src = readFileSync('supabase/functions/zernio-api/handlers/publish.ts', 'utf8');
    expect(src.indexOf('= checkAccountIdentity(account')).toBeGreaterThan(-1);
    expect(src.indexOf('= checkAccountIdentity(account')).toBeLessThan(src.indexOf("zernioApi('POST', '/posts'"));
  });
});

describe('hashtags', () => {
  const read = { status: 'measured' as const, note: '', limits: { min: 5000, max: 1_000_000 }, counts: [
    { tag: 'πλακάκια', posts: 40_000 }, { tag: 'tiles', posts: 30_000_000 }, { tag: 'μπάνιοαθήνα', posts: 12 }, { tag: 'ανακαίνιση', posts: 90_000 }, { tag: 'άγνωστο', posts: null },
  ] };
  it('keeps only measured tags of middle size, biggest first', () => {
    expect(pickMeasuredHashtags(['Πλακάκια', 'Tiles', 'ΜπάνιοΑθήνα', 'Ανακαίνιση', 'Άγνωστο', 'NeverRead'], read, 3)).toEqual(['Ανακαίνιση', 'Πλακάκια']);
  });
  it('leaves tags alone when nothing could be measured', () => {
    expect(pickMeasuredHashtags(['a', 'b', 'c'], { ...read, status: 'not_measured' }, 2)).toEqual(['a', 'b']);
  });
});

describe('title, cover and length', () => {
  it('reads the title and the cover as a pair', () => {
    expect(titleCoverProblems('Small bathroom, big tiles', 'Before and after', rule, 'small bathroom tiles')).toEqual([]);
    expect(titleCoverProblems('Μικρό μπάνιο, μεγάλα πλακάκια', 'ΜΙΚΡΟ ΜΠΑΝΙΟ', rule).join()).toContain('repeats the title');
    expect(titleCoverProblems('x'.repeat(61), 'one two three four', rule)).toHaveLength(2);
    expect(titleCoverProblems('Watch what we did in this one flat in June: bathroom', null, rule, 'bathroom')).toHaveLength(1);
  });
  it('holds a photo reel and a designed film to their own length', () => {
    expect(videoLengthNote(11, true, rule)).toBeNull();
    expect(videoLengthNote(22, true, rule)).toContain('15');
    expect(videoLengthNote(22, false, rule)).toBeNull();
    expect(videoLengthNote(10, false, rule)).toContain('20 to 25');
    expect(videoLengthNote(90, false, null)).toBeNull();
  });
});
