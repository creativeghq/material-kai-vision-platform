// asset-service-reminders-cron — the reminder half of the installed base (#343).

import { createClient } from '@supabase/supabase-js';
import type { DbClient } from '../_shared/supabase-client.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { isCronAuthorized } from '../_shared/auth.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { captureException } from '../_shared/sentry.ts';

const BATCH = 200;
/** Look no further ahead than this for warranties; the longest sane reminder offset. */
const WARRANTY_HORIZON_DAYS = 400;
const MAX_PAGES = 25;

interface DueRow {
  event_id: string;
  workspace_id: string;
  due_on: string;
  reminded_at: string | null;
  overdue_reminded_at: string | null;
  is_overdue: boolean;
  days_until_due: number;
  is_within_lead_time: boolean;
  plan_title: string;
  instructions: string | null;
  lead_days: number;
  assignee_user_id: string | null;
  notify_internal: boolean;
  notify_customer: boolean;
  asset_id: string;
  asset_name: string;
  serial_number: string | null;
  location_note: string | null;
  project_id: string | null;
  customer_company_id: string | null;
  customer_contact_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  project_name: string | null;
}

interface WarrantyRow {
  id: string;
  workspace_id: string;
  asset_id: string;
  kind: string;
  policy_number: string | null;
  ends_on: string;
  remind_days_before: number[] | null;
  reminded_at: Record<string, string> | null;
}

const TIME_ZONE = 'Europe/Athens';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date());
const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Where the reminder sends you: the customer's CRM record, on its Equipment tab. Guarded by
 * deepLinkTargets.test.ts, which fails the build on an action_url that matches no declared
 * route — a notification whose link goes nowhere is worse than no notification.
 */
function assetActionUrl(companyId: string | null, contactId: string | null): string {
  if (companyId) return `/crm/companies/${companyId}?tab=warranties`;
  if (contactId) return `/crm/contacts/${contactId}?tab=warranties`;
  return '/crm';
}

/** The subset of `userIds` that are ACTIVE members of `workspaceId`. */
async function activeMembers(db: DbClient, workspaceId: string, userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const { data, error } = await db.from('workspace_members')
    .select('user_id')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .in('user_id', [...new Set(userIds)]);
  if (error) throw error;
  return [...new Set((data ?? []).map((m: { user_id: string }) => m.user_id))];
}

/**
 * Who hears about this? The plan's assignee if it has one, else whoever is marked responsible
 * for the customer in CRM, else the workspace's owners/admins — each only while an ACTIVE member
 * of the row's own workspace. The owner/admin fallback is unconditional so a reminder never
 * fires into nothing.
 */
async function resolveRecipients(
  db: DbClient,
  workspaceId: string,
  assigneeUserId: string | null,
  companyId: string | null,
  contactId: string | null,
): Promise<string[]> {
  if (assigneeUserId) {
    const ids = await activeMembers(db, workspaceId, [assigneeUserId]);
    if (ids.length > 0) return ids;
  }

  if (companyId || contactId) {
    const table = companyId ? 'crm_companies' : 'crm_contacts';
    const { data, error } = await db.from(table)
      .select('responsible_sales_user_ids')
      .eq('id', companyId || contactId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error) throw error;
    const ids = await activeMembers(
      db, workspaceId, (data as { responsible_sales_user_ids?: string[] } | null)?.responsible_sales_user_ids ?? []);
    if (ids.length > 0) return ids;
  }

  const { data: members, error } = await db.from('workspace_members')
    .select('user_id')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .in('role', ['owner', 'admin']);
  if (error) throw error;
  return [...new Set((members ?? []).map((m: { user_id: string }) => m.user_id))];
}

Deno.serve(withApiLogging('asset-service-reminders-cron', async (req: Request) => {
  await bootstrapForFunction();
  if (!isCronAuthorized(req)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }

  const db = createClient(
    Deno.env.get('SUPABASE_URL') || '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  ) as DbClient;

  const nowIso = new Date().toISOString();
  const day = today();
  let serviceDue = 0, serviceOverdue = 0, warrantyExpiring = 0, failed = 0;

  // ── Service occurrences ───────────────────────────────────────────────────
  // Read whole before anything is stamped: stamping a row takes it out of this filter.
  const dueRows: DueRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await db
      .from('customer_asset_service_due')
      .select('*')
      .eq('is_within_lead_time', true)
      .or('and(is_overdue.eq.true,overdue_reminded_at.is.null),and(is_overdue.eq.false,reminded_at.is.null)')
      .order('due_on', { ascending: true })
      .order('event_id', { ascending: true })
      .range(page * BATCH, page * BATCH + BATCH - 1);
    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      });
    }
    dueRows.push(...((data ?? []) as DueRow[]));
    if ((data ?? []).length < BATCH) break;
  }

  for (const row of dueRows) {
    const overdue = row.is_overdue;
    // An occurrence that went overdue without ever being reminded gets the overdue event only —
    // a "due soon" reminder for a date already in the past reads as a bug to the person getting it.
    const kind = overdue ? 'overdue' : 'due';
    if (kind === 'due' && row.reminded_at) continue;
    if (kind === 'overdue' && row.overdue_reminded_at) continue;

    try {
      const recipients = row.notify_internal
        ? await resolveRecipients(db, row.workspace_id, row.assignee_user_id, row.customer_company_id, row.customer_contact_id)
        : [];

      const where = [row.customer_name, row.project_name, row.location_note].filter(Boolean).join(' · ');
      const title = overdue
        ? `Overdue: ${row.plan_title} — ${row.asset_name}`
        : `Service due: ${row.plan_title} — ${row.asset_name}`;
      const bodyText = overdue
        ? `${row.plan_title} on ${row.asset_name} was due ${row.due_on}${where ? ` (${where})` : ''}.`
        : `${row.plan_title} on ${row.asset_name} is due ${row.due_on}${where ? ` (${where})` : ''}.`;

      // One event per recipient. The flow mails the customer on `notify_customer`, so only ONE of
      // them may carry it, or the customer gets the same email once per colleague.
      const base = {
        workspace_id: row.workspace_id,
        type: overdue ? 'warning' : 'info',
        title,
        body: bodyText,
        action_url: assetActionUrl(row.customer_company_id, row.customer_contact_id),
        event_id: row.event_id,
        asset_id: row.asset_id,
        asset_name: row.asset_name,
        serial_number: row.serial_number,
        plan_title: row.plan_title,
        instructions: row.instructions,
        due_on: row.due_on,
        days_until_due: row.days_until_due,
        location_note: row.location_note,
        customer_name: row.customer_name,
        customer_email: row.customer_email,
        customer_company_id: row.customer_company_id,
        customer_contact_id: row.customer_contact_id,
        project_id: row.project_id,
        project_name: row.project_name,
      };

      const eventType = overdue ? 'asset.service_overdue' : 'asset.service_due';
      let ok = true;
      if (recipients.length > 0) {
        let sent = 0;
        for (const uid of recipients) {
          const res = await emitFlowEvent(eventType, {
            ...base, user_id: uid, notify_customer: row.notify_customer && sent === 0,
          });
          if (res === null) failed++; else sent++;
        }
        ok = sent > 0;
      } else if (row.notify_customer && row.customer_email) {
        // Customer-only plan: still emit, with no internal recipient.
        const res = await emitFlowEvent(eventType, { ...base, user_id: null, notify_customer: true });
        if (res === null) ok = false;
      } else {
        // Nothing to tell anyone. Stamp it so it does not spin every tick forever.
        ok = true;
      }

      if (!ok) { failed++; continue; }

      // An occurrence that went overdue before anyone was told never gets a "due soon" event, so
      // `reminded_at` would stay null forever — and ops.asset_reminders_silent_zero looks for
      // exactly that, so every such row would raise a false alarm about a cron that in fact did
      // its job. Stamp both on the overdue path, keeping the original timestamp when there is one.
      const { error: stampErr } = await db.from('customer_asset_service_events')
        .update(overdue
          ? { overdue_reminded_at: nowIso, reminded_at: row.reminded_at ?? nowIso }
          : { reminded_at: nowIso })
        .eq('id', row.event_id);
      if (stampErr) throw stampErr;
      if (overdue) serviceOverdue++; else serviceDue++;
    } catch (err) {
      failed++;
      await captureException(err as Error, { tags: { fn: 'asset-service-reminders-cron', half: 'service' } });
    }
  }

  // ── Warranties ────────────────────────────────────────────────────────────
  // Paged, not a single first page: rows whose every window is already stamped sort first and
  // would otherwise starve the ones still owed a reminder.
  const warranties: WarrantyRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await db
      .from('customer_asset_warranties')
      .select('id, workspace_id, asset_id, kind, policy_number, ends_on, remind_days_before, reminded_at')
      .gte('ends_on', day)
      .lte('ends_on', addDays(day, WARRANTY_HORIZON_DAYS))
      .order('ends_on', { ascending: true })
      .order('id', { ascending: true })
      .range(page * BATCH, page * BATCH + BATCH - 1);
    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      });
    }
    warranties.push(...((data ?? []) as WarrantyRow[]));
    if ((data ?? []).length < BATCH) break;
  }

  for (const w of warranties) {
    const offsets = (w.remind_days_before ?? []).filter((n) => Number.isFinite(n) && n >= 0);
    const sent = w.reminded_at ?? {};
    // Largest offset first: if several windows opened at once (a warranty added late, say),
    // the customer gets one reminder at the earliest applicable notice, not a burst of four.
    const pending = offsets
      .filter((n) => sent[String(n)] === undefined && day >= addDays(w.ends_on, -n))
      .sort((a, b) => b - a);
    if (pending.length === 0) continue;

    try {
      const { data: asset, error: assetErr } = await db.from('customer_assets')
        .select('id, name, customer_company_id, customer_contact_id, project_id, status')
        .eq('id', w.asset_id).eq('workspace_id', w.workspace_id).maybeSingle();
      if (assetErr) throw assetErr;
      const a = asset as {
        name?: string; customer_company_id?: string | null; customer_contact_id?: string | null;
        project_id?: string | null; status?: string;
      } | null;
      if (!a || a.status !== 'active') continue;

      const recipients = await resolveRecipients(
        db, w.workspace_id, null, a.customer_company_id ?? null, a.customer_contact_id ?? null,
      );
      const daysLeft = Math.round(
        (new Date(w.ends_on + 'T00:00:00Z').getTime() - new Date(day + 'T00:00:00Z').getTime()) / 86_400_000,
      );

      const base = {
        workspace_id: w.workspace_id,
        type: 'warning',
        title: `Warranty expiring: ${a.name ?? 'equipment'}`,
        body: `The ${w.kind} warranty on ${a.name ?? 'this equipment'} ends ${w.ends_on} (${daysLeft} days).`,
        action_url: assetActionUrl(a.customer_company_id ?? null, a.customer_contact_id ?? null),
        warranty_id: w.id,
        asset_id: w.asset_id,
        asset_name: a.name ?? null,
        kind: w.kind,
        policy_number: w.policy_number,
        ends_on: w.ends_on,
        days_until_expiry: daysLeft,
        customer_company_id: a.customer_company_id ?? null,
        customer_contact_id: a.customer_contact_id ?? null,
        project_id: a.project_id ?? null,
      };

      let delivered = 0;
      for (const uid of recipients) {
        const res = await emitFlowEvent('asset.warranty_expiring', { ...base, user_id: uid });
        if (res === null) failed++; else delivered++;
      }
      const ok = delivered > 0 || recipients.length === 0;
      if (!ok) { failed++; continue; }

      // Stamp EVERY offset that has already opened, not just the one we sent for — otherwise
      // a 60/30/7 warranty added at day 45 would fire again tomorrow for the 30-day window.
      const stamp: Record<string, string> = { ...sent };
      for (const n of pending) stamp[String(n)] = nowIso;
      // The reminder has ALREADY been sent at this point, so the stamp is the only record that
      // stops it sending again. supabase-js resolves rather than throwing on an RLS denial, so a
      // discarded result here means the row stays unstamped, the next run re-sends, and the
      // customer is emailed on every tick — while this loop counts it a success either way.
      const { error: stampErr } = await db.from('customer_asset_warranties')
        .update({ reminded_at: stamp }).eq('id', w.id);
      if (stampErr) throw stampErr;
      warrantyExpiring++;
    } catch (err) {
      failed++;
      await captureException(err as Error, { tags: { fn: 'asset-service-reminders-cron', half: 'warranty' } });
    }
  }

  return new Response(
    JSON.stringify({
      success: true,
      scanned_due: dueRows.length,
      scanned_warranties: warranties.length,
      serviceDue, serviceOverdue, warrantyExpiring, failed,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}));
