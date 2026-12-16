import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { stripComments } from '../helpers/stripComments';
import { parseViberNotification } from '../../supabase/functions/_shared/viber-notification';
import { parseInboxMode, visibleModes } from '@/pages/Inbox/inboxModes';

const read = (p: string) => stripComments(readFileSync(p, 'utf8'));
const ingest = read('supabase/functions/viber-ingest/index.ts');
const mail = read('supabase/functions/_shared/tools/mail-tools.ts');

describe('parseViberNotification', () => {
  it('keeps a multi-line message, quotes and all', () => {
    expect(parseViberNotification('title: Νίκος\r\ntext: He said "ok"\nsee you'))
      .toEqual({ title: 'Νίκος', text: 'He said "ok"\nsee you' });
  });
  it('reads unfilled placeholders as the empty check-in', () => {
    expect(parseViberNotification('title: {not_title}\ntext: {notification}')).toEqual({ title: '', text: '' });
    expect(parseViberNotification('title: \ntext: ')).toEqual({ title: '', text: '' });
  });
  it('refuses any other shape', () => {
    expect(parseViberNotification('hello')).toBeNull();
  });
});

describe('Viber stays the operator\'s own', () => {
  it('the tab exists only for the operator', () => {
    expect(visibleModes(false).map((m) => m.key)).not.toContain('viber');
    expect(visibleModes(true).map((m) => m.key)).toContain('viber');
    expect(parseInboxMode('viber', false)).toBe('all');
  });

  it('ingest checks the key before it reads the body, and never touches the shared Inbox', () => {
    expect(ingest.indexOf('KEY.test(key)')).toBeGreaterThan(-1);
    expect(ingest.indexOf('KEY.test(key)')).toBeLessThan(ingest.indexOf('req.text()'));
    expect(ingest).not.toMatch(/inbox_|emitFlowEvent|crm_/);
  });

  it('every agent read is scoped to the caller, and the writing tools refuse the ref', () => {
    const reads = mail.split(/\.from\('viber_/).slice(1);
    expect(reads.length).toBe(4);
    for (const r of reads) expect(r.slice(0, 260)).toContain(".eq('user_id', ctx.userId)");
    const reader = mail.slice(mail.indexOf('export const createMailReadTool'));
    expect(reader.indexOf("gate(ctx, 'viber')")).toBeGreaterThan(-1);
    expect(reader.indexOf("gate(ctx, 'viber')")).toBeLessThan(reader.indexOf(".from('viber_chats')"));
    for (const t of ['createMailReplyTool', 'createMailUpdateTool']) {
      const at = mail.indexOf(`export const ${t}`);
      expect(mail.slice(at, at + 900), t).toContain('VIBER_READ_ONLY');
    }
  });
});
