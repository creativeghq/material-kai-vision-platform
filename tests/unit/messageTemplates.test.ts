import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { filterTemplates } from '@/services/messageTemplates';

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

describe('quick-fill, the browser extension API', () => {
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
