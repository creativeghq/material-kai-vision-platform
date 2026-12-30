import { describe, expect, it } from 'vitest';

import { strippedSource } from '../helpers/sourceIndex';
import { ordersSource } from '../helpers/ordersSource';

const PANEL = 'src/components/business/custom-fields/CustomFieldsPanel.tsx';
const SERVICE = 'src/services/customFieldsService.ts';
const INPUT = 'src/components/business/custom-fields/CustomFieldInput.tsx';
const CRON = 'supabase/functions/asset-service-reminders-cron/index.ts';
const API = 'supabase/functions/customer-assets-api/index.ts';
const CLAIMS = 'src/modules/crm/services/warrantyClaimService.ts';
const CLAIMS_CARD = 'src/modules/crm/components/WarrantyClaimsCard.tsx';
const TAB = 'src/components/business/crm/WarrantiesTab.tsx';
const ASSETS = 'src/services/customerAssetsService.ts';

const section = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  expect(a, from).toBeGreaterThanOrEqual(0);
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};

describe('custom field values are not lost between two open screens', () => {
  it('a save sends only the changed key, through the merging RPC', () => {
    expect(section(strippedSource(SERVICE), 'async saveValues(', 'async loadValues(')).toMatch(/rpc\('set_custom_field_values'/);
    expect(strippedSource(PANEL)).toMatch(/saveValues\(recordType, recordId, \{ \[key\]: clean \}\)/);
  });

  it('the panel reads the stored values, and a failed read is never an editable empty form', () => {
    const src = strippedSource(PANEL);
    expect(src).not.toMatch(/record\??\.custom_fields/);
    expect(src).toContain('if (!loaded && !loadFailed) return null;');
    expect(src).toMatch(/if \(failed \|\| !loaded\) return;/);
    const load = section(strippedSource(SERVICE), 'async loadValues(', 'async loadPrivateValues(');
    expect(load).toMatch(/if \(!data\) throw/);
  });

  it('a date is not saved while its year is still being typed', () => {
    const date = section(strippedSource(INPUT), "case 'date':", "case 'checkbox':");
    expect(date).not.toMatch(/onChange=\{\(e\) => onChange\([^\n]*, true\)\}/);
    expect(date).toContain('onBlur');
  });

  it('an invoice that carries a MARK does not offer an edit the database refuses', () => {
    expect(strippedSource('src/pages/Admin/InvoiceDetailPage.tsx')).toMatch(/<CustomFieldsPanel[^>]*recordType="invoice"[\s\S]{0,260}canEdit=\{![^}]*fiscal_mark/);
  });

  it('reference labels are resolved for every id, not the first page', () => {
    expect(strippedSource('src/components/business/custom-fields/referenceLookup.ts')).not.toMatch(/ids\.slice\(0, \d+\)/);
  });
});

describe('a service reminder reaches the customer once', () => {
  it('only one of the per-colleague events may mail the customer', () => {
    const src = strippedSource(CRON);
    expect(section(src, 'const base = {', '};')).not.toContain('notify_customer');
    expect(src).toContain('notify_customer: row.notify_customer && sent === 0');
  });

  it('one failed recipient does not leave the row unstamped, which would re-send to all of them', () => {
    const src = strippedSource(CRON);
    expect(src).toContain('ok = sent > 0');
    expect(src).toContain('const ok = delivered > 0');
  });

  it('due rows are paged and swallowed errors are reported', () => {
    const src = strippedSource(CRON);
    expect(section(src, "from('customer_asset_service_due')", 'for (const row of dueRows)')).toContain('.range(');
    expect(src).not.toMatch(/\.limit\(BATCH\)/);
    expect(src.match(/captureException\(/g)?.length).toBe(2);
  });
});

describe('warranties and claims', () => {
  it('a unit whose covers could not be read is an error, not a unit with no cover', () => {
    const get = section(strippedSource(API), "case 'get'", "case '");
    expect(get).toMatch(/warranties\.error|\.error/);
  });

  it('a retry finds the unit already registered for the order line', () => {
    const body = section(strippedSource(ASSETS), 'async warrantOrderLine(', 'saveWarranty(');
    expect(body.indexOf('listByOrder(')).toBeGreaterThanOrEqual(0);
    expect(body.indexOf('listByOrder(')).toBeLessThan(body.indexOf('this.register('));
  });

  it('naming a fitter never reopens a scheduled or closed claim, and a status change keeps the resolution', () => {
    const src = strippedSource(CLAIMS);
    expect(section(src, 'async assign(', 'async certifications(')).toMatch(/from === 'reported' \? \{ status: 'assigned'/);
    expect(section(src, 'async setStatus(', '},\n};')).not.toContain('resolution');
  });

  it('what the claim position asks for can be entered on the card', () => {
    const card = strippedSource(CLAIMS_CARD);
    expect(card).toContain('setFigures(');
    expect(card).toContain('orderItemId:');
    expect(strippedSource(CLAIMS)).toContain('reported_on: todayLocalISO()');
  });

  it('a failed load is not shown as no units, and a visit is logged on the local day', () => {
    const src = strippedSource(TAB);
    const failed = src.indexOf(') : failed ? (');
    expect(failed).toBeGreaterThanOrEqual(0);
    expect(failed).toBeLessThan(src.indexOf('No units registered yet'));
    expect(src).toContain('completed_on: today()');
  });
});

describe('a product-failure claim can be completed on the card', () => {
  const card = strippedSource(CLAIMS_CARD);
  const evidence = strippedSource('src/modules/crm/components/ClaimEvidence.tsx');
  const api = strippedSource(API);

  it('the order line, the batch and both photo kinds have an input', () => {
    expect(card).toContain('<ClaimPhotos');
    expect(card).toContain('<ClaimBatch');
    expect(card).toContain('order_item_id: v');
    expect(evidence).toContain('batch_code: code');
    expect(evidence).toContain('stock_pool_id:');
    for (const kind of ['failure', 'receipt']) expect(evidence).toMatch(new RegExp(`${kind}: '`));
  });

  it('a batch that sold out can still be chosen', () => {
    const body = section(strippedSource('src/modules/stock/services/stockPoolService.ts'), 'async batchesForProduct(', '\n  },');
    expect(body).not.toContain('qty_on_hand');
  });

  it('a photo is stored only after the claim is proven to be the caller\'s, and only its own folder is signed or removed', () => {
    const upload = section(api, "case 'claim.upload_photo'", "case 'claim.delete_photo'");
    expect(upload.indexOf("from('warranty_claims')")).toBeLessThan(upload.indexOf('.upload('));
    expect(upload).toContain('CLAIM_PHOTO_MIME.includes(contentType)');
    expect(section(api, 'function claimPhotoPath(', '\n}')).toContain('startsWith(`warranties/${workspaceId}/claims/${row.claim_id}/`)');
    expect(section(api, "case 'claim.photos'", "case 'claim.upload_photo'")).toContain('claimPhotoPath(row, workspaceId)');
    expect(section(api, "case 'claim.delete_photo'", "case 'plan.save'")).toContain('claimPhotoPath(');
  });

  it('a contact can raise one too', () => {
    expect(strippedSource('src/modules/crm/pages/ContactDetailPage.tsx')).toMatch(/<WarrantyClaimsCard[^>]*contactId=/);
    expect(strippedSource(CLAIMS)).toContain("customer_contact_id: 'contactId' in input.customer");
  });
});

describe('a warranty start nobody typed follows the delivery', () => {
  it('the order dialog declares a provisional start instead of inventing an install date', () => {
    const panel = ordersSource(strippedSource);
    expect(panel).toMatch(/const provisional = undelivered && !datesTyped/);
    expect(panel.match(/setDatesTyped\(true\)/g)?.length).toBe(2);
    expect(strippedSource(ASSETS)).toContain('installed_on: input.provisional_months ? null : input.starts_on');
  });

  it('the reminder day is the operator\'s, not UTC', () => {
    const src = strippedSource(CRON);
    expect(src).toContain("const TIME_ZONE = 'Europe/Athens'");
    expect(src).not.toContain('new Date().toISOString().slice(0, 10)');
    expect(strippedSource(API)).not.toContain('new Date().toISOString().slice(0, 10)');
  });
});

describe('custom field editors and the agent tool', () => {
  const CONDITIONS = 'src/components/business/custom-fields/ConditionsEditor.tsx';
  const TOOL = strippedSource('supabase/functions/_shared/tools/custom-fields-tools.ts');

  it('a condition with no value cannot be saved from either editor', () => {
    for (const f of ['FieldEditorDialog', 'GroupEditorDialog']) {
      expect(strippedSource(`src/components/business/custom-fields/${f}.tsx`)).toContain('hasIncompleteCondition(form.conditions)');
    }
  });

  it('a condition value uses the control of its source, and a list keeps the text being typed', () => {
    const src = strippedSource(CONDITIONS);
    expect(src).toContain('<CustomFieldInput def={editor}');
    expect(section(src, 'const ListInput', 'interface Props')).toContain('value={text}');
    expect(src).toContain('conditionValues(');
  });

  it('a failed load is not an empty manager, and a move keeps archived fields in order', () => {
    const src = strippedSource('src/components/business/custom-fields/CustomFieldsManager.tsx');
    expect(src.indexOf('failed ? null')).toBeLessThan(src.indexOf('No custom fields yet'));
    expect(section(src, 'const drop =', 'const moveGroup =')).not.toContain('sections.find');
  });

  it('an update that touched no row is an error', () => {
    const src = strippedSource(SERVICE);
    for (const m of src.match(/\.update\([\s\S]*?\.eq\('id', id\)[^;]*;/g) ?? []) expect(m).toContain(".select('id').single()");
    expect(TOOL.match(/update\((patch|\{ is_active: false \})\)\.eq\('id', def\.id\)\.select\('id'\)/g)?.length).toBe(2);
  });

  it('the agent pages through every match and names what a reference points to', () => {
    expect(TOOL).toContain('p_limit: 5000');
    expect(TOOL).toContain('next_offset');
    expect(section(TOOL, "if (action === 'breakdown')", "if (!record_id)")).toContain('referenceNames(');
    expect(section(TOOL, "if (action === 'get_values'", "if (action === 'set_values')")).toContain('readable(');
  });

  it('the public answer limit fails closed', () => {
    const body = section(strippedSource('supabase/functions/quote-public-share/index.ts'), "if (event === 'custom_fields')", "rpc('set_customer_custom_fields'");
    expect(body).toContain('if (limitErr) return');
    expect(body).toContain('if (allowed !== true) return');
  });

  it('a product whose settings could not be read is not offered as unserviced', () => {
    const src = strippedSource('src/components/features/products/ProductServiceDefaultsPanel.tsx');
    expect(src.indexOf('if (failed)')).toBeLessThan(src.indexOf('No recurring service defined'));
    expect(src).toContain('if (!data) throw');
    expect(src).not.toContain('Number(draft.lead_days) || 14');
  });
});
