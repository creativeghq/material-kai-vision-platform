/** Warranty programs and certificates: what each brand promises, its terms, and the certificate of a sold unit. */

import { callerDbClient } from '../caller-client.ts';
import { moduleGate } from './module-gate.ts';
import { stageApproval } from './approval-gate.ts';

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

const refuse = (error: string) => JSON.stringify({ success: false, error });

export const createManageWarrantiesTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void, jwt?: string) =>
  tool(async (args: {
    action: 'list_programs' | 'terms' | 'find_units' | 'issue_certificate';
    program_id?: string; search?: string; asset_id?: string; purchased_on?: string; issued_on?: string;
    serial_number?: string; customer_address?: string; confirm?: boolean;
  }) => {
    try {
      const denied = await moduleGate(workspaceId, 'crm');
      if (denied) return denied;
      if (!jwt) return refuse('Warranties are read and issued as you, and this session carries no sign-in.');
      const call = async (action: string, body: Record<string, unknown> = {}) => {
        const resp = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/customer-assets-api`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, workspace_id: workspaceId, ...body }),
        });
        const data = await resp.json().catch(() => ({})) as Record<string, any>;
        if (!resp.ok) throw new Error(typeof data.error === 'string' ? data.error : `The warranty request failed (${resp.status}).`);
        return data;
      };

      if (args.action === 'list_programs') {
        const { programs } = await call('program.list');
        const rows = (programs as any[]).map((p) => ({
          program_id: p.id, name: p.name, brand: p.brand, models: p.model_terms.join(', ') || 'Every model', cover_months: p.cover_months,
          active: p.is_active, on_quotes: p.attach_to_quotes, problem: p.problem,
        }));
        onChunk?.({ type: 'warranty_programs_list', data: { count: rows.length, programs: rows } });
        return JSON.stringify({ success: true, programs: rows });
      }

      if (args.action === 'terms') {
        if (!args.program_id) return refuse('Which program? Use action "list_programs" first and pass its program_id.');
        const { url, file_name } = await call('program.terms_url', { program_id: args.program_id });
        onChunk?.({ type: 'warranty_terms_ready', data: { file_name, url } });
        return JSON.stringify({ success: true, url, file_name, note: 'The link opens for five minutes.' });
      }

      if (args.action === 'find_units') {
        let q = callerDbClient(jwt, userId, workspaceId).from('customer_assets')
          .select('id, name, brand, model, serial_number, purchased_on, company:crm_companies!customer_assets_customer_company_id_fkey(name), contact:crm_contacts!customer_assets_customer_contact_id_fkey(name), warranties:customer_asset_warranties(kind, starts_on, ends_on, certificate_issued_on)')
          .eq('workspace_id', workspaceId).eq('status', 'active').order('created_at', { ascending: false }).limit(50);
        const term = args.search?.trim().replace(/[%_\\,()]/g, ' ').trim();
        if (term) q = q.or(`name.ilike.%${term}%,brand.ilike.%${term}%,serial_number.ilike.%${term}%`);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        const units = (data ?? []).map((u: any) => {
          const cover = (u.warranties ?? []).find((w: any) => w.kind === 'manufacturer');
          return {
            asset_id: u.id, unit: u.name, serial_number: u.serial_number, customer: u.company?.name ?? u.contact?.name ?? null,
            purchased_on: u.purchased_on, covered_until: cover?.ends_on ?? null, certificate_issued_on: cover?.certificate_issued_on ?? null,
          };
        });
        onChunk?.({ type: 'warranty_units_list', data: { count: units.length, units } });
        return JSON.stringify({ success: true, units });
      }

      if (!args.asset_id) return refuse('Which unit? Use action "find_units" first and pass its asset_id. A unit that is not registered yet is added from the customer record or the order line.');
      const { draft } = await call('certificate.prepare', { asset_id: args.asset_id });
      const programId = args.program_id ?? draft.program_id;
      if (!programId) return refuse(`No warranty program matches "${draft.unit}". Pass a program_id from "list_programs", or set the program up in Finance → Settings → Catalogue → Warranties.`);
      const purchasedOn = args.purchased_on ?? draft.purchased_on;
      if (!purchasedOn) return refuse('When was it bought? The cover starts on the purchase date, so ask for it.');
      const issuedOn = args.issued_on ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date());
      const { program } = await call('program.get', { program_id: programId });
      const input = {
        asset_id: args.asset_id, program_id: programId, purchased_on: purchasedOn, issued_on: issuedOn,
        serial_number: args.serial_number ?? draft.serial_number ?? undefined, customer_address: args.customer_address ?? undefined,
      };
      if (args.confirm !== true) {
        return stageApproval(onChunk, {
          tool: 'manage_warranties', toolkit_id: 'crm', danger: false, input: { action: 'issue_certificate', ...input },
          title: `Issue the warranty certificate for ${draft.customer_name ?? 'this customer'}?`,
          summary: `${program.name} · ${draft.unit} · bought ${purchasedOn} · ${program.cover_months} months · serial ${input.serial_number ?? 'not given'}. Nothing is sent to the customer by email.`,
        });
      }
      const issued = await call('certificate.issue', input);
      onChunk?.({ type: 'warranty_certificate_issued', data: { unit: draft.unit, customer: draft.customer_name, starts_on: issued.starts_on, ends_on: issued.ends_on, url: issued.url } });
      return JSON.stringify({ success: true, ...issued, message: 'Certificate issued. It is on the unit, and the customer sees it in their account. It was not emailed.' });
    } catch (e: any) {
      return refuse(e?.message || 'The warranty action failed');
    }
  }, {
    name: 'manage_warranties',
    description: 'Product warranties we give with a brand (for example boilers and heat pumps). Actions: "list_programs" shows each brand\'s promise: years, models, whether it is active and travels with quotes, and what still blocks it; "terms" returns the PDF of a program\'s terms; "find_units" finds units customers own, with serial, cover and whether a certificate exists; "issue_certificate" makes the PDF certificate, ready to sign, for one unit and records its cover. Never invent a purchase date, a serial number or years of cover. An active program is added to a matching quote by itself.',
    schema: z.object({
      action: z.enum(['list_programs', 'terms', 'find_units', 'issue_certificate']).describe('What to do'),
      program_id: z.string().uuid().optional().describe('terms: the program. issue_certificate: only to override the matched one'),
      search: z.string().optional().describe('find_units: part of the unit name, brand or serial number'),
      asset_id: z.string().uuid().optional().describe('issue_certificate: the unit, from find_units'),
      purchased_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('issue_certificate: purchase date, YYYY-MM-DD'),
      issued_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('issue_certificate: issue date, today if omitted'),
      serial_number: z.string().max(120).optional().describe('issue_certificate: serial number on the plate'),
      customer_address: z.string().max(300).optional().describe('issue_certificate: where it is installed, if not the customer address'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  });
