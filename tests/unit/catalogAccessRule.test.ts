import { describe, expect, it } from 'vitest';
import { sourceIndex, strippedSource } from '../helpers/sourceIndex';

describe('one rule decides which shared products an account sees', () => {
  const agent = strippedSource('supabase/functions/agent-chat/index.ts');

  it('a customer turn never searches the shared catalogue, and a role must include it', () => {
    expect(agent).toMatch(/const sharedCatalogue = !forCustomer && !!workspaceId\s*&& await userHasWorkspaceCapability\(supabase, userId, workspaceId, 'marketplace\.browse'\)/);
  });

  it('every product search tool of the assistant receives that answer', () => {
    const calls = agent.match(/tools\.push\(create(?:Search|VisualSearch|InspirationUrl|ResearchAnalysis|BusinessAnalysis|ProductAnalysis)Tool\([^\n]*/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(6);
    for (const call of calls) expect(call).toContain('sharedCatalogue');
  });

  it('the customer website chat does not opt in', () => {
    expect(strippedSource('supabase/functions/_shared/embed-agent-tools.ts')).toMatch(/createSearchTool\(workspaceId\)/);
  });

  it('nothing reads or writes the access lines around the SQL functions', () => {
    const direct = sourceIndex({ roots: ['src'] }).stripped()
      .filter(([, src]) => /from\('(?:workspace_catalog_grants|factory_access_requests)'\)/.test(src))
      .map(([file]) => file);
    expect(direct).toEqual([]);
  });
});
