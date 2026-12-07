import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../helpers/stripComments';

const edge = stripComments(readFileSync('supabase/functions/social-research/index.ts', 'utf8'));
const provider = stripComments(readFileSync('supabase/functions/_shared/social-research/provider.ts', 'utf8'));
const tools = stripComments(readFileSync('supabase/functions/_shared/tools/social-research-tools.ts', 'utf8'));

const fnBody = (name: string) => {
  const at = edge.indexOf(`async function ${name}(`);
  expect(at, `${name} is gone`).toBeGreaterThan(-1);
  const next = edge.indexOf('\nasync function ', at + 1);
  const serve = edge.indexOf('\nDeno.serve(', at + 1);
  const ends = [next, serve].filter((i) => i > -1);
  return edge.slice(at, ends.length ? Math.min(...ends) : edge.length);
};

describe('social research (#555)', () => {
  it('the provider key is only ever the workspace\'s own', () => {
    for (const src of [edge, provider, tools]) expect(src).not.toMatch(/SCRAPECREATORS|resolveSecret\(/);
    expect(fnBody('providerKey')).toContain("rpc('social_research_credentials'");
  });

  it('tenancy and both module gates are checked before any action runs', () => {
    const capability = edge.indexOf('userHasWorkspaceCapability(db, auth.userId, workspaceId, WRITE_CAPABILITY)');
    const entitled = edge.indexOf('assertEntitled(db, workspaceId, slug)');
    const dispatch = edge.indexOf('switch (body.action)');
    expect(capability).toBeGreaterThan(-1);
    expect(entitled).toBeGreaterThan(capability);
    expect(dispatch).toBeGreaterThan(entitled);
    expect(edge).toMatch(/const MODULES = \['social-media', 'social-research'\]/);
  });

  it.each(['handleDecode', 'handleComments'])('%s debits before the model call and refunds on every failure path', (name) => {
    const body = fnBody(name);
    const debit = body.indexOf('await debitOrRefuse(');
    const model = body.indexOf('await generateStructuredWithClaude(');
    expect(debit).toBeGreaterThan(-1);
    expect(model).toBeGreaterThan(debit);
    expect(body.slice(model)).toMatch(/refund\(db, c, |failed\(/);
  });

  it('a provider failure is reported as a failure, never as an empty list', () => {
    expect(fnBody('providerFailure')).toContain("status: 'collector_failed'");
    expect(provider).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*return \[\]/);
  });

  it('comment counts come from the labels, not from the model', () => {
    const body = fnBody('handleComments');
    expect(body).toContain('counts[t] += 1');
    expect(edge.slice(edge.indexOf('const COMMENTS_SCHEMA'), edge.indexOf('const fail ='))).not.toMatch(/count/);
  });

  it('every agent tool asks the module gate', () => {
    const factories = [...tools.matchAll(/export const create\w+Tool = /g)];
    expect(factories.length).toBe(4);
    expect([...tools.matchAll(/await ready\(c\)/g)].length).toBe(4);
    expect(tools).toMatch(/moduleGate\(c\.workspaceId, MODULE_SLUG\)/);
  });
});
