/** WhatsApp through Zernio (Meta Cloud API): sending, numbers, forms, billing and history. One POST endpoint, one `action` per request. */
import { createClient } from '@supabase/supabase-js';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { notConfiguredResponse } from '../_shared/api-provider-errors.ts';
import { authenticate, callerIsPlatformOperator, isAdminAccess } from '../_shared/auth.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/http.ts';
import { ensureZernioSecrets, zernioKey } from '../_shared/zernio.ts';
import { createContext, Refused, type Action } from './lib/context.ts';
import { generateAvatarCast, syncAvatars } from './actions/avatars.ts';
import {
  billChannelsMonthly, planStatus, reconcilePhoneNumbers, reconcileWhatsappCosts, retryCharges, setChannelSeats, setWhatsappRate,
} from './actions/billing.ts';
import {
  channelHealth, connectWhatsapp, connectWhatsappCallback, connectWhatsappOauth, setChannelReadReceipts, syncChannels,
} from './actions/connect.ts';
import { whatsappFormPreview, whatsappFormPublish, whatsappFormRetire, whatsappFormSave } from './actions/forms.ts';
import { backfillInbox, repairAttachments } from './actions/history.ts';
import {
  listNumbers, phoneNumberCountries, phoneNumberKycLink, purchaseNumber, releaseNumber, searchPhoneNumbers,
} from './actions/numbers.ts';
import { getSettings, registerWebhook, updateSettings, webhookStatus, zernioProbe } from './actions/platform.ts';
import { accountInfo, analytics, channels, inboxAnalytics, logs, templates } from './actions/reading.ts';
import { openWhatsappThread, send, sendBulk } from './actions/send.ts';
import { createWhatsappTemplate, whatsappTemplates } from './actions/templates.ts';

const ACTIONS: Record<string, Action> = {
  'open-whatsapp-thread': openWhatsappThread,
  'send': send,
  'send-bulk': sendBulk,
  'connect-whatsapp': connectWhatsapp,
  'connect-whatsapp-oauth': connectWhatsappOauth,
  'connect-whatsapp-callback': connectWhatsappCallback,
  'sync-channels': syncChannels,
  'channel-health': channelHealth,
  'set-channel-read-receipts': setChannelReadReceipts,
  'search-phone-numbers': searchPhoneNumbers,
  'list-phone-numbers': listNumbers,
  'phone-number-countries': phoneNumberCountries,
  'phone-number-kyc-link': phoneNumberKycLink,
  'purchase-phone-number': purchaseNumber,
  'release-phone-number': releaseNumber,
  'whatsapp-form-save': whatsappFormSave,
  'whatsapp-form-publish': whatsappFormPublish,
  'whatsapp-form-retire': whatsappFormRetire,
  'whatsapp-form-preview': whatsappFormPreview,
  'whatsapp-templates': whatsappTemplates,
  'create-whatsapp-template': createWhatsappTemplate,
  'channels': channels,
  'templates': templates,
  'logs': logs,
  'analytics': analytics,
  'inbox-analytics': inboxAnalytics,
  'account-info': accountInfo,
  'repair-attachments': repairAttachments,
  'backfill-inbox': backfillInbox,
  'sync-avatars': syncAvatars,
  'generate-avatar-cast': generateAvatarCast,
  'retry-failed-charges': retryCharges,
  'bill-channels-monthly': billChannelsMonthly,
  'set-channel-seats': setChannelSeats,
  'set-whatsapp-rate': setWhatsappRate,
  'reconcile-whatsapp-costs': reconcileWhatsappCosts,
  'reconcile-phone-numbers': reconcilePhoneNumbers,
  'plan-status': planStatus,
  'webhook-status': webhookStatus,
  'register-webhook': registerWebhook,
  'get-settings': getSettings,
  'update-settings': updateSettings,
  'zernio-probe': zernioProbe,
};

const PLATFORM_ACTIONS = new Set([
  'reconcile-phone-numbers', 'reconcile-whatsapp-costs', 'set-whatsapp-rate',
  'bill-channels-monthly', 'set-channel-seats', 'update-settings', 'register-webhook',
  'plan-status', 'webhook-status', 'get-settings',
]);

Deno.serve(withApiLogging('messaging-api', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const supabaseClient = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const auth = await authenticate(req);
    if (!auth.success) throw new HttpError(401, auth.error || 'Unauthorized');

    await ensureZernioSecrets(supabaseClient);
    if (!zernioKey()) {
      return notConfiguredResponse(
        {
          provider: 'Zernio',
          envVarHint: 'Set ZERNIO_API_KEY on the host, or paste it',
          settingsPath: '/admin/modules/messaging/settings → Keys',
        },
        corsHeaders,
      );
    }

    const requestBody = req.method === 'POST'
      ? await req.json().catch(() => { throw new HttpError(400, 'Invalid JSON body'); })
      : {};
    const action = String(requestBody?.action ?? '');
    if (!Object.hasOwn(ACTIONS, action)) throw new HttpError(400, `Unknown action: ${action}`);
    if (PLATFORM_ACTIONS.has(action) && !isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
      return jsonResponse({ error: 'Platform operator access required' }, 403);
    }
    return await ACTIONS[action](createContext(supabaseClient, auth, requestBody));
  } catch (error) {
    if (error instanceof Refused) return error.response;
    if (error instanceof HttpError) throw error;
    console.error('Messaging API error:', error);
    const message = (error as { message?: string } | null)?.message;
    return jsonResponse({ success: false, error: message || 'Unknown error' }, 500);
  }
}));
