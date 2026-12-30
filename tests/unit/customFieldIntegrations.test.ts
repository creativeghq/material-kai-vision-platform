import { describe, expect, it } from 'vitest';

import { strippedSource } from '../helpers/sourceIndex';
import { customValues } from '../../src/services/templates/coerce';
import { TEMPLATE_SCHEMAS } from '../../src/services/templates/schema';

// #290 phase 11: custom values travel with templates, appear on related records, and leave
// through service-role APIs only via the per-user projection.
describe('custom fields · templates', () => {
  it.each(['invoice', 'quote', 'project', 'order', 'property_listing'] as const)('%s captures custom_fields', (t) => {
    expect(TEMPLATE_SCHEMAS[t].captureFields).toContain('custom_fields');
  });

  it('applies them through the key-checked coercer, never as a raw spread', () => {
    const src = strippedSource('src/services/templates/adapters.ts');
    expect(src.match(/customValues\(payload\.custom_fields\)/g)?.length).toBe(5);
    expect(src).not.toMatch(/\.\.\.payload\.custom_fields/);
  });

  it('drops anything that is not a field key', () => {
    expect(customValues({ tier: 'gold', 'Bad Key': 1, __proto__x: 2, 'a.b': 3, ok_2: [1] })).toEqual({ tier: 'gold', ok_2: [1] });
    expect(customValues(['x'])).toEqual({});
    expect(customValues(null)).toEqual({});
  });
});

describe('custom fields · related records and integrations', () => {
  it.each([
    'src/modules/crm/pages/DealDetailPage.tsx',
    'src/modules/quotes/pages/QuoteDetailAdminPage.tsx',
    'src/pages/Admin/InvoiceDetailPage.tsx',
    'src/modules/finance/components/orders/OrderDetailDialog.tsx',
  ])('%s shows the related party\'s fields', (file) => {
    expect(strippedSource(file)).toContain('<RelatedPartyFields');
  });

  it.each([
    ['supabase/functions/crm-api/handlers/contacts-api-handler.ts', 'contact'],
    ['supabase/functions/crm-api/handlers/companies-api-handler.ts', 'company'],
  ])('%s answers a single record through the per-user projection', (file, rt) => {
    expect(strippedSource(file)).toContain(`customFieldsForUser(\n        supabase, userId, '${rt}'`);
  });

  it('the record panel never writes a restricted value handed to it back into the row', () => {
    const src = strippedSource('src/components/business/custom-fields/CustomFieldsPanel.tsx');
    expect(src).not.toMatch(/record\??\.custom_fields/);
    expect(src).toContain('customFieldsService.loadValues(recordType, recordId)');
  });

  it('the agent tool runs as the caller and behind the add-on gate', () => {
    const src = strippedSource('supabase/functions/_shared/tools/custom-fields-tools.ts');
    expect(src).toContain("moduleGate(workspaceId, MODULE_SLUG)");
    expect(src).toContain('callerDbClient(jwt, userId, ws)');
    expect(src).not.toMatch(/serviceClient|svcClient/);
  });
});
