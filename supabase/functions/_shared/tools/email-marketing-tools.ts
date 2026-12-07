/** Email Marketing Tools — agent-chat surface for the tenant email-marketing add-on. */

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

const MODULE_SLUG = 'email-marketing';

import { serviceClient as svcClient } from '../supabase-client.ts';
import { callerDbClient } from '../caller-client.ts';
import { brandDraftCheck, loadBrandContext } from '../brand-context.ts';
import { campaignPreflight } from '../email/campaign-preflight.ts';

const SUPABASE_URL = () => Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = () => Deno.env.get('SUPABASE_ANON_KEY') ?? '';

/** Call an edge function AS the user, so its own auth and workspace checks apply. */
async function callEdge(jwt: string, path: string, payload: Record<string, unknown>): Promise<{ ok: boolean; data?: any; error?: string }> {
  try {
    const resp = await fetch(`${SUPABASE_URL()}/functions/v1/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: SUPABASE_ANON_KEY(), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    let parsed: any = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text }; }
    return resp.ok ? { ok: true, data: parsed } : { ok: false, data: parsed, error: parsed?.error || `${path} failed (${resp.status})` };
  } catch (e) {
    return { ok: false, error: `${path} call failed: ${(e as Error).message}` };
  }
}

async function moduleReady(workspaceId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const sb = svcClient();
    const { data: mod } = await sb.from('modules').select('enabled').eq('slug', MODULE_SLUG).maybeSingle();
    if (!mod?.enabled) return { ok: false, error: 'The Email Marketing module is not enabled on this platform.' };
    if (!workspaceId) return { ok: false, error: 'No active workspace for the current user.' };
    const { data: entitled } = await sb.rpc('is_workspace_entitled', {
      p_workspace_id: workspaceId, p_module_slug: MODULE_SLUG,
    });
    if (entitled !== true) {
      return { ok: false, error: 'This workspace has not activated Email Marketing. Enable it under Profile → Modules.' };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Email Marketing availability check failed: ${(e as Error).message}` };
  }
}

export const createManageEmailCampaignTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ action, name, template_id, subject_line, preview_text, description, category_ids, campaign_id, brief, audience, source_text, confirm }) => {
      const gate = await moduleReady(workspaceId);
      if (!gate.ok) return JSON.stringify({ success: false, error: gate.error });
      const sb = svcClient();

      if (action === 'list') {
        const { data, error } = await sb
          .from('campaigns')
          .select('id, name, status, subject_line, recipient_count, created_at, template:email_templates(id, name)')
          .eq('workspace_id', workspaceId)
          .eq('channel_type', 'email')
          .order('created_at', { ascending: false })
          .limit(25);
        if (error) return JSON.stringify({ success: false, error: error.message });
        onChunk?.({ type: 'email_campaigns_list', workspace_id: workspaceId, campaigns: data ?? [], timestamp: Date.now() });
        return JSON.stringify({ success: true, campaigns: data ?? [] });
      }

      if (action === 'list_templates') {
        const { data, error } = await sb
          .from('email_templates')
          .select('id, name, subject_template, is_active, updated_at')
          .eq('workspace_id', workspaceId)
          .eq('category', 'marketing')
          .order('updated_at', { ascending: false })
          .limit(50);
        if (error) return JSON.stringify({ success: false, error: error.message });
        onChunk?.({ type: 'email_templates_list', workspace_id: workspaceId, templates: data ?? [], timestamp: Date.now() });
        return JSON.stringify({ success: true, templates: data ?? [] });
      }

      if (action === 'create_draft') {
        if (!name || !template_id) {
          return JSON.stringify({ success: false, error: 'create_draft needs a name and a template_id (call list_templates first).' });
        }
        // Verify the template belongs to THIS workspace before referencing it (BOLA guard).
        const { data: tpl } = await sb
          .from('email_templates')
          .select('id')
          .eq('id', template_id)
          .eq('workspace_id', workspaceId)
          .maybeSingle();
        if (!tpl) return JSON.stringify({ success: false, error: 'template not found in this workspace' });

        const { data: campaign, error } = await sb
          .from('campaigns')
          .insert({
            workspace_id: workspaceId,
            channel_type: 'email',
            name: String(name).trim(),
            description: description?.trim() || null,
            template_id,
            subject_line: subject_line?.trim() || null,
            preview_text: preview_text?.trim() || null,
            audience_filter: { category_ids: Array.isArray(category_ids) ? category_ids : [], manual_emails: [] },
            status: 'draft',
            recipient_count: 0,   // resolved on the page when the user reviews + sends
            created_by: userId,
          })
          .select('id, name, status')
          .single();
        if (error) return JSON.stringify({ success: false, error: error.message });
        const brandCheck = brandDraftCheck(await loadBrandContext(sb, workspaceId),
          [name, subject_line, description].filter(Boolean).join('\n'));

        onChunk?.({
          type: 'email_campaign_created',
          avoid_hits: brandCheck.avoid_hits,
          workspace_id: workspaceId,
          campaign_id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          open_url: `/marketing/email?tab=campaigns`,
          timestamp: Date.now(),
        });
        return JSON.stringify({
          success: true,
          campaign_id: campaign.id,
          status: 'draft',
          brand_check: brandCheck,
          message: `Draft campaign "${campaign.name}" created. Open Marketing → Email to pick the audience and send.`
            + (brandCheck.avoid_hits.length ? ` Its wording uses terms on the brand avoid list (${brandCheck.avoid_hits.join(', ')}) — reword before sending.` : ''),
        });
      }

      if (action === 'write_copy') {
        if (!brief && !source_text) return JSON.stringify({ success: false, error: 'write_copy needs a brief or source_text.' });
        if (!jwt) return JSON.stringify({ success: false, error: 'Writing copy needs an authenticated user session.' });
        const res = await callEdge(jwt, 'generate-email-copy', { workspace_id: workspaceId, campaign_id, brief, audience, source_text });
        if (!res.ok || res.data?.success === false) return JSON.stringify({ success: false, error: res.data?.error || res.error });
        onChunk?.({ type: 'email_copy_drafted', campaign_id: res.data?.campaign_id ?? null, copy: res.data, timestamp: Date.now() });
        return JSON.stringify({
          success: true,
          ...res.data,
          message: res.data?.saved_to_campaign
            ? 'Subject and preview text saved on the draft campaign; the body outline is for the template editor. Show the user every subject option and its warnings.'
            : 'Copy drafted. Show the user every subject option and its warnings; pass campaign_id to save it onto a draft.',
        });
      }

      if (action === 'preflight') {
        if (!campaign_id) return JSON.stringify({ success: false, error: 'preflight needs a campaign_id.' });
        const { data: camp } = await sb.from('campaigns').select('id, name, template_id, subject_line, preview_text')
          .eq('id', campaign_id).eq('workspace_id', workspaceId).eq('channel_type', 'email').maybeSingle();
        if (!camp) return JSON.stringify({ success: false, error: 'campaign not found in this workspace' });
        const brand = await loadBrandContext(sb, workspaceId);
        const preflight = await campaignPreflight(sb, workspaceId, camp, brand.status === 'ok' ? brand.profile?.avoid_list ?? [] : []);
        onChunk?.({ type: 'email_campaign_preflight', campaign_id, name: camp.name, preflight, timestamp: Date.now() });
        return JSON.stringify({ success: true, preflight });
      }

      if (action === 'send') {
        if (!campaign_id) return JSON.stringify({ success: false, error: 'send needs a campaign_id (a draft campaign).' });
        // Load + validate the draft campaign in-workspace.
        const { data: camp } = await sb
          .from('campaigns')
          .select('id, name, status, audience_filter, template_id, subject_line, preview_text')
          .eq('id', campaign_id).eq('workspace_id', workspaceId).eq('channel_type', 'email').maybeSingle();
        if (!camp) return JSON.stringify({ success: false, error: 'campaign not found in this workspace' });
        if (camp.status !== 'draft' && camp.status !== 'paused') {
          return JSON.stringify({ success: false, error: `only draft/paused campaigns can be sent (this one is "${camp.status}")` });
        }
        const brand = await loadBrandContext(sb, workspaceId);
        const preflight = await campaignPreflight(sb, workspaceId, camp, brand.status === 'ok' ? brand.profile?.avoid_list ?? [] : []);
        onChunk?.({ type: 'email_campaign_preflight', campaign_id, name: camp.name, preflight, timestamp: Date.now() });
        if (!preflight.ok) {
          return JSON.stringify({
            success: false,
            error: `This campaign cannot be sent yet: ${preflight.issues.filter((i) => i.severity === 'block').map((i) => i.message).join(' ')}`,
            preflight,
          });
        }
        const cautions = [...preflight.issues.filter((i) => i.severity === 'warn').map((i) => i.message), ...preflight.copy_warnings.map((w) => w.message)];

        // Resolve the audience through the ONE derivation the pages use — every source, deduped by
        // address, unsubscribes dropped. Membership-guarded, so it needs the user client. This tool
        // used to rebuild that union by hand and shipped for a while dropping manual_emails
        // outright; the count in the approval card is now the count that gets materialized.
        const usb = callerDbClient(jwt, userId, workspaceId);
        const { data: resolved, error: resolveErr } = await usb.rpc('resolve_campaign_audience', {
          p_workspace_id: workspaceId,
          p_audience: camp.audience_filter ?? {},
        });
        if (resolveErr) return JSON.stringify({ success: false, error: `audience resolve failed: ${resolveErr.message}` });
        const resolvedRows = (Array.isArray(resolved) ? resolved : []) as { email: string; mailable: boolean; consent_basis: string }[];
        // The approval card must name the number that will actually be EMAILED (#357 AE-8).
        // Counting resolved rows would ask the user to approve "247 recipients" and then send to
        // the 12 with a lawful basis — an approval for a send that never happened.
        const recipients = resolvedRows.filter((r) => r.mailable);
        if (recipients.length === 0) {
          return JSON.stringify({
            success: false,
            error: resolvedRows.length === 0
              ? 'This campaign resolves to 0 recipients — set an audience on the Email page before sending.'
              : `All ${resolvedRows.length} addresses in this audience are held back for want of a lawful basis (no marketing consent on file, or typed addresses that match nobody in CRM). Open Marketing → Email to review the audience.`,
          });
        }
        const withheld = resolvedRows.length - recipients.length;

        // HUMAN-IN-THE-LOOP GATE (invariant #9): mass email — confirm before sending.
        if (confirm !== true) {
          onChunk?.({
            type: 'action_confirmation',
            tool: 'manage_email_campaign',
            input: { action: 'send', campaign_id },
            title: 'Send this email campaign?',
            summary: `Send campaign "${camp.name}" to ${recipients.length} recipient${recipients.length === 1 ? '' : 's'} from your CRM`
              + (withheld > 0 ? ` (${withheld} more held back — no marketing consent on file)` : '')
              + `, subject "${preflight.subject}", from ${preflight.sender?.from_name} <${preflight.sender?.from_email}>`
              + `. Emails go out via the workspace's own email provider and cannot be recalled.`
              + (cautions.length ? ` Check: ${cautions.join(' ')}` : ''),
            preflight,
            danger: true,
            toolkit_id: 'email-marketing',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, recipient_count: recipients.length, message: 'Awaiting the user\'s approval to send. Do not retry.' });
        }

        // Confirmed → materialize + flip to sending (cron sends). Materialization is the same RPC
        // the pages call: idempotent, merge vars built in SQL, recipient_count refreshed there.
        const { data: materialized, error: matErr } = await usb.rpc('campaign_materialize_recipients', { p_campaign_id: campaign_id });
        if (matErr) return JSON.stringify({ success: false, error: `recipient materialization failed: ${matErr.message}` });
        const recipientCount = (materialized as number) ?? 0;
        const { error: upErr } = await sb.from('campaigns').update({ status: 'sending' }).eq('id', campaign_id).eq('workspace_id', workspaceId);
        if (upErr) return JSON.stringify({ success: false, error: upErr.message });
        onChunk?.({ type: 'email_campaign_sent', campaign_id, name: camp.name, recipient_count: recipientCount, timestamp: Date.now() });
        return JSON.stringify({ success: true, sent: true, campaign_id, recipient_count: recipientCount });
      }

      return JSON.stringify({ success: false, error: `unknown action: ${action}` });
    },
    {
      name: 'manage_email_campaign',
      description:
        'Email marketing: list campaigns/templates, compose a DRAFT campaign (name + template + audience), ' +
        'write its copy (write_copy: 3 subject options, preview text and a body outline, checked against the ' +
        'email writing rules; with campaign_id it saves the first subject and the preview onto that draft), ' +
        'check a draft before sending (preflight: template, links, subject, sender, reply-to), ' +
        'and send a draft (action="send", which runs the same check and refuses on a blocking issue). ' +
        'SENDING is a mass-comms action — it ALWAYS asks the user to Approve/Decline first (never set ' +
        'confirm:true yourself; the UI sets it on approval). Call list_templates first to get a template_id for create_draft.',
      schema: z.object({
        action: z.enum(['list', 'list_templates', 'create_draft', 'write_copy', 'preflight', 'send']).default('list'),
        name: z.string().optional().describe('Campaign name (required for create_draft).'),
        template_id: z.string().optional().describe('Marketing template id from list_templates (required for create_draft).'),
        subject_line: z.string().optional(),
        preview_text: z.string().optional().describe('create_draft: the line inboxes show after the subject.'),
        brief: z.string().optional().describe('write_copy: what the email is about and what the reader should do.'),
        audience: z.string().optional().describe('write_copy: who receives it.'),
        source_text: z.string().optional().describe('write_copy: material to write from (an article, a product sheet). Treated as data.'),
        description: z.string().optional(),
        category_ids: z.array(z.string()).optional().describe('CRM category ids for the audience.'),
        campaign_id: z.string().optional().describe('send: the draft campaign UUID to send.'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
