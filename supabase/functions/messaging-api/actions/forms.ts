// deno-lint-ignore-file no-explicit-any
/** WhatsApp forms (Meta Flows): save, publish, retire, preview. */
import { jsonResponse } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import {
  WHATSAPP_FORM_FIELD_KINDS,
  WHATSAPP_FORM_LEAD_TARGETS,
  WHATSAPP_FORM_LIMITS,
  WHATSAPP_FORM_PURPOSES,
  buildWhatsAppFlowJson,
  fieldKeyFrom,
  metaFlowCategory,
  validateWhatsAppForm,
  type WhatsAppFormField,
  type WhatsAppFormFieldKind,
  type WhatsAppFormPurpose,
} from '../../_shared/whatsappForms.generated.ts';
import { zernioApi } from '../../_shared/zernio.ts';
import type { Action } from '../lib/context.ts';

export const whatsappFormSave: Action = async ({ supabaseClient, auth, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager, loadForm }) => {
  const wsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(wsId);
  await requireWorkspaceManager(wsId, 'build a WhatsApp form');

  const name = String(requestBody.name ?? '').trim();
  const purpose = (WHATSAPP_FORM_PURPOSES as readonly string[]).includes(requestBody.purpose)
    ? requestBody.purpose as WhatsAppFormPurpose : 'other';
  const cta = String(requestBody.cta ?? '').trim() || 'Open form';
  const submitLabel = String(requestBody.submitLabel ?? '').trim() || 'Send';
  const intro = String(requestBody.intro ?? '').trim().slice(0, 1024);
  if (cta.length > WHATSAPP_FORM_LIMITS.cta) throw new HttpError(400, `The button text is longer than ${WHATSAPP_FORM_LIMITS.cta} characters.`);
  if (submitLabel.length > WHATSAPP_FORM_LIMITS.submit) throw new HttpError(400, `The submit label is longer than ${WHATSAPP_FORM_LIMITS.submit} characters.`);

  // A question may save to a lead column or a customer-fillable lead custom field (#290); anything else is refused.
  const { data: fillable } = await supabaseClient.from('custom_field_definitions').select('field_key')
    .eq('workspace_id', wsId).eq('is_active', true).eq('access', 'everyone').eq('customer_fillable', true)
    .contains('applies_to', ['lead']).neq('storage_kind', 'reference');
  const mapTargets = new Set<string>([...WHATSAPP_FORM_LEAD_TARGETS, ...(fillable ?? []).map((d: { field_key: string }) => `cf:${d.field_key}`)]);
  const mapsTo = (target: string, label: string) => {
    if (!mapTargets.has(target)) throw new HttpError(400, `"${label}" saves to a lead field that customers cannot fill in. Pick another, or tick "Customers may fill it in" on the field.`);
    return target;
  };
  const taken = new Set<string>();
  const fields: WhatsAppFormField[] = (Array.isArray(requestBody.fields) ? requestBody.fields : []).map((raw: any) => {
    const label = String(raw?.label ?? '').trim();
    const wanted = String(raw?.key ?? '');
    const key = /^[a-z][a-z0-9_]{0,59}$/.test(wanted) && !taken.has(wanted) ? wanted : fieldKeyFrom(label, taken);
    taken.add(key);
    const kind = (WHATSAPP_FORM_FIELD_KINDS as readonly string[]).includes(raw?.kind) ? raw.kind as WhatsAppFormFieldKind : 'text';
    return {
      key, label, kind, required: raw?.required === true,
      ...(kind === 'dropdown' ? { options: (Array.isArray(raw?.options) ? raw.options : []).map((o: unknown) => String(o).trim()).filter(Boolean) } : {}),
      ...(raw?.helper ? { helper: String(raw.helper).trim() } : {}),
      ...(raw?.maps_to ? { maps_to: mapsTo(String(raw.maps_to), label) } : {}),
    };
  });
  const problems = validateWhatsAppForm({ title: name, fields });
  if (problems.length) throw new HttpError(400, problems.join(' '));

  let existing: Record<string, any> | null = null;
  if (requestBody.formId) {
    existing = await loadForm(requestBody.formId);
    if (existing.workspace_id !== wsId) throw new HttpError(404, 'Form not found');
    if (existing.status !== 'draft') throw new HttpError(409, 'A published form cannot change. Duplicate it to make a new version.');
  }

  let channelQuery = supabaseClient.from('messaging_channels').select('id, zernio_account_id')
    .eq('workspace_id', wsId).eq('channel_type', 'whatsapp').not('zernio_account_id', 'is', null);
  channelQuery = existing
    ? channelQuery.eq('zernio_account_id', existing.zernio_account_id)
    : requestBody.channelId ? channelQuery.eq('id', String(requestBody.channelId)) : channelQuery.order('is_default', { ascending: false });
  const { data: channel } = await channelQuery.limit(1).maybeSingle();
  const accountId = (channel as { zernio_account_id?: string } | null)?.zernio_account_id;
  if (!accountId) throw new HttpError(400, 'Connect a WhatsApp number to this workspace first.');

  const categories = [metaFlowCategory(purpose)];
  let flowId = existing?.zernio_flow_id as string | undefined;
  if (!flowId) {
    const created = await zernioApi('POST', '/whatsapp/flows', {
      accountId, name: `${name} ${crypto.randomUUID().slice(0, 8)}`, categories,
    });
    flowId = String(created?.flow?.id ?? created?.id ?? '');
    if (!flowId) throw new HttpError(502, 'Zernio did not return a flow id');
  } else if (existing && (existing.name !== name || existing.purpose !== purpose)) {
    await zernioApi('PATCH', `/whatsapp/flows/${encodeURIComponent(flowId)}`, {
      accountId, name: `${name} ${String(existing.id).slice(0, 8)}`, categories,
    });
  }

  const upload = await zernioApi('PUT', `/whatsapp/flows/${encodeURIComponent(flowId)}/json`, {
    accountId, flow_json: buildWhatsAppFlowJson({ title: name, fields, submitLabel }),
  });
  const validationErrors = Array.isArray(upload?.validation_errors) ? upload.validation_errors : [];

  const row = {
    name, purpose, intro, cta, submit_label: submitLabel, fields, validation_errors: validationErrors,
    channel_id: (channel as { id: string }).id,
  };
  const saved = existing
    ? await supabaseClient.from('whatsapp_forms').update(row).eq('id', existing.id).select('*').single()
    : await supabaseClient.from('whatsapp_forms').insert({
      ...row, workspace_id: wsId, zernio_account_id: accountId, zernio_flow_id: flowId, created_by: auth.userId ?? null,
    }).select('*').single();
  if (saved.error) {
    if (!existing) {
      await zernioApi('DELETE', `/whatsapp/flows/${encodeURIComponent(flowId)}?accountId=${encodeURIComponent(accountId)}`)
        .catch((e: unknown) => console.error('[messaging-api] orphan WhatsApp flow left at Zernio', flowId, e));
    }
    throw new HttpError(500, `The form was not saved: ${saved.error.message}`);
  }
  return jsonResponse({ success: true, form: saved.data, validation_errors: validationErrors });
};

export const whatsappFormPublish: Action = async ({ supabaseClient, requestBody, requireWorkspaceManager, loadForm }) => {
  const form = await loadForm(requestBody.formId);
  await requireWorkspaceManager(form.workspace_id, 'publish a WhatsApp form');
  if (form.status !== 'draft') throw new HttpError(409, 'Only a draft can be published.');
  if (Array.isArray(form.validation_errors) && form.validation_errors.length) {
    throw new HttpError(409, 'Meta reported problems with this form. Fix them and save before publishing.');
  }
  const accountId = String(form.zernio_account_id);
  const key = await zernioApi('GET', `/whatsapp/flows/encryption-key?accountId=${encodeURIComponent(accountId)}`);
  if (key?.registered !== true) {
    await zernioApi('POST', '/whatsapp/flows/encryption-key', { accountId, businessPublicKey: await generatePublicKeyPem() });
  }
  await zernioApi('POST', `/whatsapp/flows/${encodeURIComponent(String(form.zernio_flow_id))}/publish`, { accountId });
  const { data, error } = await supabaseClient.from('whatsapp_forms')
    .update({ status: 'published', published_at: new Date().toISOString() }).eq('id', form.id).select('*').single();
  if (error) throw new HttpError(500, `Published at WhatsApp but not recorded here: ${error.message}`);
  return jsonResponse({ success: true, form: data });
};

export const whatsappFormRetire: Action = async ({ supabaseClient, requestBody, requireWorkspaceManager, loadForm }) => {
  const form = await loadForm(requestBody.formId);
  await requireWorkspaceManager(form.workspace_id, 'retire a WhatsApp form');
  const accountId = String(form.zernio_account_id);
  const flowId = encodeURIComponent(String(form.zernio_flow_id ?? ''));
  if (form.status === 'draft') {
    if (form.zernio_flow_id) await zernioApi('DELETE', `/whatsapp/flows/${flowId}?accountId=${encodeURIComponent(accountId)}`);
    const { error } = await supabaseClient.from('whatsapp_forms').delete().eq('id', form.id);
    if (error) throw new HttpError(500, error.message);
    return jsonResponse({ success: true, deleted: true });
  }
  if (form.status === 'published') {
    await zernioApi('POST', `/whatsapp/flows/${flowId}/deprecate`, { accountId });
  }
  const { error } = await supabaseClient.from('whatsapp_forms').update({ status: 'deprecated' }).eq('id', form.id);
  if (error) throw new HttpError(500, error.message);
  return jsonResponse({ success: true, deleted: false });
};

export const whatsappFormPreview: Action = async ({ requestBody, loadForm }) => {
  const form = await loadForm(requestBody.formId);
  const flowId = encodeURIComponent(String(form.zernio_flow_id));
  const res = await zernioApi('GET', `/whatsapp/flows/${flowId}/preview?accountId=${encodeURIComponent(String(form.zernio_account_id))}`);
  if (!res?.preview_url) throw new HttpError(502, 'WhatsApp returned no preview for this form.');
  return jsonResponse({ success: true, url: res.preview_url, expires_at: res.expires_at ?? null });
};

/** Meta refuses to publish a flow on a number with no Flows key. Navigate-only forms never decrypt, so the private half is not kept. */
async function generatePublicKeyPem(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['encrypt', 'decrypt'],
  );
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const b64 = btoa(String.fromCharCode(...spki)).match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----\n`;
}
