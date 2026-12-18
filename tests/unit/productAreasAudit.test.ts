import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripComments } from '../helpers/stripComments';

const root = resolve(__dirname, '../..');
const code = (p: string) => stripComments(readFileSync(resolve(root, p), 'utf8')).replace(/\r\n/g, '\n');
const EDGE = 'supabase/functions/';

describe('CRM lists and bookings', () => {
  it('scopes both CRM lists to the workspace on screen, in a stable order', () => {
    for (const f of ['contacts', 'companies']) {
      const src = code(`${EDGE}crm-api/handlers/${f}-api-handler.ts`);
      expect(src).toContain("narrowScope(scope, url.searchParams.get('workspace_id'))");
      expect(src).toContain(".order('id'");
    }
  });

  it('books through the slot RPCs, never a direct appointment insert', () => {
    expect(code('src/components/features/profile/BookingModal.tsx')).toContain("rpc('book_profile_appointment'");
    expect(code('src/components/features/profile/BookingModal.tsx')).not.toContain("from('appointments').insert");
    expect(code('src/components/features/profile/BookingWidget.tsx')).toContain("rpc('get_profile_booking_slots'");
  });

  it('cannot save availability over a failed read', () => {
    expect(code('src/components/core/Profile/AvailabilitySettings.tsx')).toContain('if (loadError)');
  });

  it('prints a meeting reminder in local time and names only a party of that workspace', () => {
    const src = code(`${EDGE}crm-meeting-reminders/index.ts`);
    expect(src.match(/timeZone: TIME_ZONE/g)).toHaveLength(2);
    expect(src).toContain(".eq('workspace_id', m.workspace_id)");
  });

  it('parses a lead value with the shared decimal reader', () => {
    expect(code('src/modules/crm/components/LeadFormFields.tsx')).toContain('parseDecimal(f.estimated_value)');
  });

  it('asks for a moodboard quote through the RPC that opens the lead', () => {
    expect(code('src/services/moodboardAPI.ts')).toContain("rpc('request_moodboard_quote'");
  });
});

describe('paid generation', () => {
  it('rejects a bad request before taking credits, and throws into the refund after', () => {
    const src = code(`${EDGE}generate-interior-gemini/index.ts`);
    const debit = src.indexOf('await deductCredits(');
    expect(debit).toBeGreaterThan(-1);
    const check = src.lastIndexOf('NEEDS_REFERENCE', debit);
    expect(check).toBeGreaterThan(src.indexOf('Deno.serve'));
    expect(src.slice(debit)).not.toMatch(/jsonResponse\([^;]*,\s*400\s*\)/);
  });

  it('gates every mode that redraws the supplied picture', () => {
    const modes = /EDIT_MODES[^=]*=\s*([^;]+);/.exec(code(`${EDGE}generate-interior-gemini/index.ts`))?.[1] ?? '';
    for (const m of ['product-lifestyle', 'material-texture', 'materials-selection-board']) expect(modes).toContain(m);
  });

  it('reads sheet images through the guarded fetch and lets the project team create a sheet', () => {
    const src = code(`${EDGE}generate-moodboard-sheet-pdf/create-sheet.ts`);
    expect(src).not.toMatch(/await fetch\((?!['"`]https:\/\/api\.anthropic)/);
    expect(src).toContain('userIsProjectTeam(supabase, userId, project_id!)');
  });

  it('gives a duplicated sheet its own images', () => {
    const src = code('src/services/moodboardSheetsService.ts');
    expect(src.slice(src.indexOf('async duplicate('))).toContain('snapshotAssets(copy.id)');
  });
});

describe('expense cards', () => {
  const src = code('src/modules/finance/services/tripExpenseService.ts');
  it('links a claim to a project through the RPC, which can refuse', () => {
    expect(src).toContain("rpc('assign_trip_expense_to_project'");
  });
  it('reuses only the caller own draft card', () => {
    expect(src).toContain(".eq('user_id', auth.user.id).eq('status', 'draft')");
  });
});

describe('knowledge base screens', () => {
  const dir = 'src/components/Admin/KnowledgeBase';
  it('work in the active workspace, never the first one the query returns', () => {
    for (const f of readdirSync(resolve(root, dir)).filter((n) => n.endsWith('.tsx'))) {
      expect(code(`${dir}/${f}`), f).not.toContain("from('workspaces')");
    }
  });
  it('skips individually locked documents in delete-all', () => {
    expect(code(`${dir}/DocumentList.tsx`)).toContain(".select('id, category_id, metadata, is_locked')");
  });
});
