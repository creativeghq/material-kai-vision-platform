import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blankComments } from '../helpers/stripComments';
import { monthsFromYears, yearsFromMonths } from '../../src/modules/finance/warrantyCover';

const src = (p: string) => blankComments(readFileSync(p, 'utf8'));

describe('the logo on a CRM company', () => {
  const finder = src('supabase/functions/_shared/company-logo.ts');
  const actions = src('supabase/functions/_shared/company-logo-actions.ts');
  const enrich = src('supabase/functions/company-enrich/index.ts');

  it('reads every page and image through the SSRF guard, hop by hop', () => {
    const reader = finder.slice(finder.indexOf('async function readCapped'), finder.indexOf('const decode'));
    expect(reader.indexOf('assertSafeUrl(url')).toBeGreaterThan(0);
    expect(reader.indexOf('assertSafeUrl(url')).toBeLessThan(reader.indexOf('await fetch(safe'));
    expect(reader).toContain("redirect: 'manual'");
    expect(finder.match(/await fetch\(/g)).toHaveLength(2);
    expect(finder).toContain("const wasm = async (url: string)");
  });

  it('never lets the automatic search replace what a person chose or removed', () => {
    expect(actions).toContain("if (!asked && (company.logo_origin === 'uploaded' || company.logo_origin === 'removed'))");
    expect(actions).toMatch(/write\.is\('logo_origin', null\) : write\.eq\('logo_origin', company\.logo_origin\)/);
  });

  it('checks the company belongs to the caller before any action, and lets the trigger only search', () => {
    const handler = enrich.slice(enrich.indexOf('async function handleLogo('), enrich.indexOf("Deno.serve(withApiLogging('company-enrich'"));
    expect(handler.indexOf('userHasWorkspaceCapability')).toBeLessThan(handler.indexOf('findCompanyLogo('));
    expect(handler).toContain("throw new HttpError(404, 'not found')");
    expect(enrich).toContain("if (action === 'logo-find' && isCronAuthorized(req)) return await handleLogo(admin, action, body, null);");
  });

  it('is not writable through the company form, which only sets the years of cover', () => {
    const api = src('supabase/functions/crm-api/handlers/companies-api-handler.ts');
    const writable = api.slice(api.indexOf('const COMPANY_WRITABLE_COLUMNS'), api.indexOf('] as const;'));
    expect(writable).toContain("'warranty_months'");
    expect(writable).not.toContain('logo_');
  });

  it('prints the brand logo of the CRM record, and makes the document again when it changes', () => {
    const cert = src('supabase/functions/_shared/warranty-certificate.ts');
    expect(cert).toContain('logos: [(await brandLogo(svc, program))?.path ?? null, program.seller_logo_path]');
  });
});

describe('years of cover', () => {
  it('converts both ways and refuses what is not a number of years', () => {
    expect(yearsFromMonths(60)).toBe('5');
    expect(yearsFromMonths(null)).toBe('');
    expect(monthsFromYears('5')).toBe(60);
    expect(monthsFromYears('2,5')).toBe(30);
    expect(monthsFromYears('five')).toBeNull();
    expect(monthsFromYears('0')).toBeNull();
    expect(monthsFromYears('40')).toBeNull();
  });
});
