import { getNestedValue, resolveTemplate } from './templates.ts';
import type { ExecutionContext, Fields, FlowNode } from './types.ts';

export function evaluateComparison(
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

export async function executeCondition(
  node: FlowNode,
  context: ExecutionContext,
): Promise<{ output: Fields; branch: string }> {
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
      const fieldValue = getNestedValue(context, resolveTemplate(field, context));
      const testValue = resolveTemplate(String(value ?? ''), context);
      const result = evaluateComparison(fieldValue, operator, testValue);
      return { output: { result, fieldValue, testValue }, branch: result ? 'true' : 'false' };
    }

    case 'switch': {
      const { field, cases } = config as { field: string; cases: Array<{ value: string; label: string }> };
      const fieldValue = String(getNestedValue(context, resolveTemplate(field, context)) ?? '');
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
        const fv = getNestedValue(context, resolveTemplate(cond.field, context));
        return evaluateComparison(fv, cond.operator, resolveTemplate(String(cond.value ?? ''), context));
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
      return { output: { stopped: true }, branch: '__stop__' };
    }

    case 'ab_split': {
      const pct = Math.max(0, Math.min(100, Number((config as { split_percentage?: number }).split_percentage ?? 50)));
      const roll = Math.random() * 100;
      const branch = roll < pct ? 'a' : 'b';
      return { output: { branch, roll: Math.round(roll * 100) / 100, split_percentage: pct }, branch };
    }

    default:
      return { output: {}, branch: 'output' };
  }
}
