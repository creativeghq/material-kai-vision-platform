/** Meta-approved templates: list and submit. */
import { jsonResponse } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { zernioApi } from '../../_shared/zernio.ts';
import { resolveChannel } from '../lib/channels.ts';
import type { Action } from '../lib/context.ts';

export const whatsappTemplates: Action = async ({ supabaseClient, requestBody, readScopeWorkspaceIds }) => {
  const channel = await resolveChannel(supabaseClient, await readScopeWorkspaceIds(), requestBody.from);
  if (!channel?.zernio_account_id) throw new HttpError(409, 'No connected WhatsApp account');
  const data = await zernioApi('GET', `/whatsapp/templates?accountId=${encodeURIComponent(channel.zernio_account_id)}`);
  return jsonResponse({ templates: data.templates || [] });
};

export const createWhatsappTemplate: Action = async ({ supabaseClient, requestBody, requireMessaging, requireWorkspaceManager, readScopeWorkspaceIds }) => {
  const { from, name, category, language, components, libraryTemplateName } = requestBody;
  if (!name || !category || !language) {
    throw new HttpError(400, 'name, category and language are required');
  }
  if (!components && !libraryTemplateName) {
    throw new HttpError(400, 'Provide either components (custom template) or libraryTemplateName');
  }
  if (!['AUTHENTICATION', 'MARKETING', 'UTILITY'].includes(category)) {
    throw new HttpError(400, 'category must be AUTHENTICATION, MARKETING or UTILITY');
  }

  const channel = await resolveChannel(supabaseClient, await readScopeWorkspaceIds(), from);
  if (!channel?.zernio_account_id) throw new HttpError(400, 'No WhatsApp channel configured');
  await requireMessaging(channel.workspace_id);
  await requireWorkspaceManager(channel.workspace_id, 'submit a WhatsApp template');

  const payload: Record<string, unknown> = {
    accountId: channel.zernio_account_id,
    name, category, language,
  };
  if (libraryTemplateName) payload.library_template_name = libraryTemplateName;
  else payload.components = components;

  const res = await zernioApi('POST', '/whatsapp/templates', payload);
  return jsonResponse({ success: true, template: res.template ?? res });
};
