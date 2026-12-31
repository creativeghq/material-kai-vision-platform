/** Runs automations: an event that matches them, a person pressing Run or Test, an approved email, or a delay that ended. */
import { createClient } from '@supabase/supabase-js';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, isCronAuthorized } from '../_shared/auth.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/http.ts';
import { ensureZernioSecrets } from '../_shared/zernio.ts';
import { handleTriggerEvent } from './events.ts';
import { handleDecideMatch } from './mailRules.ts';
import { handleExecuteFlow, handleResumeWaits } from './runs.ts';

Deno.serve(withApiLogging('flow-engine', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const auth = await authenticate(req);
    const { action, ...body } = await req.json().catch(() => { throw new HttpError(400, 'Invalid JSON body'); });

    // Database triggers and the job engine send the cron secret, which outlives a rotated service key.
    const cron = isCronAuthorized(req);
    if (!auth.success && !((action === 'trigger-event' || action === 'resume-waits') && cron)) {
      return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
    }
    const callerTrusted = auth.level === 'secret' || cron;
    const needsUser = () => jsonResponse({ success: false, error: 'User auth required' }, 401);

    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    await ensureZernioSecrets(supabase);

    switch (action) {
      case 'execute-flow':
        return await handleExecuteFlow(supabase, body, false, auth.userId || 'system', { trusted: callerTrusted, callerUserId: auth.userId ?? null });

      case 'test-flow':
        if (!auth.userId) return needsUser();
        return await handleExecuteFlow(supabase, body, true, auth.userId, { trusted: callerTrusted, callerUserId: auth.userId });

      case 'trigger-event':
        return await handleTriggerEvent(supabase, body, auth, req);

      case 'decide-match':
        if (!auth.userId) return needsUser();
        return await handleDecideMatch(supabase, body, auth.userId);

      case 'resume-waits':
        if (!callerTrusted) return jsonResponse({ success: false, error: 'Forbidden' }, 403);
        return await handleResumeWaits(supabase);

      default:
        return jsonResponse({ success: false, error: `Unknown action: ${action}` }, 400);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    console.error('Flow engine error:', message);
    return jsonResponse({ success: false, error: message }, 500);
  }
}));
