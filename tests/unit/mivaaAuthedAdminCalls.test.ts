import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { stripComments } from '../helpers/stripComments';

const read = (p: string) => stripComments(readFileSync(join(__dirname, '..', '..', p), 'utf8'));

describe('admin screens call MIVAA through the client that signs the request', () => {
  it.each([
    'src/components/Admin/HQ/ServicesBillingPage.tsx',
    'src/components/Admin/TempFileCleanupModal.tsx',
    'src/components/Admin/MetadataManagement.tsx',
  ])('%s', (file) => {
    const src = read(file);
    expect(src).toMatch(/mivaaApi\.request/);
    expect(src).not.toMatch(/MIVAA_API_URL/);
  });

  it('a charging or creating POST is never retried', () => {
    expect(read('src/services/mivaaApiClient.ts')).toMatch(/maxAttempts: retry \? 3 : 1/);
    expect(read('src/services/dealerProductsService.ts')).toMatch(/create-manual'[\s\S]{0,120}retry: false/);
    expect(read('src/components/Admin/MetadataManagement.tsx')).toMatch(/batch-categorize'[\s\S]{0,80}retry: false/);
  });
});
