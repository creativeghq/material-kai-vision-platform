import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { plainDbMessage } from '@/integrations/supabase/readFailures';
import { parseEdgeError } from '@/utils/edgeError';
import { getErrorMessage } from '@/utils/errorText';

describe('a failed read is said in words', () => {
  it('replaces the database wording, and leaves a message written for the reader', () => {
    expect(plainDbMessage(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned')).toMatch(/not found/);
    expect(plainDbMessage(403, '42501', 'permission denied for table orders')).toMatch(/do not have access/);
    expect(plainDbMessage(500, '57014', 'canceling statement due to statement timeout')).toMatch(/too long/);
    expect(plainDbMessage(403, '42501', 'Only a finance manager can issue this.')).toBeNull();
    expect(plainDbMessage(400, 'P0001', 'The buyer has no city.')).toBeNull();
    expect(plainDbMessage(409, '23505', 'duplicate key value violates unique constraint "x"')).toBeNull();
  });

  it('reads the message off a database error, which is a plain object', () => {
    expect(getErrorMessage({ code: 'P0001', message: 'The buyer has no city.' })).toBe('The buyer has no city.');
  });

  it('a server function that broke does not show its own error, and a refusal keeps its sentence', async () => {
    const said = async (status: number, body: object) => (await parseEdgeError({ context: Response.json(body, { status }) })).message;
    expect(await said(500, { error: 'column x.y does not exist' })).toMatch(/on our side/);
    expect(await said(500, { error: 'db_failure', code: 'XX000' })).toMatch(/on our side/);
    expect(await said(500, { error: 'The PDF could not be made.' })).toBe('The PDF could not be made.');
    expect(await said(422, { error: 'The customer has no city.' })).toBe('The customer has no city.');
  });

  it('no screen turns an error object into "[object Object]"', () => {
    let hits = '';
    try {
      hits = execFileSync('git', ['grep', '-nE', String.raw`(\w+) instanceof Error \? \w+\.message : String\(\w+\)`, '--', 'src', ':!src/lib/scene/renderFidelity.worker.ts'], { encoding: 'utf8' });
    } catch { /* git grep exits 1 when there is no match */ }
    expect(hits.split('\n').filter(Boolean)).toEqual([]);
  });
});
