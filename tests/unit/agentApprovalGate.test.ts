import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';
import {
  stripModelAuthoredApproval, MODEL_FORBIDDEN_ARG_KEYS,
} from '../../supabase/functions/_shared/tools/approval-gate';
import { hubSource } from '../helpers/hubSource';
import { agentChatSource } from '../helpers/agentChatSource';

/** Security invariant 9 — the human-in-the-loop gate is enforced, not requested (#352 A1/A3). */

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const TOOLS_DIR = 'supabase/functions/_shared/tools';

describe('#352 A1 — stripModelAuthoredApproval', () => {
  it('removes confirm and reports it', () => {
    const { args, removed } = stripModelAuthoredApproval({ action: 'send', to: '+30', confirm: true });
    expect(args).toEqual({ action: 'send', to: '+30' });
    expect(removed).toEqual(['confirm']);
  });

  it('removes an explicit confirm:false too', () => {
    // `in`, not truthiness. `confirm:false` is the same assertion of authority as `true` and
    // carries nothing the tool needs — absent already means "not approved". Letting an explicit
    // false through would also let a gate distinguish "model said no" from "model said nothing",
    // a distinction the model must not be able to make.
    const { args, removed } = stripModelAuthoredApproval({ a: 1, confirm: false });
    expect(args).toEqual({ a: 1 });
    expect(removed).toEqual(['confirm']);
  });

  it('leaves clean args untouched and reports nothing removed', () => {
    const { args, removed } = stripModelAuthoredApproval({ action: 'list_channels' });
    expect(args).toEqual({ action: 'list_channels' });
    expect(removed).toEqual([]);
  });

  it('does not mutate the caller\'s object', () => {
    // The raw model output is still logged for detection; stripping in place would erase the
    // evidence that an injection attempt happened.
    const raw = { action: 'send', confirm: true };
    stripModelAuthoredApproval(raw);
    expect(raw.confirm).toBe(true);
  });

  it('survives junk', () => {
    expect(stripModelAuthoredApproval(null)).toEqual({ args: {}, removed: [] });
    expect(stripModelAuthoredApproval(undefined)).toEqual({ args: {}, removed: [] });
    expect(stripModelAuthoredApproval('nope')).toEqual({ args: {}, removed: [] });
    expect(stripModelAuthoredApproval([1, 2])).toEqual({ args: {}, removed: [] });
  });
});

describe('#352 A1 — it is applied at the model invocation path', () => {
  const src = stripComments(agentChatSource(read));

  it('the model tool call invokes the STRIPPED args', () => {
    expect(src).toContain('stripModelAuthoredApproval(toolCall.args)');
    expect(
      src,
      'the model path still invokes toolCall.args directly — the strip has no effect',
    ).not.toContain('matchedTool.invoke(toolCall.args)');
    expect(src).toMatch(/matchedTool\.invoke\(safeArgs[,)]/);
  });

  it('the direct-tool path is deliberately NOT stripped', () => {
    // `mode:'direct_tool'` is chosen by the CLIENT — the Approve button, or a quick-start — and
    // never by a model turn, so it is the path that legitimately carries the approval. Stripping
    // there would make every approved action re-prompt forever. Invariant 9 protects the human
    // from the model, not the human from themselves.
    expect(src).toContain('matched.invoke(directTool.input)');
  });
});

describe('#352 A1/A3 — every gated tool actually has a gate', () => {
  /**
   * A tool that emits `action_confirmation` must also accept `confirm` in its schema, and vice
   * versa. Half a gate is the A3 shape: `manage_social` had the WORD confirm in its description,
   * no field, and no card — so publishing went straight out.
   */
  const files = readdirSync(join(ROOT, TOOLS_DIR)).filter((f) => f.endsWith('-tools.ts'));

  it('finds the tool files', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('a tool emitting action_confirmation also accepts confirm, and checks it', () => {
    const broken: string[] = [];
    for (const f of files) {
      const src = stripComments(read(join(TOOLS_DIR, f)));
      if (!src.includes("type: 'action_confirmation'") && !src.includes('stageApproval(')) continue;
      if (!/confirm:\s*z\.boolean\(\)/.test(src)) broken.push(`${f}: emits the card but has no confirm field`);
      if (!/confirm\s*!==\s*true|!confirm\b/.test(src)) broken.push(`${f}: never branches on confirm`);
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('manage_social gates publish and schedule', () => {
    // The A3 regression specifically: publishing to a real, connected account cannot be recalled,
    // and the caption is routinely model-written from scraped material.
    const src = stripComments(read(join(TOOLS_DIR, 'social-tools.ts')));
    expect(src).toContain("type: 'action_confirmation'");
    expect(src).toMatch(/confirm:\s*z\.boolean\(\)/);
    // The gate must come BEFORE the draft row and the Zernio call, or it gates nothing.
    const gate = src.indexOf('action_confirmation');
    const draft = src.indexOf("from('social_posts')");
    expect(gate).toBeGreaterThan(-1);
    expect(draft).toBeGreaterThan(-1);
    expect(gate < draft, 'the confirmation is emitted after the post is already drafted').toBe(true);
  });
});

describe('#352 A2 — price_lookup cannot read another tenant', () => {
  const src = stripComments(read(join(TOOLS_DIR, 'price-tools.ts')));

  it('the discount lookup is workspace-scoped on both branches', () => {
    // Verbatim the pattern CLAUDE.md names as the recurring root cause of pentest #250:
    // "service-role client + trust a body-supplied id". Both ids are model-supplied tool args.
    const fn = src.slice(src.indexOf('async function loadCustomerDiscount'), src.indexOf('interface PriceMatch'));
    expect(fn).toContain('workspaceId');
    const scoped = [...fn.matchAll(/\.eq\('workspace_id', workspaceId\)/g)];
    expect(
      scoped.length,
      'both the crm_companies and crm_contacts reads must be workspace-scoped',
    ).toBeGreaterThanOrEqual(2);
  });

  it('it fails closed with no workspace', () => {
    const fn = src.slice(src.indexOf('async function loadCustomerDiscount'), src.indexOf('interface PriceMatch'));
    expect(fn).toMatch(/if\s*\(!workspaceId\)\s*return null/);
  });

  it('the caller passes the server-derived workspace, not a model argument', () => {
    const call = src.slice(src.indexOf('loadCustomerDiscount('), src.indexOf('MIVAA_GATEWAY_URL'));
    expect(call).toContain('workspaceId');
    // The tool's own schema must not offer a workspace to override it with.
    expect(src).not.toMatch(/workspace_id:\s*z\.string\(\)/);
  });
});

describe('#352 — the forbidden-key list is the one source', () => {
  it('confirm is on it', () => {
    // One list rather than a per-tool opt-in, so a new tool implementing the same gate is
    // protected the day it is written — the opposite of how `confirm` reached seven tools
    // unguarded.
    expect(MODEL_FORBIDDEN_ARG_KEYS).toContain('confirm');
  });

  it('auto_add is on it (#352 A12)', () => {
    // `extract_from_catalog_pdfs` describes it as adding every candidate "without approval",
    // and the candidates are a Vision pass over supplier PDFs — untrusted tool-result content
    // driving a DB write, which invariant 9 says needs explicit confirmation. Stripping it
    // routes the model down the approval path the tool already has.
    expect(MODEL_FORBIDDEN_ARG_KEYS).toContain('auto_add');
    const { args, removed } = stripModelAuthoredApproval({ catalog_id: 'x', auto_add: true });
    expect(args).toEqual({ catalog_id: 'x' });
    expect(removed).toEqual(['auto_add']);
  });
});

describe('a tool that reads confirm emits the card that sets it', () => {
  const files = readdirSync(join(ROOT, TOOLS_DIR)).filter((f) => f.endsWith('-tools.ts'));

  it('every tool declaring confirm stages an action_confirmation card', () => {
    const broken: string[] = [];
    for (const f of files) {
      const src = stripComments(read(join(TOOLS_DIR, f)));
      const decls = [...src.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*=)/gm)];
      const helpers = decls
        .map((m, i) => ({ name: m[1] || m[2], body: src.slice(m.index, decls[i + 1]?.index ?? src.length) }))
        .filter((d) => !/\btool\(/.test(d.body) && d.body.includes("'action_confirmation'"))
        .map((d) => d.name)
        .concat('stageApproval');
      const starts = [...src.matchAll(/\btool\(\s*async/g)].map((m) => m.index ?? 0);
      starts.forEach((start, i) => {
        const block = src.slice(start, starts[i + 1] ?? src.length);
        if (!/confirm:\s*z\.boolean\(\)/.test(block)) return;
        const staged = block.includes("'action_confirmation'")
          || helpers.some((h) => new RegExp(`\\b${h}\\(`).test(block));
        if (!staged) broken.push(`${f}: ${block.match(/name:\s*'(\w+)'/)?.[1] ?? '(unnamed tool)'}`);
      });
    }
    expect(broken, `reads confirm but never stages the card:\n${broken.join('\n')}`).toEqual([]);
  });

  it('real-estate publish and sale are gated before the API call', () => {
    const src = stripComments(read(join(TOOLS_DIR, 'real-estate-tools.ts')));
    for (const [action, api] of [['publish_listing', 'publish-property'], ['complete_sale', 'complete-sale']]) {
      const branch = src.slice(src.indexOf(`case '${action}'`));
      const gate = branch.indexOf("type: 'action_confirmation'");
      expect(gate, `${action} stages no card`).toBeGreaterThan(-1);
      expect(gate, `${action} calls the API before asking`).toBeLessThan(branch.indexOf(`'${api}'`));
    }
  });
});

describe('Auto-approve runs routine actions only', () => {
  it('the predicate refuses danger cards and gated platform-API calls', async () => {
    const { autoApprovable } = await import('../../src/config/platformApiAccess');
    expect(autoApprovable({ tool: 'manage_crm', input: {}, danger: false })).toBe(true);
    expect(autoApprovable({ tool: 'manage_crm', input: {}, danger: true })).toBe(false);
    expect(autoApprovable({ tool: 'call_platform_api', input: { endpoint: 'finance-send-payment' } })).toBe(false);
    expect(autoApprovable({ tool: 'call_platform_api', input: { endpoint: 'real-estate-api' } })).toBe(false);
    expect(autoApprovable({ tool: 'call_platform_api', input: { endpoint: 'flight-search', body: { action: 'credentials' } } })).toBe(false);
  });

  it('the composer auto-runs a card only when every item passes it, and stamps the request', () => {
    const hub = stripComments(hubSource(read));
    const branch = hub.slice(hub.indexOf('autoApproveRoundsRef.current < MAX_AUTO_APPROVE_ROUNDS'));
    expect(branch.slice(0, 200)).toContain('.every(autoApprovable)');
    expect(hub).toMatch(/auto \? \{ auto_approved: true \}/);
  });

  it('agent-chat refuses an auto-approved run the predicate rejects, before the real invoke', () => {
    const src = stripComments(agentChatSource(read));
    const block = src.slice(src.indexOf('if (directTool.autoApproved)'));
    expect(block.indexOf('autoApprovable(')).toBeGreaterThan(-1);
    expect(block.indexOf("'auto_approve_refused'")).toBeGreaterThan(-1);
    expect(block.indexOf("'auto_approve_refused'")).toBeLessThan(block.indexOf('matched.invoke(directTool.input)'));
    expect(src).toContain('autoApproved: direct_tool.auto_approved === true');
  });
});
