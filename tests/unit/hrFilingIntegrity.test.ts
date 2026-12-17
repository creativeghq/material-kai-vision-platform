/** What is filed is what the record says, and it is filed once (#354 HR-1…HR-14). */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';
import { mergeUnfilledKeys } from '../../supabase/functions/_shared/ergani/document';

const ROOT = join(__dirname, '..', '..');
const raw = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const read = (p: string) => stripComments(raw(p));

const ergani = read('supabase/functions/hr-api/ergani.ts');
const expansion = read('supabase/functions/hr-api/expansion.ts');
const payslip = read('supabase/functions/hr-api/payslip.ts');
const kiosk = read('supabase/functions/hr-kiosk/index.ts');
const workcard = read('supabase/functions/_shared/ergani/workcard.ts');
const careers = read('supabase/functions/hr-careers/index.ts');
const turnstile = read('supabase/functions/_shared/turnstile.ts');
const checkinCron = read('supabase/functions/hr-checkin-cron/index.ts');
const filingDialog = read('src/modules/hr/components/ErganiFilingDialog.tsx');
const payrollSection = read('src/modules/hr/components/PayrollSection.tsx');
const hrService = read('src/modules/hr/services/hrService.ts');
const selfService = read('src/modules/hr/pages/EmployeeSelfServicePage.tsx');

describe('#354 HR-1 — the caller completes a document, it does not replace one', () => {
  const built = {
    Cards: {
      Card: [{
        f_afm_ergodoti: '999999999',
        Details: { CardDetails: [{ f_afm: '111111111', f_apodoxes: 1200, f_kodikos_step: '' }] },
      }],
    },
  };

  it('an unfilled key is taken from the caller', () => {
    const supplied = {
      Cards: { Card: [{ f_afm_ergodoti: '999999999', Details: { CardDetails: [{ f_afm: '111111111', f_apodoxes: 1200, f_kodikos_step: '3512' }] } }] },
    };
    const out = mergeUnfilledKeys(built, supplied, ['f_kodikos_step']);
    expect((out.document as any).Cards.Card[0].Details.CardDetails[0].f_kodikos_step).toBe('3512');
    expect(out.applied).toEqual(['f_kodikos_step']);
    expect(out.ignored).toEqual([]);
  });

  it('a FILLED key is not — this is the finding', () => {
    // Alice's employee_id with Bob's ΑΦΜ and €2,400: the audit row said Alice, ΕΡΓΑΝΗ got Bob.
    const supplied = {
      Cards: { Card: [{ f_afm_ergodoti: '999999999', Details: { CardDetails: [{ f_afm: '222222222', f_apodoxes: 2400, f_kodikos_step: '3512' }] } }] },
    };
    const out = mergeUnfilledKeys(built, supplied, ['f_kodikos_step']);
    const row = (out.document as any).Cards.Card[0].Details.CardDetails[0];
    expect(row.f_afm).toBe('111111111');
    expect(row.f_apodoxes).toBe(1200);
    expect(out.ignored.sort()).toEqual(['f_afm', 'f_apodoxes']);
  });

  it('the caller cannot add rows, keys or structure', () => {
    const supplied = {
      Cards: {
        Card: [
          { f_afm_ergodoti: '999999999', Details: { CardDetails: [{ f_afm: '111111111', f_apodoxes: 1200, f_kodikos_step: '3512', f_smuggled: 'x' }, { f_afm: '333333333' }] } },
          { f_afm_ergodoti: '000000000' },
        ],
      },
    };
    const out = mergeUnfilledKeys(built, supplied, ['f_kodikos_step']);
    const doc = out.document as any;
    expect(doc.Cards.Card).toHaveLength(1);
    expect(doc.Cards.Card[0].Details.CardDetails).toHaveLength(1);
    expect(doc.Cards.Card[0].Details.CardDetails[0].f_smuggled).toBeUndefined();
  });

  it('the route always rebuilds from the loaded record', () => {
    const fn = ergani.slice(ergani.indexOf('async function fileDocument'), ergani.indexOf('const SEPARATION_CODES'));
    expect(fn).toMatch(/const built = buildErganiDocument\(template, spec\.header, spec\.rows\);/);
    expect(fn).toMatch(/mergeUnfilledKeys\(built\.document, supplied, unfilled\)/);
    expect(fn, 'a supplied document bypasses the builder again')
      .not.toMatch(/if \(document === undefined \|\| document === null\) \{\s*let template/);
  });
});

describe('#354 HR-2/HR-3 — filed once, and recorded', () => {
  it('every typed filing route asks whether it was already filed', () => {
    for (const [route, call] of [
      ["case 'ergani-submit-leave'", "assertNotAlreadyFiled(ctx, code, 'absence', absenceId)"],
      ["case 'ergani-submit-hire'", "assertNotAlreadyFiled(ctx, 'E3', 'employee', employeeId)"],
      ["case 'ergani-submit-separation'", "assertNotAlreadyFiled(ctx, code, 'separation', separationId)"],
      ["case 'ergani-submit-overtime'", "assertNotAlreadyFiled(ctx, 'E8', 'overtime', id)"],
      ["case 'ergani-submit-schedule'", "assertNotAlreadyFiled(ctx, code, 'schedule', scheduleId)"],
    ] as const) {
      const start = ergani.indexOf(route);
      expect(start, route).toBeGreaterThan(-1);
      expect(ergani.slice(start, start + 4000), route).toContain(call);
    }
  });

  it('the guard reads the audit row, not the local status column', () => {
    // The status column is written AFTER the ministry accepts, and that write can fail — which is
    // exactly the case the guard has to survive.
    const fn = ergani.slice(ergani.indexOf('async function assertNotAlreadyFiled'), ergani.indexOf('async function stampAfterFiling'));
    expect(fn).toMatch(/from\('hr_ergani_submissions'\)/);
    expect(fn).toMatch(/\.in\('status', \['submitted', 'pending'\]\)/);
    expect(fn).toMatch(/HttpError\(\s*409,/);
    expect(fn, 'a failed read is treated as "never filed" again').toMatch(/HttpError\(\s*503,/);
  });

  it('a filing is CLAIMED before the ministry is called', () => {
    // A pending row under a partial unique index is the claim; two taps cannot both pass it.
    const fileDoc = ergani.slice(ergani.indexOf('async function fileDocument'));
    const claimAt = fileDoc.indexOf('claimFiling(');
    const submitAt = fileDoc.indexOf('submitDocument(');
    expect(claimAt, 'fileDocument no longer claims').toBeGreaterThan(-1);
    expect(claimAt, 'the claim runs after the submission').toBeLessThan(submitAt);
    expect(ergani).toMatch(/status: 'pending'/);
  });

  it('no post-filing local write is left unchecked', () => {
    // Each of these used to be a bare `await supabase.from(...).update(...)` after a successful
    // filing; a failure returned `{ ok: true }` with the row still reading draft.
    const stamped = [...ergani.matchAll(/stampAfterFiling\(ctx, [^,]+, '([^']+)'/g)].map((m) => m[1]);
    for (const target of [
      'hr_absences.ergani_leave_code', 'hr_separations.status', 'hr_employees.status',
      'hr_overtime.status', 'hr_work_schedules.status', 'hr_ergani_submissions.status',
    ]) {
      expect(stamped, target).toContain(target);
    }
    expect(ergani, 'a filing route reports a bare ok again')
      .not.toMatch(/if \(out\.kind === 'preview'\) return out\.response;\n\s*return json\(\{ ok: true, result: out\.result \}\);/);
  });

  it('a filing whose bookkeeping failed is reported as such', () => {
    expect(ergani).toMatch(/local_write_failed: true/);
    expect(raw('supabase/functions/hr-api/ergani.ts')).toMatch(/The filing DID reach Ergani/);
    // …and the operator is told, rather than seeing a clean success toast.
    expect(filingDialog).toMatch(/Filed to Ergani — but not fully recorded/);
  });

  it('cancel exists, because the guard tells people to use it', () => {
    expect(ergani).toMatch(/case 'ergani-cancel':/);
    expect(ergani).toMatch(/cancelDocument\(creds, workspaceId/);
    // Releases BOTH records that block a re-file.
    expect(ergani).toMatch(/\.update\(\{ status: 'cancelled' \}\)/);
    expect(ergani).toMatch(/update\(\{ status: 'draft', ergani_protocol: null \}\)/);
  });
});

describe('#354 HR-4 — a payroll gross is prorated, and rounded last', () => {
  it('there is one derivation and both call sites use it', () => {
    expect(expansion).toMatch(/function derivePayrollBasis\(e: any, period: string, unpaidDays = 0\): PayrollBasis/);
    expect(expansion).toMatch(/derivePayrollBasis\(e, period, unpaidDays\.get\(e\.id\) \?\? 0\)/);
  });

  it('the employment window is read', () => {
    expect(expansion).toMatch(/function businessDaysInWindow\(period: string, from: string \| null, to: string \| null\)/);
    expect(expansion).toMatch(/businessDaysInWindow\(period, e\.start_date \?\? null, e\.end_date \?\? null\)/);
    expect(expansion, 'approved unpaid leave no longer reduces the days paid').toMatch(/\.eq\('absence_type', 'unpaid'\)\.eq\('status', 'approved'\)/);
    expect(expansion).toMatch(/start_date, end_date/);
  });

  it('hours are not rounded before they are multiplied', () => {
    expect(expansion, 'the per-day rounding is back')
      .not.toMatch(/round2\(Number\(e\.weekly_hours\) \/ 5\)/);
    expect(expansion).toMatch(/const hoursPerDay = e\.weekly_hours \? Number\(e\.weekly_hours\) \/ 5 : 8;/);
    expect(expansion).toMatch(/round2\(rate \* hoursPerDay \* daysWorked\)/);
  });

  it('a full month is the salary itself, not a ratio of it', () => {
    expect(expansion).toMatch(/daysWorked < monthDays\)\s*\n?\s*\? round2\(rate \* daysWorked \/ monthDays\)/);
  });

  it('an employee who worked no day of the period gets no line', () => {
    expect(expansion).toMatch(/\.filter\(\(x: \{ e: any; d: PayrollBasis \}\) => x\.d\.daysWorked > 0\)/);
  });
});

describe('#354 HR-5 — an approved or paid run is not rewritten', () => {
  it('a line can only be edited while the run is a draft', () => {
    const fn = expansion.slice(expansion.indexOf("case 'update-payroll-item'"), expansion.indexOf("case 'generate-payslips'"));
    expect(fn).toMatch(/runStatus !== 'draft'/);
    expect(fn).toMatch(/Re-open it as a draft before changing a line/);
  });

  it('paid is terminal, and a posted run cannot be re-opened', () => {
    const fn = expansion.slice(expansion.indexOf("case 'set-payroll-status'"), expansion.indexOf("case 'post-payroll-to-finance'"));
    expect(fn).toMatch(/currentRun\.status === 'paid' && status !== 'paid'/);
    expect(fn).toMatch(/status === 'draft' && currentRun\.posted_finance_ref/);
  });

  it("payslips for a paid run are not regenerated over the employee's copy", () => {
    expect(payslip).toMatch(/run\.status === 'paid'/);
    expect(payslip).toMatch(/were already issued and this run is marked paid/);
  });
});

describe('#354 HR-6/HR-7/HR-9 — the clock', () => {
  it('the kiosk always requires a PIN', () => {
    expect(kiosk).toMatch(/const requirePin = true;/);
    expect(kiosk, 'the setting can switch the only authenticator off again')
      .not.toMatch(/const requirePin = !!settings\?\.kiosk_require_pin;/);
    // An employee with no PIN cannot fall through to ΑΦΜ-only, and answers like an unknown VAT.
    expect(kiosk).toMatch(/verifyPin\(pin, emp\?\.clock_pin_hash \?\? null, ws\.id\)/);
    expect(kiosk).toMatch(/if \(!emp \|\| !verdict\.ok\)/);
    expect(kiosk).not.toMatch(/pin_not_set/);
  });

  it('the punch sequence is enforced before anything is written', () => {
    const fn = workcard.slice(workcard.indexOf('export async function fileWorkcardPunch'));
    expect(fn).toMatch(/There is no arrival to clock out from/);
    expect(fn).toMatch(/You are already clocked in/);
    expect(fn).toMatch(/earlier than the last one recorded/);
    const guard = fn.indexOf('You are already clocked in');
    const insert = fn.indexOf('const insertPunch');
    expect(guard).toBeLessThan(insert);
  });

  it('"am I clocked in" is the last punch, not today\'s', () => {
    const fn = kiosk.slice(kiosk.indexOf('async function currentlyIn'), kiosk.indexOf('Deno.serve('));
    expect(fn, 'the read is scoped to a calendar day again').not.toMatch(/reference_date/);
    expect(workcard, 'the shared writer scopes its state read to a day')
      .not.toMatch(/\.eq\('reference_date', referenceDate\)\s*\n?\s*\.order\('punched_at'/);
    // The attendance board reaches back a day for the same reason.
    expect(expansion).toMatch(/\.gte\('reference_date', yesterday\)/);
  });
});

describe('#354 HR-8 — one click is one filing', () => {
  it('the ERGANI dialog latches synchronously', () => {
    const fn = filingDialog.slice(filingDialog.indexOf('const file = async'));
    const latch = fn.indexOf('if (filingRef.current) return;');
    expect(latch).toBeGreaterThan(-1);
    expect(latch).toBeLessThan(fn.indexOf('await submit('));
  });

  it('so does every payroll side effect', () => {
    expect(payrollSection).toMatch(/const actingRef = useRef\(false\);/);
    const claims = payrollSection.match(/if \(!claim\(\)\) return;/g) ?? [];
    expect(claims.length).toBeGreaterThanOrEqual(3); // status change, finance posting, payslips
    expect(payrollSection).toMatch(/if \(savingRef\.current\) return;/);
  });
});

describe('#354 HR-10/HR-11/HR-12/HR-13 — a failed read is not a small number', () => {
  it('a leave balance that could not be read is not the full allowance', () => {
    const fn = hrService.slice(hrService.indexOf('async listEmployees'), hrService.indexOf('createEmployee('));
    expect(fn).toMatch(/error: sumErr/);
    expect(fn).toMatch(/if \(sumErr\) throw sumErr;/);
  });

  it('the late-alert cron establishes lateness before charging for it', () => {
    const loop = checkinCron.slice(checkinCron.indexOf('for (const e of (emps ?? []))'));
    const punchRead = loop.indexOf("from('hr_time_punches')");
    const charge = loop.indexOf('chargeCronWorkspace');
    expect(punchRead).toBeGreaterThan(-1);
    expect(charge).toBeGreaterThan(-1);
    expect(punchRead).toBeLessThan(charge);
    // An unreadable punch is not an absence.
    expect(loop).toMatch(/if \(arrErr\)/);
    expect(checkinCron).toMatch(/ok: true, checked, alerted, unknown/);
  });

  it('the quota IP comes from the trusted hop, in ONE place', () => {
    expect(turnstile).toMatch(/export function clientIp\(req: Request\): string \{\s*return getTrustedClientIp\(req\);\s*\}/);
    expect(turnstile, 'the leftmost, caller-controlled hop is back')
      .not.toMatch(/xff\.split\(','\)\[0\]/);
    expect(careers).toMatch(/import \{ verifyTurnstile, clientIp \} from '\.\.\/_shared\/turnstile\.ts';/);
    expect(careers, 'a local spoofable clientIp is back').not.toMatch(/function clientIp\(req: Request\)/);
    // …and a cap that holds even if the IP is a lie.
    expect(careers).toMatch(/CAREERS_MAX_PER_WORKSPACE_WINDOW/);
  });

  it('self-service says "unknown" rather than "clocked out"', () => {
    expect(selfService).toMatch(/useState<boolean \| null>/);
    expect(selfService).toMatch(/clocked_in: null as boolean \| null/);
    expect(selfService).toMatch(/your clock state is unknown/);
    expect(selfService, 'a failed read renders a Clock-in button again')
      .not.toMatch(/catch\(\(\) => \(\{ punches: \[\] as SelfPunch\[\], clocked_in: false \}\)\)/);
  });
});

describe('#354 HR-14 — the source tree holds source', () => {
  it('the 6.6MB ΕΡΓΑΝΗ guide is not in src/', () => {
    expect(existsSync(join(ROOT, 'src/modules/hr/Eniaios odigos orariou kartas ergasias 01 01 2024.pdf'))).toBe(false);
    expect(existsSync(join(ROOT, 'docs/ergani-work-card-guide-2024.pdf'))).toBe(true);
  });
});

/** Posting a payroll run to Finance — 2026-08-30. */
describe('posting payroll to Finance cannot pay everyone twice', () => {
  /**
   * The handler body, bounded by the next `case` rather than a fixed character count. A magic
   * window is its own bug: the first version of this used 4000 chars and silently excluded the
   * EFKA insert, so "every payment is linked" was asserted over two of the three.
   */
  const handler = (() => {
    const i = expansion.indexOf("case 'post-payroll-to-finance'");
    if (i < 0) return '';
    const rest = expansion.slice(i + 10);
    const nextCase = rest.search(/\n\s{4}case '/);
    return nextCase < 0 ? expansion.slice(i) : expansion.slice(i, i + 10 + nextCase);
  })();

  it('delegates to ONE SQL transaction that claims the run', () => {
    // The edge used to check, insert three kinds of payment and stamp the run in separate writes;
    // a failure between them left half a posting that a retry doubled.
    expect(handler, 'the posting handler is gone').not.toBe('');
    expect(handler).toMatch(/rpc\('hr_post_payroll_to_finance'/);
    expect(handler, 'the edge writes planned_payments directly again').not.toMatch(/from\('planned_payments'\)/);
    expect(handler, 'the edge stamps the run itself again').not.toMatch(/from\('hr_payroll_runs'\)\.update/);
  });

  it('a refusal from the transaction reaches the operator as a refusal', () => {
    expect(handler).toMatch(/error\.code === 'P0001'/);
    expect(handler).toMatch(/409\)/);
  });
});
