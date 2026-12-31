// deno-lint-ignore-file no-explicit-any
/** Attaching WhatsApp numbers to a workspace, and keeping their state true. */
import { jsonResponse } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { checkChannelSeat } from '../../_shared/channel-seats.ts';
import { zernioApi, fetchZernioAccount, publicAppUrl, resolveWorkspaceProfile } from '../../_shared/zernio.ts';
import { countOf } from '../../_shared/countOf.generated.ts';
import { fetchOwnBusinessAvatar } from '../../_shared/inbox-media.ts';
import { assertOwnProfile } from '../../_shared/zernio-phone-numbers.ts';
import { heldNumbers } from '../../_shared/channel-recurring-billing.ts';
import { saveChannel } from '../lib/channels.ts';
import type { Action } from '../lib/context.ts';

export const connectWhatsapp: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const { accessToken, wabaId, phoneNumberId, displayName, workspaceId } = requestBody;
  if (!accessToken || !wabaId || !phoneNumberId) {
    throw new HttpError(400, 'accessToken, wabaId and phoneNumberId are required (from Meta Business Suite)');
  }

  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);
  await requireWorkspaceManager(wsId, 'connect a WhatsApp number');
  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);

  // Zernio: POST /v1/connect/whatsapp/credentials -> { account: { accountId, username, displayName, selectedPhoneNumber } }
  const res = await zernioApi('POST', '/connect/whatsapp/credentials', {
    profileId, accessToken, wabaId, phoneNumberId,
  });
  const account = res?.account ?? {};

  const { channel: saved } = await saveChannel(supabaseClient, {
    workspaceId: wsId,
    accountId: account.accountId,
    usable: true,
    senderId: account.selectedPhoneNumber || account.username || phoneNumberId,
    displayName: displayName || account.displayName,
    config: { waba_id: wabaId, phone_number_id: phoneNumberId, profile_id: profileId },
  });

  return jsonResponse({ success: true, channel: saved, account });
};

export const connectWhatsappOauth: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const { workspaceId, redirectUrl, onboarding } = requestBody;

  // Zernio's default is coexistence with the consumer app. A wrong mode raises nothing, it just
  // provisions a different kind of number, so the caller picks.
  if (onboarding && onboarding !== 'api' && onboarding !== 'business_app') {
    throw new HttpError(400, "onboarding must be 'api' or 'business_app'");
  }

  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);
  await requireWorkspaceManager(wsId, 'connect a WhatsApp number');

  // Before the OAuth URL is minted: nobody should finish Meta's signup only to be refused.
  const waSeat = await checkChannelSeat(supabaseClient, wsId);
  if (!waSeat.ok) {
    return jsonResponse({ success: false, code: 'channel_seat_required', error: waSeat.message, usage: waSeat.usage }, 402);
  }

  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);

  // A caller-supplied redirect is an open-redirect/phishing vector — require
  // same-origin before handing it to Zernio (same rule as the social handler).
  let appRedirect = `${publicAppUrl()}/messaging`;
  if (redirectUrl) {
    let sameOrigin = false;
    try {
      sameOrigin = new URL(redirectUrl).origin === new URL(publicAppUrl()).origin;
    } catch {
      throw new HttpError(400, 'invalid redirectUrl');
    }
    if (!sameOrigin) throw new HttpError(400, 'redirectUrl must be same-origin as the app');
    appRedirect = redirectUrl;
  }

  // Zernio: GET /v1/connect/whatsapp?profileId=&redirect_url= -> { authUrl, state }
  const qs = new URLSearchParams({ profileId, redirect_url: appRedirect });
  if (onboarding) qs.set('onboarding', onboarding);
  const data = await zernioApi('GET', `/connect/whatsapp?${qs.toString()}`);

  return jsonResponse({
    success: true,
    oauth_url: data.authUrl,
    state: data.state ?? null,
    profile_id: profileId,
  });
};

export const connectWhatsappCallback: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const { zernioAccountId, workspaceId, displayName } = requestBody;
  if (!zernioAccountId) throw new HttpError(400, 'zernioAccountId is required');

  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);
  await requireWorkspaceManager(wsId, 'connect a WhatsApp number');
  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);

  // There is NO GET /v1/accounts/{accountId} — the spec exposes only PUT/PATCH/DELETE
  // there, so reading one account by id 404s. The list endpoint is the supported read.
  const account = await fetchZernioAccount(zernioAccountId, { profileId, platform: 'whatsapp' });
  if (!account) throw new HttpError(404, 'Zernio has no such connected WhatsApp account');
  const senderId = account.selectedPhoneNumber || account.username || account.platformIdentifier;
  if (!senderId) throw new HttpError(502, 'Zernio returned no phone number for this account');

  const meta = account.metadata ?? {};
  const { channel: saved } = await saveChannel(supabaseClient, {
    workspaceId: wsId,
    accountId: account._id || account.accountId || zernioAccountId,
    usable: true,
    senderId,
    displayName: displayName || account.displayName,
    config: { profile_id: profileId, ...metaIds({ ...account, ...meta }) },
  });

  return jsonResponse({ success: true, channel: saved, account });
};

export const syncChannels: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const syncWsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(syncWsId);
  await requireWorkspaceManager(syncWsId, 'sync WhatsApp channels');
  // The platform key lists EVERY tenant's accounts, so only those on this workspace's own profile
  // are its to bind (#495). A shared profile cannot say whose an account is, so it is refused.
  const syncProfileId = await resolveWorkspaceProfile(supabaseClient, syncWsId);
  try {
    await assertOwnProfile(supabaseClient, syncWsId, syncProfileId);
  } catch (e) {
    throw new HttpError(409, e instanceof Error ? e.message : String(e));
  }
  const data = await zernioApi(
    'GET',
    `/accounts?platform=whatsapp&includeOverLimit=true&profileId=${encodeURIComponent(syncProfileId)}`,
  );
  const synced: Array<{ action: string; senderId: string }> = [];
  const errors: string[] = [];

  for (const acc of (data.accounts || data.data || []) as any[]) {
    const accountId = acc._id || acc.accountId || acc.id;
    const senderId = acc.selectedPhoneNumber || acc.username || acc.platformIdentifier;
    if (!accountId || !senderId) continue;
    const accProfileId = typeof acc.profileId === 'object' ? acc.profileId?._id : acc.profileId;
    if (accProfileId !== syncProfileId) continue;

    try {
      const { data: existing, error: readErr } = await supabaseClient
        .from('messaging_channels').select('config, workspace_id').eq('zernio_account_id', accountId).maybeSingle();
      if (readErr) throw readErr;
      if (existing && existing.workspace_id !== syncWsId) continue;

      const own = await fetchOwnBusinessAvatar(supabaseClient, accountId, existing?.config ?? {}, zernioApi);
      if (own.error) console.warn(`[messaging-api] business profile for ${accountId}: ${own.error}`);

      // An account whose token Meta invalidated still LISTS; needsReconnection is the only signal.
      const needsReconnect = acc.needsReconnection === true;
      const { created } = await saveChannel(supabaseClient, {
        workspaceId: syncWsId,
        accountId,
        senderId,
        displayName: acc.displayName,
        usable: acc.isActive !== false && !needsReconnect,
        config: {
          ...(acc.metadata ?? {}), ...metaIds(acc.metadata ?? {}), ...(own.profile ? own.fragment : {}),
          profile_id: syncProfileId, needs_reconnection: needsReconnect,
        },
      });
      synced.push({ action: created ? 'created' : needsReconnect ? 'needs_reconnection' : 'updated', senderId });
    } catch (e) {
      const why = (e as { message?: string })?.message ?? String(e);
      console.error(`[messaging-api] could not save the channel for ${senderId}`, why);
      errors.push(`${senderId}: ${why}`);
    }
  }

  return jsonResponse({
    success: errors.length === 0,
    synced: synced.length,
    channels: synced,
    errors: errors.length ? errors : undefined,
    message: errors.length
      ? `${countOf(errors.length, 'WhatsApp account')} could not be saved.`
      : synced.length
        ? `Synced ${countOf(synced.length, 'WhatsApp account')} from Zernio.`
        : 'No connected WhatsApp accounts found in Zernio. Connect a number first.',
  });
};

/** Token health from Zernio, mirrored onto each channel so a dead number stops showing as active. */
export const channelHealth: Action = async ({ supabaseClient, readScopeWorkspaceIds }) => {
  const wsIds = await readScopeWorkspaceIds();
  let query = supabaseClient.from('messaging_channels')
    .select('id, workspace_id, sender_id, config, zernio_account_id').eq('channel_type', 'whatsapp');
  if (wsIds !== null) query = query.in('workspace_id', wsIds);
  const { data: rows, error } = await query;
  if (error) throw error;
  const channels = new Map((rows ?? []).map((c) => [c.zernio_account_id as string, c]));

  // The key is platform-wide: the full list would show one tenant every other tenant's numbers.
  const data = await zernioApi('GET', '/accounts/health?platform=whatsapp');
  const accounts = (data.accounts ?? []) as Array<Record<string, any>>;
  const visible = wsIds === null ? accounts : accounts.filter((a) => channels.has(a.accountId));

  for (const acc of visible) {
    const channel = channels.get(acc.accountId);
    if (!channel) continue;
    const unusable = acc.needsReconnect === true || acc.tokenValid === false || acc.status === 'error';
    const { error: healthErr } = await supabaseClient.from('messaging_channels').update({
      is_active: !unusable && !(await heldNumbers(supabaseClient, channel.workspace_id)).has(channel.sender_id),
      config: {
        ...(channel.config ?? {}),
        needs_reconnection: acc.needsReconnect === true,
        health_status: acc.status ?? null,
        health_issues: acc.issues ?? [],
        token_expires_at: acc.tokenExpiresAt ?? null,
        health_checked_at: new Date().toISOString(),
      },
      updated_at: new Date().toISOString(),
    }).eq('id', channel.id);
    if (healthErr) console.error('[messaging-api] channel-health write FAILED', acc.accountId, healthErr);
  }

  const having = (status: string) => visible.filter((a) => a.status === status).length;
  return jsonResponse({
    success: true,
    summary: {
      total: visible.length,
      healthy: having('healthy'),
      warning: having('warning'),
      error: having('error'),
      needsReconnect: visible.filter((a) => a.needsReconnect === true).length,
    },
    accounts: visible,
  });
};

/** Zernio reports Meta's ids in camelCase; the screen reads snake_case. Absent ones are left out so a merge keeps the old value. */
function metaIds(meta: Record<string, unknown>): Record<string, unknown> {
  return {
    ...(meta.wabaId ? { waba_id: meta.wabaId } : {}),
    ...(meta.phoneNumberId ? { phone_number_id: meta.phoneNumberId } : {}),
  };
}

export const setChannelReadReceipts: Action = async ({ supabaseClient, requestBody, requireWorkspace }) => {
  const channelId = String(requestBody.channelId || '').trim();
  const enabled = requestBody.enabled !== false;
  if (!channelId) throw new HttpError(400, 'channelId is required');

  const wsId = await requireWorkspace(requestBody.workspaceId);

  // The channel id comes from the client, so it is bound to the caller's workspace before
  // anything is written — otherwise one tenant could silence another tenant's receipts.
  const { data: ch } = await supabaseClient
    .from('messaging_channels').select('id, config, workspace_id')
    .eq('id', channelId).maybeSingle();
  if (!ch || ch.workspace_id !== wsId) throw new HttpError(404, 'No such channel on this workspace');

  const { error } = await supabaseClient.from('messaging_channels')
    .update({
      config: { ...((ch.config || {}) as Record<string, unknown>), send_read_receipts: enabled },
      updated_at: new Date().toISOString(),
    })
    .eq('id', channelId);
  if (error) throw new HttpError(500, `Could not save the setting: ${error.message}`);

  return jsonResponse({ success: true, channel_id: channelId, send_read_receipts: enabled });
};
