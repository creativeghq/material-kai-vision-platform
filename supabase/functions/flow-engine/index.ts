/**
 * Flow Engine Edge Function
 *
 * Executes workflow automations by walking the xyflow graph definition.
 * Actions:
 * - execute-flow: Run a flow with trigger data
 * - test-flow: Dry-run (actions resolve templates but don't fire)
 * - trigger-event: Auto-dispatch from DB triggers (Phase 4)
 */

import { normaliseCompanyTypes, normaliseKeywords, renderCompanySearch } from '../_shared/b2b-company-query.ts';
import { callClaudeMessages } from '../_shared/ai-client.ts';
import { loadVocabulary } from '../_shared/vocabularies.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { jsonResponse } from '../_shared/http.ts';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, isCronAuthorized, userCanAccessWorkspace, type AuthResult, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { resolveHtmlTemplate } from '../_shared/flow-html-template.ts';
import { debitExternalServiceCredits, checkCreditBalance } from '../_shared/credit-utils.ts';
import { priceWhatsAppMessage } from '../_shared/whatsapp-rates.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
// One answer to "which sender does this workspace use" (#357 AE-1).
import { resolveWorkspaceEmailSender } from '../_shared/email-sender.ts';
// Invariant 7 — a config-supplied URL this runtime will fetch (#357 AE-10).
import { assertSafeUrl } from '../_shared/ssrf-guard.ts';
import { ensureZernioSecrets, sendCommentPrivateReply, sendSocialCommentReply } from '../_shared/zernio.ts';
import { assertSameWorkspace } from '../_shared/same-workspace.ts';
import { FLOW_RUNNABLE_EDGE_FUNCTION_NAMES } from '../_shared/flowEdgeFunctions.generated.ts';
import { fileSupplierDocument, forwardMessage, labelMessage, type MailActionScope } from '../_shared/mail-actions.ts';
import { OFFERED_EMAIL_PROVIDER_NAMES } from '../_shared/emailProviders.generated.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

// TYPES

interface FlowNode {
  id: string;
  type: 'triggerNode' | 'conditionNode' | 'actionNode';
  position: { x: number; y: number };
  data: {
    label: string;
    description?: string;
    category: 'trigger' | 'condition' | 'action';
    triggerType?: string;
    conditionType?: string;
    actionType?: string;
    config: Record<string, unknown>;
  };
}

interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
}

interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: { x: number; y: number; zoom: number };
}

interface ExecutionContext {
  trigger: { data: Record<string, unknown> };
  [nodeId: string]: unknown;
}

/**
 * The owning scope of the flow currently executing. Threaded from the flow row down
 * to each action so tenant flows resolve the workspace's OWN Resend (BYOK) sender and the
 * per-workspace daily cap, while operator/global flows send as the platform (unmetered),
 * exactly as system/transactional mail does today.
 */
interface FlowScope {
  flowId?: string;
  workspaceId: string | null;
  isGlobal: boolean;
  /** The flow owner (flows.created_by) — the acting user for workspace-pool debits when a
   *  tenant flow runs off a 'system' trigger (no real acting user). */
  ownerUserId: string | null;
  /** flows.trigger_type: a raw {{{x}}} in an email body is honoured only when this is a server-only event. */
  triggerType?: string;
  /** Set when the server raised the event: a person's own `trigger_data` may not point an action at somebody's mail. */
  mail?: MailActionScope;
  /** Delivery channels the EVENT's workspace has muted on this (global) flow — see
   *  `workspace_flow_preferences`. Empty/absent means deliver everything, which is the
   *  platform default. Applied in executeAction, the one place every action passes through. */
  mutedActions?: Set<string>;
}

// Every TENANT flow RUN costs a base fee (billed to the workspace credit pool),
// plus any per-action external/AI cost. Operator/global flows and test runs are free.
// 1 credit = $0.01 in this system, so $0.20 = 20 credits.
const FLOW_RUN_BASE_CREDITS = 20;

/**
 * Resolve who/what to bill for an action-level debit. Returns null when the run must not be
 * charged (operator/global/system flows — same as today). For a real user run, bill that user
 * (+ their workspace pool if known). For a tenant flow fired by a 'system' trigger, bill the
 * flow owner against the flow's workspace pool.
 */
/** Does this workspace have a usable BYOK Resend sender? */
async function workspaceHasByok(supabase: DbClient, workspaceId: string): Promise<boolean> {
  const sender = await resolveWorkspaceEmailSender(supabase, workspaceId);
  return sender.source === 'workspace';
}

/** Global platform admin/super_admin — allowed to run operator (is_global) flows on demand. */
async function isPlatformAdmin(supabase: DbClient, userId: string): Promise<boolean> {
  const { data } = await supabase
    .from('user_profiles')
    .select('roles!user_profiles_role_id_fkey(name)')
    .eq('user_id', userId)
    .maybeSingle();
  const role = (data as { roles?: { name?: string } } | null)?.roles?.name;
  return role === 'admin' || role === 'super_admin';
}

/** Strict: an ACTIVE member of this workspace. No platform-admin bypass — a tenant flow addresses its own people only. */
async function isActiveWorkspaceMember(supabase: DbClient, userId: string, workspaceId: string): Promise<boolean> {
  if (!UUID_RE.test(userId)) return false;
  const { data, error } = await supabase
    .from('workspace_members')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw new Error(`Could not verify workspace membership: ${error.message}`);
  return !!data;
}

/** A real uuid to stamp as `created_by`: the acting user, else the flow owner — never 'system'. */
function flowActorId(userId: string | undefined, scope: FlowScope | undefined): string | null {
  if (isRealUserId(userId)) return userId!;
  return scope?.ownerUserId && isRealUserId(scope.ownerUserId) ? scope.ownerUserId : null;
}

// Flat charge for the web_search / perplexity_search action (Anthropic Haiku + web_search
// server-tool surcharge, max_uses=5 ≈ $0.05 + tokens → ~$0.08 billed → ~8 credits). Debited
// up front on tenant flows and refunded on failure; operator/global flows stay free.
const FLOW_WEB_SEARCH_COST = 8;

// Preflight affordability gate for an ext-service flow action: block a 0-credit tenant flow
// owner BEFORE the paid upstream call. Operator/global flows resolve to null → not gated.
// Returns an error string when the caller can't afford `serviceName`, else null.
async function assertFlowCanAfford(
  supabase: DbClient,
  userId: string | undefined,
  scope: FlowScope | undefined,
  serviceName: string,
): Promise<string | null> {
  const dt = resolveFlowDebit(userId, scope);
  if (!dt) return null; // operator/global flow — stays free, not gated
  const chk = await checkCreditBalance(supabase, dt.userId, serviceName, 1, dt.workspaceId);
  return chk.sufficient ? null : 'insufficient_credits: not enough credits to run this automation action';
}

function resolveFlowDebit(
  userId: string | undefined,
  scope: FlowScope | undefined,
): { userId: string; workspaceId: string | null } | null {
  if (isRealUserId(userId)) return { userId: userId!, workspaceId: scope?.workspaceId ?? null };
  if (scope && scope.workspaceId && !scope.isGlobal && scope.ownerUserId) {
    return { userId: scope.ownerUserId, workspaceId: scope.workspaceId };
  }
  return null;
}

// TEMPLATE RESOLVER

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object' && key in (current as Record<string, unknown>)) {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

function resolveTemplate(template: string, context: Record<string, unknown>): string {
  return template.replace(/\{\{([^}]+)\}\}/g, (match, path: string) => {
    const value = getNestedValue(context, path.trim());
    return value !== undefined ? String(value) : match;
  });
}

function resolveAllTemplates(
  config: Record<string, unknown>,
  context: Record<string, unknown>,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === 'string') {
      resolved[key] = resolveTemplate(value, context);
    } else if (Array.isArray(value)) {
      resolved[key] = value.map((item) =>
        typeof item === 'string'
          ? resolveTemplate(item, context)
          : typeof item === 'object' && item !== null
          ? resolveAllTemplates(item as Record<string, unknown>, context)
          : item,
      );
    } else if (typeof value === 'object' && value !== null) {
      resolved[key] = resolveAllTemplates(value as Record<string, unknown>, context);
    } else {
      resolved[key] = value;
    }
  }
  return resolved;
}

// Only debit credits for real authenticated users, never for 'system' or internal triggers
const isRealUserId = (id?: string): boolean =>
  !!id && id !== 'system' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

// Retry wrapper for transient external API failures (non-mutating operations only)
async function withRetry<T>(fn: () => Promise<T>, retries = 1, delayMs = 600): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (retries <= 0) throw err;
    await new Promise((r) => setTimeout(r, delayMs));
    return withRetry(fn, retries - 1, delayMs * 2);
  }
}

// CONDITION EVALUATOR

function evaluateComparison(
  fieldValue: unknown,
  operator: string,
  testValue: unknown,
): boolean {
  const a = String(fieldValue ?? '');
  const b = String(testValue ?? '');

  switch (operator) {
    case 'equals': return a === b;
    case 'not_equals': return a !== b;
    case 'contains': return a.includes(b);
    case 'not_contains': return !a.includes(b);
    case 'starts_with': return a.startsWith(b);
    case 'ends_with': return a.endsWith(b);
    case 'gt': return Number(a) > Number(b);
    case 'gte': return Number(a) >= Number(b);
    case 'lt': return Number(a) < Number(b);
    case 'lte': return Number(a) <= Number(b);
    case 'is_empty': return a === '' || a === 'undefined' || a === 'null';
    case 'is_not_empty': return a !== '' && a !== 'undefined' && a !== 'null';
    default: return false;
  }
}

/** Waited inside the invocation; anything longer parks and resumes from the minute cron (#552). */
const MAX_INLINE_DELAY_MS = 25_000;
const MAX_DELAY_MS = 365 * 86_400_000;

async function executeCondition(
  node: FlowNode,
  context: ExecutionContext,
): Promise<{ output: Record<string, unknown>; branch: string }> {
  const { conditionType, config } = node.data;

  switch (conditionType) {
    case 'if_else': {
      const { field, operator, value } = config as { field: string; operator: string; value: string };
      /** AN UNCONFIGURED CONDITION IS FALSE, NEVER TRUE (#357 AE-15). */
      if (!String(field ?? '').trim() || !String(operator ?? '').trim()) {
        return {
          output: { result: false, reason: 'condition_not_configured' },
          branch: 'false',
        };
      }
      const fieldValue = getNestedValue(context as unknown as Record<string, unknown>, resolveTemplate(field, context as unknown as Record<string, unknown>));
      const testValue = resolveTemplate(String(value), context as unknown as Record<string, unknown>);
      const result = evaluateComparison(fieldValue, operator, testValue);
      return { output: { result, fieldValue, testValue }, branch: result ? 'true' : 'false' };
    }

    case 'switch': {
      const { field, cases } = config as { field: string; cases: Array<{ value: string; label: string }> };
      const fieldValue = String(getNestedValue(context as unknown as Record<string, unknown>, resolveTemplate(field, context as unknown as Record<string, unknown>)) ?? '');
      const matchedCase = (cases || []).findIndex((c: { value: string }) => c.value === fieldValue);
      if (matchedCase >= 0) {
        return { output: { matchedCase, fieldValue }, branch: `case_${matchedCase}` };
      }
      return { output: { matchedCase: -1, fieldValue }, branch: 'default' };
    }

    case 'filter': {
      const { conditions, logic } = config as {
        conditions: Array<{ field: string; operator: string; value: string }>;
        logic: 'and' | 'or';
      };
      /** AN EMPTY FILTER BLOCKS, IT DOES NOT PASS (#357 AE-15). */
      if (!Array.isArray(conditions) || conditions.length === 0) {
        return {
          output: { passed: false, reason: 'filter_not_configured', results: [] },
          branch: '__stop__',
        };
      }
      const results = (conditions).map((cond) => {
        const fv = getNestedValue(context as unknown as Record<string, unknown>, resolveTemplate(cond.field, context as unknown as Record<string, unknown>));
        return evaluateComparison(fv, cond.operator, resolveTemplate(cond.value, context as unknown as Record<string, unknown>));
      });
      const passed = logic === 'and' ? results.every(Boolean) : results.some(Boolean);
      return { output: { passed, results }, branch: passed ? 'output' : '__stop__' };
    }

    case 'delay': {
      const { duration, unit } = config as { duration: number; unit: string };
      const ms = Number(duration) * ({ seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000 }[unit] || 60000);
      if (!Number.isFinite(ms) || ms <= 0) throw new Error('A delay needs a positive duration.');
      if (ms > MAX_DELAY_MS) throw new Error(`A ${duration} ${unit} delay is longer than a flow can wait (365 days).`);
      if (ms <= MAX_INLINE_DELAY_MS) {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return { output: { delayed: true, requested_ms: ms, actual_ms: ms }, branch: 'output' };
      }
      return { output: { waiting: true, requested_ms: ms, resume_at: new Date(Date.now() + ms).toISOString() }, branch: '__wait__' };
    }

    case 'stop': {
      // Hard short-circuit of this branch. Placed after an if_else/filter false
      // branch to halt a flow (e.g. "already notified in last 7d → stop").
      return { output: { stopped: true }, branch: '__stop__' };
    }

    case 'ab_split': {
      // Random A/B branch. Handles are 'a' / 'b' (see ConditionNode). split_percentage is the % going
      // to branch A. Deterministic-free by design — each run rolls independently.
      const pct = Math.max(0, Math.min(100, Number((config as { split_percentage?: number }).split_percentage ?? 50)));
      const roll = Math.random() * 100;
      const branch = roll < pct ? 'a' : 'b';
      return { output: { branch, roll: Math.round(roll * 100) / 100, split_percentage: pct }, branch };
    }

    default:
      return { output: {}, branch: 'output' };
  }
}

// ACTION EXECUTORS

// Allowlisted columns for the update_contact / update_product actions — identity/trust/tenancy fields
// (id, workspace_id, user_id, created_by, embeddings, cost provenance, …) are NEVER writable via a flow.
const CONTACT_UPDATABLE = [
  'name', 'email', 'phone', 'mobile', 'position', 'department', 'company', 'website', 'industry',
  'address', 'city', 'state', 'postal_code', 'country', 'country_code', 'lead_source', 'lead_status',
  'status', 'notes', 'profession', 'contact_group',
];
const PRODUCT_UPDATABLE = [
  'name', 'description', 'long_description', 'status', 'sku', 'external_sku', 'category',
  'barcode', 'measurement_unit_code', 'work_category',
];

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

async function executeAction(
  supabase: DbClient,
  node: FlowNode,
  context: ExecutionContext,
  isTestRun: boolean,
  userId?: string,
  scope?: FlowScope,
): Promise<{ output: Record<string, unknown> }> {
  const { actionType, config } = node.data;

  // The workspace this event belongs to has switched this channel off (Automations → Platform
  // defaults). Checked HERE because executeAction is the single point every action passes through —
  // the BFS walk and the loop-node body both call it, and a check at either call site alone would
  // let a looped send straight past. Recorded as a skipped step so a run still shows WHY nothing
  // was sent; an action that silently no-ops is indistinguishable from one that failed.
  if (actionType && scope?.mutedActions?.has(actionType)) {
    return { output: { skipped: true, reason: 'muted_by_workspace', action: actionType } };
  }

  const resolved = resolveAllTemplates(
    config as Record<string, unknown>,
    context as unknown as Record<string, unknown>,
  );

  // In test mode, return resolved config without executing
  if (isTestRun) {
    return {
      output: {
        test_mode: true,
        action: actionType,
        resolved_config: resolved,
      },
    };
  }

  switch (actionType) {
    // 'send_sms' kept as a legacy alias — SMS is gone, both now send WhatsApp via Zernio.
    case 'send_sms':
    case 'send_whatsapp': {
      // Fail-closed affordability gate: block a 0-credit tenant flow owner before the send.
      // Priced before the affordability gate so the gate asks about the RIGHT amount: a template
      // send can cost an order of magnitude more than a service reply, and checking the cheap
      // one lets a tenant who cannot afford the send through it.
      const waPrice = await priceWhatsAppMessage(supabase, {
        // `resolved` is the flow's config after variable substitution, so every field is unknown
        // to the compiler; the send below coerces the same way.
        to: String(resolved.to ?? ''),
        isTemplate: Boolean(resolved.template_id || resolved.template_slug),
        category: null,
      });
      const waTo = String(resolved.to ?? '').trim();
      if (!waTo || waTo.includes('{{') || waTo === 'null') return { output: { skipped: true, reason: 'unresolved_to' } };
      const waEventWs = (context.trigger as { data?: Record<string, unknown> } | undefined)?.data?.workspace_id;
      const waWorkspaceId = (!scope?.isGlobal && scope?.workspaceId)
        || (typeof waEventWs === 'string' && UUID_RE.test(waEventWs) ? waEventWs : null);
      if (!waWorkspaceId) return { output: { skipped: true, reason: 'no_workspace_to_send_from' } };
      { const g = await assertFlowCanAfford(supabase, userId, scope, waPrice.serviceKey); if (g) throw new Error(g); }
      const { data, error } = await supabase.functions.invoke('messaging-api', {
        body: {
          action: 'send',
          to: waTo,
          content: resolved.message,
          templateId: resolved.template_id || resolved.template_slug || undefined,
          from: resolved.from || undefined,
          workspaceId: waWorkspaceId,
        },
      });
      if (error) {
        const status = (error as { context?: { status?: number } }).context?.status;
        if (status === 409) return { output: { skipped: true, reason: 'no_whatsapp_channel_in_workspace', workspace_id: waWorkspaceId } };
        throw new Error(`WhatsApp send failed: ${error.message}`);
      }
      const waRes = (data ?? {}) as { success?: boolean; sent?: number; results?: Array<{ success?: boolean; replayed?: boolean; skipped?: string; error?: string }> };
      const delivered = (waRes.results ?? []).filter((r) => r.success === true && !r.replayed && !r.skipped).length;
      if (delivered > 0) {
        const dt = resolveFlowDebit(userId, scope);
        if (dt) {
          await debitExternalServiceCredits(
            supabase, dt.userId, waPrice.serviceKey, 'flow_send_whatsapp', delivered,
            { to: waTo, rate_country: waPrice.country, rate_category: waPrice.category, rate_wildcard: waPrice.usedWildcard },
            dt.workspaceId, {}, waPrice.costPerUnit,
          );
        }
      }
      if (waRes.success === false && delivered === 0) {
        const firstErr = waRes.results?.find((r) => r.error)?.error ?? 'refused';
        const allRefused = (waRes.results ?? []).length > 0 && (waRes.results ?? []).every((r) => r.skipped);
        if (allRefused) return { output: { skipped: true, reason: `not_sendable: ${firstErr}`, ...waRes } };
        throw new Error(`WhatsApp not delivered: ${firstErr}`);
      }
      return { output: { sent: delivered > 0, delivered, ...waRes } };
    }

    case 'send_email': {
      // Guard the recipient. There are TWO ways `to` arrives broken and only one was caught:
      //   • the template never resolved            -> still contains "{{…}}"   (caught)
      //   • the template resolved to JSON null     -> String() yields the LITERAL "null",
      //     which is non-empty and brace-free, so it sailed through and got handed to Resend.
      const emailTo = String(resolved.to ?? '').trim();
      const emailParts = emailTo.split(',').map((p) => p.trim()).filter(Boolean);
      const emailToValid = emailParts.length > 0
        && emailParts.every((p) => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(p));
      if (!emailTo || emailTo.includes('{{') || !emailToValid) {
        return { output: { skipped: true, reason: 'unresolved_to', to: emailTo || null } };
      }
      // `variables` lets a flow fill an email template's {{tag}} placeholders.
      // The config holds it as a JSON object (templated values already resolved
      // by resolveAllTemplates), so an operator can map trigger.data → template tags.
      let emailVariables: Record<string, unknown> | undefined;
      if (resolved.variables && typeof resolved.variables === 'object') {
        emailVariables = resolved.variables as Record<string, unknown>;
      } else if (typeof resolved.variables === 'string' && resolved.variables.trim()) {
        try {
          emailVariables = JSON.parse(resolved.variables);
        } catch {
          // leave undefined — a malformed map shouldn't block the send
        }
      }

      // The "from" identity follows the WORKSPACE the email is ABOUT, so a tenant's
      // customer-facing mail carries the tenant's own domain, not the platform's:
      //  • TENANT flow (is_global=false): strict BYOK from the flow's workspace — 503 if unset
      //    (never silently fall back to the platform domain for a tenant's own automation).
      const tenantWorkspaceId = !scope?.isGlobal ? (scope?.workspaceId || null) : null;
      const emailIsTenant = tenantWorkspaceId !== null;
      let emailWorkspaceId: string | null = null;
      // WHOSE email this is, which is a different question from whose SENDER goes out. An
      // operator flow reacting to a tenant event sends from the platform address (unmetered,
      // by design) but the mail still belongs to that tenant's history.
      let eventWorkspaceId: string | null = null;
      if (emailIsTenant) {
        // A tenant automation MUST send from the workspace's own domain. If no BYOK sender is
        // connected, FAIL LOUDLY with an actionable reason (stored on flow_runs.error_message)
        // AND raise the seeded email_sender_not_configured bell so the owner knows to fix it —
        // never silently fall back to the platform domain for a tenant's own mail.
        if (!(await workspaceHasByok(supabase, tenantWorkspaceId))) {
          if (scope!.ownerUserId) {
            await emitFlowEvent('email_sender_not_configured', {
              workspace_id: tenantWorkspaceId,
              user_id: scope!.ownerUserId,
              feature: 'automations',
              action_url: '/profile?tab=keys',
              title: 'Connect your email to send',
              body: `An automation tried to send an email, but this workspace hasn\'t connected its own email sender yet. Connect ${OFFERED_EMAIL_PROVIDER_NAMES} under Profile → Keys to start sending from your own address.`,
              type: 'email_sender_not_configured',
            }).catch(() => { /* best-effort bell */ });
          }
          throw new Error(`email_sender_not_configured: This automation can\'t send email because your workspace has no email sender connected. Connect your ${OFFERED_EMAIL_PROVIDER_NAMES} account under Profile → Keys, then re-run this automation.`);
        }
        emailWorkspaceId = tenantWorkspaceId; // strict BYOK below
      } else {
        // Operator flow: divert to the event's workspace sender ONLY when that workspace has BYOK
        // (so a no-BYOK / platform-level email stays platform-sent AND unmetered — no daily cap).
        const eventWs = (context.trigger as { data?: Record<string, unknown> } | undefined)?.data?.workspace_id;
        if (typeof eventWs === 'string' && eventWs) eventWorkspaceId = eventWs;
        if (typeof eventWs === 'string' && eventWs && await workspaceHasByok(supabase, eventWs)) {
          emailWorkspaceId = eventWs;
        }
      }
      const { data, error } = await supabase.functions.invoke('email-api', {
        body: {
          action: 'send',
          to: emailTo,
          from: resolved.from || undefined,
          subject: resolved.subject,
          html: typeof config.body === 'string'
            ? resolveHtmlTemplate(config.body, context as unknown as Record<string, unknown>, SERVER_ONLY_EVENTS.has(scope?.triggerType ?? ''))
            : undefined,
          // email-api expects templateSlug (not template_id); template fields
          // (subject/body) are rendered from `variables` server-side.
          templateSlug: resolved.template_id || resolved.template_slug || undefined,
          variables: emailVariables,
          ...(resolved.entity_type && resolved.entity_id && !String(resolved.entity_id).includes('{{')
            ? { entityType: String(resolved.entity_type), entityId: String(resolved.entity_id) }
            : {}),
          // Attribution travels even when the SENDER does not. An operator flow emailing a
          // tenant's customer from the platform address still belongs to that tenant's history —
          // and until now it was logged against nobody, so the tenant could not see the order and
          // payment mail going out in their name. Ignored by email-api when `workspace_id` is set.
          ...(eventWorkspaceId ? { attribution_workspace_id: eventWorkspaceId } : {}),
          ...(emailWorkspaceId
            ? {
                workspace_id: emailWorkspaceId,
                requireWorkspaceSender: emailIsTenant, // strict only for tenant flows
                ...(emailIsTenant ? { emailType: 'marketing' } : {}),
              }
            : {}),
        },
      });
      if (error) throw new Error(`Email failed: ${error.message}`);
      const mailRes = (data ?? {}) as { success?: boolean; skipped?: string; suppressed?: boolean; code?: string; error?: string };
      if (mailRes.success === false) {
        if (mailRes.suppressed) return { output: { skipped: true, reason: mailRes.code ?? 'recipient_unsubscribed', ...mailRes } };
        throw new Error(`Email not sent: ${mailRes.error ?? mailRes.code ?? 'refused'}`);
      }
      if (mailRes.skipped) return { output: { skipped: true, reason: mailRes.skipped, ...mailRes } };
      return { output: { sent: true, ...mailRes } };
    }

    case 'send_campaign': {
      // Bridge a flow to the Email Marketing module. The action names an
      // existing email campaign owned by THIS flow's workspace; we flip it to 'sending' so
      // campaign-processor fans it out via the workspace's BYOK Resend. Tenant-only: refuse
      // when the flow has no workspace scope, and only ever touch a campaign that belongs to
      // the flow's own workspace (no cross-tenant dispatch).
      const campaignId = String(resolved.campaign_id ?? '');
      if (!campaignId || campaignId.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_campaign_id' } };
      }
      if (!scope?.workspaceId || scope.isGlobal) {
        return { output: { skipped: true, reason: 'send_campaign_requires_tenant_scope' } };
      }
      const { data: campaign, error: campErr } = await supabase
        .from('campaigns')
        .select('id, workspace_id, status, channel_type')
        .eq('id', campaignId)
        .maybeSingle();
      if (campErr) throw new Error(`send_campaign lookup failed: ${campErr.message}`);
      if (!campaign || campaign.workspace_id !== scope.workspaceId) {
        // 404-style: never reveal another tenant's campaign existence.
        return { output: { skipped: true, reason: 'campaign_not_found_in_workspace' } };
      }
      if (!['draft', 'scheduled'].includes(String(campaign.status))) {
        return { output: { skipped: true, reason: `campaign_not_dispatchable (${campaign.status})` } };
      }
      const { data: started, error: startErr } = await supabase.rpc('start_campaign', { p_campaign_id: campaignId });
      if (startErr) {
        if (startErr.code === '22023') return { output: { skipped: true, reason: startErr.message, campaign_id: campaignId } };
        throw new Error(`send_campaign failed: ${startErr.message}`);
      }
      return { output: { dispatched: true, campaign_id: campaignId, recipients: (started as { recipients?: number } | null)?.recipients ?? null } };
    }

    case 'http_request': {
      const method = String(resolved.method || 'POST');
      const timeoutMs = Number(resolved.timeout_ms) || 30000;

      /** SSRF GUARD ON A CONFIG-SUPPLIED URL (#357 AE-10, invariant 7). */
      let safeUrl: string;
      try {
        safeUrl = await assertSafeUrl(String(resolved.url ?? ''), { allowSchemes: ['https:'] });
      } catch (e) {
        throw new Error(
          `http_request: refused ${String(resolved.url ?? '')} — ${e instanceof Error ? e.message : 'unsafe URL'}`,
        );
      }

      const doRequest = async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          // Use resolved headers so template variables in header values are substituted
          if (resolved.headers && typeof resolved.headers === 'object') {
            Object.assign(headers, resolved.headers);
          }

          const response = await fetch(safeUrl, {
            method,
            headers,
            body: method !== 'GET' ? String(resolved.body || '{}') : undefined,
            signal: controller.signal,
            // A followed redirect is a second, unguarded request — the guard above only ever
            // saw the first URL.
            redirect: 'error',
          });

          let responseBody: unknown;
          try {
            responseBody = await response.json();
          } catch {
            responseBody = await response.text();
          }

          return { status: response.status, ok: response.ok, body: responseBody };
        } finally {
          clearTimeout(timer);
        }
      };

      // Retry once on network-level failures (abort/connection errors), not on HTTP error codes
      const result = await withRetry(doRequest);
      return { output: result };
    }

    case 'create_notification': {
      // Safety guard for the notification→flow migration: if the trigger
      // payload predates the migration (older client still emitting id-only
      // events), the templates won't resolve. Skip rather than insert a row
      // with literal "{{trigger.data.x}}" text. Makes the cutover safe in any
      // deploy order (the legacy hardcoded insert still delivers until the
      // enriched-emit client ships).
      const notifUserId = String(resolved.user_id ?? '');
      if (!notifUserId || notifUserId.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_user_id' } };
      }
      const notifTitle = String(resolved.title ?? '');
      if (!notifTitle || notifTitle.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_title' } };
      }
      const notifBody = String(resolved.body ?? '');
      if (scope && !scope.isGlobal && (!scope.workspaceId || !(await isActiveWorkspaceMember(supabase, notifUserId, scope.workspaceId)))) {
        return { output: { skipped: true, reason: 'recipient_not_a_workspace_member' } };
      }

      // N4: honor the notifications module toggle (was cosmetic — rows were written regardless, so
      // disabling only hid the bell). Skip delivery when the module row exists AND is explicitly
      // disabled; a missing row means default-on (never accidentally silence all notifications).
      const { data: notifModule } = await supabase
        .from('modules').select('enabled').eq('slug', 'notifications').maybeSingle();
      if (notifModule && notifModule.enabled === false) {
        return { output: { skipped: true, reason: 'module_disabled' } };
      }

      const { error } = await supabase.from('user_notifications').insert({
        user_id: notifUserId,
        title: notifTitle,
        body: notifBody.includes('{{') ? '' : notifBody,
        type: resolved.type || 'info',
        action_url: (resolved.action_url && !String(resolved.action_url).includes('{{')) ? resolved.action_url : null,
        metadata: resolved.metadata || {},
        is_read: false,
      });
      if (error) throw new Error(`Notification failed: ${error.message}`);

      // Phone push is one more delivery of the same notification, for users who opted in.
      let pushed: unknown = null;
      try {
        const { data: subs } = await supabase
          .from('push_subscriptions')
          .select('endpoint, p256dh_key, auth_key')
          .eq('user_id', notifUserId)
          .eq('is_active', true);
        if (subs && subs.length > 0) {
          const actionUrl = typeof resolved.action_url === 'string' && resolved.action_url.startsWith('/') && !resolved.action_url.startsWith('//')
            ? resolved.action_url : '/';
          const { data: pushRes } = await supabase.functions.invoke('notification-dispatcher', {
            body: {
              action: 'send-push',
              subscriptions: subs,
              notification: { title: notifTitle, body: notifBody.includes('{{') ? '' : notifBody, data: { url: actionUrl } },
            },
          });
          pushed = pushRes ?? null;
        }
      } catch (pushErr) {
        console.error('[flow-engine] push mirror failed (bell was delivered):', pushErr);
      }
      return { output: { created: true, push: pushed } };
    }

    case 'send_price_alert': {
      // Module-gated price alert via the dispatcher service. The flow engine
      // delegates the actual fan-out to the Python backend so credit metering,
      // dedupe, and channel resolution stay in one place.
      const { data: moduleRow } = await supabase
        .from('modules')
        .select('enabled')
        .eq('slug', 'price-monitoring-notifications')
        .maybeSingle();
      if (!moduleRow?.enabled) {
        return { output: { skipped: true, reason: 'module_disabled' } };
      }

      // Direct insert path — keeps the flow engine self-contained without
      // a Python round-trip. Credit metering for non-bell channels happens
      // in the dispatcher; flows hit the bell only by default.
      const { error } = await supabase.from('user_notifications').insert({
        user_id: resolved.user_id,
        title: resolved.title || 'Price alert',
        body: resolved.body || '',
        type: resolved.alert_type || 'price_drop',
        action_url: resolved.action_url || null,
        metadata: {
          source_module: 'price-monitoring-notifications',
          product_id: resolved.product_id,
          tracked_query_id: resolved.tracked_query_id,
          retailer_name: resolved.retailer_name,
          retailer_domain: resolved.retailer_domain,
          payload: resolved.payload || {},
          via: 'flow-engine',
        },
        is_read: false,
      });
      if (error) throw new Error(`Price alert failed: ${error.message}`);

      // Mirror the alert in price_alert_log for audit + dedupe parity with
      // the Python dispatcher.
      await supabase.from('price_alert_log').insert({
        user_id: resolved.user_id,
        product_id: resolved.product_id || null,
        tracked_query_id: resolved.tracked_query_id || null,
        alert_type: resolved.alert_type || 'price_drop',
        retailer_name: resolved.retailer_name || null,
        retailer_domain: resolved.retailer_domain || null,
        payload: resolved.payload || {},
        channels_fired: ['bell'],
        channels_skipped: [],
        credits_charged: 0,
      });
      return { output: { sent: true } };
    }

    case 'send_quote': {
      // Invoke quote PDF generation and send
      const { data, error } = await supabase.functions.invoke('generate-quote-pdf', {
        body: {
          quote_id: resolved.quote_id,
          send_email: resolved.send_email,
          send_sms: resolved.send_sms,
        },
      });
      if (error) throw new Error(`Quote send failed: ${error.message}`);
      return { output: { sent: true, ...(data || {}) } };
    }

    case 'build_quote': {
      // The flow's own workspace, else the event's — never a guess from the user's memberships.
      const eventWs = (context.trigger as { data?: Record<string, unknown> } | undefined)?.data?.workspace_id;
      const workspaceId = (!scope?.isGlobal && scope?.workspaceId) || (typeof eventWs === 'string' && eventWs ? eventWs : null);
      if (!workspaceId) throw new Error('Build quote failed: neither the automation nor its event names a workspace');
      if (resolved.user_id && !(await userHasWorkspaceCapability(supabase, String(resolved.user_id), workspaceId, 'quotes.use'))) {
        throw new Error('Build quote failed: the quote owner cannot use quotes in that workspace');
      }

      const { data, error } = await supabase.from('quotes').insert({
        user_id: resolved.user_id,
        workspace_id: workspaceId,
        name: resolved.name || 'Auto-generated Quote',
        status: 'draft',
      }).select().single();
      if (error) throw new Error(`Build quote failed: ${error.message}`);
      return { output: { quote_id: data.id, created: true } };
    }

    case 'send_agent_message': {
      const tenantScoped = !!scope && !scope.isGlobal;
      if (tenantScoped && !scope!.workspaceId) return { output: { skipped: true, reason: 'no_workspace_scope' } };
      const targetUserId = resolved.target_user_id ? String(resolved.target_user_id) : '';
      if (tenantScoped && targetUserId && !(await isActiveWorkspaceMember(supabase, targetUserId, scope!.workspaceId!))) {
        return { output: { skipped: true, reason: 'target_not_a_workspace_member' } };
      }
      let conversationId = String(resolved.conversation_id || '');
      if (conversationId.includes('{{')) conversationId = '';
      if (tenantScoped && conversationId) {
        const { data: conv } = await supabase.from('agent_chat_conversations')
          .select('user_id').eq('id', conversationId).maybeSingle();
        const owner = (conv as { user_id?: string } | null)?.user_id;
        if (!owner || !(await isActiveWorkspaceMember(supabase, owner, scope!.workspaceId!))) {
          return { output: { skipped: true, reason: 'conversation_not_in_workspace' } };
        }
      }
      if (resolved.use_active_conversation && resolved.target_user_id) {
        // Find most recent conversation for the target user
        const { data: convos } = await supabase
          .from('agent_chat_conversations')
          .select('id')
          .eq('user_id', resolved.target_user_id)
          .order('last_message_at', { ascending: false })
          .limit(1);
        conversationId = convos?.[0]?.id || '';
      }
      // If still no conversation, create one rather than failing the entire flow
      if (!conversationId && resolved.target_user_id) {
        const { data: newConvo, error: convoErr } = await supabase
          .from('agent_chat_conversations')
          .insert({
            user_id: resolved.target_user_id,
            // column is `agent_id` (text), not `agent_type` — the wrong name made this
            // insert fail, and since the block then throws, the very fallback written to
            // stop a missing conversation from killing the flow was itself killing it.
            agent_id: resolved.agent_type || 'kai',
            title: 'Flow-initiated conversation',
            last_message_at: new Date().toISOString(),
          })
          .select('id')
          .single();
        if (convoErr) throw new Error(`Failed to create conversation: ${convoErr.message}`);
        conversationId = newConvo.id;
      }
      if (!conversationId) throw new Error('No conversation found and no target_user_id provided to create one');

      // Insert message
      const { error: msgError } = await supabase.from('agent_chat_messages').insert({
        conversation_id: conversationId,
        role: tenantScoped ? 'user' : (resolved.role || 'user'),
        content: resolved.message,
        metadata: { source: 'flow_engine', flow_injected: true },
      });
      if (msgError) throw new Error(`Agent message failed: ${msgError.message}`);

      // Update conversation timestamp
      await supabase
        .from('agent_chat_conversations')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', conversationId);

      return { output: { sent: true, conversation_id: conversationId } };
    }

    case 'create_moodboard': {
      const { data, error } = await supabase.from('moodboards').insert({
        user_id: resolved.user_id,
        title: resolved.title || 'Untitled Moodboard',
        description: resolved.description || '',
        is_public: resolved.is_public ?? false,
      }).select().single();
      if (error) throw new Error(`Create moodboard failed: ${error.message}`);
      return { output: { moodboard_id: data.id, created: true } };
    }

    case 'add_to_moodboard': {
      // Calculate next position
      const { data: existing } = await supabase
        .from('moodboard_items')
        .select('position')
        .eq('moodboard_id', resolved.moodboard_id)
        .order('position', { ascending: false })
        .limit(1);
      const nextPosition = (existing?.[0]?.position ?? -1) + 1;

      const { error } = await supabase.from('moodboard_items').insert({
        moodboard_id: resolved.moodboard_id,
        // moodboard_items keys products as `material_id`, not `product_id` — the wrong
        // name made every add_to_moodboard node throw and take the rest of the flow
        // run down with it.
        material_id: resolved.product_id,
        notes: resolved.notes || '',
        position: nextPosition,
      });
      if (error) throw new Error(`Add to moodboard failed: ${error.message}`);
      return { output: { added: true, position: nextPosition } };
    }

    case 'web_search':
    // `perplexity_search` is a legacy alias kept because stored flows reference it by that
    // id; both run Anthropic Haiku + the web_search server tool, and neither calls
    // Perplexity. Renaming the id would silently break every flow already using it (#400 W7).
    case 'perplexity_search': {
      const country = String(resolved.country || '');
      const regionId = String(resolved.region || '');
      const category = String(resolved.category || '');
      const limit = Number(resolved.limit) || 30;
      const companyTypes = normaliseCompanyTypes(resolved.company_types);
      const keywords = normaliseKeywords(resolved.keywords);

      if (!category) throw new Error('Category is required');

      // Meter tenant flows only (operator/global flows resolve to null → stay free). Debit BEFORE
      // the Anthropic web_search call (invariant #10); refunded below if the call fails.
      // `scope` here is the outer FlowScope —
      // the geo string is `geoScope` to avoid shadowing it.
      const webSearchDebit = resolveFlowDebit(userId, scope);
      if (webSearchDebit) {
        const { data: wsDbt } = await supabase.rpc('debit_credits', {
          p_user_id: webSearchDebit.userId,
          p_amount: FLOW_WEB_SEARCH_COST,
          p_operation_type: 'flow_web_search',
          p_description: `Flow web search (${category})`,
          p_metadata: { category, country, region: regionId, limit },
          p_workspace_id: webSearchDebit.workspaceId,
        });
        const wsRow = Array.isArray(wsDbt) ? wsDbt[0] : wsDbt;
        if (wsRow && wsRow.success === false) {
          throw new Error(wsRow.error_message || 'Insufficient credits for web search');
        }
      }

      // Same rows and the same renderer b2b-tools uses: this copy drifted twice when it built its
      // own query and scope (#347 phase 3P, #370 Class A).
      const { query, systemPrompt } = await renderCompanySearch(
        supabase,
        await loadVocabulary(supabase, 'sourcing_markets'),
        { category, country, region: regionId, limit, company_types: companyTypes, keywords },
      );

      let textContent = '';
      try {
        const searchRes = await withRetry(async () => {
          // Through the shared client — this was the highest-volume of the calls that reached
          // no cost ledger at all, and it runs inside automations nobody is watching live. The
          // key also came off Deno.env, which the platform_secrets bootstrap cannot populate on
          // edge, so a DB-only key failed every flow that used this action.
          const data = await callClaudeMessages({
            model: 'claude-haiku-5-5',
            max_tokens: 4096,
            system: systemPrompt,
            // Basic web_search variant on purpose: web_search_20260209 needs Opus 4.6+ or
            // Sonnet 4.6+ and this path is Haiku, so a version bump here is a 400 (#400 W7).
            tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
            messages: [{ role: 'user', content: query }],
          }, {
            task: 'flow_web_search',
            userId: webSearchDebit?.userId,
            workspaceId: webSearchDebit?.workspaceId ?? null,
            headers: { 'anthropic-beta': 'web-search-2025-03-05' },
          });
          const text = (data.content as any[])
            ?.filter((b: any) => b.type === 'text')
            .map((b: any) => b.text)
            .join('\n') || '';
          return { textContent: text };
        });
        textContent = searchRes.textContent;
      } catch (err) {
        // Refund the tenant flow's debit — the search produced nothing.
        if (webSearchDebit) {
          await supabase.rpc('refund_credits', {
            p_user_id: webSearchDebit.userId,
            p_amount: FLOW_WEB_SEARCH_COST,
            p_operation_type: 'flow_web_search_refund',
            p_description: 'Refund: flow web search failed',
            p_metadata: { category, error: String(err) },
            p_workspace_id: webSearchDebit.workspaceId,
          }).then(() => {}, () => {});
        }
        throw err;
      }

      return {
        output: {
          success: !!textContent,
          search_results: textContent || 'No results found.',
          query: { country, region: regionId, category, limit, company_types: companyTypes, keywords },
          source: 'claude_web_search',
        },
      };
    }

    case 'firecrawl_scrape': {
      const FIRECRAWL_API_KEY = () => Deno.env.get('FIRECRAWL_API_KEY') || '';
      if (!FIRECRAWL_API_KEY()) throw new Error('FIRECRAWL_API_KEY not configured');

      const url = String(resolved.url || '');
      if (!url) throw new Error('URL is required');
      // Fail-closed affordability gate: block a 0-credit tenant flow owner before the scrape.
      { const g = await assertFlowCanAfford(supabase, userId, scope, 'firecrawl-scrape'); if (g) throw new Error(g); }

      const { markdown, metadata } = await withRetry(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30000);
        try {
          const response = await fetch('https://api.firecrawl.dev/v2/scrape', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${FIRECRAWL_API_KEY()}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
            signal: controller.signal,
          });
          if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Firecrawl API error ${response.status}: ${errText}`);
          }
          const data = await response.json();
          return { markdown: data.data?.markdown || '', metadata: data.data?.metadata || {} };
        } finally {
          clearTimeout(timer);
        }
      });

      { const dt = resolveFlowDebit(userId, scope); if (dt) await debitExternalServiceCredits(supabase, dt.userId, 'firecrawl-scrape', 'flow_firecrawl_scrape', 1, { url }, dt.workspaceId); }

      return {
        output: {
          success: true,
          url,
          content: markdown.slice(0, 10000),
          title: metadata.title || '',
          description: metadata.description || '',
        },
      };
    }

    case 'apollo_enrich': {
      const APOLLO_API_KEY = Deno.env.get('APOLLO_API_KEY');
      if (!APOLLO_API_KEY) throw new Error('APOLLO_API_KEY not configured');

      const companyName = String(resolved.company_name || '');
      if (!companyName) throw new Error('Company name is required');
      // Fail-closed affordability gate: block a 0-credit tenant flow owner before the enrichment.
      { const g = await assertFlowCanAfford(supabase, userId, scope, 'apollo-enrich'); if (g) throw new Error(g); }

      const body: Record<string, unknown> = {
        q_organization_name: companyName,
        page: 1,
        per_page: 5,
      };
      if (resolved.country) {
        body.organization_locations = [String(resolved.country)];
      }
      if (resolved.domain) {
        body.organization_domains = [String(resolved.domain)];
      }

      const apolloResult = await withRetry(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          const response = await fetch('https://api.apollo.io/api/v1/mixed_companies/search', {
            method: 'POST',
            headers: {
              'X-Api-Key': APOLLO_API_KEY,
              'Content-Type': 'application/json',
              'Cache-Control': 'no-cache',
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Apollo API error ${response.status}: ${errText}`);
          }
          return await response.json();
        } finally {
          clearTimeout(timer);
        }
      });

      const org = apolloResult.organizations?.[0] || apolloResult.accounts?.[0];
      { const dt = resolveFlowDebit(userId, scope); if (dt) await debitExternalServiceCredits(supabase, dt.userId, 'apollo-enrich', 'flow_apollo_enrich', 1, { company_name: companyName }, dt.workspaceId); }

      if (!org) {
        return { output: { success: true, found: false, company_name: companyName } };
      }

      return {
        output: {
          success: true,
          found: true,
          company: {
            name: org.name,
            domain: org.primary_domain || org.website_url,
            industry: org.industry,
            employee_count: org.estimated_num_employees,
            founded_year: org.founded_year,
            linkedin_url: org.linkedin_url,
            headquarters: { city: org.city, state: org.state, country: org.country },
            phone: org.phone,
            keywords: org.keywords || [],
            annual_revenue: org.annual_revenue_printed,
          },
        },
      };
    }

    case 'hunter_find_contacts': {
      const HUNTER_API_KEY = Deno.env.get('HUNTER_API_KEY');
      if (!HUNTER_API_KEY) throw new Error('HUNTER_API_KEY not configured');

      const domain = String(resolved.domain || '');
      const companyName = String(resolved.company_name || '');
      const firstName = String(resolved.first_name || '');
      const lastName = String(resolved.last_name || '');

      if (!domain && !companyName) throw new Error('Domain or company name is required');
      // Fail-closed affordability gate: block a 0-credit tenant flow owner before the Hunter call
      // (email-finder + domain-search are priced the same, so one gate covers both branches).
      { const g = await assertFlowCanAfford(supabase, userId, scope, 'hunter-email-finder'); if (g) throw new Error(g); }

      // Person-specific search
      if (firstName || lastName) {
        const personData = await withRetry(async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20000);
          try {
            const params = new URLSearchParams({ api_key: HUNTER_API_KEY });
            if (domain) params.set('domain', domain);
            if (companyName) params.set('company', companyName);
            if (firstName) params.set('first_name', firstName);
            if (lastName) params.set('last_name', lastName);
            const response = await fetch(`https://api.hunter.io/v2/email-finder?${params}`, { signal: controller.signal });
            return await response.json();
          } finally {
            clearTimeout(timer);
          }
        });

        { const dt = resolveFlowDebit(userId, scope); if (dt) await debitExternalServiceCredits(supabase, dt.userId, 'hunter-email-finder', 'flow_hunter_find_contacts', 1, { domain, person: `${firstName} ${lastName}`.trim() }, dt.workspaceId); }

        return {
          output: {
            success: true,
            mode: 'person',
            email: personData.data?.email || null,
            score: personData.data?.score || 0,
            position: personData.data?.position || '',
          },
        };
      }

      // Domain-wide search
      // Gated like every other paid branch. The person-search branch above has carried this check
      // since it was added; this one was missed, so a tenant flow with no credits still ran the
      // Hunter domain query on our account and only discovered it could not bill for it after the
      // fact. Same shape, same action, one branch apart. (audit #312)
      { const g = await assertFlowCanAfford(supabase, userId, scope, 'hunter-domain-search'); if (g) throw new Error(g); }

      const domainData = await withRetry(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          const params = new URLSearchParams({ api_key: HUNTER_API_KEY, domain: domain || companyName, limit: '10' });
          const response = await fetch(`https://api.hunter.io/v2/domain-search?${params}`, { signal: controller.signal });
          return await response.json();
        } finally {
          clearTimeout(timer);
        }
      });

      const emails = (domainData.data?.emails || []).map((e: Record<string, unknown>) => ({
        name: `${e.first_name || ''} ${e.last_name || ''}`.trim(),
        email: e.value,
        position: e.position,
        department: e.department,
        confidence: e.confidence,
      }));

      const rolesStr = String(resolved.roles || '');
      if (rolesStr && emails.length > 0) {
        const priorityRoles = rolesStr.split(',').map((r: string) => r.trim().toLowerCase());
        emails.sort((a: { position?: string }, b: { position?: string }) => {
          const aIdx = priorityRoles.findIndex((r: string) => (a.position || '').toLowerCase().includes(r));
          const bIdx = priorityRoles.findIndex((r: string) => (b.position || '').toLowerCase().includes(r));
          return (aIdx >= 0 ? aIdx : 999) - (bIdx >= 0 ? bIdx : 999);
        });
      }

      { const dt = resolveFlowDebit(userId, scope); if (dt) await debitExternalServiceCredits(supabase, dt.userId, 'hunter-domain-search', 'flow_hunter_find_contacts', 1, { domain }, dt.workspaceId); }

      return {
        output: {
          success: true,
          mode: 'domain',
          organization: domainData.data?.organization || '',
          pattern: domainData.data?.pattern || '',
          contacts: emails,
          total: emails.length,
        },
      };
    }

    case 'zerobounce_validate': {
      const ZEROBOUNCE_API_KEY = Deno.env.get('ZEROBOUNCE_API_KEY');
      if (!ZEROBOUNCE_API_KEY) throw new Error('ZEROBOUNCE_API_KEY not configured');

      const email = String(resolved.email || '');
      if (!email) throw new Error('Email is required');
      // Fail-closed affordability gate: block a 0-credit tenant flow owner before the validation.
      { const g = await assertFlowCanAfford(supabase, userId, scope, 'zerobounce-validate'); if (g) throw new Error(g); }

      const zbData = await withRetry(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const params = new URLSearchParams({ api_key: ZEROBOUNCE_API_KEY, email });
          const response = await fetch(`https://api.zerobounce.net/v2/validate?${params}`, { signal: controller.signal });
          if (!response.ok) {
            const errText = await response.text();
            throw new Error(`ZeroBounce API error ${response.status}: ${errText}`);
          }
          return await response.json();
        } finally {
          clearTimeout(timer);
        }
      });

      { const dt = resolveFlowDebit(userId, scope); if (dt) await debitExternalServiceCredits(supabase, dt.userId, 'zerobounce-validate', 'flow_zerobounce_validate', 1, { email }, dt.workspaceId); }

      return {
        output: {
          success: true,
          email,
          status: zbData.status || 'unknown',
          sub_status: zbData.sub_status || '',
          valid: zbData.status === 'valid',
          free_email: zbData.free_email === 'true' || zbData.free_email === true,
          mx_found: zbData.mx_found === 'true' || zbData.mx_found === true,
          firstname: zbData.firstname || '',
          lastname: zbData.lastname || '',
        },
      };
    }

    case 'send_push': {
      // Resolve the target user's active web-push subscriptions, then dispatch
      // through the notification-dispatcher (which holds the VAPID keys).
      const pushUserId = String(resolved.user_id || '');
      if (!pushUserId) throw new Error('send_push requires user_id');

      const { data: subs, error: subErr } = await supabase
        .from('push_subscriptions')
        .select('endpoint, p256dh_key, auth_key')
        .eq('user_id', pushUserId)
        .eq('is_active', true);
      if (subErr) throw new Error(`Push subscription lookup failed: ${subErr.message}`);
      if (!subs || subs.length === 0) {
        return { output: { skipped: true, reason: 'no_active_subscriptions' } };
      }

      const { data, error } = await supabase.functions.invoke('notification-dispatcher', {
        body: {
          action: 'send-push',
          subscriptions: subs,
          notification: {
            title: resolved.title,
            body: resolved.body,
            icon: resolved.icon || undefined,
            badge: resolved.badge || undefined,
            data: resolved.data || { action_url: resolved.action_url || null },
          },
        },
      });
      if (error) throw new Error(`Push failed: ${error.message}`);
      return { output: { sent: true, ...(data || {}) } };
    }

    case 'log_event': {
      // Generic audit / dedup-marker insert. Lets a flow write a row (e.g. a
      // "reminder already sent" marker) so a later `if_else` + `stop` can
      // de-duplicate recurring scheduled flows.
      // config: { table: string, row: string(JSON) | object }
      const table = String(resolved.table || '');
      if (!table) throw new Error('log_event requires a table name');
      let row: Record<string, unknown> = {};
      if (typeof resolved.row === 'string' && resolved.row.trim()) {
        try {
          row = JSON.parse(resolved.row);
        } catch {
          throw new Error('log_event: row is not valid JSON');
        }
      } else if (resolved.row && typeof resolved.row === 'object') {
        row = resolved.row as Record<string, unknown>;
      }
      /**
       * ALLOWLISTED TABLE (#357 AE-2). This was `supabase.from(<any table>).insert(<any row>)`
       * under the SERVICE ROLE — an arbitrary-write primitive configured from a stored flow
       * graph. It is operator-only (neither action is in `tenant_flow_allowed_actions`), which
       * is why the audit downgraded it from Critical, but "an admin can grant themselves
       * anything by editing a config row" is still an escalation sitting in a config.
       * `workspace_members`, `credit_transactions` and `roles` were all reachable.
       */
      if (!LOG_EVENT_ALLOWED_TABLES.has(table)) {
        throw new Error(
          `log_event: "${table}" is not an allowlisted target. This action writes with the `
          + 'service role, so its tables are listed in code (LOG_EVENT_ALLOWED_TABLES in '
          + 'flow-engine) rather than chosen in a flow config. Add it there if it belongs.',
        );
      }
      const { error } = await supabase.from(table).insert(row);
      if (error) throw new Error(`log_event insert failed: ${error.message}`);
      return { output: { logged: true, table } };
    }

    case 'run_edge_function': {
      // Invoke another edge function from a flow (e.g. catalog-send-to-customers,
      // finance-send-statement) without reimplementing it in the graph.
      // config: { function_name: string, payload: string(JSON) | object }
      const fnName = String(resolved.function_name || '');
      if (!fnName) throw new Error('run_edge_function requires function_name');
      let payload: Record<string, unknown> = {};
      if (typeof resolved.payload === 'string' && resolved.payload.trim()) {
        try {
          payload = JSON.parse(resolved.payload);
        } catch {
          throw new Error('run_edge_function: payload is not valid JSON');
        }
      } else if (resolved.payload && typeof resolved.payload === 'object') {
        payload = resolved.payload as Record<string, unknown>;
      }
      /**
       * ALLOWLISTED FUNCTION (#357 AE-2). `functions.invoke(<any name>, <any payload>)` under the
       * service role lets a stored flow config call ANY edge function with platform authority —
       * including the ones that treat a service-role bearer as an admin caller. That is a
       * privilege-escalation primitive, not an integration point.
       */
      if (!FLOW_RUNNABLE_EDGE_FUNCTION_NAMES.has(fnName)) {
        throw new Error(
          `run_edge_function: "${fnName}" is not allowlisted. This action invokes with the `
          + 'service role, so the callable set is listed in code (src/config/flowEdgeFunctions.ts) '
          + 'rather than chosen in a flow config.',
        );
      }
      const { data, error } = await supabase.functions.invoke(fnName, { body: payload });
      if (error) throw new Error(`run_edge_function(${fnName}) failed: ${error.message}`);
      return { output: { invoked: true, function_name: fnName, result: data ?? null } };
    }

    // ── CRM / commerce mutations. Operator/global-flow only (NOT in the tenant action allowlist).
    // Run under the service role; every write is scoped to scope.workspaceId for a tenant flow, and
    // operates on the entity in its own workspace for a global/operator flow. Unsupported entity
    // types return an explicit skip reason (honest no-op), never a silent one. ──
    case 'approve_quote': {
      const quoteId = String(resolved.quote_id ?? '');
      if (!quoteId) return { output: { skipped: true, reason: 'no_quote_id' } };
      let q = supabase.from('quotes')
        .update({ status: 'accepted', accepted_at: new Date().toISOString() })
        .eq('id', quoteId);
      if (scope?.workspaceId) q = q.eq('workspace_id', scope.workspaceId);
      const { data, error } = await q.select('id').maybeSingle();
      if (error) throw new Error(`approve_quote failed: ${error.message}`);
      if (!data) return { output: { skipped: true, reason: 'quote_not_found_in_workspace', quote_id: quoteId } };
      return { output: { approved: true, quote_id: quoteId } };
    }

    case 'assign_user': {
      const kind = String(resolved.entity_type ?? 'contact');
      const id = String(resolved.entity_id ?? '');
      const assignee = String(resolved.assign_to ?? '');
      if (!id || !assignee) return { output: { skipped: true, reason: 'missing_entity_or_assignee' } };
      // contact → responsible_sales_user_ids (the CRM ownership model); quote → user_id.
      const target = kind === 'contact' ? { table: 'crm_contacts', patch: { responsible_sales_user_ids: [assignee] } }
        : kind === 'quote' ? { table: 'quotes', patch: { user_id: assignee } }
        : null;
      if (!target) return { output: { skipped: true, reason: `assign_user does not support entity_type '${kind}'` } };
      let u = supabase.from(target.table).update(target.patch).eq('id', id);
      if (scope?.workspaceId) u = u.eq('workspace_id', scope.workspaceId);
      const { data, error } = await u.select('id').maybeSingle();
      if (error) throw new Error(`assign_user failed: ${error.message}`);
      if (!data) return { output: { skipped: true, reason: `${kind}_not_found_in_workspace`, entity_id: id } };
      return { output: { assigned: true, entity_type: kind, entity_id: id, assigned_to: assignee } };
    }

    case 'add_tag': {
      const kind = String(resolved.entity_type ?? 'contact');
      const id = String(resolved.entity_id ?? '');
      const tag = String(resolved.tag ?? '').trim();
      if (!id || !tag) return { output: { skipped: true, reason: 'missing_entity_or_tag' } };
      if (kind !== 'contact') return { output: { skipped: true, reason: `add_tag supports contacts only (got '${kind}')` } };
      let sel = supabase.from('crm_contacts').select('id, tags').eq('id', id);
      if (scope?.workspaceId) sel = sel.eq('workspace_id', scope.workspaceId);
      const { data: c } = await sel.maybeSingle();
      if (!c) return { output: { skipped: true, reason: 'contact not found' } };
      const tags: string[] = Array.isArray((c as Record<string, unknown>).tags) ? (c as Record<string, string[]>).tags : [];
      if (tags.includes(tag)) return { output: { skipped: true, reason: 'already_tagged', tag } };
      const { error } = await supabase.from('crm_contacts').update({ tags: [...tags, tag] }).eq('id', id);
      if (error) throw new Error(`add_tag failed: ${error.message}`);
      return { output: { added: true, tag, entity_id: id } };
    }

    case 'create_lead': {
      const sourceRef = String(resolved.source_ref ?? '');
      if (!scope?.flowId || !sourceRef) return { output: { skipped: true, reason: 'missing_flow_or_source_ref' } };
      const text = (k: string) => (typeof resolved[k] === 'string' && !/^\{\{.*\}\}$/.test(resolved[k] as string) ? resolved[k] as string : null);
      const { data, error } = await supabase.rpc('create_lead_from_inquiry', {
        p_flow_id: scope.flowId, p_source_ref: sourceRef, p_name: text('name'), p_email: text('email'), p_phone: text('phone'),
        p_title: text('title'), p_request: text('request'), p_received_at: text('received_at') ?? new Date().toISOString(),
        // Customer answers for lead custom fields; the RPC keeps only customer-fillable keys.
        p_custom_fields: isPlainObject(resolved.custom_fields) ? resolved.custom_fields
          : isPlainObject(context.trigger?.data?.lead_custom_fields) ? context.trigger.data.lead_custom_fields : null,
      });
      if (error) throw new Error(`create_lead failed: ${error.message}`);
      const r = (data ?? {}) as { lead_id?: string; created?: boolean; owner_user_id?: string | null };
      return { output: { lead_id: r.lead_id ?? null, created: !!r.created, owner_user_id: r.owner_user_id ?? null } };
    }

    case 'add_note': {
      const kind = String(resolved.entity_type ?? 'contact');
      const id = String(resolved.entity_id ?? '');
      const note = String(resolved.note ?? '').trim();
      if (!id || !note) return { output: { skipped: true, reason: 'missing_entity_or_note' } };
      // crm_notes.target_kind is 'contact' | 'company' by convention.
      if (kind !== 'contact' && kind !== 'company') return { output: { skipped: true, reason: `add_note supports contact/company (got '${kind}')` } };
      const table = kind === 'contact' ? 'crm_contacts' : 'crm_companies';
      let sel = supabase.from(table).select('id, workspace_id').eq('id', id);
      if (scope?.workspaceId) sel = sel.eq('workspace_id', scope.workspaceId);
      const { data: ent } = await sel.maybeSingle();
      if (!ent) return { output: { skipped: true, reason: `${kind} not found` } };
      const { error } = await supabase.from('crm_notes').insert({
        target_kind: kind, target_id: id, body: note,
        workspace_id: (ent as Record<string, unknown>).workspace_id, created_by: flowActorId(userId, scope),
      });
      if (error) throw new Error(`add_note failed: ${error.message}`);
      return { output: { added: true, entity_type: kind, entity_id: id } };
    }

    case 'update_contact': {
      const id = String(resolved.contact_id ?? '');
      const fields = (resolved.fields && typeof resolved.fields === 'object') ? resolved.fields as Record<string, unknown> : {};
      if (!id) return { output: { skipped: true, reason: 'no_contact_id' } };
      const patch: Record<string, unknown> = {};
      for (const k of CONTACT_UPDATABLE) if (k in fields) patch[k] = fields[k];
      if (!Object.keys(patch).length) return { output: { skipped: true, reason: 'no allowed fields to update' } };
      let u = supabase.from('crm_contacts').update(patch).eq('id', id);
      if (scope?.workspaceId) u = u.eq('workspace_id', scope.workspaceId);
      const { data, error } = await u.select('id').maybeSingle();
      if (error) throw new Error(`update_contact failed: ${error.message}`);
      if (!data) return { output: { skipped: true, reason: 'contact_not_found_in_workspace' } };
      return { output: { updated: true, fields: Object.keys(patch) } };
    }

    case 'update_product': {
      const id = String(resolved.product_id ?? '');
      const fields = (resolved.fields && typeof resolved.fields === 'object') ? resolved.fields as Record<string, unknown> : {};
      if (!id) return { output: { skipped: true, reason: 'no_product_id' } };
      const patch: Record<string, unknown> = {};
      for (const k of PRODUCT_UPDATABLE) if (k in fields) patch[k] = fields[k];
      if (!Object.keys(patch).length) return { output: { skipped: true, reason: 'no allowed fields to update' } };
      let u = supabase.from('products').update(patch).eq('id', id);
      if (scope?.workspaceId) u = u.eq('workspace_id', scope.workspaceId);
      const { data, error } = await u.select('id').maybeSingle();
      if (error) throw new Error(`update_product failed: ${error.message}`);
      if (!data) return { output: { skipped: true, reason: 'product_not_found_in_workspace' } };
      return { output: { updated: true, fields: Object.keys(patch) } };
    }

    /** Put work on somebody's list (#378 Phase 4). */
    /** Label / archive / star / mark read the Gmail thread a mail.received event came from. */
    case 'forward_message':
    case 'label_message':
    case 'file_supplier_document': {
      if (!scope?.mail) return { output: { skipped: true, reason: 'runs_only_when_an_email_arrives' } };
      const arrived = (context.trigger as { data?: Record<string, unknown> }).data ?? {};
      if (actionType === 'forward_message') return { output: await forwardMessage(supabase, scope.mail, resolved, arrived) };
      if (actionType === 'label_message') return { output: await labelMessage(supabase, scope.mail, resolved, arrived) };
      return { output: await fileSupplierDocument(supabase, scope.mail, arrived) };
    }

    case 'gmail_modify': {
      const accountId = String(resolved.account_id ?? '');
      const threadId = String(resolved.thread_id ?? '');
      if (!accountId || accountId.includes('{{') || !threadId || threadId.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_thread' } };
      }
      if (!scope?.workspaceId || scope.isGlobal) {
        return { output: { skipped: true, reason: 'only a workspace flow may act on a mailbox' } };
      }
      const { data: acct } = await supabase.from('mail_accounts')
        .select('id, workspace_id, is_shared, status').eq('id', accountId).maybeSingle();
      const a = acct as { workspace_id?: string; is_shared?: boolean; status?: string } | null;
      if (!a || a.workspace_id !== scope.workspaceId || !a.is_shared || a.status !== 'active') {
        return { output: { skipped: true, reason: 'not an active shared mailbox of this workspace' } };
      }
      const names = (v: unknown) => String(v ?? '').split(',').map((x) => x.trim()).filter((x) => x && !x.includes('{{')).slice(0, 10);
      if (isTestRun) return { output: { test: true, account_id: accountId, thread_id: threadId } };
      const res = await fetch(`${supabaseUrl}/functions/v1/gmail-api`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${supabaseServiceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'internal_modify', account_id: accountId, thread_id: threadId,
          add_names: names(resolved.add_labels), remove_names: names(resolved.remove_labels),
          archive: resolved.archive === true, mark_read: resolved.mark_read === true, star: resolved.star === true,
        }),
      });
      const j = await res.json().catch(() => ({})) as Record<string, unknown>;
      if (!res.ok) throw new Error(`gmail_modify failed: ${String(j.error ?? res.status)}`);
      return { output: { modified: true, thread_id: threadId, added: j.added ?? [], removed: j.removed ?? [] } };
    }

    case 'comment_reply':
    case 'comment_private_reply': {
      const threadId = String(resolved.thread_id ?? '');
      const commentId = String(resolved.comment_id ?? '');
      const message = String(resolved.message ?? '').trim();
      if (!threadId || threadId.includes('{{') || !commentId || commentId.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_comment' } };
      }
      if (!message || message.includes('{{')) return { output: { skipped: true, reason: 'no_message' } };
      if (!scope?.workspaceId || scope.isGlobal) {
        return { output: { skipped: true, reason: 'only a workspace flow may answer a comment' } };
      }
      const { data: thread } = await supabase.from('inbox_threads')
        .select('id, workspace_id, channel, metadata').eq('id', threadId).maybeSingle();
      const meta = ((thread as { metadata?: Record<string, unknown> } | null)?.metadata ?? {}) as Record<string, unknown>;
      if (!thread || thread.workspace_id !== scope.workspaceId || thread.channel !== 'social' || meta.social_kind !== 'comments') {
        return { output: { skipped: true, reason: 'not a comment thread of this workspace' } };
      }
      const isPrivate = actionType === 'comment_private_reply';
      const kind = isPrivate ? 'private_reply' : 'comment_reply';
      const { data: done } = await supabase.from('inbox_messages').select('id')
        .eq('thread_id', threadId).eq('metadata->>social_kind', kind).eq('metadata->>comment_id', commentId)
        .limit(1).maybeSingle();
      if (done) return { output: { skipped: true, reason: 'already answered', comment_id: commentId } };

      await assertSameWorkspace(supabase, 'inbox_threads', threadId, scope.workspaceId, 'comment thread');
      const claimMeta = isPrivate
        ? { channel: 'social', social_kind: 'private_reply', comment_id: commentId, automated: true, client_token: `${kind}:${commentId}` }
        : { channel: 'social', direction: 'outgoing', social_kind: 'comment_reply', comment_id: commentId, automated: true, client_token: `${kind}:${commentId}` };
      const { data: claim, error: claimErr } = await supabase.from('inbox_messages').insert({
        thread_id: threadId, message_type: isPrivate ? 'note' : 'text', attachments: [],
        body: isPrivate ? `Sent privately to the commenter by an automation: ${message}` : message,
        metadata: { ...claimMeta, delivery_status: 'sending' },
      }).select('id').single();
      if (claimErr?.code === '23505') return { output: { skipped: true, reason: 'already answered', comment_id: commentId } };
      if (claimErr) throw new Error(`${actionType} not sent: could not claim the comment (${claimErr.message})`);
      const claimId = (claim as { id: string }).id;

      const target = { accountId: String(meta.zernio_account_id ?? ''), postId: String(meta.zernio_post_id ?? ''), commentId, message };
      let res: Awaited<ReturnType<typeof sendSocialCommentReply>>;
      try {
        res = isPrivate ? await sendCommentPrivateReply(target) : await sendSocialCommentReply(target);
      } catch (e) {
        res = { success: false, error: e instanceof Error ? e.message : String(e) } as typeof res;
      }
      if (!res.success) {
        const { error: relErr } = await supabase.from('inbox_messages').delete().eq('id', claimId);
        if (relErr) console.error(`[flow-engine] ${actionType} claim could not be released`, claimId, relErr.message);
        throw new Error(`${actionType} not delivered: ${res.error ?? 'refused'}`);
      }

      const { error: noteErr } = await supabase.from('inbox_messages')
        .update({ metadata: { ...claimMeta, delivery_status: 'sent', relay: res } }).eq('id', claimId);
      if (noteErr) console.error(`[flow-engine] ${actionType} sent but not recorded on the thread`, threadId, noteErr.message);
      return { output: { replied: true, private: isPrivate, comment_id: commentId, message_id: res.messageId ?? null } };
    }

    case 'create_task': {
      const projectId = String(resolved.project_id ?? '');
      const title = String(resolved.title ?? '').trim();
      if (!projectId || projectId.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_project_id' } };
      }
      if (!title || title.includes('{{')) {
        return { output: { skipped: true, reason: 'unresolved_title' } };
      }

      let sel = supabase.from('projects').select('id, workspace_id').eq('id', projectId);
      if (scope?.workspaceId) sel = sel.eq('workspace_id', scope.workspaceId);
      const { data: proj } = await sel.maybeSingle();
      if (!proj) return { output: { skipped: true, reason: 'project not found in this workspace' } };

      // `client_visible` puts the task on the customer's view of the job. Default internal: a flow
      // that silently starts showing work to the client is the wrong direction to be wrong in.
      const visibility = resolved.visibility === 'client_visible' ? 'client_visible' : 'internal';
      // Only ever a plain date the operator (or the trigger payload) supplied. Nothing here
      // derives "today" — the DB session runs in UTC and would file it to yesterday for a Greek
      // workspace between local midnight and 02:00-03:00.
      const dueDate = typeof resolved.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(resolved.due_date)
        ? resolved.due_date
        : null;
      const assignee = typeof resolved.assignee_id === 'string' && !resolved.assignee_id.includes('{{')
        ? resolved.assignee_id
        : null;

      const { data, error } = await supabase.from('project_tasks').insert({
        project_id: projectId,
        title,
        description: typeof resolved.description === 'string' ? resolved.description : null,
        status: 'todo',
        visibility,
        due_date: dueDate,
        assignee_id: assignee,
        created_by: flowActorId(userId, scope),
      }).select('id').maybeSingle();
      if (error) throw new Error(`create_task failed: ${error.message}`);
      return { output: { created: true, task_id: (data as { id?: string } | null)?.id ?? null, project_id: projectId } };
    }

    /** Move a deal along the pipeline (#378 Phase 4). */
    case 'advance_deal_stage': {
      const dealId = String(resolved.deal_id ?? '');
      const stage = String(resolved.stage ?? '').trim();
      if (!dealId || dealId.includes('{{')) return { output: { skipped: true, reason: 'unresolved_deal_id' } };
      if (!stage || stage.includes('{{')) return { output: { skipped: true, reason: 'unresolved_stage' } };

      let sel = supabase.from('crm_deals').select('id, stage, deal_type_id').eq('id', dealId);
      if (scope?.workspaceId) sel = sel.eq('workspace_id', scope.workspaceId);
      const { data: deal } = await sel.maybeSingle();
      if (!deal) return { output: { skipped: true, reason: 'deal not found in this workspace' } };

      const from = (deal as { stage?: string }).stage ?? null;
      // Already there: report it rather than writing, so a flow that fires twice does not look
      // like it moved the deal twice in the run log.
      if (from === stage) return { output: { skipped: true, reason: 'already_in_stage', stage } };

      let u = supabase.from('crm_deals').update({ stage }).eq('id', dealId);
      if (scope?.workspaceId) u = u.eq('workspace_id', scope.workspaceId);
      const { data, error } = await u.select('id').maybeSingle();
      // The composite FK refuses a stage that does not belong to this deal's type. Surfaced, not
      // swallowed: a flow silently failing to move a deal is worse than one that reports why.
      if (error) throw new Error(`advance_deal_stage failed: ${error.message}`);
      return { output: { moved: !!data, deal_id: dealId, from, to: stage } };
    }

    /** Schedule money that is expected to move (#378 Phase 4). */
    case 'create_planned_payment': {
      const title = String(resolved.title ?? '').trim();
      const amount = Number(resolved.amount);
      const direction = resolved.direction === 'out' ? 'out' : resolved.direction === 'in' ? 'in' : null;
      const scheduledFor = typeof resolved.scheduled_for === 'string'
        && /^\d{4}-\d{2}-\d{2}$/.test(resolved.scheduled_for)
        ? resolved.scheduled_for : null;

      if (!scope?.workspaceId) return { output: { skipped: true, reason: 'no_workspace_scope' } };
      if (!title || title.includes('{{')) return { output: { skipped: true, reason: 'unresolved_title' } };
      if (!Number.isFinite(amount) || amount <= 0) return { output: { skipped: true, reason: 'amount must be a positive number' } };
      if (!direction) return { output: { skipped: true, reason: "direction must be 'in' or 'out'" } };
      // No fallback to "today": the DB session runs in UTC, so a derived date files a Greek
      // workspace's payment to yesterday. A schedule with no date is not a schedule.
      if (!scheduledFor) return { output: { skipped: true, reason: 'scheduled_for must be a YYYY-MM-DD date' } };

      // A settlement target is optional, but if one is named it must belong to this workspace —
      // flow-engine holds the service role, so nothing else checks that.
      const invoiceId = typeof resolved.invoice_id === 'string' && !resolved.invoice_id.includes('{{')
        ? resolved.invoice_id : null;
      const billId = typeof resolved.supplier_bill_id === 'string' && !resolved.supplier_bill_id.includes('{{')
        ? resolved.supplier_bill_id : null;
      for (const [table, id] of [['invoices', invoiceId], ['supplier_bills', billId]] as const) {
        if (!id) continue;
        const { data: found } = await supabase.from(table).select('id')
          .eq('id', id).eq('workspace_id', scope.workspaceId).maybeSingle();
        if (!found) return { output: { skipped: true, reason: `${table} not found in this workspace` } };
      }

      const { data, error } = await supabase.from('planned_payments').insert({
        workspace_id: scope.workspaceId,
        title,
        amount,
        direction,
        scheduled_for: scheduledFor,
        currency: typeof resolved.currency === 'string' && resolved.currency ? resolved.currency : 'EUR',
        notes: typeof resolved.notes === 'string' ? resolved.notes : null,
        invoice_id: invoiceId,
        supplier_bill_id: billId,
        created_by: flowActorId(userId, scope),
      }).select('id').maybeSingle();
      if (error) throw new Error(`create_planned_payment failed: ${error.message}`);
      return { output: { created: true, planned_payment_id: (data as { id?: string } | null)?.id ?? null, direction, amount } };
    }

    /** Attach a document to the job or the deal it belongs to (#378 Phase 4). */
    case 'link_document': {
      const docKind = String(resolved.document_kind ?? '');
      const docId = String(resolved.document_id ?? '');
      const targetKind = String(resolved.target_kind ?? '');
      const targetId = String(resolved.target_id ?? '');

      if (!scope?.workspaceId) return { output: { skipped: true, reason: 'no_workspace_scope' } };
      if (!docId || docId.includes('{{')) return { output: { skipped: true, reason: 'unresolved_document_id' } };

      const DOC_TABLES: Record<string, string> = {
        invoice: 'invoices', order: 'orders', quote: 'quotes', expense: 'supplier_bills',
      };
      const docTable = DOC_TABLES[docKind];
      if (!docTable) return { output: { skipped: true, reason: `link_document does not support document_kind '${docKind}'` } };

      // Which column the target writes, and which table proves it exists. `supplier_bills` has no
      // deal_id — a supplier's bill is a cost, not something a pipeline deal was won on — so that
      // combination is refused by name rather than silently writing nothing.
      const TARGETS: Record<string, { column: string; table: string }> = {
        project: { column: 'project_id', table: 'projects' },
        deal: { column: 'deal_id', table: 'crm_deals' },
      };
      const target = TARGETS[targetKind];
      if (!target) return { output: { skipped: true, reason: `link_document does not support target_kind '${targetKind}'` } };
      if (target.column === 'deal_id' && docTable === 'supplier_bills') {
        return { output: { skipped: true, reason: 'a supplier bill has no deal — it is a cost, not something a deal was won on' } };
      }

      // Clearing is legitimate: "deal lost -> detach the quote".
      const clearing = !targetId || targetId.includes('{{');
      if (!clearing) {
        const { data: found } = await supabase.from(target.table).select('id')
          .eq('id', targetId).eq('workspace_id', scope.workspaceId).maybeSingle();
        if (!found) return { output: { skipped: true, reason: `${targetKind} not found in this workspace` } };
      }

      const { data, error } = await supabase.from(docTable)
        .update({ [target.column]: clearing ? null : targetId })
        .eq('id', docId).eq('workspace_id', scope.workspaceId)
        .select('id').maybeSingle();
      if (error) throw new Error(`link_document failed: ${error.message}`);
      if (!data) return { output: { skipped: true, reason: `${docKind} not found in this workspace` } };
      return { output: { linked: !clearing, document_kind: docKind, target_kind: targetKind } };
    }

    default:
      return { output: { skipped: true, reason: `Unknown action type: ${actionType}` } };
  }
}

// GRAPH WALKER (BFS)

async function executeFlowGraph(
  supabase: DbClient,
  graph: FlowGraph,
  runId: string,
  triggerData: Record<string, unknown>,
  isTestRun: boolean,
  userId?: string,
  scope?: FlowScope,
  /** Continue a parked run: the saved context, starting at the delay's next nodes. */
  resume?: { context: ExecutionContext; startIds: string[] },
): Promise<{ waits: number }> {
  const { nodes, edges } = graph;
  const context: ExecutionContext = resume?.context ?? { trigger: { data: triggerData } };
  let waits = 0;

  // A flow with no trigger node is on-demand (Run Now): it starts at every node nothing feeds.
  const walkStart = Date.now();
  const triggerNode = nodes.find((n) => n.type === 'triggerNode');
  const startIds = resume
    ? resume.startIds
    : triggerNode
      ? [triggerNode.id]
      : nodes.filter((n) => !edges.some((e) => e.target === n.id)).map((n) => n.id);
  if (startIds.length === 0 && !resume) throw new Error('This flow has no nodes to run');

  const queue: Array<{ nodeId: string; incomingBranch: string | null }> =
    startIds.map((nodeId) => ({ nodeId, incomingBranch: null }));
  const visited = new Set<string>();
  let executionOrder = 0;
  // A node failure must NOT abort independent (sibling) branches — e.g. a best-effort
  // send_email failure can't be allowed to block the reliable create_notification on a
  // parallel branch. We remember the first error, skip only the failed node's subtree,
  // finish the rest of the walk, then surface the error afterwards.
  let pendingError: (Error & { __runAlreadyFailed?: boolean }) | null = null;
  let pendingErrorNodeId: string | null = null;

  while (queue.length > 0) {
    const { nodeId } = queue.shift()!;
    if (visited.has(nodeId)) continue;
    visited.add(nodeId);

    const node = nodes.find((n) => n.id === nodeId);
    if (!node) continue;

    const stepStartTime = Date.now();

    const { data: step, error: stepError } = await supabase
      .from('flow_run_steps')
      .insert({
        flow_run_id: runId,
        node_id: node.id,
        node_type: node.data.category,
        node_label: node.data.label,
        node_config: node.data.config,
        status: 'running',
        input_data: node.type === 'triggerNode' ? triggerData : {},
        execution_order: executionOrder++,
        started_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (stepError) {
      console.error('Failed to create step:', stepError);
      continue;
    }

    try {
      let output: Record<string, unknown> = {};
      let branch: string | undefined;

      if (node.type === 'triggerNode') {
        // Keep BOTH shapes reachable from downstream templates. The run context
        // is initialised as { trigger: { data: triggerData } } (so seeded system
        // flows can template {{trigger.data.X}}), but storing this node's output
        // below (`context[nodeId] = output`) overwrites context.trigger.
        output = { ...triggerData, data: triggerData };
      } else if (node.type === 'conditionNode' && node.data.conditionType === 'loop') {
        // Fan-out: run the directly-connected downstream action node(s) once per
        // item in a collection. config: { collection_field: 'trigger.data.items',
        // item_variable: 'item', max_iterations: 100 }. Single-level body (direct
        // action children); each iteration exposes context[item_variable] +
        // context.loop_index, so an action can template {{item}} or {{item.field}}.
        const loopCfg = node.data.config as {
          collection_field?: string;
          item_variable?: string;
          max_iterations?: number;
        };
        const loopPath = String(loopCfg.collection_field || '').replace(/\{\{|\}\}/g, '').trim();
        const loopRaw = getNestedValue(context as unknown as Record<string, unknown>, loopPath);
        const hardCap = Math.min(Number(loopCfg.max_iterations) || 100, 1000);
        const loopItems = Array.isArray(loopRaw) ? loopRaw.slice(0, hardCap) : [];
        const itemVar = loopCfg.item_variable || 'item';
        const loopChildIds = edges.filter((e) => e.source === nodeId).map((e) => e.target);

        for (let i = 0; i < loopItems.length; i++) {
          (context as Record<string, unknown>)[itemVar] = loopItems[i];
          (context as Record<string, unknown>).loop_index = i;
          for (const cid of loopChildIds) {
            const child = nodes.find((n) => n.id === cid);
            if (!child || child.type !== 'actionNode') continue;
            const iterStart = Date.now();
            const res = await executeAction(supabase, child, context, isTestRun, userId, scope);
            await supabase.from('flow_run_steps').insert({
              flow_run_id: runId,
              node_id: child.id,
              node_type: 'action',
              node_label: `${child.data.label} [#${i}]`,
              node_config: child.data.config,
              status: res.output?.skipped === true ? 'skipped' : 'completed',
              output_data: res.output,
              execution_order: executionOrder++,
              started_at: new Date(iterStart).toISOString(),
              completed_at: new Date().toISOString(),
              duration_ms: Date.now() - iterStart,
            });
          }
        }
        delete (context as Record<string, unknown>)[itemVar];
        delete (context as Record<string, unknown>).loop_index;
        // Children ran inline — mark visited so the BFS doesn't re-run them.
        for (const cid of loopChildIds) visited.add(cid);
        output = { looped: true, item_count: loopItems.length };
      } else if (node.type === 'conditionNode') {
        const result = await executeCondition(node, context);
        output = result.output;
        branch = result.branch;

        if (branch === '__wait__' && isTestRun) {
          output = { ...output, waiting: false, skipped_in_test: true };
          branch = 'output';
        } else if (branch === '__wait__') {
          if (!scope?.flowId) throw new Error('A delay can only park a run of a saved flow.');
          context[nodeId] = output;
          const nextIds = edges.filter((e) => e.source === nodeId && e.sourceHandle === 'output').map((e) => e.target);
          const { error: waitErr } = await supabase.from('flow_run_waits').insert({
            flow_run_id: runId, flow_id: scope.flowId, workspace_id: scope.workspaceId, node_id: nodeId,
            next_node_ids: nextIds, resume_at: output.resume_at, context: JSON.parse(JSON.stringify(context)),
            muted_actions: [...(scope.mutedActions ?? [])],
          });
          if (waitErr) throw new Error(`Could not park the run at this delay: ${waitErr.message}`);
          await supabase.from('flow_run_steps').update({
            status: 'waiting', output_data: output, branch_taken: 'waiting',
            completed_at: new Date().toISOString(), duration_ms: Date.now() - stepStartTime,
          }).eq('id', step.id);
          waits++;
          continue;
        }

        // If filter says stop, mark as skipped and don't continue
        if (branch === '__stop__') {
          await supabase
            .from('flow_run_steps')
            .update({
              status: 'skipped',
              output_data: output,
              branch_taken: 'filtered_out',
              completed_at: new Date().toISOString(),
              duration_ms: Date.now() - stepStartTime,
            })
            .eq('id', step.id);
          continue;
        }
      } else if (node.type === 'actionNode') {
        const result = await executeAction(supabase, node, context, isTestRun, userId, scope);
        output = result.output;
      }

      context[nodeId] = output;

      // An action that returns `skipped` did nothing; recording it as completed hid that.
      await supabase
        .from('flow_run_steps')
        .update({
          status: output?.skipped === true ? 'skipped' : 'completed',
          output_data: output,
          branch_taken: branch || null,
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - stepStartTime,
        })
        .eq('id', step.id);

      // Determine next nodes
      if (node.type === 'conditionNode' && branch) {
        // For conditions, only follow the taken branch
        const branchEdges = edges.filter(
          (e) => e.source === nodeId && e.sourceHandle === branch,
        );
        for (const edge of branchEdges) {
          queue.push({ nodeId: edge.target, incomingBranch: branch });
        }
      } else {
        // For triggers/actions, follow all outgoing edges
        const outEdges = edges.filter((e) => e.source === nodeId);
        for (const edge of outEdges) {
          queue.push({ nodeId: edge.target, incomingBranch: null });
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);

      // Update step as failed
      await supabase
        .from('flow_run_steps')
        .update({
          status: 'failed',
          error_message: errorMessage,
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - stepStartTime,
        })
        .eq('id', step.id);

      // Record the first failure but KEEP DRAINING the queue so sibling branches still run.
      // Crucially we do NOT enqueue this node's downstream edges here, so the failed node's
      // subtree is skipped while parallel branches (already queued) execute.
      if (!pendingError) {
        pendingError = (error instanceof Error ? error : new Error(errorMessage)) as Error & {
          __runAlreadyFailed?: boolean;
        };
        pendingErrorNodeId = nodeId;
      }
    }
  }

  // A node failed mid-walk: every independent branch has now run (so the bell still went
  // out even if the email branch failed). Record the run as failed — single authoritative
  // write, then surface the error so the outer handler skips its own write.
  if (pendingError) {
    await supabase
      .from('flow_runs')
      .update({
        status: 'failed',
        error_message: pendingError.message,
        error_node_id: pendingErrorNodeId,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - walkStart,
      })
      .eq('id', runId);
    pendingError.__runAlreadyFailed = true;
    throw pendingError;
  }
  return { waits };
}

// REQUEST HANDLERS

// Max runs/minute for one flow before we treat it as a runaway loop and refuse (backstop only —
// a legit high-volume flow should stay far below this).
/**
 * Tables `log_event` may write (#357 AE-2).
 *
 * EMPTY BY MEASUREMENT: no flow in the database uses `log_event`, and the dedup-marker table its
 * docstring describes does not exist. An empty allowlist therefore breaks nothing and converts an
 * arbitrary service-role INSERT into an opt-in one. Add a table here — in code, with review —
 * when something genuinely needs it.
 */
const LOG_EVENT_ALLOWED_TABLES = new Set<string>([]);

const MAX_FLOW_RUNS_PER_MINUTE = 120;

function mailScopeOf(flow: Record<string, any>): MailActionScope | undefined {
  if (flow.trigger_type !== 'mail.arrived' || !flow.workspace_id) return undefined;
  return { workspaceId: flow.workspace_id, privateTo: flow.private_to ?? null, ownerUserId: flow.created_by ?? null };
}

/** Runs per minute across ALL flows in one workspace — the chain breaker (#357 AE-3). */
const MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE = 200;

async function handleExecuteFlow(
  supabase: DbClient,
  body: { flow_id: string; trigger_data?: Record<string, unknown> },
  isTestRun: boolean,
  initiatedBy: string,
  access?: { trusted: boolean; callerUserId: string | null },
  /** Channels the EVENT's workspace muted on this flow (trigger-event dispatch only — a manual
   *  admin Run has no tenant context and is never muted). */
  mutedActions?: string[],
): Promise<Response> {
  const { flow_id, trigger_data = {} } = body;

  // Load the flow
  const { data: flow, error: flowError } = await supabase
    .from('flows')
    .select('*')
    .eq('id', flow_id)
    .single();

  if (flowError || !flow) {
    return jsonResponse({ success: false, error: 'Flow not found' }, 404);
  }

  // SECURITY (BOLA): the direct execute-flow / test-flow entrypoints run under the service role,
  // so without this check any authenticated user could run ANOTHER tenant's flow by id — billing their
  // credit pool and sending mail/WhatsApp from their BYOK sender. A caller may run a workspace flow
  // only if they belong to that workspace; a global/operator flow only if they are a platform admin
  // (so the admin builder's Run/Test still works). Internal trigger-event dispatch passes no `access`
  // (it already scoped the match), so it is unaffected.
  if (access && !access.trusted) {
    const globalFlow = flow.is_global === true || !flow.workspace_id;
    const denied = !access.callerUserId
      || (globalFlow
        ? !(await isPlatformAdmin(supabase, access.callerUserId))
        : !(await userHasWorkspaceCapability(supabase, access.callerUserId, flow.workspace_id as string, 'workspace.manage')));
    if (denied || (flow.private_to && flow.private_to !== access.callerUserId)) return jsonResponse({ success: false, error: 'Flow not found' }, 404);
  }

  if (!isTestRun && flow.status !== 'active' && flow.status !== 'draft') {
    return jsonResponse({
      success: false,
      error: `Flow is ${flow.status} and cannot be executed`,
    }, 400);
  }

  const graph = flow.graph_definition as FlowGraph;
  if (!graph.nodes || graph.nodes.length === 0) {
    return jsonResponse({ success: false, error: 'Flow has no nodes' }, 400);
  }

  /**
   * The workspace this run ACTS IN (#357 AE-3).
   *
   * NOT `flow.workspace_id` on its own: a GLOBAL flow has none and executes inside every tenant,
   * so grouping by it would put every operator-flow run in one null bucket and never match a
   * tenant. The EVENT's workspace is the real answer — the same trap CLAUDE.md records for the
   * flow mute logic.
   */
  const effectiveWorkspaceId = ((flow.workspace_id as string | null)
    ?? (typeof trigger_data?.workspace_id === 'string' ? trigger_data.workspace_id : null)) || null;

  // Runaway-loop backstop: flows can re-trigger OUT of process (an action mutates a row → a DB trigger
  // emits a new event → this flow matches again), so an in-graph depth counter can't see the chain.
  // Instead cap how often a single flow may run — a tight self-retrigger loop blows past this in
  // seconds, while a normal high-volume flow stays well under it. Complements the per-loop-node cap.
  if (!isTestRun) {
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count: recentRuns, error: runCountErr } = await supabase
      .from('flow_runs')
      .select('id', { count: 'exact', head: true })
      .eq('flow_id', flow_id)
      .gte('started_at', since)
      .or('error_message.is.null,error_message.not.like.refused:*');
    // A brake that cannot read its own gauge must engage, not disengage. `count ?? 0` turned an
    // unanswerable query into "this flow has run zero times this minute" — and the condition most
    // likely to make this count fail is a database already under load from the runaway loop this
    // exists to stop. The brake came off exactly when it was needed.
    if (runCountErr) {
      console.error(`[flow-engine] could not count recent runs for flow ${flow_id} — refusing (fail closed):`, runCountErr.message);
      return jsonResponse({ success: false, error: 'run_rate_unverifiable', data: { flow_id } }, 429);
    }
    if ((recentRuns ?? 0) >= MAX_FLOW_RUNS_PER_MINUTE) {
      console.warn(`[flow-engine] flow ${flow_id} exceeded ${MAX_FLOW_RUNS_PER_MINUTE} runs/min — suspected loop, refusing`);
      return jsonResponse({ success: false, error: 'run_rate_exceeded', data: { flow_id } }, 429);
    }

    /**
     * The CHAIN breaker (#357 AE-3). Two flows triggering each other never touch the per-flow
     * cap above; this counts every flow in the workspace, which is the only thing the whole
     * chain has in common.
     *
     * Skipped when there is no effective workspace — a manual admin run and a test run have no
     * tenant context, and they are the two cases an operator reaches for while diagnosing a
     * loop. Refusing those would take away the tool.
     */
    if (effectiveWorkspaceId) {
      const { count: wsRuns, error: wsCountErr } = await supabase
        .from('flow_runs')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', effectiveWorkspaceId)
        .gte('started_at', since)
        .or('error_message.is.null,error_message.not.like.refused:*');
      // Same rule as the per-flow cap above — and more so here, because this is the breaker for
      // two flows triggering each other, which the per-flow cap never sees.
      if (wsCountErr) {
        console.error(`[flow-engine] could not count workspace runs for ${effectiveWorkspaceId} — refusing (fail closed):`, wsCountErr.message);
        return jsonResponse({ success: false, error: 'run_rate_unverifiable', data: { flow_id } }, 429);
      }
      if ((wsRuns ?? 0) >= MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE) {
        console.error(
          `[flow-engine] workspace ${effectiveWorkspaceId} exceeded `
          + `${MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE} flow runs/min across all flows — suspected `
          + `cross-flow loop, refusing (flow ${flow_id})`,
        );
        return jsonResponse(
          { success: false, error: 'workspace_run_rate_exceeded', data: { workspace_id: effectiveWorkspaceId } },
          429,
        );
      }
    }
  }

  const runStartTime = Date.now();

  // Create run record
  const { data: run, error: runError } = await supabase
    .from('flow_runs')
    .insert({
      flow_id,
      flow_version: flow.version,
      status: 'running',
      trigger_type: flow.trigger_type,
      trigger_event_data: trigger_data,
      initiated_by: initiatedBy,
      is_test_run: isTestRun,
      // Recorded so the chain breaker above has something to count (#357 AE-3), and so
      // per-tenant flow activity is answerable at all.
      workspace_id: effectiveWorkspaceId,
      started_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (runError) {
    return jsonResponse({ success: false, error: `Failed to create run: ${runError.message}` }, 500);
  }

  // The flow's own scope drives BYOK sender resolution AND per-run credit metering.
  const scope: FlowScope = {
    flowId: flow_id,
    workspaceId: (flow.workspace_id as string | null) ?? null,
    isGlobal: flow.is_global === true,
    ownerUserId: (flow.created_by as string | null) ?? null,
    triggerType: (flow.trigger_type as string | null) ?? undefined,
    mail: access ? undefined : mailScopeOf(flow),
    mutedActions: mutedActions && mutedActions.length ? new Set(mutedActions) : undefined,
  };

  // Every TENANT flow RUN costs a base fee billed to the workspace credit pool
  // (operator/global flows and test runs are free). Debit BEFORE running (invariant #10):
  // if the workspace pool can't cover it, don't do the work — mark the run failed.
  const isTenantRun = !isTestRun && !!scope.workspaceId && !scope.isGlobal;
  if (isTenantRun && scope.ownerUserId) {
    try {
      const { data: debitRes } = await supabase.rpc('debit_credits', {
        p_user_id: scope.ownerUserId,
        p_amount: FLOW_RUN_BASE_CREDITS,
        p_operation_type: 'flow_run',
        p_description: `Automation "${flow.name}" run`,
        p_metadata: { flow_id, run_id: run.id, trigger_type: flow.trigger_type },
        p_workspace_id: scope.workspaceId,
      });
      const debit = Array.isArray(debitRes) ? debitRes[0] : debitRes;
      if (!debit?.success) {
        await supabase.from('flow_runs').update({
          status: 'failed',
          error_message: `insufficient_credits: ${debit?.error_message || 'workspace credit pool exhausted'}`,
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - runStartTime,
        }).eq('id', run.id);
        return jsonResponse({ success: false, error: 'insufficient_credits', data: { run_id: run.id } }, 402);
      }
    } catch (e) {
      // A debit RPC failure is fail-closed for a paid run: don't perform the work uncharged.
      await supabase.from('flow_runs').update({
        status: 'failed',
        error_message: `credit_debit_error: ${(e as Error).message}`,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - runStartTime,
      }).eq('id', run.id);
      return jsonResponse({ success: false, error: 'credit_debit_error', data: { run_id: run.id } }, 402);
    }
  }

  try {
    // Execute the graph
    const walk = await executeFlowGraph(supabase, graph, run.id, trigger_data, isTestRun, initiatedBy, scope);
    const finalStatus = walk.waits > 0 ? 'waiting' : 'completed';

    const durationMs = Date.now() - runStartTime;
    await supabase
      .from('flow_runs')
      .update(finalStatus === 'completed'
        ? { status: 'completed', completed_at: new Date().toISOString(), duration_ms: durationMs }
        : { status: 'waiting' })
      .eq('id', run.id);

    // Return the run with steps
    const { data: steps } = await supabase
      .from('flow_run_steps')
      .select('*')
      .eq('flow_run_id', run.id)
      .order('execution_order', { ascending: true });

    return jsonResponse({
      success: true,
      data: {
        ...run,
        status: finalStatus,
        duration_ms: durationMs,
        steps: steps || [],
      },
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const durationMs = Date.now() - runStartTime;

    // Only write failure if the graph walker hasn't already done so (avoids double-write)
    if (!(error as any).__runAlreadyFailed) {
      await supabase
        .from('flow_runs')
        .update({
          status: 'failed',
          error_message: errorMessage,
          completed_at: new Date().toISOString(),
          duration_ms: durationMs,
        })
        .eq('id', run.id);
    }

    return jsonResponse({
      success: false,
      error: errorMessage,
      data: { run_id: run.id },
    }, 500);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// SECURITY: these events assert a financial/trust/system fact (payment settled, role approved,
// invoice issued, a backend job finished). They are emitted ONLY by trusted server code
// (emitFlowEvent from edge functions / DB triggers), NEVER by the browser. A plain authenticated
// user must not be able to POST trigger-event with one of these and drive a global notification/email
// flow with attacker-chosen data (e.g. fake "invoice_paid" / "role_upgrade_approved" to any recipient).
const SERVER_ONLY_EVENTS = new Set<string>([
  'invoice_paid', 'invoice_issued', 'receipt_issued',
  'credit_note_issued', 'delivery_note_issued', 'sales_order_confirmed', 'purchase_order_confirmed',
  'stripe_payment_succeeded', 'stripe_payment_failed',
  'role_upgrade_approved', 'role_upgrade_rejected', 'role_upgrade_request_submitted',
  'finance_follow_up', 'finance_document_requested', 'module_access_requested', 'workspace_access_requested',
  // A self-hosting enquiry emails the platform operator. Server-only, or any authenticated
  // user could POST a forged one and put attacker-chosen text in that mailbox.
  'self_hosting_requested',
  'marketplace_application_submitted', 'marketplace_application_reviewed',
  // #462 — asserts the corpus matched a saved signal; only evaluate_signals (SQL) may say so.
  'signal.matched',
  // #193 — both assert a fact about a LEGAL document / the operator's provider account.
  'fiscal_document_rejected', 'fiscal_credits_low',
  'server_maintenance_completed',
  // Their payload carries a whole pre-built email body and its recipient.
  'moodboard_dormancy_warning', 'moodboard_dormancy_reminder',
  'hr_late_checkin', 'hr.applicant_stage_changed', 'background_agent_failed',
  'material_alert', 'inventory_low_stock', 'freight_quote_requested', 'order_dispatched', 'marketplace_want_match',
  'purchase_order.sent', 'quote_pdf_generated', 'quote_acceptance_confirmed',
  'video_generation_completed', 'video_generation_failed',
  'virtual_staging_completed', 'svbrdf_extraction_complete',
  'agent_search_completed', 'daily_brief', 'inbox.message_received', 'inbox.thread_assigned',
  'inbox.thread_labeled', 'inbox.follow_up_due', 'inquiry_received', 'crm.lead_follow_up_due',
  'seo.ranking_movement', 'seo.backlink_movement', 'seo.site_health_changed',
  'seo.article_refresh_due', 'seo.refresh_ready',
  // It points the mail actions at a message, so only the code that received the email may raise it.
  'mail.arrived',
]);

/** Queue this event for every active tenant endpoint that opted into its type (#330). */
/** Resume every due parked branch once (the claim is the idempotency), then settle its run. */
async function handleResumeWaits(supabase: DbClient): Promise<Response> {
  const { data: waits, error } = await supabase.rpc('claim_due_flow_waits', { p_limit: 20 });
  if (error) return jsonResponse({ success: false, error: `Could not claim waits: ${error.message}` }, 500);
  const results: Array<{ wait_id: string; outcome: string }> = [];

  for (const w of (waits ?? []) as Array<Record<string, any>>) {
    const [{ data: run }, { data: flow }] = await Promise.all([
      supabase.from('flow_runs').select('id, status, trigger_event_data, initiated_by, started_at').eq('id', w.flow_run_id).maybeSingle(),
      supabase.from('flows').select('id, name, status, graph_definition, workspace_id, is_global, created_by, trigger_type, private_to').eq('id', w.flow_id).maybeSingle(),
    ]);
    if (!run || !flow) { results.push({ wait_id: w.id, outcome: 'run_or_flow_gone' }); continue; }
    const parkedStep = (status: 'completed' | 'skipped') => supabase.from('flow_run_steps').update({ status })
      .eq('flow_run_id', run.id).eq('node_id', w.node_id).eq('status', 'waiting');
    const runnable = flow.status === 'active' || flow.status === 'draft';
    if (!runnable || run.status === 'cancelled' || run.status === 'failed') {
      await supabase.from('flow_run_waits').update({ status: 'cancelled' }).eq('id', w.id);
      const { error: stepErr } = await parkedStep('skipped');
      if (stepErr) console.error('[flow-engine] cancelled wait step could not be settled', run.id, stepErr.message);
      if (run.status === 'waiting') {
        await supabase.from('flow_runs').update({
          status: 'cancelled', error_message: 'The automation was paused while this run was waiting.',
          completed_at: new Date().toISOString(),
        }).eq('id', run.id);
      }
      results.push({ wait_id: w.id, outcome: 'cancelled' });
      continue;
    }

    await supabase.from('flow_runs').update({ status: 'running' }).eq('id', run.id);
    const { error: stepErr } = await parkedStep('completed');
    if (stepErr) console.error('[flow-engine] resumed wait step could not be settled', run.id, stepErr.message);
    const scope: FlowScope = {
      flowId: flow.id,
      workspaceId: (flow.workspace_id as string | null) ?? null,
      isGlobal: flow.is_global === true,
      ownerUserId: (flow.created_by as string | null) ?? null,
      triggerType: (flow.trigger_type as string | null) ?? undefined,
      mail: run.initiated_by === 'system' ? mailScopeOf(flow) : undefined,
      mutedActions: Array.isArray(w.muted_actions) && w.muted_actions.length ? new Set(w.muted_actions as string[]) : undefined,
    };
    try {
      const walk = await executeFlowGraph(
        supabase, flow.graph_definition as FlowGraph, run.id, (run.trigger_event_data ?? {}) as Record<string, unknown>,
        false, run.initiated_by ?? 'system', scope, { context: w.context as ExecutionContext, startIds: (w.next_node_ids ?? []) as string[] },
      );
      const { count } = await supabase.from('flow_run_waits').select('id', { count: 'exact', head: true })
        .eq('flow_run_id', run.id).eq('status', 'waiting');
      const done = walk.waits === 0 && (count ?? 0) === 0;
      const { error: settleErr } = await supabase.from('flow_runs').update(done
        ? { status: 'completed', completed_at: new Date().toISOString(), duration_ms: Date.now() - new Date(run.started_at).getTime() }
        : { status: 'waiting' }).eq('id', run.id);
      if (settleErr) console.error('[flow-engine] resumed run could not be settled', run.id, settleErr.message);
      results.push({ wait_id: w.id, outcome: settleErr ? `settle_failed: ${settleErr.message}` : done ? 'completed' : 'waiting' });
    } catch (e) {
      if (!(e as { __runAlreadyFailed?: boolean }).__runAlreadyFailed) {
        const { error: failErr } = await supabase.from('flow_runs').update({
          status: 'failed', error_message: e instanceof Error ? e.message : String(e), completed_at: new Date().toISOString(),
        }).eq('id', run.id);
        if (failErr) console.error('[flow-engine] resumed run failure could not be recorded', run.id, failErr.message);
      }
      results.push({ wait_id: w.id, outcome: 'failed' });
    }
  }
  return jsonResponse({ success: true, resumed: results.length, results });
}

async function enqueueTenantWebhooks(
  supabase: DbClient,
  workspaceId: string,
  eventType: string,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    const { data: hooks, error } = await supabase
      .from('workspace_webhooks')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('is_active', true)
      .contains('event_types', [eventType]);
    if (error || !hooks?.length) return;

    await supabase.from('workspace_webhook_deliveries').insert(
      hooks.map((h: { id: string }) => ({
        webhook_id: h.id,
        workspace_id: workspaceId,
        event_type: eventType,
        // A stable envelope, so a tenant parser does not break when we add fields to `data`.
        payload: { type: eventType, workspace_id: workspaceId, data },
      })),
    );
  } catch (err) {
    // Never fail the emit over a webhook enqueue — the caller is mid-business-transaction.
    console.error('[flow-engine] webhook enqueue failed', { workspaceId, eventType, err });
  }
}

/** Run one matched email. The claim (`awaiting` → `running`) is the caller's; this records how it ended. */
async function runMailMatch(supabase: DbClient, matchId: string, flowId: string, data: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const res = await handleExecuteFlow(supabase, { flow_id: flowId, trigger_data: data }, false, 'system');
  const out = await res.json().catch(() => ({})) as { success?: boolean; error?: string; data?: { id?: string; run_id?: string } };
  const runId = out.data?.id ?? out.data?.run_id ?? null;
  let problem = res.ok && out.success !== false ? null : String(out.error ?? `http_${res.status}`);
  if (!problem && runId) {
    const { data: skipped } = await supabase.from('flow_run_steps').select('node_label, output_data')
      .eq('flow_run_id', runId).eq('status', 'skipped').limit(1).maybeSingle();
    if (skipped) problem = `${skipped.node_label}: ${String((skipped.output_data as { reason?: string } | null)?.reason ?? 'skipped')}`;
  }
  const { error } = await supabase.from('mail_rule_matches')
    .update({ status: problem ? 'failed' : 'done', error: problem, run_id: runId }).eq('id', matchId);
  if (error) console.error('[flow-engine] email rule outcome not recorded', matchId, error.message);
  return problem ? { ok: false, error: problem } : { ok: true };
}

/** One row per rule and email: it stops a second run, and holds the ones a person decides. */
async function handleMailArrived(supabase: DbClient, workspaceId: string, raw: Record<string, unknown>): Promise<Response> {
  const { rule_matches, ...data } = raw;
  const matches = (Array.isArray(rule_matches) ? rule_matches : []) as Array<{ flow_id: string; match: string; reason?: string; leave_out?: string[] }>;
  const key = String(data.message_key ?? '');
  if (!matches.length || !key) return jsonResponse({ success: true, data: { triggered: 0 } });
  const { data: flows, error } = await supabase.from('flows').select('id, private_to, trigger_config')
    .in('id', matches.map((m) => m.flow_id)).eq('workspace_id', workspaceId).eq('trigger_type', 'mail.arrived').eq('status', 'active');
  if (error) return jsonResponse({ success: false, error: error.message }, 500);
  const privateTo = typeof data.private_to === 'string' ? data.private_to : null;
  let succeeded = 0, failed = 0, waiting = 0;
  for (const f of flows ?? []) {
    if (privateTo && f.private_to !== privateTo) continue;
    const m = matches.find((x) => x.flow_id === f.id)!;
    const eventData = m.leave_out?.length ? { ...data, leave_out: m.leave_out } : data;
    const ask = m.match !== 'yes' || (f.trigger_config as { rule?: { ask_first?: boolean } } | null)?.rule?.ask_first === true;
    const { data: row, error: claimErr } = await supabase.from('mail_rule_matches').insert({
      flow_id: f.id, workspace_id: workspaceId, private_to: f.private_to, message_key: key, status: ask ? 'awaiting' : 'running',
      reason: m.reason ?? null, title: String(data.subject || '(no subject)').slice(0, 300),
      from_label: String(data.from_name || data.from_address || '').slice(0, 200) || null, event_data: eventData,
    }).select('id').single();
    if (claimErr) {
      if (claimErr.code !== '23505') { failed++; console.error('[flow-engine] email rule match not recorded', f.id, claimErr.message); }
      continue;
    }
    if (ask) { waiting++; continue; }
    if ((await runMailMatch(supabase, row.id, f.id, eventData)).ok) succeeded++; else failed++;
  }
  return jsonResponse({ success: true, data: { triggered: succeeded + failed, succeeded, failed, waiting } });
}

async function handleDecideMatch(supabase: DbClient, body: { match_id?: string; approve?: boolean }, userId: string): Promise<Response> {
  const notFound = () => jsonResponse({ success: false, error: 'That email is no longer waiting.' }, 404);
  const matchId = String(body.match_id ?? '');
  if (!UUID_RE.test(matchId)) return notFound();
  const { data: m } = await supabase.from('mail_rule_matches').select('id, flow_id, workspace_id, private_to, event_data').eq('id', matchId).maybeSingle();
  if (!m || (m.private_to && m.private_to !== userId)) return notFound();
  if (!(await userHasWorkspaceCapability(supabase, userId, m.workspace_id, 'workspace.manage'))) return notFound();
  const { data: claimed, error } = await supabase.from('mail_rule_matches')
    .update({ status: body.approve === true ? 'running' : 'dismissed', decided_by: userId, decided_at: new Date().toISOString() })
    .eq('id', matchId).eq('status', 'awaiting').select('id');
  if (error) return jsonResponse({ success: false, error: error.message }, 500);
  if (!claimed?.length) return notFound();
  if (body.approve !== true) return jsonResponse({ success: true, data: { status: 'dismissed' } });
  const r = await runMailMatch(supabase, matchId, m.flow_id, m.event_data as Record<string, unknown>);
  return jsonResponse({ success: r.ok, error: r.error, data: { status: r.ok ? 'done' : 'failed' } });
}

async function handleTriggerEvent(
  supabase: DbClient,
  body: { event_type: string; data: Record<string, unknown> },
  auth: AuthResult,
  req: Request,
): Promise<Response> {
  const { event_type, data } = body;

  // Resolve the AUTHORITATIVE workspace for this event. Trust the payload's
  // workspace_id ONLY from a trusted server emitter (service-role bearer or the cron
  // secret — how emitFlowEvent / DB triggers dispatch). A plain authenticated user may
  // only scope to a workspace they actually belong to (verified via userCanAccessWorkspace),
  // so a caller can never spoof another tenant's context. When no trustworthy workspace is
  // established, only is_global flows run (today's behavior) — never another tenant's flow.
  const bodyWs = typeof data?.workspace_id === 'string' && UUID_RE.test(data.workspace_id)
    ? data.workspace_id
    : null;
  const trustedServer = auth.level === 'secret' || isCronAuthorized(req);

  // A browser/user caller may not forge server-asserted trust/financial events (see SERVER_ONLY_EVENTS).
  if (!trustedServer && SERVER_ONLY_EVENTS.has(event_type)) {
    return jsonResponse({ success: false, error: 'This event can only be emitted by the server.' }, 403);
  }
  let workspaceId: string | null = null;
  if (bodyWs) {
    if (trustedServer) {
      workspaceId = bodyWs;
    } else if (auth.userId && await userCanAccessWorkspace(supabase, auth.userId, bodyWs)) {
      workspaceId = bodyWs;
    }
  }

  // A browser event scoped to a workspace may address only that workspace's members. Unscoped social
  // events (follow, review, booking) legitimately notify another account and run global flows only.
  if (!trustedServer && workspaceId && data && data.user_id != null && data.user_id !== '') {
    const target = String(data.user_id);
    const allowed = target === auth.userId || await isActiveWorkspaceMember(supabase, target, workspaceId);
    if (!allowed) {
      return jsonResponse({ success: false, error: 'user_id is not a member of this workspace' }, 403);
    }
  }

  if (event_type === 'mail.arrived') {
    return workspaceId ? handleMailArrived(supabase, workspaceId, data) : jsonResponse({ success: true, data: { triggered: 0 } });
  }

  // ── Outbound tenant webhooks (#330) ────────────────────────────────────────────────────
  // Deliberately BEFORE the flows lookup and its early return: most events match no flow, so
  // enqueuing after that `return` would deliver nothing for exactly the events tenants most
  // want (invoice issued, order created) while every call still returned 200 — the silent-zero
  // shape. Requires a resolved workspace: an event we cannot attribute to one tenant must
  // never be fanned out to a tenant's endpoint.
  if (workspaceId) {
    await enqueueTenantWebhooks(supabase, workspaceId, event_type, data);
  }

  // Match active flows on trigger_type, scoped: all is_global flows PLUS this workspace's
  // own non-global flows. Never another tenant's rows.
  let query = supabase
    .from('flows')
    .select('id, workspace_id, is_global, trigger_config')
    .eq('trigger_type', event_type)
    .eq('status', 'active');
  query = workspaceId
    ? query.or(`is_global.eq.true,and(is_global.eq.false,workspace_id.eq.${workspaceId})`)
    : query.eq('is_global', true);

  const { data: allFlows, error } = await query;

  /**
   * `trigger_config` narrows an event flow to a subset of its events — "only when the deal reaches
   * Estimate", not "on every stage move". Until this existed the column was decorative: matching
   * was trigger_type + active only, so a stage-triggered email fired on EVERY move.
   */
  const SCHEDULING_KEYS = new Set(['cron', 'timezone']);
  const matchesConfig = (cfg: Record<string, unknown> | null | undefined): boolean => {
    if (!cfg) return true;
    for (const [key, want] of Object.entries(cfg)) {
      if (SCHEDULING_KEYS.has(key)) continue;
      if (want === null || want === undefined || want === '') continue;
      if (Array.isArray(want)) {
        if (want.length === 0) continue;
        if (!want.map(String).includes(String((data as Record<string, unknown>)?.[key]))) return false;
        continue;
      }
      if (String((data as Record<string, unknown>)?.[key] ?? '') !== String(want)) return false;
    }
    return true;
  };

  const configMatched = (allFlows ?? []).filter((f) =>
    matchesConfig((f as { trigger_config?: Record<string, unknown> }).trigger_config));

  if (error) {
    return jsonResponse({ success: false, error: error.message }, 500);
  }

  /** Per-workspace overrides on the OPERATOR's seeded defaults (`workspace_flow_preferences`). */
  const mutedByFlow = new Map<string, string[]>();
  let flows = configMatched;
  if (workspaceId && configMatched.length) {
    const globalIds = configMatched
      .filter((f) => (f as { is_global?: boolean }).is_global === true)
      .map((f) => f.id as string);
    if (globalIds.length) {
      const { data: prefs } = await supabase
        .from('workspace_flow_preferences')
        .select('flow_id, enabled, muted_actions')
        .eq('workspace_id', workspaceId)
        .in('flow_id', globalIds);
      const disabled = new Set<string>();
      for (const p of (prefs ?? []) as Array<{ flow_id: string; enabled: boolean; muted_actions: string[] | null }>) {
        if (p.enabled === false) disabled.add(p.flow_id);
        else if (p.muted_actions?.length) mutedByFlow.set(p.flow_id, p.muted_actions);
      }
      if (disabled.size) flows = configMatched.filter((f) => !disabled.has(f.id as string));
    }
  }

  if (!flows || flows.length === 0) {
    return jsonResponse({ success: true, data: { triggered: 0 } });
  }

  // Execute each matching flow
  const results = await Promise.allSettled(
    flows.map((flow) =>
      handleExecuteFlow(
        supabase,
        { flow_id: flow.id, trigger_data: data },
        false,
        'system',
        undefined,
        mutedByFlow.get(flow.id as string),
      )
    ),
  );

  let succeeded = 0;
  let failed = 0;
  let refused = 0;
  await Promise.all(results.map(async (r, i) => {
    const flow = flows[i] as { id: string; workspace_id?: string | null };
    if (r.status === 'rejected') { failed++; return; }
    const res = r.value;
    const payload = await res.clone().json().catch(() => ({})) as { success?: boolean; error?: string; data?: { run_id?: string } };
    if (res.ok && payload.success !== false) { succeeded++; return; }
    if (res.status === 429 || res.status === 402) {
      refused++;
      // A 402 already wrote its run row; a 429 is refused before one exists, so record it here.
      if (!payload.data?.run_id) {
        const { error: recErr } = await supabase.from('flow_runs').insert({
          flow_id: flow.id, status: 'cancelled', trigger_type: event_type, trigger_event_data: data,
          initiated_by: 'system', is_test_run: false,
          workspace_id: flow.workspace_id ?? workspaceId,
          error_message: `refused: ${payload.error ?? `http_${res.status}`}`,
          started_at: new Date().toISOString(), completed_at: new Date().toISOString(), duration_ms: 0,
        });
        if (recErr) console.error('[flow-engine] refused run could not be recorded', flow.id, recErr.message);
      }
      return;
    }
    failed++;
  }));

  return jsonResponse({
    success: true,
    data: { triggered: flows.length, succeeded, failed, refused },
  });
}

// MAIN HANDLER


Deno.serve(withApiLogging('flow-engine', async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const auth = await authenticate(req);
    const { action, ...body } = await req.json();

    // `trigger-event` is internal server-to-server dispatch (DB triggers, pg_cron).
    // Accept the stable cron secret (x-cron-secret → CRON_SECRET) in addition to a normal
    // authenticated caller, so DB-trigger notifications keep working independently of the
    // rotating service-role key the trigger sends (which can drift to a stale/placeholder
    // vault value). Every other action still requires a real authenticated caller.
    if (!auth.success && !((action === 'trigger-event' || action === 'resume-waits') && isCronAuthorized(req))) {
      return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    await ensureZernioSecrets(supabase);

    const callerTrusted = auth.level === 'secret' || isCronAuthorized(req);

    switch (action) {
      case 'execute-flow':
        return handleExecuteFlow(supabase, body, false, auth.userId || 'system', { trusted: callerTrusted, callerUserId: auth.userId ?? null });

      case 'test-flow':
        if (!auth.userId) return jsonResponse({ success: false, error: 'User auth required' }, 401);
        return handleExecuteFlow(supabase, body, true, auth.userId, { trusted: callerTrusted, callerUserId: auth.userId });

      case 'trigger-event':
        // Allow both server-to-server (secret) and authenticated user calls. The workspace
        // scope is resolved authoritatively inside (never trusts a spoofable body id).
        return handleTriggerEvent(supabase, body, auth, req);

      case 'decide-match':
        if (!auth.userId) return jsonResponse({ success: false, error: 'User auth required' }, 401);
        return handleDecideMatch(supabase, body, auth.userId);

      case 'resume-waits':
        if (!callerTrusted) return jsonResponse({ success: false, error: 'Forbidden' }, 403);
        return handleResumeWaits(supabase);

      default:
        return jsonResponse({ success: false, error: `Unknown action: ${action}` }, 400);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Flow engine error:', message);
    return jsonResponse({ success: false, error: message }, 500);
  }
}));
