/** Buying, listing and giving up phone numbers. */
import { jsonResponse } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import {
  attributeProfileNumbers,
  claimFirstMonth,
  firstMonthCredits,
  periodMonth,
  recurringCredits,
  type ClaimedNumber,
} from '../../_shared/channel-recurring-billing.ts';
import { zernioApi, resolveWorkspaceProfile } from '../../_shared/zernio.ts';
import {
  searchAvailablePhoneNumbers,
  listPhoneNumbers,
  purchasePhoneNumber,
  releasePhoneNumber,
  assertOwnProfile,
  listPurchasableCountries,
} from '../../_shared/zernio-phone-numbers.ts';
import type { Action } from '../lib/context.ts';

export const searchPhoneNumbers: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging }) => {
  const { country, numberType, prefix, locality, contains, sms, limit } = requestBody;
  const wsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(wsId);

  const result = await searchAvailablePhoneNumbers(supabaseClient, {
    country, type: numberType, prefix, locality, contains, sms: Boolean(sms), limit,
  });
  return jsonResponse({ success: true, ...result });
};

export const listNumbers: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging }) => {
  const wsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(wsId);

  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);
  const numbers = await listPhoneNumbers(supabaseClient, profileId, requestBody.status);
  return jsonResponse({ success: true, numbers, profile_id: profileId });
};

export const phoneNumberCountries: Action = async ({ supabaseClient }) => {
  const countries = await listPurchasableCountries(supabaseClient);
  return jsonResponse({
    success: true,
    countries: countries.map((c) => ({ ...c, monthly_credits: recurringCredits(c.monthlyCents / 100, 1) })),
  });
};

export const phoneNumberKycLink: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const wsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(wsId);
  await requireWorkspaceManager(wsId, 'start a number verification');
  const country = String(requestBody.country ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new HttpError(400, 'country is required');
  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);
  await assertOwnProfile(supabaseClient, wsId, profileId);
  const res = await zernioApi('POST', '/phone-numbers/kyc/share', {
    profileId,
    country,
    ...(requestBody.areaCode ? { areaCode: String(requestBody.areaCode) } : {}),
    language: 'en',
  });
  const data = res?.data ?? res;
  if (!data?.url) throw new HttpError(502, 'Zernio did not return a verification link');
  return jsonResponse({ success: true, url: data.url, expires_at: data.expiresAt ?? null });
};

export const purchaseNumber: Action = async ({ supabaseClient, auth, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const { country, numberType, areaCode, wantsSms, purchaseIntentId } = requestBody;
  const wsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(wsId);

  await requireWorkspaceManager(wsId, 'buy a number');
  if (!auth.userId) throw new HttpError(400, 'A signed-in owner or admin is needed to pay for the number');

  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);
  await assertOwnProfile(supabaseClient, wsId, profileId);

  const offer = (await listPurchasableCountries(supabaseClient))
    .find((c) => c.code === String(country ?? '').trim().toUpperCase());
  if (!offer) throw new HttpError(400, 'Numbers are not offered for that country.');
  const quotedCredits = recurringCredits(offer.monthlyCents / 100, 1);
  const month = periodMonth(new Date());

  const { data: debitData, error: debitErr } = await supabaseClient.rpc('debit_credits', {
    p_user_id: auth.userId,
    p_amount: quotedCredits,
    p_operation_type: 'phone_number_first_month',
    p_description: `WhatsApp number (${offer.code}): ${month.slice(0, 7)}`,
    p_metadata: { country: offer.code, monthly_cents: offer.monthlyCents, month },
    p_workspace_id: wsId,
  });
  const debit = Array.isArray(debitData) ? debitData[0] : debitData;
  if (debitErr || !debit?.success) {
    throw new HttpError(402, debit?.error_message ?? `Not enough credits: the first month is ${quotedCredits} credits.`);
  }
  const refund = async (reason: string, amount = quotedCredits) => {
    if (!(amount > 0)) return;
    const { error } = await supabaseClient.rpc('refund_credits', {
      p_user_id: auth.userId,
      p_amount: amount,
      p_operation_type: 'phone_number_first_month_refund',
      p_description: `Refund: WhatsApp number not provisioned (${reason})`,
      p_metadata: { country: offer.code, reason },
      p_workspace_id: wsId,
    });
    if (error) console.error('[messaging-api] first-month refund FAILED', wsId, error.message);
  };

  let outcome: Awaited<ReturnType<typeof purchasePhoneNumber>>;
  try {
    outcome = await purchasePhoneNumber(supabaseClient, {
      profileId,
      country,
      numberType,
      areaCode,
      wantsSms: Boolean(wantsSms),
      connectWhatsapp: true,
      wantsWhatsapp: true,
      purchaseIntentId,
    });
  } catch (err) {
    await refund('purchase refused');
    const status = (err as { status?: number })?.status;
    const text = err instanceof Error ? err.message : String(err);
    if (status === 402) {
      throw new HttpError(402, 'Zernio has no payment method on file. Add one in the Zernio dashboard before buying a number.');
    }
    if (status === 409 && /VELOCITY/i.test(text)) {
      throw new HttpError(409, 'Zernio blocked this as a duplicate purchase within 10 minutes. Wait, or confirm you really want a second number.');
    }
    if (status === 409) {
      throw new HttpError(409, 'That area code has no numbers available right now — try another, or drop the area code.');
    }
    throw err;
  }

  if (outcome.kind !== 'done') {
    // Nothing exists yet (KYC or checkout pending). The first month is charged when the
    // number activates (zernio-webhook-handler), never for a number that may not arrive.
    await refund(outcome.kind);
    return jsonResponse({ success: true, workspace_id: wsId, profile_id: profileId, charged_credits: 0, ...outcome });
  }

  const { errors: attributionErrors } = await attributeProfileNumbers(supabaseClient, wsId, profileId, auth.userId);
  const { claimed, error: claimErr } = outcome.numberId && !outcome.alreadyPurchased
    ? await claimFirstMonth(supabaseClient, wsId, [outcome.numberId], month)
    : { claimed: [] as ClaimedNumber[], error: undefined };
  if (claimErr) attributionErrors.push(`first month not recorded: ${claimErr}`);
  let charged = 0;
  if (!claimed.length) {
    await refund(outcome.alreadyPurchased ? 'already purchased under this intent' : 'first month already paid or number not recorded');
  } else {
    const actual = firstMonthCredits(claimed);
    charged = actual;
    if (actual < quotedCredits) {
      await refund('priced below the country rate', Math.round((quotedCredits - actual) * 100) / 100);
    } else if (actual > quotedCredits) {
      const { data: extra, error: extraErr } = await supabaseClient.rpc('debit_credits', {
        p_user_id: auth.userId,
        p_amount: Math.round((actual - quotedCredits) * 100) / 100,
        p_operation_type: 'phone_number_first_month',
        p_description: `WhatsApp number (${offer.code}): difference to its own monthly price`,
        p_metadata: { country: offer.code, month },
        p_workspace_id: wsId,
      });
      const extraRow = Array.isArray(extra) ? extra[0] : extra;
      if (extraErr || !extraRow?.success) {
        charged = quotedCredits;
        attributionErrors.push('the number costs more than the country rate and the difference could not be charged');
      }
    }
  }
  return jsonResponse({
    success: true,
    workspace_id: wsId,
    profile_id: profileId,
    charged_credits: charged,
    ...outcome,
    ...(attributionErrors.length
      ? {
          warning: 'The number was purchased but could not be fully recorded against this workspace '
            + 'for billing. Fix the workspace_phone_numbers row before the next invoice.',
          attribution_errors: attributionErrors,
        }
      : {}),
  });
};

export const releaseNumber: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const { phoneNumberId } = requestBody;
  if (!phoneNumberId) throw new HttpError(400, 'phoneNumberId is required');
  const wsId = await requireWorkspace(requestBody.workspaceId);
  await requireMessaging(wsId);

  await requireWorkspaceManager(wsId, 'give up a number');

  const profileId = await resolveWorkspaceProfile(supabaseClient, wsId);
  await assertOwnProfile(supabaseClient, wsId, profileId);

  const owned = await listPhoneNumbers(supabaseClient, profileId);
  const target = owned.find((n) => n.id === phoneNumberId);
  if (!target) throw new HttpError(404, 'No such phone number on this workspace');
  if (target.broughtYourOwn) {
    throw new HttpError(400, 'This is a number you connected yourself, not one bought here. Disconnect the WhatsApp channel instead of releasing it.');
  }

  const released = await releasePhoneNumber(supabaseClient, phoneNumberId);
  const { error: releaseRowErr } = await supabaseClient
    .from('workspace_phone_numbers')
    .update({ status: 'released', released_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('zernio_number_id', phoneNumberId)
    .eq('workspace_id', wsId);
  if (releaseRowErr) {
    console.error('[messaging-api] release bookkeeping FAILED', phoneNumberId, releaseRowErr);
  }
  const { error: channelErr } = await supabaseClient
    .from('messaging_channels')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('workspace_id', wsId)
    .eq('sender_id', target.phoneNumber);
  if (channelErr) console.error('[messaging-api] released number is still switched on', phoneNumberId, channelErr);

  return jsonResponse({
    success: true,
    ...released,
    ...(releaseRowErr
      ? {
          warning: 'The number was released at Zernio but the local record was not updated, '
            + 'so billing for it will continue. Run reconcile-phone-numbers.',
          bookkeeping_error: releaseRowErr.message,
        }
      : {}),
  });
};
