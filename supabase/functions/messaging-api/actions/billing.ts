/** Charges, seats, rates and what Meta really billed. */
import { jsonResponse } from '../../_shared/http.ts';
import { isAdminAccess } from '../../_shared/auth.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { reconcileWaba } from '../../_shared/whatsapp-cost-reconcile.ts';
import { billChannelsForMonth, retryFailedCharges } from '../../_shared/channel-recurring-billing.ts';
import { getZernioPlan } from '../../_shared/zernio.ts';
import { listPhoneNumbers } from '../../_shared/zernio-phone-numbers.ts';
import type { Action } from '../lib/context.ts';

export const retryCharges: Action = async ({ supabaseClient, auth, requestBody, requireWorkspace, requireWorkspaceManager }) => {
  // The operator sweeps everybody (this is the nightly cron's call). Anyone else is
  // clamped to the one workspace they run — the scope is derived from the JWT and the
  // membership row, never from the body, so a tenant cannot spend another tenant's
  // credits by naming their workspace here.
  let scope: string | undefined;
  if (!isAdminAccess(auth)) {
    const wsId = await requireWorkspace(requestBody.workspaceId);
    await requireWorkspaceManager(wsId, 'retry a failed charge');
    scope = wsId;
  }
  const result = await retryFailedCharges(supabaseClient, scope);
  return jsonResponse({ success: true, ...result });
};

export const billChannelsMonthly: Action = async ({ supabaseClient }) => {
  const { month, lines } = await billChannelsForMonth(supabaseClient, new Date());
  const charged = lines.filter((l) => l.status === 'charged');
  const failed = lines.filter((l) => l.status === 'failed');
  return jsonResponse({
    success: failed.length === 0,
    month,
    charged: charged.length,
    credits_charged: Math.round(charged.reduce((n, l) => n + l.credits, 0) * 100) / 100,
    failed: failed.length,
    skipped: lines.filter((l) => l.status === 'skipped').length,
    lines,
  });
};

export const setChannelSeats: Action = async ({ supabaseClient, requestBody }) => {
  const targetWs = String(requestBody.workspaceId || '').trim();
  const seats = Number(requestBody.seats);
  if (!targetWs) throw new HttpError(400, 'workspaceId is required');
  if (!Number.isInteger(seats) || seats < 0 || seats > 500) {
    throw new HttpError(400, 'seats must be a whole number between 0 and 500');
  }

  const { error } = await supabaseClient.from('workspace_module_subscriptions').upsert({
    workspace_id: targetWs,
    module_slug: 'messaging',
    status: 'active',
    quantity: seats,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'workspace_id,module_slug' });
  if (error) throw new HttpError(500, `Could not set seats: ${error.message}`);

  const { data: usage } = await supabaseClient.rpc('workspace_channel_usage', { p_workspace_id: targetWs });
  return jsonResponse({ success: true, workspace_id: targetWs, seats, usage: Array.isArray(usage) ? usage[0] : usage });
};

export const setWhatsappRate: Action = async ({ supabaseClient, requestBody }) => {
  const country = String(requestBody.country || '').trim().toUpperCase();
  const category = String(requestBody.category || '').trim().toLowerCase();
  const cost = Number(requestBody.cost_per_message_usd);
  const note = String(requestBody.source_note || '').trim();

  if (!country) throw new HttpError(400, 'country is required (ISO alpha-2, or * for the wildcard)');
  if (!['marketing', 'utility', 'authentication', 'service'].includes(category)) {
    throw new HttpError(400, "category must be marketing, utility, authentication or service");
  }
  if (!Number.isFinite(cost) || cost < 0) throw new HttpError(400, 'cost_per_message_usd must be a number >= 0');

  const { data, error } = await supabaseClient
    .from('whatsapp_template_rates')
    .upsert({
      country_code: country,
      category,
      cost_per_message_usd: cost,
      source_note: note || 'Entered by the operator from a provider invoice.',
      last_verified_at: new Date().toISOString(),
      derived_from_actuals: false,
      active: true,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'country_code,category' })
    .select('country_code, category, cost_per_message_usd, last_verified_at')
    .single();

  if (error) throw new HttpError(500, `Could not save the rate: ${error.message}`);
  return jsonResponse({ success: true, rate: data });
};

export const reconcileWhatsappCosts: Action = async ({ supabaseClient, requestBody }) => {
  const days = Math.min(Math.max(Number(requestBody.days) || 30, 1), 90);
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd.getTime() - days * 86400000);

  // Every distinct WABA we know about, with the Zernio account that reads it and its workspace.
  const { data: channels } = await supabaseClient
    .from('messaging_channels').select('workspace_id, config, zernio_account_id').eq('channel_type', 'whatsapp');

  const seen = new Map<string, { zernioAccountId: string; workspaceId: string | null }>();
  for (const c of ((channels ?? []) as Array<{ workspace_id: string | null; config: Record<string, unknown> | null; zernio_account_id: string | null }>)) {
    // Zernio stores it camelCase; the snake_case read found nothing for every channel ever connected.
    const waba = (c.config?.wabaId as string) || (c.config?.waba_id as string) || null;
    const zernioAccountId = c.zernio_account_id || (c.config?.zernio_account_id as string) || null;
    if (waba && zernioAccountId && !seen.has(waba)) seen.set(waba, { zernioAccountId, workspaceId: c.workspace_id });
  }

  if (seen.size === 0) {
    // Two very different situations reach here and only one is a defect, so say which.
    const { count: waChannels } = await supabaseClient
      .from('messaging_channels')
      .select('*', { count: 'exact', head: true })
      .eq('channel_type', 'whatsapp');

    return jsonResponse({
      success: true,
      wabas: 0,
      results: [],
      whatsapp_channels: waChannels ?? 0,
      message: (waChannels ?? 0) === 0
        ? 'No WhatsApp channel is connected, so there is nothing to reconcile yet.'
        : 'WhatsApp is connected but no channel carries both a WABA id and a Zernio account id, '
          + 'so there is nothing to ask Zernio about. Reconnect the number, or take the figures '
          + 'from the provider invoice and record them with set-whatsapp-rate.',
    });
  }

  const results = [];
  for (const [wabaId, { zernioAccountId, workspaceId }] of seen) {
    results.push(await reconcileWaba(supabaseClient, { wabaId, zernioAccountId, workspaceId, periodStart, periodEnd }));
  }

  return jsonResponse({
    success: true,
    wabas: seen.size,
    period: { from: periodStart.toISOString().slice(0, 10), to: periodEnd.toISOString().slice(0, 10) },
    rates_updated: results.reduce((n, r) => n + r.ratesUpdated, 0),
    results,
  });
};

export const reconcilePhoneNumbers: Action = async ({ supabaseClient }) => {
  const { data: profiles } = await supabaseClient
    .from('social_zernio_profiles').select('workspace_id, zernio_profile_id');

  let checked = 0, repaired = 0;
  const errors: string[] = [];

  for (const prof of ((profiles ?? []) as Array<{ workspace_id: string; zernio_profile_id: string }>)) {
    try {
      const owned = await listPhoneNumbers(supabaseClient, prof.zernio_profile_id);
      for (const n of owned.filter((x) => !x.broughtYourOwn)) {
        checked++;
        const { data: existing, error: lookupErr } = await supabaseClient
          .from('workspace_phone_numbers').select('id').eq('zernio_number_id', n.id).maybeSingle();
        if (lookupErr) { errors.push(`${n.phoneNumber}: ${lookupErr.message}`); continue; }
        if (existing) continue;

        const { error } = await supabaseClient.from('workspace_phone_numbers').insert({
          workspace_id: prof.workspace_id,
          zernio_number_id: n.id,
          phone_number: n.phoneNumber,
          country: n.country,
          monthly_cents: n.monthlyCents,
          status: n.status ?? 'active',
        });
        if (error) errors.push(`${n.phoneNumber}: ${error.message}`);
        else repaired++;
      }
    } catch (err) {
      errors.push(`profile ${prof.zernio_profile_id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return jsonResponse({
    success: errors.length === 0,
    checked,
    repaired,
    errors: errors.length ? errors : undefined,
  });
};

export const planStatus: Action = async ({ supabaseClient }) => {
  const plan = await getZernioPlan();
  const { count: mappedProfiles } = await supabaseClient
    .from('social_zernio_profiles').select('*', { count: 'exact', head: true });
  return jsonResponse({
    success: true,
    ...plan,
    workspacesMapped: mappedProfiles ?? 0,
    warning: plan.profileCeilingReached
      ? 'The Zernio profile limit is reached. Any workspace connecting from now on will '
        + 'share the default profile, and its accounts will not be separated from other tenants.'
      : null,
  });
};
