/** Custom fields (#290): read, set, find and define a workspace's own fields. Runs as the caller. */

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { callerDbClient } from '../caller-client.ts';
import { moduleGate } from './module-gate.ts';
import {
  CUSTOM_FIELD_CONTROLS, CUSTOM_FIELD_MODULE_RECORDS, CUSTOM_FIELD_RECORD_TYPES,
  type CustomFieldControl, type CustomFieldModule, type CustomFieldRecordType,
} from '../customFieldVocabulary.generated.ts';

type Chunk = (chunk: Record<string, unknown>) => void;
type Db = ReturnType<typeof callerDbClient>;
interface Def {
  id: string; field_key: string; label: string; description: string | null; control: string; storage_kind: string;
  options: Array<{ value: string; label: string; archived?: boolean }>; applies_to: string[]; access: string;
  required_at: string[]; is_active: boolean; module: string; config: Record<string, unknown>;
}

const MODULE_SLUG = 'custom-fields';
const NAME_COLUMN: Record<CustomFieldRecordType, string | null> = {
  lead: 'name', contact: 'name', company: 'name', deal: 'title', quote: 'name', invoice: 'internal_number',
  order: 'order_number', project: 'name', employee: null, property: 'title',
};

const fail = (error: string, extra: Record<string, unknown> = {}) => JSON.stringify({ success: false, error, ...extra });

const moduleOf = (rt: CustomFieldRecordType): CustomFieldModule =>
  (Object.entries(CUSTOM_FIELD_MODULE_RECORDS).find(([, rts]) => rts.includes(rt))?.[0] ?? 'crm') as CustomFieldModule;

const slug = (label: string, max: number) => {
  const s = label.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (/^[a-z]/.test(s) ? s : `f_${s}`).slice(0, max) || 'field';
};

async function definitions(db: Db, workspaceId: string, rt?: CustomFieldRecordType): Promise<Def[]> {
  let q = db.from('custom_field_definitions')
    .select('id, field_key, label, description, control, storage_kind, options, applies_to, access, required_at, is_active, module, config')
    .eq('workspace_id', workspaceId).order('sort_order');
  if (rt) q = q.contains('applies_to', [rt]);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as Def[];
}

/** A select / multiselect answer may come as the option's label; store its value. */
function toStored(def: Def, v: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) return { ok: true, value: null };
  if (def.storage_kind !== 'select' && def.storage_kind !== 'multiselect') return { ok: true, value: v };
  const match = (x: unknown) => {
    const s = String(x).trim().toLowerCase();
    return def.options.find((o) => o.value.toLowerCase() === s || o.label.toLowerCase() === s)?.value;
  };
  const items = def.storage_kind === 'multiselect' ? (Array.isArray(v) ? v : String(v).split(',')) : [v];
  const out = items.map(match);
  if (out.some((x) => !x)) {
    return { ok: false, error: `"${def.label}" accepts: ${def.options.filter((o) => !o.archived).map((o) => o.label).join(', ')}` };
  }
  return { ok: true, value: def.storage_kind === 'multiselect' ? out : out[0] };
}

const shape = (d: Def) => ({
  key: d.field_key, label: d.label, type: CUSTOM_FIELD_CONTROLS[d.control as CustomFieldControl]?.label ?? d.control,
  records: d.applies_to.join(', '), restricted: d.access === 'restricted' ? 'Yes' : 'No',
  options: d.options.filter((o) => !o.archived).map((o) => o.label).join(', ') || undefined,
  archived: d.is_active ? undefined : 'Yes',
});

async function recordLabels(db: Db, rt: CustomFieldRecordType, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const col = NAME_COLUMN[rt];
  const table = { lead: 'crm_leads', contact: 'crm_contacts', company: 'crm_companies', deal: 'crm_deals', quote: 'quotes',
    invoice: 'invoices', order: 'orders', project: 'projects', employee: 'hr_employees', property: 'properties' }[rt];
  if (!col) {
    const { data } = await db.from(table).select('id, crm_contact_id').in('id', ids);
    const cids = (data ?? []).map((r: any) => r.crm_contact_id).filter(Boolean);
    const { data: people } = cids.length ? await db.from('crm_contacts').select('id, name').in('id', cids) : { data: [] };
    const byContact = new Map((people ?? []).map((p: any) => [p.id, p.name]));
    return Object.fromEntries((data ?? []).map((r: any) => [r.id, byContact.get(r.crm_contact_id) ?? 'Employee']));
  }
  const { data } = await db.from(table).select(`id, ${col}`).in('id', ids);
  return Object.fromEntries((data ?? []).map((r: any) => [r.id, r[col] ?? r.id]));
}

export const createManageCustomFieldsTool = (
  userId: string, workspaceId: string | null, jwt: string | undefined, onChunk?: Chunk,
) => {
  return tool(
    async ({ action, record_type, record_id, values, filters, field_key, label, control, options, description, confirm }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      const ws = workspaceId as string;
      const db = callerDbClient(jwt, userId, ws);
      const rt = record_type as CustomFieldRecordType | undefined;
      try {
        if (action === 'list_fields') {
          const defs = await definitions(db, ws, rt);
          const fields = defs.map(shape);
          onChunk?.({ type: 'custom_fields_listed', fields, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: fields.length, fields });
        }

        if (action === 'create_field') {
          if (!rt || !label || !control) return fail('create_field needs record_type, label and control.');
          if (!(control in CUSTOM_FIELD_CONTROLS)) return fail(`control must be one of: ${Object.keys(CUSTOM_FIELD_CONTROLS).join(', ')}`);
          const kind = CUSTOM_FIELD_CONTROLS[control as CustomFieldControl].kind;
          const opts = (options ?? '').split(',').map((s) => s.trim()).filter(Boolean);
          if ((kind === 'select' || kind === 'multiselect') && opts.length === 0) return fail('A choice field needs options (comma-separated).');
          if (kind === 'reference') return fail('Record-search fields are created in the field manager, where the target is chosen.');
          const used = new Set<string>();
          const { data, error } = await db.from('custom_field_definitions').insert({
            workspace_id: ws, module: moduleOf(rt), applies_to: [rt], field_key: field_key || slug(label, 49),
            label, description: description ?? null, control,
            options: opts.map((o, i) => {
              let v = slug(o, 60).replace(/^f_/, ''); while (used.has(v)) v = `${v}_${i}`; used.add(v);
              return { value: v, label: o, sort: i };
            }),
            surfaces: [], access: 'everyone',
          }).select('id, field_key, label, description, control, storage_kind, options, applies_to, access, required_at, is_active, module, config').single();
          if (error) return fail(error.code === '23505' ? `The key "${field_key || slug(label, 49)}" is already used in this workspace.` : error.message);
          onChunk?.({ type: 'custom_field_saved', field: shape(data as Def), timestamp: Date.now() });
          return JSON.stringify({ success: true, field: shape(data as Def), note: 'It appears in the record\'s Custom fields area; list columns and filters are switched on in the field manager.' });
        }

        if (action === 'update_field' || action === 'archive_field') {
          if (!field_key) return fail(`${action} needs field_key.`);
          const def = (await definitions(db, ws)).find((d) => d.field_key === field_key);
          if (!def) return fail(`No field "${field_key}". Call list_fields for the keys.`);
          if (action === 'archive_field') {
            if (confirm !== true) {
              onChunk?.({
                type: 'action_confirmation',
                tool: 'manage_custom_fields',
                input: { action, field_key },
                title: `Archive the field "${def.label}"?`,
                summary: `"${def.label}" stops showing on every record, list and form. Its stored values are kept.`,
                danger: false,
                toolkit_id: 'custom-fields',
                timestamp: Date.now(),
              });
              return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
            }
            const { error } = await db.from('custom_field_definitions').update({ is_active: false }).eq('id', def.id);
            if (error) return fail(error.message);
            return JSON.stringify({ success: true, archived: def.label });
          }
          const patch: Record<string, unknown> = {};
          if (label) patch.label = label;
          if (description !== undefined) patch.description = description;
          if (options) {
            const add = options.split(',').map((s) => s.trim()).filter((o) => o && !def.options.some((x) => x.label.toLowerCase() === o.toLowerCase()));
            const used = new Set(def.options.map((o) => o.value));
            patch.options = [...def.options, ...add.map((o, i) => {
              let v = slug(o, 60).replace(/^f_/, ''); while (used.has(v)) v = `${v}_${i}`; used.add(v);
              return { value: v, label: o, sort: def.options.length + i };
            })];
          }
          if (!Object.keys(patch).length) return fail('Nothing to change: pass label, description or options to add.');
          const { error } = await db.from('custom_field_definitions').update(patch).eq('id', def.id);
          if (error) return fail(error.message);
          return JSON.stringify({ success: true, updated: def.field_key, changed: Object.keys(patch) });
        }

        if (!rt) return fail('record_type is required.');

        if (action === 'find_records') {
          const defs = await definitions(db, ws, rt);
          const list = (Array.isArray(filters) ? filters : []).map((f) => {
            const def = defs.find((d) => d.field_key === f.key);
            if (f.op !== 'any' || !def || !Array.isArray(f.value)) return f;
            const value = f.value.map((x: unknown) => {
              const s = String(x).toLowerCase();
              return def.options.find((o) => o.value.toLowerCase() === s || o.label.toLowerCase() === s)?.value ?? String(x);
            });
            return { ...f, value };
          });
          if (!list.length) return fail('find_records needs filters: [{key, op, value}] with op contains | any | range | date | bool.');
          const { data, error } = await db.rpc('custom_field_match_ids', { p_workspace_id: ws, p_record_type: rt, p_filters: list, p_limit: 200 });
          if (error) return fail(error.message);
          const ids: string[] = (data as any)?.ids ?? [];
          const names = await recordLabels(db, rt, ids.slice(0, 50));
          const records = ids.slice(0, 50).map((id) => ({ name: names[id] ?? id, id }));
          onChunk?.({ type: 'custom_field_matches', record_type: rt, records, total: ids.length, timestamp: Date.now() });
          return JSON.stringify({ success: true, total: ids.length, truncated: (data as any)?.truncated ?? false, records });
        }

        if (action === 'breakdown') {
          if (!field_key) return fail('breakdown needs field_key: the choice, yes/no, text or record field to group by.');
          const defs = await definitions(db, ws, rt);
          const def = defs.find((d) => d.field_key === field_key);
          const { data, error } = await db.rpc('custom_field_breakdown', {
            p_workspace_id: ws, p_record_type: rt, p_field_key: field_key, p_filters: Array.isArray(filters) ? filters : [],
          });
          if (error) return fail(error.message);
          const groupLabel = (v: string) => v === '__none' ? `No ${def?.label ?? field_key}`
            : def?.options.find((o) => o.value === v)?.label ?? (v === 'true' ? 'Yes' : v === 'false' ? 'No' : v);
          const groups = ((data as any)?.groups ?? []).map((g: any) => ({
            value: groupLabel(String(g.value)), records: g.records,
            total: Object.entries(g.totals ?? {}).map(([c, n]) => `${Number(n).toFixed(2)} ${c}`).join(' · ') || undefined,
          }));
          onChunk?.({ type: 'custom_field_breakdown', field: (data as any)?.field, record_type: rt, groups, timestamp: Date.now() });
          return JSON.stringify({ success: true, field: (data as any)?.field, groups });
        }

        if (!record_id) return fail('record_id is required.');

        if (action === 'get_values' || action === 'history') {
          const defs = await definitions(db, ws, rt);
          if (action === 'history') {
            const { data, error } = await db.from('custom_field_changes')
              .select('field_key, old_value, new_value, source, changed_at').eq('record_type', rt).eq('record_id', record_id)
              .order('changed_at', { ascending: false }).limit(50);
            if (error) return fail(error.message);
            const label = (k: string) => defs.find((d) => d.field_key === k)?.label ?? k;
            const changes = (data ?? []).map((c: any) => ({ field: label(c.field_key), from: c.old_value ?? '—', to: c.new_value ?? '—', by: c.source, when: String(c.changed_at).slice(0, 16).replace('T', ' ') }));
            onChunk?.({ type: 'custom_field_history', changes, timestamp: Date.now() });
            return JSON.stringify({ success: true, changes });
          }
          const { data, error } = await db.rpc('custom_fields_for_records', { p_record_type: rt, p_record_ids: [record_id] });
          if (error) return fail(error.message);
          const row = (data as Record<string, Record<string, unknown>> | null)?.[record_id];
          if (!row) return fail('Record not found.');
          const fields = defs.filter((d) => d.is_active).map((d) => ({ field: d.label, key: d.field_key, value: row[d.field_key] ?? null }));
          onChunk?.({ type: 'custom_field_values', record_type: rt, record_id, fields, timestamp: Date.now() });
          return JSON.stringify({ success: true, fields });
        }

        if (action === 'set_values') {
          if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) return fail('set_values needs values: {field_key: value}.');
          const defs = (await definitions(db, ws, rt)).filter((d) => d.is_active);
          const unknown = Object.keys(values).filter((k) => !defs.some((d) => d.field_key === k));
          if (unknown.length) return fail(`Unknown field key(s): ${unknown.join(', ')}.`, { valid_keys: defs.map((d) => d.field_key) });
          const saved: string[] = []; const refused: Array<{ field: string; message: string }> = [];
          for (const [k, v] of Object.entries(values)) {
            const def = defs.find((d) => d.field_key === k)!;
            const stored = toStored(def, v);
            if (!stored.ok) { refused.push({ field: def.label, message: stored.error }); continue; }
            const { data, error } = await db.rpc('set_custom_field_bulk', { p_record_type: rt, p_record_ids: [record_id], p_field_key: k, p_value: stored.value });
            if (error) { refused.push({ field: def.label, message: error.message }); continue; }
            const r = (data as any)?.refused?.[0];
            if (r) refused.push({ field: def.label, message: r.message }); else saved.push(def.label);
          }
          onChunk?.({ type: 'custom_field_values_saved', record_type: rt, record_id, saved, refused, timestamp: Date.now() });
          return JSON.stringify({ success: refused.length === 0, saved, refused });
        }

        return fail(`Unknown action ${action}.`);
      } catch (e) {
        return fail((e as Error).message);
      }
    },
    {
      name: 'manage_custom_fields',
      description: 'The workspace\'s own custom fields on leads, contacts, companies, deals, quotes, invoices, orders, projects, employees and properties. '
        + 'list_fields shows keys, types and options; get_values / set_values read or write one record (values keyed by field key; a choice may be given by its label); '
        + 'find_records filters a record type by custom values; breakdown groups a record type by one field (field_key) with counts and money per currency, optionally filtered; history shows who changed what. create_field / update_field / archive_field change definitions (owner or admin; archive always asks the user to Approve/Decline first — never set confirm yourself). '
        + 'Restricted fields follow the caller\'s capability. 0 credits.',
      schema: z.object({
        action: z.enum(['list_fields', 'get_values', 'set_values', 'find_records', 'breakdown', 'history', 'create_field', 'update_field', 'archive_field']),
        record_type: z.enum(CUSTOM_FIELD_RECORD_TYPES).optional().describe('Which kind of record. Required except for list_fields (optional filter) and update/archive_field'),
        record_id: z.string().optional().describe('The record, for get_values / set_values / history'),
        values: z.record(z.any()).optional().describe('set_values: {field_key: value}; null or "" clears a field'),
        filters: z.array(z.object({
          key: z.string(), op: z.enum(['contains', 'any', 'range', 'date', 'bool']), value: z.any(),
        })).optional().describe('find_records: contains "text" · any ["option_value"] · range {min,max} · date {from,to} YYYY-MM-DD · bool true/false'),
        field_key: z.string().optional().describe('update_field / archive_field / breakdown (the field to group by); optional key for create_field'),
        label: z.string().optional(),
        control: z.enum(Object.keys(CUSTOM_FIELD_CONTROLS) as [CustomFieldControl, ...CustomFieldControl[]]).optional().describe('create_field: the field type'),
        options: z.string().optional().describe('Comma-separated option labels: for a new choice field, or to add to an existing one'),
        description: z.string().optional(),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
