import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const init = main.slice(main.indexOf('Sentry.init({'), main.indexOf('ignoreErrors'));

describe('Sentry reports from real builds only', () => {
  it('is disabled on the dev server', () => {
    expect(
      init,
      'Sentry.init needs `enabled: !import.meta.env.DEV`. Nobody develops against this DSN, so a '
      + 'dev event is an agent or a script driving localhost — and it files REAL issues beside '
      + 'production. One headless run filed six of the thirteen unresolved issues, which is how a '
      + 'triage list stops being worth reading.',
    ).toMatch(/enabled:\s*!import\.meta\.env\.DEV/);
  });

  it('is disabled in a scripted browser, and stays quiet about answers the screen already shows', () => {
    expect(init, 'a test run driving the live site files its own faults as production issues')
      .toMatch(/enabled:[^\n]*&& !navigator\.webdriver/);
    const ranges = JSON.parse(/failedRequestStatusCodes:\s*(\[\[.*?\]\])/.exec(init)![1]) as [number, number][];
    const reported = (code: number) => ranges.some(([from, to]) => code >= from && code <= to);
    expect([401, 402, 403, 404, 409, 422, 503].filter(reported)).toEqual([]);
    expect([400, 429, 500, 502, 504].filter((c) => !reported(c))).toEqual([]);
  });

  it('still reports from a built preview', () => {
    expect(
      init,
      'The gate is DEV (the dev server), not MODE !== production. A built preview or staging '
      + 'bundle is a real build and its errors are real.',
    ).not.toMatch(/enabled:[^,]*MODE/);
  });
});
