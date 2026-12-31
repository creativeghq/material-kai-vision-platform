import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ClipboardList, Factory, Gauge, History } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import {
  HubCellEmpty, HubCellLink, HubDataTable, HubEmptyState, HubFilterSelect, HubLoadFailed, HubResetFilters, HubSectionTabs,
  HubToolbar, HUB_FILTER_ALL, useHubTable, type HubColumn, type HubTableField,
} from '@/components/core/hub';
import {
  websiteQualityService, type FactoryRow, type QualityCase, type QualityKind, type QualityRun,
} from '@/services/websiteQualityService';
import { useUrlTab } from '@/hooks/useUrlTab';
import { countOf } from '@/utils/countOf';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { fmtMs, fmtUsd } from '../AgentHarness/harnessFormat';
import {
  checkText, KIND_LABEL, MATCH_LABEL, PRIORITY_LABEL, productTypeLabel, Score, splitOpen, WEIGHT_BADGE, WEIGHT_LABEL,
} from './qualityFormat';

const TABS = ['factories', 'cases', 'runs'] as const;
const KINDS: QualityKind[] = ['facts', 'prices', 'content'];

const RUN_BADGE: Record<QualityRun['status'], { label: string; variant: 'success' | 'error' | 'info' | 'neutral' }> = {
  completed: { label: 'Completed', variant: 'success' }, failed: { label: 'Failed', variant: 'error' },
  processing: { label: 'Waiting for the Report', variant: 'info' }, pending: { label: 'Waiting to Start', variant: 'info' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
};

const FACTORY_FIELDS: HubTableField<FactoryRow>[] = [
  { id: 'name', sortValue: (f) => f.name, searchText: (f) => `${f.name} ${f.slug} ${f.crm_company_name ?? ''}` },
  { id: 'type', filterValue: (f) => f.product_type, filterOptionLabel: productTypeLabel },
  { id: 'match', filterValue: (f) => f.crm_match, filterOptionLabel: (v) => MATCH_LABEL[v as FactoryRow['crm_match']] },
  { id: 'priority', filterValue: (f) => f.priority, filterOptionLabel: (v) => PRIORITY_LABEL[v as FactoryRow['priority']] },
  ...KINDS.map((k) => ({ id: k, sortValue: (f: FactoryRow) => f.scores[k]?.score })),
  { id: 'checked', sortValue: (f) => f.scores.facts?.checked_on },
  { id: 'open', sortValue: (f) => Object.values(f.open).reduce((a, b) => a + b, 0) },
];

const CASE_FIELDS: HubTableField<QualityCase>[] = [
  { id: 'title', sortValue: (c) => c.title, searchText: (c) => `${c.title} ${c.description}` },
  { id: 'kind', filterValue: (c) => c.kind, filterOptionLabel: (v) => KIND_LABEL[v as QualityKind] },
  { id: 'open', sortValue: (c) => (c.checked_at ? c.open : null) },
];

const FactoriesTab: React.FC<{ factories: FactoryRow[]; cases: QualityCase[]; loading: boolean }> = ({ factories, cases, loading }) => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const byKey = useMemo(() => new Map(cases.map((c) => [c.key, c])), [cases]);
  const wanted = params.get('case');
  const activeCase = wanted && byKey.has(wanted) ? wanted : null;
  const setCase = (key: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (key === HUB_FILTER_ALL) next.delete('case'); else next.set('case', key);
    return next;
  }, { replace: true });

  const inCase = useMemo(() => (activeCase ? factories.filter((f) => f.open[activeCase]) : factories), [factories, activeCase]);
  const table = useHubTable(inCase, FACTORY_FIELDS, { columnId: 'name', direction: 'asc' });
  const clear = () => { table.reset(); setCase(HUB_FILTER_ALL); };

  const columns: HubColumn<FactoryRow>[] = [
    {
      id: 'name', header: 'Factory', sortable: true,
      cell: (f) => (
        <div className="min-w-0">
          <HubCellLink to={`/admin/website-quality/${f.id}`}>{f.name}</HubCellLink>
          <div className="text-sm text-muted-foreground">
            {countOf(f.series_count, 'series', 'series')} · {f.crm_company_name ?? MATCH_LABEL[f.crm_match]}
            {f.paused && ' · Paused'}{!f.published && ' · No Longer on the Website'}
          </div>
        </div>
      ),
    },
    ...KINDS.map((k): HubColumn<FactoryRow> => ({
      id: k, header: KIND_LABEL[k], align: 'right', sortable: true,
      cell: (f) => <Score score={f.scores[k]?.score} grade={f.scores[k]?.grade} previous={f.scores[k]?.previous} />,
    })),
    {
      id: 'checked', header: 'Independent Check', sortable: true, hideBelow: 'lg',
      cell: (f) => {
        const c = checkText(f.scores.facts);
        return c ? <div className="whitespace-nowrap">{c.date}<div className="text-sm text-muted-foreground">{c.result}</div></div> : <span className="text-muted-foreground">Not Checked</span>;
      },
    },
    {
      id: 'open', header: 'Open Problems', align: 'right', sortable: true,
      cell: (f) => {
        if (activeCase) return formatNumber(f.open[activeCase]);
        const { problems, gaps } = splitOpen(f.open, byKey);
        return <div>{formatNumber(problems)}{gaps > 0 && <div className="text-sm text-muted-foreground">{countOf(gaps, 'gap')}</div>}</div>;
      },
    },
    { id: 'next', header: 'Next Step', hideBelow: 'xl', cell: (f) => f.next_step ?? <HubCellEmpty /> },
  ];

  const filterCount = table.activeFilterCount + (activeCase ? 1 : 0);
  return (
    <div className="space-y-3">
      <HubToolbar
        search={table.search}
        onSearchChange={table.setSearch}
        searchPlaceholder="Search factories"
        filters={(
          <>
            <HubFilterSelect label="Problem" value={activeCase ?? HUB_FILTER_ALL} onChange={setCase}
              options={[{ value: HUB_FILTER_ALL, label: 'All' }, ...cases.filter((c) => c.open > 0 || c.key === activeCase).map((c) => ({ value: c.key, label: `${c.title} (${c.open})` }))]} />
            {(['match', 'priority', 'type'] as const).filter((id) => table.filterOptions[id].length > 2).map((id) => (
              <HubFilterSelect key={id} label={{ match: 'CRM Company', priority: 'Priority', type: 'Product Type' }[id]}
                value={table.filters[id] ?? HUB_FILTER_ALL} options={table.filterOptions[id]} onChange={(v) => table.setFilter(id, v)} />
            ))}
            <HubResetFilters count={filterCount} onReset={clear} />
          </>
        )}
      />
      <HubDataTable
        rows={table.rows}
        columns={columns}
        rowId={(f) => f.id}
        onRowClick={(f) => navigate(`/admin/website-quality/${f.id}`)}
        sort={table.sort}
        onSortChange={table.setSort}
        loading={loading}
        empty={filterCount > 0
          ? <HubEmptyState variant="filtered" title="No factory matches these filters" action={<Button variant="outline" size="sm" onClick={clear}>Clear filters</Button>} />
          : <HubEmptyState icon={Factory} title="No scores yet" description="The website has not sent a report. The first one fills this list." />}
        footer={!loading && <span>{table.rows.length} of {countOf(factories.length, 'factory', 'factories')}</span>}
      />
    </div>
  );
};

const CasesTab: React.FC<{ cases: QualityCase[]; loading: boolean; onOpen: (key: string) => void }> = ({ cases, loading, onOpen }) => {
  const table = useHubTable(cases, CASE_FIELDS);
  const columns: HubColumn<QualityCase>[] = [
    {
      id: 'title', header: 'Problem', sortable: true,
      cell: (c) => <div className="min-w-0"><span className="font-medium">{c.title}</span><div className="text-sm text-muted-foreground">{c.description}</div></div>,
    },
    { id: 'kind', header: 'Score', hideBelow: 'sm', cell: (c) => KIND_LABEL[c.kind] },
    { id: 'weight', header: 'Weight', hideBelow: 'sm', cell: (c) => <Badge variant={WEIGHT_BADGE[c.weight]}>{WEIGHT_LABEL[c.weight]}{c.is_gap ? ', Gap' : ''}</Badge> },
    { id: 'checked', header: 'Last Looked For', hideBelow: 'md', cell: (c) => (c.checked_at ? formatDate(c.checked_at) : <span className="text-muted-foreground">Not Checked Yet</span>) },
    {
      id: 'open', header: 'Open', align: 'right', sortable: true,
      cell: (c) => (c.open > 0
        ? <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onOpen(c.key)}>{formatNumber(c.open)}</Button>
        : c.checked_at ? 0 : <span className="text-muted-foreground">Unknown</span>),
    },
  ];
  return (
    <div className="space-y-3">
      <HubToolbar
        search={table.search}
        onSearchChange={table.setSearch}
        searchPlaceholder="Search problems"
        filters={<><HubFilterSelect label="Score" value={table.filters.kind ?? HUB_FILTER_ALL} options={table.filterOptions.kind} onChange={(v) => table.setFilter('kind', v)} /><HubResetFilters count={table.activeFilterCount} onReset={table.reset} /></>}
      />
      <HubDataTable
        rows={table.rows} columns={columns} rowId={(c) => c.key} sort={table.sort} onSortChange={table.setSort} loading={loading}
        empty={table.activeFilterCount > 0
          ? <HubEmptyState variant="filtered" title="No problem matches these filters" action={<Button variant="outline" size="sm" onClick={table.reset}>Clear filters</Button>} />
          : <HubEmptyState icon={ClipboardList} title="No problems listed yet" description="The website sends the list with its first report." />}
      />
    </div>
  );
};

const RunsTab: React.FC = () => {
  const [runs, setRuns] = useState<QualityRun[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    websiteQualityService.runs().then(setRuns).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  if (failed) return <HubLoadFailed what="Runs" onRetry={load} />;
  const columns: HubColumn<QualityRun>[] = [
    { id: 'started', header: 'Started', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.created_at, { withTime: true })}</span> },
    { id: 'agent', header: 'Agent', hideBelow: 'md', cell: (r) => r.agent },
    { id: 'status', header: 'Status', cell: (r) => <Badge variant={RUN_BADGE[r.status].variant}>{RUN_BADGE[r.status].label}</Badge> },
    {
      id: 'did', header: 'What It Did',
      cell: (r) => r.error_message ?? (r.output_data?.factories === undefined ? <HubCellEmpty /> : (
        <>
          Scored {countOf(r.output_data.factories, 'factory', 'factories')}, {countOf(r.output_data.open_findings ?? 0, 'open problem')}, {r.output_data.resolved ?? 0} solved
          {!!r.output_data.unknown_cases?.length && `. Not stored, unknown problem: ${r.output_data.unknown_cases.join(', ')}`}
        </>
      )),
    },
    { id: 'duration', header: 'Duration', align: 'right', hideBelow: 'sm', cell: (r) => (r.duration_ms === null ? <HubCellEmpty /> : fmtMs(r.duration_ms)) },
    { id: 'cost', header: 'AI Cost', align: 'right', hideBelow: 'sm', cell: (r) => (r.cost_usd === null ? 'No AI Used' : fmtUsd(r.cost_usd)) },
  ];
  return (
    <HubDataTable rows={runs ?? []} columns={columns} rowId={(r) => r.id} loading={runs === null}
      empty={<HubEmptyState icon={History} title="No runs yet" description="A run appears here when the website starts scoring." />} />
  );
};

export const WebsiteQualityPage: React.FC = () => {
  const [tab, setTab] = useUrlTab(TABS, 'factories');
  const [, setParams] = useSearchParams();
  const [data, setData] = useState<{ cases: QualityCase[]; factories: FactoryRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    websiteQualityService.overview().then(setData).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const factories = data?.factories ?? [];
  const lastScored = factories.reduce<string | null>((m, f) => (f.last_scored_at && (!m || f.last_scored_at > m) ? f.last_scored_at : m), null);
  const toConfirm = factories.filter((f) => f.crm_match === 'review' || f.crm_match === 'none').length;
  const gradeA = (k: QualityKind) => factories.filter((f) => f.scores[k]?.grade === 'A').length;

  return (
    <div>
      <PageHeader
        icon={Gauge}
        title="Website Quality"
        subtitle="How well each manufacturer's facts, prices and texts on the website have been checked."
        figures={factories.length === 0 ? undefined : [
          { label: 'Factories', value: formatNumber(factories.length), note: lastScored ? `Scored ${formatDate(lastScored)}` : undefined },
          ...KINDS.map((k) => ({ label: `${KIND_LABEL[k]} at A`, value: formatNumber(gradeA(k)) })),
          { label: 'No CRM Company', value: formatNumber(toConfirm), tone: toConfirm > 0 ? 'attention' as const : 'default' as const },
        ]}
      />
      <div className="space-y-4 p-4 sm:p-6">
        <HubSectionTabs
          aria-label="Website Quality sections"
          activeId={tab}
          onSelect={setTab}
          groups={[{ items: [
            { id: 'factories', label: 'Factories', icon: Factory },
            { id: 'cases', label: 'Problems', icon: ClipboardList },
            { id: 'runs', label: 'Runs', icon: History },
          ] }]}
        />
        {tab === 'runs' ? <RunsTab />
          : failed ? <HubLoadFailed what="Website Quality" onRetry={load} />
          : tab === 'cases' ? <CasesTab cases={data?.cases ?? []} loading={!data} onOpen={(key) => setParams({ case: key })} />
          : <FactoriesTab factories={factories} cases={data?.cases ?? []} loading={!data} />}
      </div>
    </div>
  );
};

export default WebsiteQualityPage;
