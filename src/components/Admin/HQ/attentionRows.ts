import { fmtInt } from '../AgentHarness/harnessFormat';
import type { HarnessOverview } from '../AgentHarness/harnessTypes';
import type { AdminAttention, ApprovalQueue, AttentionCase } from './adminAttention';
import type { OpsCase } from './agentOpsTypes';

export type Severity = 'critical' | 'warning' | 'info';

export interface AttentionRow {
  id: string;
  severity: Severity;
  area: string;
  title: string;
  detail: string;
  to: string;
  /** What Void closes. Absent on a decision somebody is waiting for. */
  voids?: { case: string } | { item: string };
  voided?: { reason: string | null; at: string | null };
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

const APPROVAL_LABELS: Record<ApprovalQueue, { tab: string; one: string; many: string }> = {
  registrations: { tab: 'registrations', one: 'brand registration', many: 'brand registrations' },
  access: { tab: 'access', one: 'access request', many: 'access requests' },
  resellers: { tab: 'resellers', one: 'reseller application', many: 'reseller applications' },
  marketplace: { tab: 'marketplace', one: 'marketplace application', many: 'marketplace applications' },
  supplier_claims: { tab: 'supplier-claims', one: 'supplier claim', many: 'supplier claims' },
  freight_quotes: { tab: 'freight-quotes', one: 'freight quote request', many: 'freight quote requests' },
};

const plural = (n: number, one: string, many: string) => `${fmtInt(n)} ${n === 1 ? one : many}`;

const AREA: Partial<Record<OpsCase['source_kind'], string>> = {
  integrity_check: 'Data', provider: 'System', server: 'System', platform_health: 'System', job: 'Pipeline', scheduled_job: 'Pipeline',
};

function caseRow(c: AttentionCase): AttentionRow {
  const count = c.kind === 'integrity_check' && c.count ? `${plural(c.count, 'item', 'items')}. ` : '';
  return {
    id: `case-${c.id}`, severity: c.severity, area: AREA[c.kind] ?? 'Agents', title: c.title, detail: `${count}${c.summary ?? ''}`,
    to: `/admin/agent-ops?case=${c.id}`, voids: { case: c.id },
    voided: c.status === 'dismissed' ? { reason: c.reason, at: c.voided_at } : undefined,
  };
}

function platformRows(a: AdminAttention): AttentionRow[] {
  const rows: AttentionRow[] = a.cases.map(caseRow);
  if (a.ingestion.needs_review > 0) {
    rows.push({ id: 'ingestion', severity: 'warning', area: 'Pipeline', to: '/admin/ingestion-quality',
      title: `${plural(a.ingestion.needs_review, 'catalogue needs', 'catalogues need')} a quality review`,
      detail: 'The post-ingestion audit flagged these documents and nobody has marked them clean.' });
  }
  (Object.keys(APPROVAL_LABELS) as ApprovalQueue[]).forEach((q) => {
    const n = a.approvals[q];
    if (n > 0) {
      const l = APPROVAL_LABELS[q];
      rows.push({ id: `approval-${q}`, severity: 'warning', area: 'Approvals', to: `/admin/approvals?tab=${l.tab}`,
        title: `${plural(n, l.one, l.many)} waiting`, detail: 'Someone is waiting on an operator decision.' });
    }
  });
  if (a.providers.unprobed > 0) {
    rows.push({ id: 'providers-unprobed', severity: 'info', area: 'System', to: '/admin/system-health',
      title: `${plural(a.providers.unprobed, 'enabled provider has', 'enabled providers have')} no health probe`,
      detail: 'Their health is unknown, not good — nothing asks them.' });
  }
  return rows;
}

const EVAL = 'Eval failing: ';

function harnessRows(h: HarnessOverview, a: AdminAttention | null): AttentionRow[] {
  // An agent tool or background agent that already has a case is that case, voided or not.
  const cases = new Set(a?.cases.map((c) => c.title));
  const evals = h.attention.filter((x) => x.title.startsWith(EVAL));
  const alerts = evals.length < 2 ? h.attention : [
    ...h.attention.filter((x) => !evals.includes(x)),
    { ...evals[0], title: 'Agent test questions failing', detail: `${evals.length} questions failed when last run: ${evals.map((x) => x.title.slice(EVAL.length)).join('; ')}` },
  ];
  return alerts
    .filter((x) => !cases.has(x.title) && !cases.has(x.title.replace(/^Tool failing/, 'Agent tool failing')))
    .map((x) => {
      const v = a?.voids.find((y) => y.item === x.title);
      return {
        id: `agent-${x.title}`, severity: x.severity === 'error' ? 'critical' : 'warning', area: 'Agents', title: x.title, detail: x.detail,
        to: '/admin/agents', voids: { item: x.title }, voided: v && { reason: v.reason, at: v.voided_at },
      };
    });
}

export function attentionRows(a: AdminAttention | null, h: HarnessOverview | null): AttentionRow[] {
  return [...(a ? platformRows(a) : []), ...(h ? harnessRows(h, a) : [])]
    .sort((x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity]);
}
