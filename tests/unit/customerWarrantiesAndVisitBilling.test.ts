import { describe, expect, it } from 'vitest';
import { readSource, strippedSource } from '../helpers/sourceIndex';

const portal = strippedSource('supabase/functions/finance-customer-documents/index.ts');
const section = strippedSource('src/components/core/Profile/CustomerWarrantiesSection.tsx');
const billing = strippedSource('src/services/serviceVisitBillingService.ts');
const agentTool = strippedSource('supabase/functions/_shared/tools/service-visit-tools.ts');
const branch = (name: string) => {
  const start = portal.indexOf(`if (action === '${name}')`);
  expect(start, `${name} is gone`).toBeGreaterThan(-1);
  return portal.slice(start, portal.indexOf('\n  }\n', start));
};

describe('a customer sees only their own units', () => {
  it('the lists run as the customer, through the scope RPCs', () => {
    const b = branch('warranties');
    expect(b).toContain("asUser.rpc('my_customer_warranties'");
    expect(b).toContain("asUser.rpc('my_customer_problem_reports'");
    expect(b).not.toContain('supabase.from(');
  });

  it('a certificate is signed only after the unit is in scope and the path is ours', () => {
    const b = branch('warranty_document');
    expect(b.indexOf('inScope(asset)')).toBeGreaterThan(-1);
    expect(b.indexOf('inScope(asset)')).toBeLessThan(b.indexOf('createSignedUrl('));
    expect(b).toContain('warrantyObjectRef(');
    expect(b).toContain("status === 'active'");
    expect(b).not.toContain('403');
  });
});

describe('reporting a problem', () => {
  it('opens the claim as the customer and announces it once', () => {
    const b = branch('report_problem');
    expect(b).toContain("asUser.rpc('my_customer_report_problem'");
    expect(b).not.toMatch(/from\('warranty_claims'\)\s*\.insert/);
    expect(b).toMatch(/!c\.team_notified_at/);
    expect(b.indexOf('if (sent.ok)')).toBeGreaterThan(b.indexOf("'asset.problem_reported'"));
    expect(b.indexOf('team_notified_at: new Date')).toBeGreaterThan(b.indexOf('if (sent.ok)'));
    expect(b).toContain('429');
  });

  it('a photo needs the caller’s own open report, and its type is read from the bytes', () => {
    const b = branch('report_photo');
    for (const gate of [".eq('created_by', auth.userId)", ".eq('source', 'customer')", 'inScope(', "claim.status !== 'reported'", 'REPORT_PHOTO_LIMIT', 'imageTypeOf(bytes)']) {
      expect(b.indexOf(gate), gate).toBeGreaterThan(-1);
      expect(b.indexOf(gate), gate).toBeLessThan(b.indexOf('.upload('));
    }
    expect(b).not.toContain('body?.content_type');
    expect(b).toContain('id: photoToken');
  });

  it('the dialog mints one token per report and keeps the report when a photo fails', () => {
    expect(section).toMatch(/const \[token\] = useState\(\(\) => crypto\.randomUUID\(\)\)/);
    expect(section).toMatch(/if \(sending\.current\) return;/);
    expect(section).toMatch(/if \(!id\) \{/);
  });

  it('a failed read never reads as "you have none"', () => {
    expect(section.indexOf(') : error ? (')).toBeLessThan(section.indexOf('totals.units === 0 ?'));
    expect(section).toContain('Retry');
  });
});

describe('invoicing service visits', () => {
  it('is one RPC, and the client never writes an invoice or a billed stamp', () => {
    expect(billing).toContain("supabase.rpc('bill_service_visits_to_invoice'");
    for (const file of [billing, agentTool, strippedSource('src/components/business/crm/WarrantiesTab.tsx')]) {
      expect(file).not.toMatch(/from\('invoices'\)/);
      expect(file).not.toMatch(/\.update\(\{ billed_invoice_id/);
    }
  });

  it('logging a visit does not invoice it', () => {
    const api = strippedSource('supabase/functions/customer-assets-api/index.ts');
    expect(api).not.toContain('bill_service_visits_to_invoice');
    expect(strippedSource('src/services/customerAssetsService.ts')).not.toContain('bill_service_visits_to_invoice');
  });

  it('only finance operators are offered the button', () => {
    const card = strippedSource('src/modules/finance/components/UnbilledVisitsCard.tsx');
    expect(card).toMatch(/billing_status === 'unbilled' && canOperateFinance/);
    expect(strippedSource('src/components/business/crm/WarrantiesTab.tsx')).toMatch(/canOperateFinance && \(/);
  });

  it('the agent stages an approval before each write', () => {
    for (const rpc of ["db.rpc('bill_service_visits_to_invoice'", "db.rpc('set_service_visit_charge'"]) {
      const at = agentTool.indexOf(rpc);
      expect(at).toBeGreaterThan(-1);
      expect(agentTool.lastIndexOf('args.confirm !== true', at)).toBeGreaterThan(-1);
    }
    expect((agentTool.match(/stageApproval\(onChunk/g) ?? []).length).toBe(2);
  });

  it('insurance is a hint and never the reason a visit is free', () => {
    const dialog = strippedSource('src/components/business/crm/ServiceVisitCharge.tsx');
    expect(dialog).toMatch(/visit\.insured_until && <p/);
    const ready = dialog.slice(dialog.indexOf('const coveredReason'), dialog.indexOf('const edit ='));
    expect(ready).toContain('covered_by');
    expect(ready).not.toContain('insured');
    expect(agentTool).toContain('insured_until, insured_by');
  });

  it('a refused VAT rate reaches the operator as a sentence', () => {
    const time = strippedSource('src/modules/finance/services/timeTrackingService.ts');
    const fn = time.slice(time.indexOf('function billingErrorMessage'), time.indexOf('export const timeTrackingService'));
    expect(fn).toContain("'vat_exemption_required'");
    expect(fn).toContain("'vat_rate_required'");
  });

  it('the schedule price is writable and typed', () => {
    const api = readSource('supabase/functions/customer-assets-api/index.ts');
    expect((api.match(/'price_net'/g) ?? []).length).toBe(2);
  });
});
