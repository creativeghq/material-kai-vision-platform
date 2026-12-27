import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../helpers/stripComments';

describe('a person is never joined through a user_id column', () => {
  it('no query embeds user_profiles: those tables have no relationship to it, so PostgREST answers 400', () => {
    const files = execFileSync('git', ['grep', '-lE', 'user_profiles *(![a-z_]+)? *\\(', '--', 'src', 'supabase/functions'], { encoding: 'utf8' })
      .split('\n').filter((f) => f && !f.endsWith('types.ts'));
    const offenders = files.filter((f) => /user_profiles\s*(![a-z_]+)?\s*\(/.test(stripComments(readFileSync(f, 'utf8'))));
    expect(offenders, 'use withAuthors() from displayProfilesService').toEqual([]);
  });
});
