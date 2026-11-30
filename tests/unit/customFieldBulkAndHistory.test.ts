import { describe, expect, it } from 'vitest';

import { strippedSource } from '../helpers/sourceIndex';
import { parseCsv, toCsv } from '../../src/utils/csv';

// #290 phase 10: bulk edit, export and history all go through the server, so a restricted value
// is written by the capability-checked RPC and read only where RLS lets the caller read it.
describe('custom fields · bulk edit and export go through the server', () => {
  const src = strippedSource('src/components/business/custom-fields/CustomFieldBulkActions.tsx');

  it('sets a field through set_custom_field_bulk and reports refusals per record', () => {
    expect(src).toContain('customFieldsService.bulkSet(');
    expect(src).toContain('result.refused.map(');
    expect(src).not.toMatch(/\.from\(['"](crm_contacts|crm_companies|custom_field_private_values)['"]\)/);
  });

  it('exports values read from custom_fields_for_records, never the row blob', () => {
    expect(src).toContain('customFieldsService.valuesForRecords(');
    expect(src).not.toMatch(/\.custom_fields\b/);
  });

  it('is mounted on every list with a multi-select bulk bar', () => {
    const crm = strippedSource('src/modules/crm/pages/CRMPage.tsx');
    expect(crm).toMatch(/<CustomFieldBulkActions recordType="contact"/);
    expect(crm).toMatch(/<CustomFieldBulkActions recordType="company"/);
  });

  it('shows the change history on the record panel', () => {
    expect(strippedSource('src/components/business/custom-fields/CustomFieldsPanel.tsx')).toContain('<CustomFieldHistory');
    expect(strippedSource('src/services/customFieldsService.ts')).toContain(".from('custom_field_changes')");
  });
});

describe('csv writer', () => {
  it('quotes every cell, doubles quotes, neutralises formulas and round-trips', () => {
    const text = toCsv([['Name', 'Note'], ['Ann "A"', '=HYPERLINK("x")'], ['Μαρία, Π.', '-5']]);
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain('"Ann ""A"""');
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(parseCsv(text)).toEqual([
      { name: 'Ann "A"', note: `'=HYPERLINK("x")` },
      { name: 'Μαρία, Π.', note: '-5' },
    ]);
  });
});
