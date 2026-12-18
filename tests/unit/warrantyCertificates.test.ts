import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import { coverWords, fillTemplate, templateFields, WarrantyFieldsMissing } from '../../supabase/functions/_shared/warranty-template';

const TEXT = [
  '# ΕΓΓΥΗΣΗ {{cover.title}}',
  '{{#certificate}}Αγορά {{dates.purchase}}{{/certificate}}{{#terms}}Με την προσφορά{{/terms}}',
  '| Μοντέλο | {{product.model}} |',
  '| Σειριακός | {{product.serial?}} |',
  '| Πελάτης | {{customer.name}} |',
  '1. Πρώτο',
  '1. {{limit.water?}}',
  '| {{year.number}} | {{year.due}} |',
].join('\n');
const base = { coverMonths: 24, openValue: 'ορίζεται με την αγορά' };
const values = { 'cover.title': '2 ΕΤΩΝ', 'product.model': 'M1' };

describe('filling a warranty text', () => {
  it('a certificate prints the sale, and one row per year from the purchase month', () => {
    const out = fillTemplate(TEXT, { ...base, mode: 'certificate', startsOn: '2026-10-23', values: { ...values, 'dates.purchase': '23/10/2026', 'customer.name': 'Α Β' } });
    expect(out).toContain('Αγορά 23/10/2026');
    expect(out).not.toContain('Με την προσφορά');
    expect(out).toContain('| 1 | Οκτ. 2027 |\n| 2 | Οκτ. 2028 |');
    expect(out).not.toMatch(/Σειριακός|\{\{/);
  });

  it('a missing required detail is refused by name, never printed blank', () => {
    const run = () => fillTemplate(TEXT, { ...base, mode: 'certificate', startsOn: '2026-10-23', values });
    expect(run).toThrow(WarrantyFieldsMissing);
    try { run(); } catch (e) { expect((e as WarrantyFieldsMissing).fields.sort()).toEqual(['customer.name', 'dates.purchase']); }
  });

  it('the quote terms leave the sale open but still refuse a missing product detail', () => {
    const out = fillTemplate(TEXT, { ...base, mode: 'terms', startsOn: null, values });
    expect(out).toContain('| Πελάτης | ορίζεται με την αγορά |');
    expect(() => fillTemplate(TEXT, { ...base, mode: 'terms', startsOn: null, values: { 'cover.title': '2 ΕΤΩΝ' } })).toThrow(/product\.model/);
  });

  it('a value cannot break out of its table cell', () => {
    const out = fillTemplate('| {{product.model}} |', { ...base, mode: 'terms', startsOn: null, values: { 'product.model': 'M1 | x\n# y' } });
    expect(out.split('\n')).toHaveLength(1);
    expect(out.match(/\|/g)).toHaveLength(2);
  });

  it('a brand that states no limit prints the general wording, and one that does prints its own', () => {
    const line = 'Πίεση έως {{limit.water ?? όσα ορίζει ο κατασκευαστής}}.';
    const run = (v: Record<string, string>) => fillTemplate(line, { ...base, mode: 'certificate', startsOn: '2026-10-23', values: v });
    expect(run({})).toBe('Πίεση έως όσα ορίζει ο κατασκευαστής.');
    expect(run({ 'limit.water': '6 bar' })).toBe('Πίεση έως 6 bar.');
    expect(templateFields(line)).toEqual([{ key: 'limit.water', optional: true, fallback: 'όσα ορίζει ο κατασκευαστής' }]);
  });

  it('reads the fields and the Greek years', () => {
    expect(templateFields('{{a.b?}} {{a.b}} {{c?}}')).toEqual([{ key: 'a.b', optional: false, fallback: null }, { key: 'c', optional: true, fallback: null }]);
    expect(coverWords(120)).toEqual({ title: '10 ΕΤΩΝ', period: 'δέκα (10) έτη' });
    expect(coverWords(12).title).toBe('1 ΕΤΟΥΣ');
  });
});

describe('who may promise what', () => {
  const api = strippedSource('supabase/functions/customer-assets-api/index.ts');
  const action = (name: string) => {
    const start = api.indexOf(`case '${name}'`);
    expect(start, `${name} is gone`).toBeGreaterThan(-1);
    return api.slice(start, api.indexOf("\n    case '", start + 10));
  };

  it('only workspace.manage changes a program, and the gate runs before any action', () => {
    const gate = api.indexOf("'program.save', 'program.delete', 'program.logo'");
    expect(gate).toBeGreaterThan(-1);
    expect(api.slice(gate, gate + 250)).toContain("'workspace.manage'");
    expect(gate).toBeLessThan(api.indexOf("case 'program.save'"));
  });

  it('a program with a missing detail cannot be switched on', () => {
    const b = action('program.save');
    expect(b.indexOf('describeProgram(')).toBeGreaterThan(-1);
    expect(b.indexOf('describeProgram(')).toBeLessThan(b.indexOf(".update(patch)"));
    expect(b).not.toMatch(/\.\.\.body/);
  });

  it('a certificate reads the unit as the caller, and removes its file when the record fails', () => {
    const lib = strippedSource('supabase/functions/_shared/warranty-certificate.ts');
    const b = lib.slice(lib.indexOf('export async function issueCertificate'));
    expect(b).toContain('loadAsset(db,');
    expect(b.indexOf("rpc('record_warranty_certificate'")).toBeGreaterThan(b.indexOf('.upload(path'));
    expect(b).toMatch(/if \(error\) \{\s*await svc\.storage\.from\(WARRANTY_BUCKET\)\.remove\(\[path\]\)/);
  });

  it('the agent stages the certificate for approval', () => {
    const t = strippedSource('supabase/functions/_shared/tools/warranty-tools.ts');
    expect(t.indexOf('args.confirm !== true')).toBeGreaterThan(-1);
    expect(t.indexOf('args.confirm !== true')).toBeLessThan(t.indexOf("call('certificate.issue'"));
  });
});
