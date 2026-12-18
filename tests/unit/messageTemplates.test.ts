import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { filterTemplates } from '@/services/messageTemplates';
import { quickFillBookmark } from '@/pages/QuickFill/bookmarklet';
import { bestFillLines, templateBlanks, toFillLines } from '@/utils/quickFillText';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8'));

describe('message templates', () => {
  it('every Inbox message box offers the one picker', () => {
    expect(read('src/pages/Inbox/components/ComposerInsertMenu.tsx')).toContain('<TemplatePicker');
    for (const f of ['components/InboxComposer.tsx', 'components/ComposeEmailForm.tsx', 'gmail/GmailInbox.tsx']) {
      expect(read(`src/pages/Inbox/${f}`), f).toContain('<ComposerInsertMenu');
    }
    for (const f of ['components/OutreachComposer.tsx', 'components/NewThreadDialog.tsx']) {
      expect(read(`src/pages/Inbox/${f}`), f).toContain('<TemplatePicker');
    }
  });

  it('never become knowledge base documents, which the public Knowledge Base can show', () => {
    for (const f of ['src/services/messageTemplates.ts', 'src/components/Admin/KnowledgeBase/TemplatesManager.tsx']) {
      expect(read(f), f).not.toContain('kb_docs');
    }
    expect(read('src/pages/PublicKnowledgeBasePage.tsx')).not.toContain('inbox_snippets');
  });

  it('search needs every word, in the name or the text', () => {
    const rows = [{ name: 'Delivery Times', body: 'Within five days' }, { name: 'Returns', body: 'Within ten days' }];
    expect(filterTemplates(rows, 'within FIVE').map((r) => r.name)).toEqual(['Delivery Times']);
    expect(filterTemplates(rows, ' ')).toHaveLength(2);
  });
});

describe('the Quick Fill bookmark', () => {
  const url = quickFillBookmark('https://app.example.com');
  const code = decodeURIComponent(url.slice('javascript:'.length));

  it('is one expression that parses and carries the app address', () => {
    expect(url.startsWith('javascript:')).toBe(true);
    expect(() => new Function(code)).not.toThrow();
    expect(code).toContain("const APP = 'https://app.example.com'");
    expect(code).not.toContain('__APP_ORIGIN__');
  });

  it('takes text only from our own window, and sends to it alone', () => {
    const check = code.indexOf('e.origin !== APP || e.source !== window[KEY].win');
    expect(check).toBeGreaterThan(-1);
    expect(code.indexOf('insert(e.data.text)')).toBeGreaterThan(check);
    expect(code).not.toContain("'*'");
    expect(read('src/pages/QuickFill/usePageField.ts').match(/'\*'/g)).toHaveLength(1);
  });
});

describe('knowledge base text as fillable parts', () => {
  it('splits table cells and labelled values', () => {
    const lines = toFillLines('# Bank\n| Field | Value |\n|---|---|\n| IBAN | GR16 |\n\n- **Phone:** +30 210');
    expect(lines.map((l) => l.kind)).toEqual(['heading', 'head', 'line', 'line']);
    expect(lines[2].parts.map((p) => p.text)).toEqual(['IBAN', 'GR16']);
    expect(lines[3].parts).toEqual([{ label: 'Phone', text: '+30 210' }]);
  });

  it('finds Greek without accents, and lists blanks once', () => {
    expect(bestFillLines('Ξύλα\nΠλακάκια δαπέδου', 'πλακακια')[0].text).toBe('Πλακάκια δαπέδου');
    expect(templateBlanks('Hi {name}, {name} {iban}')).toEqual(['name', 'iban']);
  });
});

describe('quick-fill, the Mac app API', () => {
  const fn = read('supabase/functions/quick-fill/index.ts');

  it('reads and writes as the caller, after checking the workspace is theirs', () => {
    const check = fn.indexOf("json({ ok: false, error: 'Workspace not found' }, 404)");
    const db = fn.indexOf('const db = callerDbClient(token, userId, workspaceId)');
    expect(check).toBeGreaterThan(-1);
    expect(db).toBeGreaterThan(check);
    expect(fn.match(/auth\.supabase\b/g)).toHaveLength(1);
  });

  it('builds the stored row field by field', () => {
    expect(fn).toContain('const fields = { name, body: content, shared: body.shared === true }');
    expect(fn).not.toMatch(/\.\.\.body\b/);
  });
});
