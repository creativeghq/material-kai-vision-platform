import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertTriangle, CircleCheck, CircleDashed, CircleHelp, Factory, FileText, History, Layers, Link2, Loader2, Pencil, Unlink, X } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import { PartySearchDropdown } from '@/components/business/crm/PartySearchDropdown';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { TablePagination, clampPage, paginate } from '@/components/core/ui/table-pagination';
import {
  HubCellLink, HubDataTable, HubEmptyState, HubFilterSelect, HubLoadFailed, HubPanel, HubProperty, HubPropertyList, HubRecordMissing,
  HubRecordPage, HubResetFilters, HubTabNav, HubToolbar, HUB_FILTER_ALL, useHubTable, type HubColumn, type HubTableField,
} from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { useUrlTab } from '@/hooks/useUrlTab';
import {
  websiteQualityService, type FactoryDetail, type QualityFinding, type QualityKind, type SeriesRow, type StoredScore,
} from '@/services/websiteQualityService';
import { countOf } from '@/utils/countOf';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';
import { safeHref } from '@/utils/safeUrl';
import { FactorySettingsDialog } from './FactorySettingsDialog';
import {
  checkText, groupOf, KIND_LABEL, MATCH_LABEL, measureText, NotMeasured, PRIORITY_LABEL, productTypeLabel, Score, WEIGHT_BADGE, WEIGHT_LABEL,
} from './qualityFormat';

const TABS = ['problems', 'questions', 'missing', 'reviewed', 'series', 'sources', 'history'] as const;
const KINDS: QualityKind[] = ['facts', 'prices', 'content'];

const Outside: React.FC<{ href: string }> = ({ href }) => (
  <a href={safeHref(href)} target="_blank" rel="noopener noreferrer" className="break-all text-[hsl(var(--accent-text))] hover:underline">{href.replace(/^https?:\/\/(www\.)?/, '')}</a>
);

const FINDING_FIELDS: HubTableField<QualityFinding>[] = [
  { id: 'title', filterValue: (f) => f.title, sortValue: (f) => f.title, searchText: (f) => `${f.title} ${f.series_name ?? ''} ${f.detail}` },
  { id: 'series', sortValue: (f) => f.series_name },
];
const SeriesNames: React.FC<{ names: string | null }> = ({ names }) => {
  if (!names) return <>Whole Factory</>;
  const all = names.split(', ');
  if (all.length < 4) return <>{names}</>;
  return <details><summary className="cursor-pointer">{all.slice(0, 2).join(', ')} and {all.length - 2} more</summary><p className="mt-1 max-w-prose text-sm text-muted-foreground">{all.slice(2).join(', ')}</p></details>;
};
const FINDING_COLUMNS: HubColumn<QualityFinding>[] = [
  { id: 'title', header: 'Finding', sortable: true, cell: (f) => <div><span className="font-medium">{f.title}</span><div><Badge variant={WEIGHT_BADGE[f.weight]}>{WEIGHT_LABEL[f.weight]}</Badge></div></div> },
  { id: 'series', header: 'Series', sortable: true, cell: (f) => <SeriesNames names={f.series_name} /> },
  { id: 'detail', header: 'What Was Found', longText: true, cell: (f) => <div className="max-w-prose break-words sm:min-w-[14rem]">{f.detail}{f.url && <div className="text-sm"><Outside href={f.url} /></div>}{f.review_note && <div className="text-sm text-muted-foreground">Reviewed {formatDate(f.reviewed_on!)}. {f.review_note}</div>}</div> },
  { id: 'since', header: 'Since', hideBelow: 'lg', cell: (f) => <span className="whitespace-nowrap">{formatDate(f.first_seen_at)}</span> },
];

const SERIES_FIELDS: HubTableField<SeriesRow>[] = [
  { id: 'name', sortValue: (s) => s.name, searchText: (s) => s.name },
  { id: 'facts', sortValue: (s) => s.facts },
  { id: 'prices', sortValue: (s) => s.prices },
  { id: 'own_chars', sortValue: (s) => s.own_chars },
];
const SERIES_COLUMNS: HubColumn<SeriesRow>[] = [
  { id: 'name', header: 'Series', sortable: true, cell: (s) => s.name },
  { id: 'facts', header: 'Facts', align: 'right', sortable: true, cell: (s) => <Score score={s.facts} /> },
  { id: 'prices', header: 'Prices', align: 'right', sortable: true, cell: (s) => <Score score={s.prices} /> },
  { id: 'own_chars', header: 'Characters of Its Own Text', align: 'right', sortable: true, cell: (s) => (s.own_chars === null ? <NotMeasured /> : s.own_chars === 0 ? 'None' : s.own_chars) },
];

function PagedTable<Row>({ rows, fields, columns, rowId, noun, filter, empty }: {
  rows: Row[]; fields: HubTableField<Row>[]; columns: HubColumn<Row>[]; rowId: (r: Row) => string; noun: string;
  filter?: { id: string; label: string }; empty: React.ReactNode;
}) {
  const table = useHubTable(rows, fields);
  const [page, setPage] = useState(1);
  const shown = clampPage(page, table.rows.length);
  return (
    <div className="space-y-3">
      <HubToolbar
        search={table.search} onSearchChange={table.setSearch} searchPlaceholder={`Search ${noun}`}
        filters={(
          <>
            {filter && <HubFilterSelect label={filter.label} value={table.filters[filter.id] ?? HUB_FILTER_ALL} options={table.filterOptions[filter.id]} onChange={(v) => table.setFilter(filter.id, v)} />}
            <HubResetFilters count={table.activeFilterCount} onReset={table.reset} />
          </>
        )}
      />
      <HubDataTable
        rows={paginate(table.rows, shown)} columns={columns} rowId={rowId} sort={table.sort} onSortChange={table.setSort}
        empty={table.activeFilterCount > 0
          ? <HubEmptyState variant="filtered" title="Nothing matches these filters" action={<Button variant="outline" size="sm" onClick={table.reset}><X /> Clear Filters</Button>} />
          : empty}
      />
      <TablePagination page={shown} total={table.rows.length} onPageChange={setPage} label={noun} />
    </div>
  );
}

function historyRows(scores: StoredScore[]) {
  const runs = new Map<string, Partial<Record<QualityKind, StoredScore>>>();
  for (const s of scores) runs.set(s.scored_at, { ...runs.get(s.scored_at), [s.kind]: s });
  return [...runs].map(([at, byKind]) => ({ at, byKind }));
}
type HistoryRow = ReturnType<typeof historyRows>[number];
const HISTORY_COLUMNS: HubColumn<HistoryRow>[] = [
  { id: 'at', header: 'Scored', cell: (r) => formatDate(r.at, { withTime: true }) },
  ...KINDS.map((k): HubColumn<HistoryRow> => ({ id: k, header: KIND_LABEL[k], align: 'right', cell: (r) => <Score score={r.byKind[k]?.score} grade={r.byKind[k]?.grade} /> })),
];

const CompanyPanel: React.FC<{ factory: FactoryDetail; onChanged: () => void }> = ({ factory, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const link = async (companyId: string | null) => {
    setBusy(true);
    try {
      await websiteQualityService.setCompany(factory.id, companyId);
      setChanging(false);
      onChanged();
    } catch (e) {
      toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  const open = changing || !factory.crm_company_id;
  return (
    <HubPanel title="CRM Company" action={factory.crm_company_id && !changing ? <Button variant="ghost" size="sm" onClick={() => setChanging(true)}><Pencil /> Change</Button> : undefined}>
      {factory.crm_company_id && <HubCellLink to={`/crm/companies/${factory.crm_company_id}`}>{factory.crm_company_name}</HubCellLink>}
      <p className="text-sm text-muted-foreground">{MATCH_LABEL[factory.crm_match]}</p>
      {open && (
        <div className="mt-3 space-y-3">
          {factory.candidates.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
              <div className="min-w-0"><HubCellLink to={`/crm/companies/${c.id}`}>{c.name}</HubCellLink><div className="text-sm text-muted-foreground">{c.reason}</div></div>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void link(c.id)}>{busy ? <Loader2 className="animate-spin" /> : <Link2 />} Link</Button>
            </div>
          ))}
          <PartySearchDropdown
            value={null}
            placeholder="Search for the company"
            disabled={busy}
            onSelect={(p) => {
              if (p?.kind === 'company') void link(p.id);
              else if (p) toast({ title: 'Choose a company', description: 'A factory is linked to a company, not to a person.', variant: 'destructive' });
            }}
          />
          {factory.crm_match !== 'not_in_crm' && <Button variant="ghost" size="sm" disabled={busy} onClick={() => void link(null)}><Unlink /> It Is Not in the CRM</Button>}
        </div>
      )}
    </HubPanel>
  );
};

const TextList: React.FC<{ items: string[] }> = ({ items }) => (
  <>{items.map((s) => <div key={s} className="break-words">{/^https?:/i.test(s) ? <Outside href={s} /> : s}</div>)}</>
);

export const WebsiteFactoryPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const [tab, setTab] = useUrlTab(TABS, 'problems');
  const [factory, setFactory] = useState<FactoryDetail | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    websiteQualityService.factory(id).then(setFactory).catch(() => setFailed(true));
  }, [id]);
  useEffect(() => { setFactory(undefined); load(); }, [load]);

  const found = useMemo(() => {
    const of = { problem: [] as QualityFinding[], question: [] as QualityFinding[], gap: [] as QualityFinding[], reviewed: [] as QualityFinding[] };
    for (const f of factory?.findings ?? []) of[f.reviewed_on ? 'reviewed' : groupOf(f)].push(f);
    return of;
  }, [factory]);
  const history = useMemo(() => historyRows(factory?.scores ?? []), [factory]);
  const latest = history[0]?.byKind ?? {};
  const crumbs = [{ label: 'Admin', to: '/admin' }, { label: 'Website Quality', to: '/admin/website-quality' }];

  if (failed) return <div><PageHeader icon={Factory} title="Factory" breadcrumbs={crumbs} /><HubLoadFailed what="This factory" onRetry={load} /></div>;
  if (factory === null) return <HubRecordMissing noun="factory" backTo="/admin/website-quality" backLabel="Website Quality" />;
  if (!factory) return <div><PageHeader icon={Factory} title="Factory" breadcrumbs={crumbs} /><div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div></div>;

  const check = checkText(latest.facts);
  return (
    <HubRecordPage
      icon={Factory}
      title={factory.name}
      subtitle={factory.next_step ? `${factory.next_step}.` : undefined}
      breadcrumbs={[...crumbs, { label: factory.name }]}
      badges={factory.paused ? <Badge variant="neutral">Paused</Badge> : !factory.published ? <Badge variant="neutral">No Longer on the Website</Badge> : undefined}
      figures={KINDS.map((k) => ({
        label: KIND_LABEL[k],
        value: latest[k]?.score ?? 'Not Measured',
        note: latest[k]?.grade ? `Grade ${latest[k]?.grade}` : undefined,
      }))}
      actions={<Button variant="outline" onClick={() => setEditing(true)}><Pencil /> Edit</Button>}
      left={(
        <>
          <CompanyPanel factory={factory} onChanged={load} />
          {KINDS.map((k) => {
            const s = latest[k];
            return (
              <HubPanel key={k} title={KIND_LABEL[k]}>
                {!s ? <NotMeasured /> : (
                  <HubPropertyList>
                    {k === 'facts' && <HubProperty layout="inline" label="Independent Check">{check ? `${check.result ?? 'Done'}, ${check.date}` : 'Not Checked'}</HubProperty>}
                    {s.measures.map((m) => <HubProperty key={m.label} layout="inline" label={m.label}>{measureText(m)}</HubProperty>)}
                  </HubPropertyList>
                )}
              </HubPanel>
            );
          })}
        </>
      )}
      right={(
          <HubPanel title="Details">
            <HubPropertyList>
              <HubProperty label="Product Type">{productTypeLabel(factory.product_type)}</HubProperty>
              <HubProperty label="Official Site">{(factory.official_site ?? factory.reported_site) && <Outside href={(factory.official_site ?? factory.reported_site)!} />}</HubProperty>
              <HubProperty label="Priority">{PRIORITY_LABEL[factory.priority]}</HubProperty>
              <HubProperty label="Contact">{factory.contact}</HubProperty>
              <HubProperty label="Catalogue Links">{factory.catalogue_links.length > 0 && <TextList items={factory.catalogue_links} />}</HubProperty>
              <HubProperty label="Sources to Use">{factory.sources_use.length > 0 && <TextList items={factory.sources_use} />}</HubProperty>
              <HubProperty label="Sources to Avoid">{factory.sources_avoid.length > 0 && <TextList items={factory.sources_avoid} />}</HubProperty>
              <HubProperty label="Notes">{factory.notes && <span className="whitespace-pre-wrap">{factory.notes}</span>}</HubProperty>
            </HubPropertyList>
          </HubPanel>
      )}
      overlays={editing && <FactorySettingsDialog factory={factory} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
    >
      <div className="space-y-4">
        <HubTabNav
          aria-label="Factory sections"
          activeId={tab}
          onSelect={setTab}
          items={[
            { id: 'problems', label: 'Problems', icon: AlertTriangle, count: found.problem.length },
            { id: 'questions', label: 'Maker Questions', icon: CircleHelp, count: found.question.length },
            ...(found.gap.length > 0 || tab === 'missing' ? [{ id: 'missing' as const, label: 'Missing', icon: CircleDashed, count: found.gap.length }] : []),
            ...(found.reviewed.length > 0 || tab === 'reviewed' ? [{ id: 'reviewed' as const, label: 'Reviewed', icon: CircleCheck, count: found.reviewed.length }] : []),
            { id: 'series', label: 'Series', icon: Layers, count: factory.series_count },
            { id: 'sources', label: 'Sources', icon: FileText, count: factory.sources.length },
            { id: 'history', label: 'Score History', icon: History },
          ]}
        />
        {tab === 'problems' && (
          <PagedTable rows={found.problem} fields={FINDING_FIELDS} columns={FINDING_COLUMNS} rowId={(f) => f.id} noun="problems"
            filter={{ id: 'title', label: 'Problem' }}
            empty={<HubEmptyState icon={CircleCheck} title="No open problems" description="Only the problems that have been looked for are known. The Problems section lists the ones not checked yet." />} />
        )}
        {tab === 'questions' && (
          <PagedTable rows={found.question} fields={FINDING_FIELDS} columns={FINDING_COLUMNS} rowId={(f) => f.id} noun="questions"
            filter={{ id: 'title', label: 'Question' }}
            empty={<HubEmptyState icon={CircleHelp} title="Nothing to ask this maker" description="Its documents agree with each other on everything that was read." />} />
        )}
        {tab === 'missing' && (
          <PagedTable rows={found.gap} fields={FINDING_FIELDS} columns={FINDING_COLUMNS} rowId={(f) => f.id} noun="missing information"
            filter={{ id: 'title', label: 'Missing' }}
            empty={<HubEmptyState icon={CircleCheck} title="Nothing is missing" />} />
        )}
        {tab === 'reviewed' && (
          <PagedTable rows={found.reviewed} fields={FINDING_FIELDS} columns={FINDING_COLUMNS} rowId={(f) => f.id} noun="reviewed findings"
            filter={{ id: 'title', label: 'Finding' }}
            empty={<HubEmptyState icon={CircleCheck} title="Nothing reviewed yet" />} />
        )}
        {tab === 'series' && (
          <PagedTable rows={factory.series} fields={SERIES_FIELDS} columns={SERIES_COLUMNS} rowId={(s) => s.slug} noun="series"
            empty={<HubEmptyState icon={Layers} title="No series reported" />} />
        )}
        {tab === 'sources' && (factory.sources.length === 0
          ? <HubEmptyState icon={FileText} title="No sources reported" description="The website sent no document or page for this factory." />
          : (
            <ul className="divide-y divide-hairline text-sm" aria-label={countOf(factory.sources.length, 'source')}>
              {factory.sources.map((s) => <li key={s} className="py-2"><Outside href={s} /></li>)}
            </ul>
          ))}
        {tab === 'history' && <HubDataTable rows={history} columns={HISTORY_COLUMNS} rowId={(r) => r.at} empty={<HubEmptyState icon={History} title="No scores yet" />} />}
      </div>
    </HubRecordPage>
  );
};

export default WebsiteFactoryPage;
