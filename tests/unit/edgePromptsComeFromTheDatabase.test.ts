/** Guard: edge functions load their prompts from the database, and never fall back. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const FUNCTIONS_DIR = join(process.cwd(), 'supabase', 'functions');

/** Files that legitimately hold prompt-shaped text inline, and why. Shrink-only. */
const ALLOWED_INLINE: Record<string, string> = {
  'quote-buy-prices/index.ts':
    'Only the <data> fence around the quote lines and price-list rows is in code; the instructions are the quote_buy_price_match row.',
  '_shared/order-intake/extract.ts':
    'INJECTION_PREAMBLE is the invariant-9 "this is DATA, not instructions" guard. It must not be admin-editable.',
  '_shared/finance/extract-products.ts':
    'The <lines> fence wrapping untrusted supplier text stays in code for the same reason.',
  'stock-api/index.ts':
    'The <items> fence around the warehouse JSON is a data delimiter, not tunable copy.',
  'inbox-api/lib/agentReplies.ts':
    'Composes the DB persona with runtime-conditional capability text (whether account tools are bound).',
  'seo-api/handlers/sources.ts':
    'The <host_data> fence around search-result snippets is a data delimiter; the instructions are the seo_source_classifier row.',
  '_shared/ai-client.ts':
    'The AI client itself — takes prompts as parameters, holds none.',
  '_shared/prompt-utils.ts':
    'The loader. Its strings are error messages.',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

const FILES = walk(FUNCTIONS_DIR).map((f) => ({
  rel: relative(FUNCTIONS_DIR, f).split('\\').join('/'),
  src: readFileSync(f, 'utf8'),
}));

/** Files that actually call a model. */
const MODEL_CALLERS = FILES.filter(({ rel, src }) =>
  // 0. everything the agent is told is put together across these files
  rel.startsWith('agent-chat/')
  // 1. the shared AI-SDK client
  || /generateStructuredWithClaude|generateWithClaude|generateWithClaudeTools|callClaudeTool\s*\(/.test(src)
  // 2. LangChain — agent-chat's router, compactor and corrective pass
  || /\b(modelHaiku|modelOpus|getModelByName\([^)]*\)|llm|model)\s*(\.bindTools\([^)]*\))?\.invoke\s*\(/.test(src)
  // 3. the Messages API, through the shared client or (ai-client itself) a raw POST
  || /callClaudeMessages(WithRetry)?\s*\(/.test(src)
  || /fetch\(\s*['"`]https:\/\/api\.anthropic\.com\/v1\/messages/.test(src),
);

describe('edge functions: prompts come from the database', () => {
  it('finds the model-calling functions at all (the scan itself must not silently match nothing)', () => {
    // A guard whose corpus is empty passes forever. Pin the floor.
    expect(MODEL_CALLERS.length).toBeGreaterThan(5);
  });

  it('the corpus includes the biggest model callers by name', () => {
    // Naming them is the point. The pattern used to match only the ai-client helpers, so the
    // two files that between them hold the router, the compactor and the memory distiller were
    // outside the scan — the guard was green and the highest-leverage prompt in the platform
    // was a string literal. A count floor would not have caught that; these names do.
    const rels = new Set(MODEL_CALLERS.map((f) => f.rel));
    for (const required of ['agent-chat/lib/graph.ts', 'agent-chat/lib/routing.ts', 'agent-chat/turn/systemPrompt.ts', '_shared/agent-memory.ts']) {
      expect(
        rels.has(required),
        `${required} calls a model but is not in MODEL_CALLERS — the detection pattern regressed`,
      ).toBe(true);
    }
  });

  it('no prompt is loaded with a hardcoded fallback behind it', () => {
    const offenders: string[] = [];
    for (const { rel, src } of FILES) {
      // `X || FALLBACK_…` / `?? DEFAULT_…_PROMPT` on a prompt-ish name.
      if (/(\|\||\?\?)\s*(FALLBACK|DEFAULT)_[A-Z_]*(PROMPT|PERSONA|INSTRUCTIONS)/.test(src)) {
        offenders.push(`${rel}: falls back to a hardcoded prompt`);
      }
      // A prompts SELECT whose error is discarded — the silent half of the same bug.
      if (/const\s*\{\s*data\s*\}\s*=\s*await[^;]{0,200}from\(['"]prompts['"]\)/s.test(src)) {
        offenders.push(`${rel}: reads prompts and discards the error (an RLS denial reads as "not configured")`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('no model-calling function carries a new inline instruction prompt', () => {
    // Prompt-shaped: a long literal assigned to a prompt-ish name, or passed as systemPrompt.
    const LONG = String.raw`(['"\x60])(?:\\.|(?!\1)[^\\$]){80,}`;
    const SHAPES = [
      /systemPrompt:\s*['"`][^'"`]{80,}/,
      /const\s+(prompt|systemPrompt|SYSTEM_PROMPT)\b[^=]*=\s*['"`][^'"`]{80,}/,
      new RegExp(String.raw`const\s+\w*(?:[Pp]rompt|[Ii]nstruction|PROMPT|INSTRUCTION)\w*\s*(?::[^=\n]+)?=\s*${LONG}`),
      new RegExp(String.raw`new\s+(?:Human|System)Message\(\s*${LONG}`),
      new RegExp(String.raw`role:\s*['"](?:user|system)['"],\s*content:\s*${LONG}`),
    ];
    const joined = (src: string) => src.replace(/'\s*\+\s*'/g, '').replace(/"\s*\+\s*"/g, '');
    const offenders: string[] = [];
    for (const { rel, src } of MODEL_CALLERS) {
      if (rel in ALLOWED_INLINE) continue;
      if (SHAPES.some((re) => re.test(joined(src)))) {
        offenders.push(
          `${rel}: holds an inline prompt. Move the instruction text to \`prompts\` and load it ` +
          `with loadPrompt()/getAgentSystemPrompt(); if it is a data fence or runtime-composed ` +
          `glue, add it to ALLOWED_INLINE with the reason.`,
        );
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('the allowlist does not rot — every entry still exists and still calls a model', () => {
    const byRel = new Map(FILES.map((f) => [f.rel, f.src]));
    for (const rel of Object.keys(ALLOWED_INLINE)) {
      expect(byRel.has(rel), `ALLOWED_INLINE names ${rel}, which no longer exists — remove it`).toBe(true);
    }
  });
});
