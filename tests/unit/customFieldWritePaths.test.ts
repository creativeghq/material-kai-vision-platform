import { describe, expect, it } from 'vitest';
import { flowEngineSource } from '../helpers/flowEngineSource';
import { messagingApiSource } from '../helpers/messagingApiSource';
import { strippedSource } from '../helpers/sourceIndex';
import { CUSTOM_FIELD_HOST_TABLES, CUSTOM_FIELD_PUBLIC_SURFACES, CUSTOM_FIELD_SURFACES } from '../../src/config/customFieldVocabulary';

// #290: a write allowlist that omits `custom_fields` drops every value silently; a public projection
// that includes it publishes commissions and PII. Both are invisible to typecheck.
const ALLOWLISTS: Array<[file: string, list: string]> = [
  ['supabase/functions/crm-api/handlers/contacts-api-handler.ts', 'CONTACT_WRITABLE_COLUMNS'],
  ['supabase/functions/crm-api/handlers/companies-api-handler.ts', 'COMPANY_WRITABLE_COLUMNS'],
  ['supabase/functions/hr-api/index.ts', 'EMPLOYEE_WRITABLE'],
  ['supabase/functions/real-estate-api/rbac.ts', 'PROPERTY_WRITABLE'],
];

function listBody(src: string, name: string): string {
  const start = src.indexOf(`${name} = [`);
  expect(start, `${name} not found`).toBeGreaterThanOrEqual(0);
  return src.slice(start, src.indexOf(']', start));
}

describe('custom fields · write paths and public projections', () => {
  it.each(ALLOWLISTS)('%s allowlists custom_fields', (file, list) => {
    expect(listBody(strippedSource(file), list)).toContain("'custom_fields'");
  });

  it('the public listing projection never carries custom_fields', () => {
    const src = strippedSource('supabase/functions/_shared/real-estate.ts');
    const start = src.indexOf('export function toPublic(');
    const body = src.slice(start, src.indexOf('\n}\n', start));
    expect(body).not.toMatch(/custom_fields|\.\.\.p\b/);
  });

  it('record values are written by ONE service method', () => {
    const svc = strippedSource('src/services/customFieldsService.ts');
    expect(svc).toMatch(/async saveValues\(/);
    const panel = strippedSource('src/components/business/custom-fields/CustomFieldsPanel.tsx');
    expect(panel).not.toMatch(/\.from\(/);
    expect(panel).toMatch(/customFieldsService\.saveValues\(/);
  });

  it('every public surface belongs to some record', () => {
    const all = new Set(Object.values(CUSTOM_FIELD_SURFACES).flat());
    for (const s of CUSTOM_FIELD_PUBLIC_SURFACES) expect(all.has(s), s).toBe(true);
    expect(Object.keys(CUSTOM_FIELD_HOST_TABLES).sort()).toEqual(Object.keys(CUSTOM_FIELD_SURFACES).sort());
  });

  it('emailing a quote checks the before_send gate BEFORE the email is dispatched', () => {
    const src = strippedSource('supabase/functions/send-quote-email/index.ts');
    const gate = src.indexOf("rpc('custom_fields_gate_missing'");
    expect(gate, 'gate call').toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(src.indexOf("functions.invoke('email-api'"));
    expect(gate).toBeLessThan(src.indexOf('public_share_enabled: true'));
  });

  it('a customer answer on the public quote page writes only through set_customer_custom_fields', () => {
    const src = strippedSource('supabase/functions/quote-public-share/index.ts');
    expect(src).toContain("rpc('set_customer_custom_fields'");
    expect(src).not.toMatch(/\.update\(\{[^}]*custom_fields/);
    expect(src.indexOf("rpc('consume_user_rate_limit'")).toBeLessThan(src.indexOf("rpc('set_customer_custom_fields'"));
  });

  it('a WhatsApp form question can only save to an allowlisted lead target', () => {
    const src = messagingApiSource(strippedSource);
    expect(src).toMatch(/maps_to: mapsTo\(/);
    expect(src).toContain(".eq('customer_fillable', true)");
  });

  it('captured lead answers reach the lead through create_lead_from_inquiry, which filters them', () => {
    expect(flowEngineSource(strippedSource)).toContain('p_custom_fields:');
    expect(strippedSource('supabase/functions/_shared/crm/captureLead.ts')).toContain('lead_custom_fields:');
  });
});

