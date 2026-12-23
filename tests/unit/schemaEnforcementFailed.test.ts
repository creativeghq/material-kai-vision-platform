import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stripComments } from '../helpers/stripComments';

const src = stripComments(readFileSync(join(__dirname, '../../supabase/functions/_shared/ai-client.ts'), 'utf8'));

describe('schema_enforcement_failed is a failed call, never a reply to read', () => {
  it('the exported chokepoint retries once and then throws', () => {
    const fn = src.slice(src.indexOf('export async function callClaudeMessages('), src.indexOf('async function callClaudeMessagesOnce('));
    expect(fn).toMatch(/first\.stop_reason !== SCHEMA_ENFORCEMENT_FAILED\) return first/);
    expect(fn).toMatch(/second\.stop_reason !== SCHEMA_ENFORCEMENT_FAILED\) return second/);
    expect(fn).toMatch(/throw new Error\(/);
  });

  it('no caller reaches the single-attempt function directly', () => {
    expect(src.match(/callClaudeMessagesOnce\(/g)?.length).toBe(3);
    expect(src).not.toMatch(/export async function callClaudeMessagesOnce/);
  });
});
