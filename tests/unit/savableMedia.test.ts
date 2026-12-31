import { describe, expect, it } from 'vitest';

import { savableMedia } from '../../supabase/functions/_shared/conversation-media';

const BASE = 'https://db.example';
const mine = `${BASE}/storage/v1/object/public/generation-images/u/a.jpg`;
const render = { kind: 'render', url: 'https://x/r.jpg', label: 'Render' };

describe('what goes on a moodboard by default', () => {
  it('is the photo attached to this message, else the newest result', () => {
    expect(savableMedia([render], [mine], true, BASE).at(-1)?.url).toBe(mine);
    expect(savableMedia([render], [mine], false, BASE).at(-1)?.url).toBe(render.url);
  });

  it('is never a link to somewhere else', () => {
    expect(savableMedia([], ['https://evil.example/a.jpg', 'data:image/png;base64,AA'], true, BASE)).toEqual([]);
    expect(savableMedia([], [mine], true, '')).toEqual([]);
  });
});
