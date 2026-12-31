import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { blankComments } from '../helpers/stripComments';
import { agentChatSource } from '../helpers/agentChatSource';

const src = blankComments(agentChatSource());
const start = src.indexOf('async function routeToSpecialist(');
const body = src.slice(start, src.indexOf('\nexport interface AgentConfig', start));

describe('#463 — routeToSpecialist is constrained by the server and logged (invariant 9)', () => {
  it('exists where this test looks', () => {
    expect(start).toBeGreaterThan(-1);
    expect(body.length).toBeGreaterThan(200);
  });

  it('asks for a schema-valid answer through the shared client, which logs it', () => {
    expect(body).toMatch(/generateStructuredWithClaude\(/);
    expect(body).toMatch(/z\.enum\(\['none', \.\.\.slugs\]\)/);
    expect(body).toMatch(/task: 'agent_router'/);
  });

  it('never salvages a slug out of free text', () => {
    expect(body, 'a free-text reply matched with includes() is the repair parser invariant 9 forbids')
      .not.toMatch(/\.includes\(s\.slug\)/);
    expect(body).not.toMatch(/modelHaiku\.invoke/);
  });

  it('gates on the calibrated threshold from the database, with no default', () => {
    expect(body).toMatch(/rpc\('agent_router_min_confidence'\)/);
    expect(body).toMatch(/confidence < minConfidence/);
    expect(body).toMatch(/Number\.isFinite\(minConfidence\)/);
  });
});

describe('the router also says where the answer lives', () => {
  it('turns the document search off only on its own verdict, never on a failure', () => {
    expect(body).toMatch(/answer_source: z\.enum\(\['documents', 'records'\]\)/);
    expect(body).toMatch(/const unrouted = \{ specialist: null, answeredFromRecords: false \}/);
    expect(body).not.toMatch(/return null;/);
  });
});

describe('a routed turn runs only a specialist the caller may open', () => {
  const exec = src.slice(src.indexOf('async function executeAgent('));
  const routing = exec.slice(exec.indexOf('else if (ORCHESTRATOR_IDS.has(agentId))'), exec.indexOf('let config = AGENT_CONFIGS[agentId];'));

  it('re-checks the role against the specialist BEFORE announcing or adopting it', () => {
    const check = routing.indexOf('checkAgentAccess(userRole, routed.slug).allowed');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(routing.indexOf("type: 'agent_routed', to: routed.slug"));
    expect(check).toBeLessThan(routing.indexOf('agentId = routed.slug'));
  });

  it('applies the same check to the image-first Vision bias, and falls back to the generalist', () => {
    expect(routing).toContain("checkAgentAccess(userRole, 'interior-designer').allowed");
    expect(routing).toMatch(/else \{\s*agentId = 'kai';/);
  });
});

describe('a model turn is gated on a realistic credit minimum from the database', () => {
  const handler = src.slice(src.indexOf("Deno.serve(withApiLogging('agent-chat'"));

  it('reads the minimum from system_settings and refuses when it is missing', () => {
    expect(src).toContain("eq('setting_key', 'agent_turn_preflight')");
    expect(handler).toMatch(/requiredCredits === null\)[\s\S]{0,300}\}, 503\)/);
  });

  it('passes that minimum to preflight_credits and refuses with the 402 credits shape before the stream opens', () => {
    const pf = handler.indexOf("rpc('preflight_credits'");
    expect(handler.slice(pf, pf + 200)).toContain('p_amount: requiredCredits');
    expect(handler.slice(pf, pf + 700)).toMatch(/error: 'insufficient_credits',\s*required_credits: requiredCredits/);
    expect(pf).toBeLessThan(handler.indexOf('new ReadableStream('));
    expect(handler).not.toMatch(/p_amount: 1,/);
  });
});
