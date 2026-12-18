import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stripComments as sharedStripComments, blankComments as sharedBlankComments } from '../helpers/stripComments';

/** Every emitted flow event must exist in the `TriggerType` union (#263 item 4). */
const UNION_FILE = 'src/services/flows/types.ts';
const SCAN_ROOTS = ['src', 'supabase/functions'];

/** `| 'foo'` members of the TriggerType union, read from its declaration only. */
function readTriggerUnion(): Set<string> {
  // Comments stripped FIRST. The declaration is terminated by the first `;`, and one of the
  // section comments inside it reads "dotted keys; payload-only" — that semicolon truncated the
  // union at roughly half its members, so ~70 perfectly valid events were reported as orphans.
  // A parser that silently reads half its input is the same failure shape this file is about.
  const src = stripComments(readFileSync(UNION_FILE, 'utf8'));
  const start = src.indexOf('export type TriggerType =');
  expect(start, `could not find the TriggerType declaration in ${UNION_FILE}`).toBeGreaterThan(-1);
  const end = src.indexOf(';', start);
  const body = src.slice(start, end === -1 ? undefined : end);
  const out = new Set<string>();
  for (const m of body.matchAll(/\|\s*'([^']+)'/g)) out.add(m[1]);
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: ReturnType<typeof readdirSync>;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

function stripComments(src: string): string {
  return sharedStripComments(src);
}

interface Emit { event: string; file: string; line: number }

function collectEmits(): Emit[] {
  // Only a STRING LITERAL event name. A variable is skipped rather than guessed at — a guard
  // that invents findings is worse than one with a narrow, deliberate blind spot.
  const RE_FIRST = /(?:emitFlowEvent|flowEventService\.emit)\(\s*'([a-zA-Z0-9_.]+)'/g;
  const RE_THIRD =
    /(?:emitFlowEventToWorkspaceRoles|flowEventService\.emitToWorkspaceRoles)\(\s*[^,]+,\s*\[[^\]]*\]\s*,\s*'([a-zA-Z0-9_.]+)'/g;
  const out: Emit[] = [];
  for (const root of SCAN_ROOTS) {
    for (const file of walk(root)) {
      const src = stripComments(readFileSync(file, 'utf8'));
      const rel = relative(process.cwd(), file).split('\\').join('/');
      // Matched against the whole file, not per line: the fanout form is routinely wrapped
      // across lines by the formatter, and a per-line scan would silently miss every one.
      for (const re of [RE_FIRST, RE_THIRD]) {
        for (const m of src.matchAll(re)) {
          const line = src.slice(0, m.index ?? 0).split('\n').length;
          out.push({ event: m[1], file: rel, line });
        }
      }
    }
  }
  return out;
}

describe('flow event contract', () => {
  const union = readTriggerUnion();
  const emits = collectEmits();

  it('finds the union and the emitters (guards against a vacuous pass)', () => {
    // Both halves must be non-trivial. If the union regex or the emit regex ever stops matching —
    // a refactor to an enum, a rename of emitFlowEvent — every assertion below would pass by
    // scanning nothing, which is the exact failure this whole test file exists to prevent.
    // Floor sits just under the real member count (103 today), not near zero.
    expect(union.size, 'TriggerType union parsed short — the declaration format changed').toBeGreaterThan(90);
    expect(emits.length, 'no emitFlowEvent/emit call sites found — the call shape changed').toBeGreaterThan(30);
  });

  it('every emitted event exists in the TriggerType union', () => {
    const orphans = emits
      .filter((e) => !union.has(e.event))
      .map((e) => `${e.file}:${e.line} emits '${e.event}' — not in TriggerType`);

    expect(
      [...new Set(orphans)],
      'These emit an event no flow can listen for. flow-engine will match zero flows and return '
      + '{triggered: 0} without error, so the feature is silently undeliverable.\nAdd the string to '
      + `the TriggerType union in ${UNION_FILE} (and follow §8 of docs/flows-notification-system.md: `
      + 'icon/label maps, a paletteItems entry, a seeded locked default flow, and a flow_area_registry '
      + 'row), or correct the emitter to the name that already exists.\n',
    ).toEqual([]);
  });

  it('every EMITTED trigger can be picked in the builder (#357 AE-13)', () => {
    // The other half of the case above: a trigger that fires, HAS a union entry, icon and
    // label, and is still unbuildable because `paletteItems` — the only place a person can pick
    // one from — never listed it.
    const PALETTE = 'src/components/Admin/FlowsManagement/utils/paletteItems.ts';
    const palette = stripComments(readFileSync(PALETTE, 'utf8'));
    const inPalette = new Set(
      [...palette.matchAll(/subType:\s*'([a-z0-9_.]+)'/g)].map((m) => m[1]),
    );
    expect(inPalette.size, `parsed no subTypes from ${PALETTE} — the slice is wrong`).toBeGreaterThan(20);

    const emitted = [...new Set(emits.map((e) => e.event))].filter((e) => union.has(e));
    const unpickable = emitted.filter((t) => !inPalette.has(t)).sort();
    expect(
      unpickable,
      'These triggers are emitted and listed in TriggerType, but absent from the builder palette '
      + '— so they fire and nobody can build an automation on them, with nothing reporting a '
      + `problem. Add an entry to ${PALETTE}: ${unpickable.join(', ')}
`,
    ).toEqual([]);
  });

  it('reports union members with no in-repo emitter (informational, never fails)', () => {
    const emitted = new Set(emits.map((e) => e.event));
    const unemitted = [...union].filter((t) => !emitted.has(t)).sort();
    // NOT an assertion: many are emitted from SQL triggers and `manual`/`scheduled`/`webhook`
    // are entry points, so failing here would make the suite red for correct code.
    console.log(`[flow-contract] ${unemitted.length}/${union.size} union members have no in-repo emitter (SQL triggers + entry points expected): ${unemitted.join(', ')}`);
    expect(union.size).toBeGreaterThan(0);
  });
});

/** The tenant flow vocabulary was THREE copies, and the one nobody had listed was the enforcer. */
describe('tenant flow vocabulary', () => {
  const TOOL_FILE = 'supabase/functions/_shared/tools/flow-tools.ts';

  // The ONE TypeScript source. flow-tools.ts imports the generated Deno mirror of it and
  // paletteItems.ts imports it directly, so neither declares a list of its own any more.
  const SOURCE = 'src/services/flows/tenantVocabulary.ts';

  const readConst = (name: string): string[] => {
    const src = stripComments(readFileSync(SOURCE, 'utf8'));
    const start = src.indexOf(`export const ${name} = [`);
    expect(start, `could not find ${name} in ${SOURCE}`).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf(']', start));
    return [...body.matchAll(/'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]);
  };

  // Must equal tenant_flow_allowed_triggers() / tenant_flow_allowed_actions(), verbatim.
  const RPC_TRIGGERS = [
    'manual', 'scheduled',
    'invoice_paid', 'payment_received', 'payment_sent', 'payment_reversed',
    'bank_payment_unmatched', 'card_spend_threshold', 'customer_credit_releasable',
    'finance_follow_up',
    'quote_approved', 'quote_rejected', 'quote_sent', 'order_created', 'order_status_changed',
    'purchase_order.sent', 'purchase_order.received', 'supplier_po_received',
    'upstream_order_created', 'rfq_lines_requested', 'rfq_lines_priced', 'inventory_low_stock',
    'pricing_change_requested', 'pricing_change_decided',
    'inbox.message_received', 'inbox.thread_assigned', 'inbox.order_intake_ready',
    'inbox.thread_labeled', 'inbox.follow_up_due',
    'crm_contact_created', 'crm_company_created', 'contract_signed', 'review_received',
    'deal_won', 'deal_lost', 'deal_stage_changed', 'crm.lead_follow_up_due',
    'hr.employee_added', 'hr.departure_recorded', 'hr.absence_requested', 'hr.absence_reviewed',
    'hr.overtime_recorded', 'hr.applicant_stage_changed', 'hr_late_checkin',
    'asset.service_due', 'asset.service_overdue', 'asset.warranty_expiring', 'asset.problem_reported',
    'campaign_sent', 'catalog_sent_to_customers', 'client_view_feedback_received',
    'document_published', 'doc_suggestion_submitted', 'page_watch_changed',
    'social_post_published', 'social_post_failed', 'social_comment_received',
    'social_account_connected', 'social_account_disconnected',
    'whatsapp_number_status_changed', 'whatsapp_template_status_changed',
    'seo.article_refresh_due', 'seo.site_health_changed', 'seo.report_ready',
    'seo.ranking_movement', 'seo.backlink_movement', 'seo.refresh_ready',
    'realestate.buyer_matches_found', 'realestate.new_listing_for_buyer',
    // Opened 2026-08-31 — emitters verified to stamp workspace_id. `appointment_booked`
    // stays out for the same reason it was removed: no workspace_id on the payload.
    'order_dispatched', 'quote_requested', 'quote_pdf_generated',
    'moodboard_created', 'moodboard_shared', 'freight_quote_requested',
    'video_generation_completed', 'video_generation_failed',
    // Expenses and the cash plan. Emitters: inboundService (three) and finance-reminders-cron
    // (two) — every one stamps workspace_id, without which a forked tenant flow never matches.
    'expense.booked', 'expense.settled_outside', 'credit_note.received',
    'plan.due_tomorrow', 'vat.return_ready',
    // mail-scheduler, shared Gmail mailboxes only; stamps the mailbox workspace_id.
    'mail.received', 'mail.arrived',
    'custom_field_changed',
  ];
  const RPC_ACTIONS = [
    'send_email', 'send_whatsapp', 'create_notification', 'send_agent_message', 'send_campaign',
    'create_task', 'advance_deal_stage', 'add_note', 'assign_user', 'gmail_modify',
    'forward_message', 'label_message', 'file_supplier_document',
    'comment_reply', 'comment_private_reply',
  ];

  const SYNC_HINT =
    'Changing the tenant vocabulary means changing BOTH halves in the same change: this constant ' +
    '(the TypeScript mirror) and tenant_flow_allowed_triggers() / tenant_flow_allowed_actions() ' +
    '(the ONE database list, read by create_simple_flow AND the enforce_tenant_flow_allowlist ' +
    'table trigger), applied via mcp__supabase__apply_migration. Do NOT add a fourth list.';

  it('nothing re-declares the vocabulary — the consumers import it', () => {
    // The whole point of the 2026-08-27 consolidation. Re-adding a local `const TENANT_TRIGGERS`
    // to either consumer restores the exact shape that let the palette drift wider than the
    // enforcer, and it would do so while every other assertion in this file still passed.
    for (const f of [TOOL_FILE, 'src/components/Admin/FlowsManagement/utils/paletteItems.ts']) {
      const src = stripComments(readFileSync(f, 'utf8'));
      for (const name of ['TENANT_TRIGGERS', 'TENANT_ACTIONS']) {
        // Substring search, not a regex. A `\s` inside a TEMPLATE LITERAL is not an escape — JS
        // drops the backslash — so `new RegExp(\`const\\s+${name}\`)` silently becomes /consts+/
        // and matches nothing. That is a guard that passes by being broken, which is the exact
        // genre of bug this file exists to catch; it is not worth reintroducing for a word boundary.
        const declared = src.includes(`const ${name} = [`) || src.includes(`const ${name}: `);
        expect(
          declared,
          `${f} declares its own ${name}. Import it from ${SOURCE} instead (edge code imports ` +
          'the generated mirror, tenantVocabulary.generated.ts) — a second copy is what this ' +
          'consolidation removed.',
        ).toBe(false);
      }
    }
  });

  it('the offered triggers are exactly the ones create_simple_flow allows', () => {
    expect([...readConst('TENANT_TRIGGERS')].sort(), SYNC_HINT).toEqual([...RPC_TRIGGERS].sort());
  });

  it('the offered actions are exactly the ones create_simple_flow allows', () => {
    expect([...readConst('TENANT_ACTIONS')].sort(), SYNC_HINT).toEqual([...RPC_ACTIONS].sort());
  });

  it('every tenant trigger is a real member of the TriggerType union', () => {
    const union = readTriggerUnion();
    for (const t of readConst('TENANT_TRIGGERS')) {
      expect(union.has(t), `'${t}' is offered to tenants but is not in the TriggerType union`).toBe(true);
    }
  });

  /**
   * The tool's admission rule, enforced: "Add a trigger only once a trusted server-side emitter
   * stamps workspace_id." A tenant flow bound to an event nothing emits is the silent-zero shape
   * — it saves, it activates, it shows up in the list, and it never once fires.
   */
  it('every tenant trigger is emitted WITH a workspace_id (or is an entry point)', () => {
    // Entry points are STARTED, not emitted, so no emitter exists or should. 'scheduled' is
    // cron-driven (flow-engine wakes it); 'manual' is what createFlowForWorkspace stamps on every
    // empty automation the tenant builder creates, which is why the table guard must keep allowing
    // it — drop it and the New automation button starts raising 42501.
    const ENTRY_POINTS = new Set(['scheduled', 'manual']);

    /** The admission rule, and it is stricter than "something emits it". */
    // BOTH emit shapes, for the reason collectEmits documents: the role-fanout form takes the
    // event name THIRD, and a scan that only knows the name-first form reported `order_created`
    // — live since the orders module shipped — as unemitted. Here it would have been worse than a
    // wrong report: it would have condemned 16 correctly-stamped triggers as unusable.
    const EMIT_CALL =
      /(?:emitFlowEventToWorkspaceRoles|flowEventService\.emitToWorkspaceRoles|emitFlowEvent|flowEventService\.emit)\(/g;

    // Read the tree ONCE, not once per trigger — 56 triggers × a full walk of src/ and
    // supabase/functions/ was 12s for a single assertion, and a slow guard is a deleted guard.
    const sources = SCAN_ROOTS.flatMap((root) =>
      walk(root).map((file) => stripComments(readFileSync(file, 'utf8'))));

    /** Balanced slice from the bracket at `i` — `(`, `{` or `[`. */
    const balanced = (src: string, i: number): string => {
      const open = src[i];
      const close = open === '(' ? ')' : open === '{' ? '}' : ']';
      let depth = 0;
      for (let j = i; j < src.length; j++) {
        if (src[j] === open) depth++;
        else if (src[j] === close && --depth === 0) return src.slice(i, j + 1);
      }
      return '';
    };

    /** The initializer text of `const NAME = { … }` in this file, for resolving a named payload. */
    const bindingText = (src: string, name: string): string => {
      for (const m of src.matchAll(new RegExp(`(?:const|let|var)[ \\t]+${name}[ \\t]*(?::[^=\\n]*)?=[ \\t]*`, 'g'))) {
        let i = m.index! + m[0].length;
        while (i < src.length && /\s/.test(src[i])) i++;
        if (src[i] === '{' || src[i] === '[' || src[i] === '(') return balanced(src, i);
      }
      return '';
    };

    const stampsWorkspace = (event: string): boolean => {
      const literal = `'${event}'`;
      for (const src of sources) {
        for (const m of src.matchAll(EMIT_CALL)) {
          // Balanced read of the whole ARGUMENT LIST. A fixed window would bleed into the next
          // emit call and credit this one with that one's workspace_id.
          const args = balanced(src, m.index! + m[0].length - 1);
          const at = args.indexOf(literal);
          if (at === -1) continue;
          // Only AFTER the event name. The fanout form's FIRST argument is routinely
          // `order.workspace_id` — counting that would pass a call whose payload omits it,
          // which is precisely the defect this test exists to catch.
          let after = args.slice(at + literal.length);

          // Resolve a payload passed by NAME, and a `{ ...base, … }` spread. Reading only inline
          // object literals reports `emit('deal_won', payload)` as unstamped while
          // `const payload = { workspace_id: deal.workspace_id, … }` sits ten lines above — which
          // is not merely a wrong report: acting on it means "fixing" emitters already correct,
          // and it wrongly excluded 5 qualifying triggers from the tenant vocabulary on 2026-08-27.
          const ids = new Set<string>();
          for (const x of after.matchAll(/[,(]\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*[,)]/g)) ids.add(x[1]);
          for (const x of after.matchAll(/\.\.\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) ids.add(x[1]);
          for (const id of ids) after += `\n${bindingText(src, id)}`;

          if (/workspace_id/.test(after)) return true;
        }
      }
      return false;
    };

    /**
     * Emitters this file structurally cannot see, each verified by hand against the payload that
     * actually reaches flow-engine. Named individually rather than loosening the scan into
     * guesswork — an exemption with a citation is auditable; a wider regex is not.
     */
    const VERIFIED_ELSEWHERE: Record<string, string> = {
      quote_approved:        "ternary eventName, src/modules/quotes/services/QuotesService.ts — payload carries workspace_id: quote.workspace_id",
      quote_rejected:        'same site as quote_approved (the other arm of the ternary)',
      'asset.service_due':   "ternary eventType, supabase/functions/asset-service-reminders-cron — `base` carries workspace_id: row.workspace_id",
      'asset.service_overdue': 'same site as asset.service_due (the other arm of the ternary)',
      inventory_low_stock:   "SQL: public._notify_low_stock — data carries 'workspace_id', NEW.workspace_id",
      supplier_po_received:  "SQL: public.handoff_purchase_order_to_supplier — data carries 'workspace_id', v_sup_ws",
      upstream_order_created: "SQL: public._notify_upstream_order_created — data carries 'workspace_id', NEW.workspace_id",
      rfq_lines_requested:   "SQL: public._notify_rfq_lifecycle — v_data carries 'workspace_id', v_recipient_ws",
      rfq_lines_priced:      'same site as rfq_lines_requested (the other status branch)',
      'seo.ranking_movement': "eventType parameter of maybeAlert(), supabase/functions/seo-domain-tracker — payload carries workspace_id: website.workspace_id",
      'seo.backlink_movement': 'same maybeAlert() helper as seo.ranking_movement',
      custom_field_changed:  "SQL: public._tg_cf_changed_flow_event — payload carries 'workspace_id', new.workspace_id (unrestricted fields only)",
      order_dispatched:      "SQL: public._notify_order_dispatched — payload carries 'workspace_id'; confirmed against live flow_runs.trigger_event_data, which holds it on all 4,760 runs",
    };

    const offenders: string[] = [];
    for (const t of readConst('TENANT_TRIGGERS')) {
      if (ENTRY_POINTS.has(t) || t in VERIFIED_ELSEWHERE) continue;
      if (!stampsWorkspace(t)) offenders.push(t);
    }
    expect(
      offenders,
      'These are offered to tenants but no in-repo emitter puts a workspace_id in the payload. A ' +
      'tenant flow bound to one can never match, and Reuse would switch the working platform ' +
      'default off in exchange for a copy that never fires. Either stamp the workspace at the ' +
      'emitter, or drop the trigger from the vocabulary (both halves — see SYNC_HINT). If the ' +
      'emitter is SQL or uses a variable event name, add it to VERIFIED_ELSEWHERE with the site ' +
      'and the field you verified.\n',
    ).toEqual([]);
  });

  /**
   * The palette is a FOURTH copy of this vocabulary, and it had already drifted — wider, which is
   * the dangerous direction. `payment_reversed`, `asset.warranty_expiring` and `appointment_booked`
   * were all offered as draggable nodes in the tenant builder and rejected by
   * `enforce_tenant_flow_allowlist`, so the save died on a raw 42501 naming a constraint the user
   * has never heard of. It carried no test of any kind until 2026-08-27.
   */
  it('the visual builder offers exactly the tenant vocabulary, no more', () => {
    const PALETTE_FILE = 'src/components/Admin/FlowsManagement/utils/paletteItems.ts';
    const src = stripComments(readFileSync(PALETTE_FILE, 'utf8'));
    const start = src.indexOf('TENANT_ALLOWED_SUBTYPES');
    expect(start, `could not find TENANT_ALLOWED_SUBTYPES in ${PALETTE_FILE}`).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf(']', start));
    const palette = new Set([...body.matchAll(/'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]));

    // `send_sms` is the flow-engine alias for send_whatsapp — a palette label, not a fifth action.
    const allowed = new Set([...readConst('TENANT_TRIGGERS'), ...readConst('TENANT_ACTIONS'), 'send_sms']);
    const offered = [...palette].filter((s) => !allowed.has(s)).sort();
    expect(
      offered,
      `${PALETTE_FILE} offers these in the tenant builder but the DB guard rejects them. The node ` +
      'drags, the flow saves, and the write dies on a raw 42501. Remove them, or add them to the ' +
      'vocabulary in both halves.\n',
    ).toEqual([]);

    // The other direction is only a missed opportunity, so report rather than fail: a trigger the
    // enforcer allows but the palette hides is invisible in the builder, not broken.
    const hidden = [...allowed].filter((s) => !palette.has(s)).sort();
    if (hidden.length) {
      console.log(`[flow-contract] allowed by the DB but absent from the builder palette: ${hidden.join(', ')}`);
    }
  });
});

/** Global (operator) flows are visible to the OPERATOR ONLY — never to a tenant, anywhere. */
describe('operator flows never reach a tenant surface', () => {
  // Surfaces a non-operator can reach. Engine internals (flow-engine, flow-scheduler-cron,
  // flow-webhook, _shared/flow-events.ts) are deliberately absent: matching global flows is their
  // job. The admin console is absent for the same reason — it is the operator's own screen.
  const TENANT_SURFACES = [
    'supabase/functions/_shared/tools/flow-tools.ts',
    ...walk('src/modules/flows-toolkit'),
  ];

  it.each(TENANT_SURFACES)('%s filters is_global on every flows read', (file) => {
    const src = stripComments(readFileSync(file, 'utf8'));
    let from = src.indexOf(".from('flows')");
    while (from !== -1) {
      // The query chain up to its terminator — enough to hold the filters that belong to it.
      const chain = src.slice(from, from + 700);
      expect(
        /\.eq\(\s*'is_global'\s*,\s*false\s*\)/.test(chain),
        `${file} reads the flows table without an explicit .eq('is_global', false). This is a ` +
          `tenant surface, and it may run under the service role where RLS does not apply — so ` +
          `that filter is the disclosure boundary, not a duplicate of one. Operator flows are ` +
          `read and edited in /admin only.`,
      ).toBe(true);
      from = src.indexOf(".from('flows')", from + 1);
    }
  });

  it('the tenant flows page and the chat tool agree on the scope', () => {
    // Two independent tenant surfaces answering "what are my automations". If they ever disagree,
    // one of them is showing a set the other calls private.
    for (const f of ['src/modules/flows-toolkit/pages/FlowsPage.tsx',
                     'supabase/functions/_shared/tools/flow-tools.ts']) {
      const src = stripComments(readFileSync(f, 'utf8'));
      expect(/\.eq\(\s*'is_global'\s*,\s*false\s*\)/.test(src), `${f} must scope to non-global flows`).toBe(true);
      expect(/\.eq\(\s*'workspace_id'/.test(src), `${f} must scope to one workspace`).toBe(true);
    }
  });
});

describe('a notification the user can open', () => {
  const balanced = (src: string, i: number): string => {
    const open = src[i];
    const close = open === '(' ? ')' : open === '{' ? '}' : ']';
    let depth = 0;
    for (let j = i; j < src.length; j++) {
      if (src[j] === open) depth++;
      else if (src[j] === close && --depth === 0) return src.slice(i, j + 1);
    }
    return '';
  };

  const EMIT_CALL =
    /(?:emitFlowEventToWorkspaceRoles|flowEventService\.emitToWorkspaceRoles|emitFlowEvent|flowEventService\.emit)\(/g;

  const key = (k: string) => new RegExp(`(?:^|[\\s{,])${k}\\s*:`);

  interface Payload { file: string; line: number; args: string }

  const payloads = (): Payload[] => {
    const out: Payload[] = [];
    for (const root of SCAN_ROOTS) {
      for (const file of walk(root)) {
        const rel = relative(process.cwd(), file).split('\\').join('/');
        if (rel.endsWith('_shared/flow-events.ts') || rel.includes('flowEventService')) continue;
        const src = stripComments(readFileSync(file, 'utf8'));
        for (const m of src.matchAll(EMIT_CALL)) {
          const args = balanced(src, m.index! + m[0].length - 1);
          if (!args) continue;
          out.push({ file: rel, line: src.slice(0, m.index ?? 0).split('\n').length, args });
        }
      }
    }
    return out;
  };

  it('every emit that asks for a notification names where it goes', () => {
    // The seeded `create_notification` default reads `{{trigger.data.action_url}}` and
    // flow-engine stores NULL when the emitter left it out, so the row renders as an ordinary
    // clickable notification and does nothing — what `video_ready` did for every video.
    const all = payloads();
    expect(all.length, 'no emit call sites found — the call shape changed').toBeGreaterThan(50);

    const notifications = all.filter((p) => key('title').test(p.args) && key('body').test(p.args));
    expect(notifications.length, 'no notification-shaped emits found — the payload shape changed')
      .toBeGreaterThan(30);

    const dead = notifications.filter((p) => !key('action_url').test(p.args));
    expect(
      dead.map((p) => `${p.file}:${p.line}`),
      'these emits create a notification with no destination — give the payload an action_url ' +
      '(a route, or the asset itself when the app has no page for it)',
    ).toEqual([]);
  });
});
