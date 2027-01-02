import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../helpers/stripComments';
import { buildCatalog } from '../../scripts/gen-platform-rpc-catalog.mjs';

const ROOT = join(__dirname, '..', '..');
const tool = stripComments(readFileSync(join(ROOT, 'supabase/functions/_shared/tools/supplier-sites-tools.ts'), 'utf8'));

describe('a supplier site password never reaches the model', () => {
  it('the agent tool neither reads nor accepts one', () => {
    expect(tool).not.toContain('reveal_supplier_site_password');
    expect(tool).not.toContain('decrypted');
    expect(tool.match(/p_password: (\w+)/g)).toEqual(['p_password: null']);
    expect(tool.slice(tool.indexOf('z.object('))).not.toMatch(/\bpassword:/);
  });

  it('the generic reader cannot call the reveal function', () => {
    const names = (buildCatalog() as Array<{ name: string }>).map((e) => e.name);
    expect(names.length).toBeGreaterThan(50);
    expect(names).not.toContain('reveal_supplier_site_password');
  });
});
