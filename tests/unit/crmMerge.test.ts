import { describe, expect, it } from 'vitest';

import { strippedSource } from '../helpers/sourceIndex';
import { mergeFieldLabel, mergeTableLabel, summarizeMoves } from '../../src/services/crmMergeLabels';

describe('CRM merge · surfaces', () => {
  it.each([
    ['src/modules/crm/pages/ContactDetailPage.tsx', 'contact'],
    ['src/modules/crm/pages/CompanyDetailPage.tsx', 'company'],
  ])('%s offers Merge and sends a merged-away link to the survivor', (file, rt) => {
    const src = strippedSource(file);
    expect(src).toContain(`<MergeRecordsDialog recordType="${rt}"`);
    expect(src).toContain(`crmMergeService.survivorOf('${rt}', id)`);
  });

  it('the list offers merge for two selected rows and a duplicate review for each party type', () => {
    const src = strippedSource('src/modules/crm/pages/CRMPage.tsx');
    for (const rt of ['contact', 'company']) {
      expect(src).toContain(`<MergeSelectedButton recordType="${rt}"`);
      expect(src).toContain(`<FindDuplicatesButton recordType="${rt}"`);
    }
  });

  it('the dialog never merges without first showing the server preview', () => {
    const src = strippedSource('src/components/business/crm/MergeRecordsDialog.tsx');
    expect(src).toContain('crmMergeService.preview(');
    expect(src).toMatch(/disabled=\{!preview \|\| !!preview\.blocked/);
    expect(src).toContain('preview.phones_added');
  });
});

describe('CRM merge · agent tool', () => {
  const src = strippedSource('supabase/functions/_shared/tools/crm-tools.ts');

  it('applies only on an explicit confirm, as the caller', () => {
    expect(src).toContain('const apply = confirm === true;');
    expect(src).toContain("callerDbClient(jwt, userId, workspaceId).rpc('merge_crm_records'");
    expect(src).toMatch(/action: z\.enum\(\[[^\]]*'find_duplicates', 'merge'\]\)/);
  });
});

describe('CRM merge · labels', () => {
  it('sums moves per label and orders by rows', () => {
    expect(summarizeMoves([
      { table: 'invoices', column: 'customer_company_id', rows: 2 },
      { table: 'orders', column: 'customer_company_id', rows: 1 },
      { table: 'orders', column: 'supplier_company_id', rows: 3 },
    ])).toEqual([{ label: 'Orders', rows: 4 }, { label: 'Invoices', rows: 2 }]);
  });

  it('names an unlisted table and a field in Title Case', () => {
    expect(mergeTableLabel('crm_google_business_profiles')).toBe('Google Business Profiles');
    expect(mergeFieldLabel('billing_vat')).toBe('Billing VAT');
  });
});
