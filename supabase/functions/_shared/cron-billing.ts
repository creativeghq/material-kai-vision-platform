/** Cron credit metering (client side of public.cron_charge_workspace). */
// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

import { captureMessage } from './sentry.ts';

export interface CronChargeResult {
  allowed: boolean;
  charged: number;
  status: 'active' | 'paused_insufficient_credits' | string;
  justPaused: boolean;   // transitioned active → paused this call (surface/notify once)
  justResumed: boolean;  // transitioned paused → active this call (owner topped up)
}

export async function chargeCronWorkspace(
  supabase: SupabaseLike,
  workspaceId: string,
  cronKey: string,
  opts: { units?: number; description?: string; failClosed?: boolean } = {},
): Promise<CronChargeResult> {
  if (!workspaceId) {
    // No workspace to bill → treat as free pass (caller decides what to do with orphan work).
    return { allowed: true, charged: 0, status: 'active', justPaused: false, justResumed: false };
  }
  try {
    const { data, error } = await supabase.rpc('cron_charge_workspace', {
      p_workspace_id: workspaceId,
      p_cron_key: cronKey,
      p_units: opts.units ?? 1,
      p_description: opts.description ?? null,
    });
    if (error) {
      return billingFailed(cronKey, workspaceId, error.message, opts.failClosed);
    }
    const row = Array.isArray(data) ? data[0] : data;
    return {
      allowed: row?.allowed !== false,
      charged: Number(row?.charged ?? 0),
      status: row?.status ?? 'active',
      justPaused: !!row?.just_paused,
      justResumed: !!row?.just_resumed,
    };
  } catch (e) {
    return billingFailed(cronKey, workspaceId, e instanceof Error ? e.message : String(e), opts.failClosed);
  }
}

/** A charge that could not be recorded. Paid work (an upstream the platform pays for) passes
 *  `failClosed` and is refused with status `billing_unavailable`; free work runs unmetered and
 *  is reported, with a stable fingerprint so a persistent break is one issue, not a flood. */
function billingFailed(cronKey: string, subject: string, message: string, failClosed?: boolean): CronChargeResult {
  console.error(`[cron-billing] ${cronKey}/${subject} charge failed (${failClosed ? 'failing closed' : 'failing open'}):`, message);
  void captureMessage(
    failClosed ? 'cron billing unavailable — paid work refused' : 'cron billing failed open — work ran unmetered',
    'warning',
    {
      tags: { subsystem: 'cron-billing', cron_key: cronKey },
      extra: { subject, error: message },
      fingerprint: ['cron-billing', failClosed ? 'fail-closed' : 'fail-open'],
    },
  );
  return failClosed
    ? { allowed: false, charged: 0, status: 'billing_unavailable', justPaused: false, justResumed: false }
    : { allowed: true, charged: 0, status: 'active', justPaused: false, justResumed: false };
}

/** Refund a workspace cron charge when the work turned out to be impossible.
 *
 *  Invariant #10 requires the debit BEFORE the upstream call, which means some charges land for
 *  work that then cannot run — a precondition checked downstream, a provider outage. Without a
 *  refund path those become a standing daily charge for nothing.
 *  Best-effort: a failed refund must never break the cron. */
export async function refundCronWorkspace(
  supabase: SupabaseLike,
  workspaceId: string,
  cronKey: string,
  amount: number,
  description?: string,
): Promise<boolean> {
  if (!workspaceId || !(amount > 0)) return false;
  try {
    const { data, error } = await supabase.rpc('cron_refund_workspace', {
      p_workspace_id: workspaceId,
      p_cron_key: cronKey,
      p_amount: amount,
      p_description: description ?? null,
    });
    if (error) {
      console.error(`[cron-billing] ${cronKey}/${workspaceId} refund failed:`, error.message);
      return false;
    }
    return data === true;
  } catch (e) {
    console.error(`[cron-billing] ${cronKey}/${workspaceId} refund threw:`, e);
    return false;
  }
}

/** Charge a USER's personal balance for a cron whose subject has no workspace (e.g. a personal
 *  saved search). Fails open on error unless `failClosed`. */
export async function chargeCronUser(
  supabase: SupabaseLike,
  userId: string,
  cronKey: string,
  opts: { units?: number; description?: string; failClosed?: boolean } = {},
): Promise<{ allowed: boolean; charged: number; status?: string }> {
  if (!userId) return { allowed: true, charged: 0 };
  try {
    const { data, error } = await supabase.rpc('cron_charge_user', {
      p_user_id: userId, p_cron_key: cronKey, p_units: opts.units ?? 1, p_description: opts.description ?? null,
    });
    if (error) return billingFailed(cronKey, `user:${userId}`, error.message, opts.failClosed);
    const row = Array.isArray(data) ? data[0] : data;
    return { allowed: row?.allowed !== false, charged: Number(row?.charged ?? 0) };
  } catch (e) {
    return billingFailed(cronKey, `user:${userId}`, e instanceof Error ? e.message : String(e), opts.failClosed);
  }
}

/** Personal-wallet twin of `refundCronWorkspace`, for the ownerless/workspaceless charge path.
 *  There is no `cron_refund_user` RPC — a user charge is a plain credit debit, so its refund is a
 *  plain `refund_credits`. Best-effort: a failed refund must never break the caller. */
export async function refundCronUser(
  supabase: SupabaseLike,
  userId: string,
  cronKey: string,
  amount: number,
  description?: string,
): Promise<boolean> {
  if (!userId || !(amount > 0)) return false;
  try {
    const { error } = await supabase.rpc('refund_credits', {
      p_user_id: userId,
      p_amount: amount,
      p_operation_type: `cron_${cronKey}_refund`,
      p_description: description ?? `Refund — ${cronKey}`,
      p_metadata: { cron_key: cronKey, refund: true },
      p_workspace_id: null,
    });
    if (error) {
      console.error(`[cron-billing] user ${cronKey}/${userId} refund failed:`, error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`[cron-billing] user ${cronKey}/${userId} refund threw:`, e);
    return false;
  }
}
