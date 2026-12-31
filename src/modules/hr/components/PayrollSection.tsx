import { useId, useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Plus, Loader2, Wallet, ChevronLeft, CheckCircle2, Banknote, ArrowUpRight, Settings2, FileText, Check, X, RefreshCw, Undo2 } from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { HubLead } from '@/components/core/hub/HubFigures';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { Link } from 'react-router-dom';
import { financeService, type PlannedPayment } from '@/modules/finance/services/financeService';
import { TAX_OBLIGATION_META } from '@/modules/finance/taxObligations';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { hrService, OVERTIME_RATE_KINDS, OVERTIME_RATE_LABELS, PayrollRunRefusedError, type PayrollRun, type PayrollItem, type PayrollStatus, type PayrollSummary, type PayrollSettings, type BracketReductions, type OvertimePayProblem, type OvertimeRateKind } from '../services/hrService';
import { SectionHeader, EmptyState, hrMoney } from './_shared';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { parseDecimal, parseDecimalOr } from '@/utils/decimal';
import { statusBadgeVariant } from '@/utils/recordDisplay';
import { HUB_FILTER_ALL, HubCellEmpty, HubCellLink, HubFilterSelect, HubLoadFailed, HubResetFilters, HubSortButton, HubToolbar, useHubTable, type HubTableField } from '@/components/core/hub';

const money = (n: number | null | undefined, c: string) => hrMoney(n, c, { minDecimals: 0 });
const PAYROLL_STATUS_LABELS: Record<string, string> = { draft: 'Draft', approved: 'Approved', paid: 'Paid' };

const RUN_FIELDS: HubTableField<PayrollRun>[] = [
  { id: 'period', sortValue: (r) => r.period, searchText: (r) => r.period },
  { id: 'status', sortValue: (r) => r.status, filterValue: (r) => r.status, filterLabel: 'Status', filterOptionLabel: (v) => PAYROLL_STATUS_LABELS[v] ?? v },
  { id: 'gross', sortValue: (r) => r.total_gross },
  { id: 'net', sortValue: (r) => r.total_net },
  { id: 'finance', filterValue: (r) => (r.posted_finance_ref ? 'posted' : 'not_posted'), filterLabel: 'Finance', filterOptionLabel: (v) => (v === 'posted' ? 'Posted' : 'Not posted') },
];

const ITEM_FIELDS: HubTableField<PayrollItem>[] = [
  { id: 'employee', sortValue: (i) => i.employee?.contact?.name, searchText: (i) => i.employee?.contact?.name },
  { id: 'gross', sortValue: (i) => i.gross },
  { id: 'efka', sortValue: (i) => i.employee_contributions },
  { id: 'tax', sortValue: (i) => i.income_tax },
  { id: 'net', sortValue: (i) => i.net },
  { id: 'employer', sortValue: (i) => i.employer_contributions },
];

function useSortHead<Row>(t: ReturnType<typeof useHubTable<Row>>) {
  const head = (id: string, label: string, align?: 'right') => (
    <HubSortButton active={t.sort?.columnId === id ? t.sort.direction : undefined} align={align} onClick={() => t.toggleSort(id)}>{label}</HubSortButton>
  );
  const aria = (id: string) => (t.sort?.columnId === id ? (t.sort.direction === 'asc' ? 'ascending' as const : 'descending' as const) : undefined);
  return { head, aria };
}

/**
 * Locale-tolerant numeric field for number-backed state (EU decimals like `13,87` / `7.572,00`).
 * Keeps a free-text draft while focused so `parseDecimal` can normalise any format on blur without
 * cursor-jumping. `scale` handles percentage state (store 0.1387, show 13.87 with scale=100).
 */
function NumField({ value, onChange, scale = 1, decimals = 2, allowNull = false, ...rest }: {
  value: number | null | undefined; onChange: (n: number | null) => void;
  scale?: number; decimals?: number | null; allowNull?: boolean;
} & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'>) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const shown = value == null || Number.isNaN(value) ? null : (value as number) * scale;
  const display = focused ? draft : shown == null ? '' : decimals == null ? String(shown) : shown.toFixed(decimals);
  return (
    <Input
      {...rest} type="text" inputMode="decimal" value={display}
      onFocus={(e) => { setFocused(true); setDraft(shown == null ? '' : String(shown)); rest.onFocus?.(e); }}
      onChange={(e) => { setDraft(e.target.value); const p = parseDecimal(e.target.value); onChange(p == null ? (allowNull ? null : 0) : p / scale); }}
      onBlur={(e) => { setFocused(false); rest.onBlur?.(e); }}
    />
  );
}

export function PayrollSection({ workspaceId, canManage }: { workspaceId: string | null; canManage: boolean }) {
  const { toast } = useToast();
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [page, setPage] = useState(1);
  const t = useHubTable(runs, RUN_FIELDS);
  useEffect(() => { setPage(1); }, [t.search, t.filters]);
  const { head: sortHead, aria: ariaSort } = useSortHead(t);

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try { const { runs: next } = await hrService.listPayrollRuns(workspaceId); setRuns(next); setPage((p) => clampPage(p, next.length)); }
    catch (e) { toast({ title: 'Failed to load payroll', description: (e as Error).message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  if (loading) return <Skeleton className="h-64 w-full" />;
  if (!workspaceId) return null;
  if (openRun) return <PayrollRunDetail workspaceId={workspaceId} runId={openRun} canManage={canManage} onBack={() => { setOpenRun(null); load(); }} onReplaced={setOpenRun} />;

  return (
    <div className="space-y-4">
      <SectionHeader icon={Wallet}
        title="Payroll"
        subtitle="Runs compute EFKA + income tax; posting fans out to Finance (net → employees, tax → AADE, EFKA → EFKA)"
        actions={canManage ? (
          <div className="flex items-center gap-2">
            <PayrollSettingsDialog workspaceId={workspaceId} open={settingsOpen} onOpenChange={setSettingsOpen} />
            <NewRunDialog workspaceId={workspaceId} onDone={load} onOpenSettings={() => setSettingsOpen(true)} />
          </div>
        ) : undefined}
      />
      <Card>
        <CardContent className="p-0">
          {runs.length > 8 && (
            <HubToolbar
              search={t.search}
              onSearchChange={t.setSearch}
              searchPlaceholder="Search period"
              filters={<>
                <HubFilterSelect label="Status" value={t.filters.status ?? HUB_FILTER_ALL} options={t.filterOptions.status} onChange={(v) => t.setFilter('status', v)} />
                <HubFilterSelect label="Finance" value={t.filters.finance ?? HUB_FILTER_ALL} options={t.filterOptions.finance} onChange={(v) => t.setFilter('finance', v)} />
                <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
              </>}
            />
          )}
          {runs.length > 0 && t.rows.length === 0 ? (
            <EmptyState icon={Wallet} variant="filtered" title="No payroll runs match your filters" action={<Button size="sm" variant="outline" onClick={t.reset}><X className="h-4 w-4" />Clear Filters</Button>} />
          ) : runs.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title="No payroll runs yet"
              hint={canManage ? 'A run pulls active employees, computes EFKA and income tax, and fills gross from salary.' : undefined}
              action={canManage ? <NewRunDialog workspaceId={workspaceId} onDone={load} onOpenSettings={() => setSettingsOpen(true)} /> : undefined}
            />
          ) : (
            <Table>
              <TableHeader><TableRow>
                <TableHead aria-sort={ariaSort('period')}>{sortHead('period', 'Period')}</TableHead>
                <TableHead aria-sort={ariaSort('status')}>{sortHead('status', 'Status')}</TableHead>
                <TableHead className="text-right" aria-sort={ariaSort('gross')}>{sortHead('gross', 'Gross', 'right')}</TableHead>
                <TableHead className="hidden sm:table-cell text-right" aria-sort={ariaSort('net')}>{sortHead('net', 'Net', 'right')}</TableHead>
                <TableHead className="hidden md:table-cell">Finance</TableHead>
                <TableHead className="hidden md:table-cell" />
              </TableRow></TableHeader>
              <TableBody>
                {paginate(t.rows, page).map((r) => (
                  <TableRow
                    key={r.id}
                    className="cursor-pointer"
                    // Row onClick is a MOUSE CONVENIENCE only — the keyboard/AT path is the button on the
                    // primary cell. A <tr> cannot be made focusable correctly: tabIndex + role="button" on a
                    // row is invalid ARIA and yields a focus stop with no name.
                    onClick={() => setOpenRun(r.id)}
                  >
                    <TableCell className="font-medium">
                      <button type="button" onClick={(e) => { e.stopPropagation(); setOpenRun(r.id); }} className="text-left font-semibold text-primary hover:underline rounded-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{r.period}</button>
                    </TableCell>
                    <TableCell><Badge variant={statusBadgeVariant(r.status)}>{PAYROLL_STATUS_LABELS[r.status] ?? r.status}</Badge></TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.total_gross, r.currency)}</TableCell>
                    <TableCell className="hidden sm:table-cell text-right tabular-nums">{money(r.total_net, r.currency)}</TableCell>
                    <TableCell className="hidden md:table-cell">{r.posted_finance_ref ? <Badge variant="success" className="gap-1"><ArrowUpRight className="h-3 w-3" />Posted</Badge> : <HubCellEmpty />}</TableCell>
                    <TableCell className="hidden md:table-cell text-right text-muted-foreground text-xs">Open →</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <TablePagination page={page} total={t.rows.length} onPageChange={setPage} label="runs" />
        </CardContent>
      </Card>
    </div>
  );
}

function PayrollRunDetail({ workspaceId, runId, canManage, onBack, onReplaced }: { workspaceId: string; runId: string; canManage: boolean; onBack: () => void; onReplaced: (runId: string) => void }) {
  const { toast } = useToast();
  const [run, setRun] = useState<PayrollRun | null>(null);
  const [items, setItems] = useState<PayrollItem[]>([]);
  const [summary, setSummary] = useState<PayrollSummary | null>(null);
  const [otherSummaries, setOtherSummaries] = useState<PayrollSummary[]>([]);
  const [obligations, setObligations] = useState<PlannedPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [itemPage, setItemPage] = useState(1);
  const it = useHubTable(items, ITEM_FIELDS);
  useEffect(() => { setItemPage(1); }, [it.search]);
  const { head: sortHead, aria: ariaSort } = useSortHead(it);

  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await hrService.getPayrollRun(workspaceId, runId); setRun(r.run); setItems(r.items); setSummary(r.summary); setOtherSummaries(r.other_currencies ?? []); setItemPage((p) => clampPage(p, r.items.length)); }
    catch (e) { toast({ title: 'Failed to load run', description: (e as Error).message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [workspaceId, runId, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!run?.posted_finance_ref) { setObligations([]); return; }
    financeService.listPayrollObligationPlans(runId).then(setObligations).catch(() => setObligations([]));
  }, [runId, run?.posted_finance_ref]);

  const saveGross = async (item: PayrollItem, gross: number) => {
    try { await hrService.updatePayrollItem(workspaceId, item.id, { gross }); load(); }
    catch (e) { toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  /**
   * One click is one side effect (#354 HR-8).
   *
   * `disabled={busy}` is React state, so it takes effect a render later — every one of these calls
   * files a government document or schedules money, and two of them are a duplicate E3 and a
   * duplicate finance posting. The ref closes the window synchronously.
   */
  const actingRef = useRef(false);
  const claim = () => { if (actingRef.current) return false; actingRef.current = true; return true; };
  const release = () => { actingRef.current = false; };

  const setStatus = async (status: PayrollStatus) => {
    if (!claim()) return;
    setBusy(true);
    try { const r = await hrService.setPayrollStatus(workspaceId, runId, status); setRun(r.run); toast({ title: `Run ${status}` }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { release(); setBusy(false); }
  };
  const recalculate = async () => {
    if (!run || !confirm(`Recalculate ${run.period} from today's salaries, absences and approved overtime? Amounts you typed on this draft are replaced.`)) return;
    if (!claim()) return;
    setBusy(true);
    try {
      const r = await hrService.createPayrollRun(workspaceId, { period: run.period, currency: run.currency, replace_draft: true });
      toast({ title: 'Payroll recalculated', description: `${r.items} ${r.items === 1 ? 'employee' : 'employees'} in ${run.period}.` });
      onReplaced(r.run.id);
    } catch (e) { toast({ title: 'Could not recalculate', description: (e as Error).message, variant: 'destructive' }); }
    finally { release(); setBusy(false); }
  };
  const postFinance = async () => {
    if (!claim()) return;
    setBusy(true);
    try {
      const { posted } = await hrService.postPayrollToFinance(workspaceId, runId);
      toast({ title: 'Posted to Finance', description: `${posted.net_payment_ids.length} net ${posted.net_payment_ids.length === 1 ? 'payment' : 'payments'}, ${posted.income_tax_payment_ids.length} income tax and ${posted.efka_payment_ids.length} EFKA ${posted.efka_payment_ids.length === 1 ? 'payment' : 'payments'} scheduled.` });
      load();
    } catch (e) { toast({ title: 'Posting failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { release(); setBusy(false); }
  };
  const makePayslips = async () => {
    if (!claim()) return;
    setBusy(true);
    try { const r = await hrService.generatePayslips(workspaceId, runId); toast({ title: 'Payslips generated', description: `${r.payslips} ${r.payslips === 1 ? 'payslip' : 'payslips'} filed — employees can see them in My HR → Documents.` }); }
    catch (e) { toast({ title: 'Payslip generation failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { release(); setBusy(false); }
  };

  if (!loading && !run) return <HubLoadFailed what="This payroll run" onRetry={() => void load()} />;
  if (loading || !run) return <Skeleton className="h-64 w-full" />;
  const editable = run.status === 'draft' && canManage;
  const cur = run.currency;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onBack}><ChevronLeft className="h-4 w-4" />Payroll</Button>
          <div>
            <h2 className="text-[length:var(--text-section-title)] font-medium tracking-tight">Payroll {run.period}</h2>
            <p className="text-xs text-muted-foreground">Gross {money(run.total_gross, cur)} · Net {money(run.total_net, cur)}{items[0]?.days_worked != null ? ` · ${items[0].days_worked} working days` : ''}</p>
          </div>
          <Badge variant={statusBadgeVariant(run.status)}>{PAYROLL_STATUS_LABELS[run.status] ?? run.status}</Badge>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            {run.status === 'draft' && <Button size="sm" variant="outline" disabled={busy} onClick={recalculate}><RefreshCw className="h-4 w-4" />Recalculate</Button>}
            {run.status === 'approved' && !run.posted_finance_ref && <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus('draft')}><Undo2 className="h-4 w-4" />Back to Draft</Button>}
            {run.status === 'draft' && <Button size="sm" disabled={busy} onClick={() => setStatus('approved')}><CheckCircle2 className="h-4 w-4" />Approve</Button>}
            {run.status === 'approved' && <Button size="sm" disabled={busy} onClick={() => setStatus('paid')}><Banknote className="h-4 w-4" />Mark Paid</Button>}
            {run.status !== 'draft' && !run.posted_finance_ref && <Button size="sm" variant="outline" disabled={busy} onClick={postFinance}><ArrowUpRight className="h-4 w-4" />Post to Finance</Button>}
            {run.posted_finance_ref && <Badge variant="outline" className="gap-1"><ArrowUpRight className="h-3 w-3" />In Finance</Badge>}
            {run.status !== 'draft' && <Button size="sm" variant="outline" disabled={busy} onClick={makePayslips}><FileText className="h-4 w-4" />Payslips</Button>}
          </div>
        )}
      </div>

      {/* Summary — the distinct money streams */}
      {summary && (
        <HubLead
          lead={{ label: 'Total Employer Cost', value: money(summary.total_employer_cost, cur), help: 'What this run costs the business in all: gross pay plus employer EFKA.' }}
          figures={[
            { label: 'Total Gross', value: money(summary.total_gross, cur), help: 'Gross pay of every employee in this payroll run, before any deduction.' },
            { label: 'Net → Employees', value: money(summary.total_net, cur), help: "What is paid into employees' accounts for this run: gross minus their EFKA contribution and income tax withheld." },
            { label: 'Income Tax → AADE', value: money(summary.total_income_tax, cur), help: "Income tax withheld from employees' pay in this run, which you pay to AADE." },
            { label: 'Employee EFKA (Withheld)', value: money(summary.total_employee_contributions, cur), help: "The employees' own social security share, taken out of their gross pay in this run and paid to EFKA." },
            { label: 'Employer EFKA → EFKA', value: money(summary.total_employer_contributions, cur), help: 'Social security the business pays on top of gross pay for this run. It is not deducted from employees.' },
          ]}
        />
      )}
      {obligations.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-sm border border-hairline bg-card px-3 py-2 text-xs">
          <span className="font-semibold">Payments to Authorities</span>
          {obligations.map((p) => {
            const overdue = p.status !== 'paid' && p.scheduled_for < todayLocalISO();
            return (
              <span key={p.id} className="inline-flex items-center gap-1.5">
                {p.obligation_kind ? TAX_OBLIGATION_META[p.obligation_kind].label : p.title}
                <span className="tabular-nums">{money(p.amount, p.currency ?? cur)}</span>
                <Badge variant={p.status === 'paid' ? 'success' : overdue ? 'error' : 'info'}>
                  {p.status === 'paid' ? 'Paid' : overdue ? 'Overdue' : `Due ${formatDate(p.scheduled_for)}`}
                </Badge>
              </span>
            );
          })}
          <Link to={`${financeTabUrl(FINANCE_TAB.planning)}&pane=taxes`} className="ml-auto text-primary hover:underline">Pay in Finance →</Link>
        </div>
      )}
      {otherSummaries.map((o) => (
        <p key={o.currency} className="text-xs text-muted-foreground">
          Also paid in {o.currency}: gross {money(o.total_gross, o.currency ?? cur)} · net {money(o.total_net, o.currency ?? cur)} · employer cost {money(o.total_employer_cost, o.currency ?? cur)}. These are not included in the totals above.
        </p>
      ))}

      <Card>
        <CardContent className="p-0">
          {items.length > 8 && <HubToolbar search={it.search} onSearchChange={it.setSearch} searchPlaceholder="Search employees" />}
          {items.length === 0 ? <EmptyState title="No active employees to pay" /> : it.rows.length === 0 ? (
            <EmptyState variant="filtered" title="No employees match your search" action={<Button size="sm" variant="outline" onClick={it.reset}><X className="h-4 w-4" />Clear Filters</Button>} />
          ) : (
            <Table>
              <TableHeader><TableRow>
                <TableHead aria-sort={ariaSort('employee')}>{sortHead('employee', 'Employee')}</TableHead>
                <TableHead className="text-right" aria-sort={ariaSort('gross')}>{sortHead('gross', 'Gross', 'right')}</TableHead>
                <TableHead className="hidden md:table-cell text-right" aria-sort={ariaSort('efka')}>{sortHead('efka', 'Empl. EFKA', 'right')}</TableHead>
                <TableHead className="hidden md:table-cell text-right" aria-sort={ariaSort('tax')}>{sortHead('tax', 'Income Tax', 'right')}</TableHead>
                <TableHead className="text-right" aria-sort={ariaSort('net')}>{sortHead('net', 'Net', 'right')}</TableHead>
                <TableHead className="hidden lg:table-cell text-right" aria-sort={ariaSort('employer')}>{sortHead('employer', 'Employer EFKA', 'right')}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {paginate(it.rows, itemPage).map((row) => <PayrollItemRow key={row.id} item={row} editable={editable} currency={cur} onSaveGross={saveGross} />)}
              </TableBody>
            </Table>
          )}
          <TablePagination page={itemPage} total={it.rows.length} onPageChange={setItemPage} label="employees" />
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Edit an employee's <strong>gross</strong> and the deductions recompute from your payroll settings. Manual override is available when auto-rules are off.
        Income tax + EFKA are withheld from gross; employer EFKA is the company's own cost on top.
      </p>
    </div>
  );
}


function PayrollItemRow({ item, editable, currency, onSaveGross }: { item: PayrollItem; editable: boolean; currency: string; onSaveGross: (i: PayrollItem, gross: number) => void }) {
  const [gross, setGross] = useState(String(item.gross));
  const commit = () => { const g = parseDecimal(gross); if (g !== null && g !== item.gross) onSaveGross(item, g); };
  const basisLabel = (item.basis === 'hourly'
    ? `${money(item.rate ?? 0, currency)}/h × ${item.hours_per_day ?? 8}h × ${item.days_worked ?? 0}d`
    : 'Monthly')
    + (Number(item.overtime_pay) > 0 ? ` · Overtime ${Number(item.overtime_hours)}h = ${money(item.overtime_pay, currency)}` : '');
  return (
    <TableRow>
      <TableCell className="font-medium">
        {item.employee?.contact
          ? <HubCellLink to={`/crm/contacts/${item.employee.contact.id}`} className="block max-w-[16rem] truncate">{item.employee.contact.name}</HubCellLink>
          : 'Employee'}
        <span className="block text-xs text-muted-foreground">{basisLabel}</span>
      </TableCell>
      <TableCell className="text-right tabular-nums">{editable ? <Input type="text" inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} onBlur={commit} className="h-8 w-28 ml-auto text-right" /> : money(item.gross, currency)}</TableCell>
      <TableCell className="hidden md:table-cell text-right tabular-nums text-muted-foreground">{money(item.employee_contributions, currency)}</TableCell>
      <TableCell className="hidden md:table-cell text-right tabular-nums text-muted-foreground">{money(item.income_tax, currency)}</TableCell>
      <TableCell className="text-right tabular-nums font-medium">{money(item.net, currency)}</TableCell>
      <TableCell className="hidden lg:table-cell text-right tabular-nums text-muted-foreground">{money(item.employer_contributions, currency)}</TableCell>
    </TableRow>
  );
}

function NewRunDialog({ workspaceId, onDone, onOpenSettings }: { workspaceId: string; onDone: () => void; onOpenSettings: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [problems, setProblems] = useState<OvertimePayProblem[]>([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [period, setPeriod] = useState('');

  const submit = async () => {
    if (!/^\d{4}-\d{2}$/.test(period)) { toast({ title: 'Pick a month', variant: 'destructive' }); return; }
    // A second run for the same period is refused by a unique index, but the first click's insert
    // may not have committed when the second lands (#354 HR-8).
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setProblems([]);
    try { const r = await hrService.createPayrollRun(workspaceId, { period }); toast({ title: 'Payroll run created', description: `${r.items} employee ${r.items === 1 ? 'item' : 'items'}, deductions computed.` }); setOpen(false); setPeriod(''); onDone(); }
    catch (e) {
      if (e instanceof PayrollRunRefusedError) setProblems(e.problems);
      else toast({ title: 'Could not create', description: (e as Error).message, variant: 'destructive' });
    }
    finally { savingRef.current = false; setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setProblems([]); }}>
      <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4" />New Run</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>New Payroll Run</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label htmlFor={`${uid}-period`}>Month *</Label><Input id={`${uid}-period`} type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
          <p className="text-xs text-muted-foreground">Pulls all active employees, fills gross from their salary plus approved overtime, and computes EFKA + income tax from your payroll settings. Adjust each line before approving.</p>
          {problems.length > 0 && <OvertimeProblems problems={problems} onOpenSettings={() => { setOpen(false); setProblems([]); onOpenSettings(); }} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Create</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OvertimeProblems({ problems, onOpenSettings }: { problems: OvertimePayProblem[]; onOpenSettings: () => void }) {
  const needsSettings = problems.some((p) => p.setting === 'overtime_rate' || p.setting === 'hourly_base_weeks_per_month');
  return (
    <div role="alert" className="space-y-2 rounded-sm border border-hairline bg-surface-sunken p-3 text-xs">
      <p className="font-medium">Approved overtime in this month cannot be priced yet:</p>
      <ul className="list-disc space-y-1 pl-4">
        {problems.map((p, i) => (
          <li key={`${p.employee_id}-${p.reason}-${i}`}>
            {p.employee_name} — {p.reason}
            {p.setting === 'overtime_entry' && <> (<HubCellLink to="/hr?tab=overtime">open Overtime</HubCellLink>)</>}
            {p.setting === 'employee' && <> (<HubCellLink to="/hr?tab=employees">open Employees</HubCellLink>)</>}
          </li>
        ))}
      </ul>
      {needsSettings && <Button size="sm" variant="outline" onClick={onOpenSettings}><Settings2 className="h-4 w-4" />Open Payroll Settings</Button>}
    </div>
  );
}

function PayrollSettingsDialog({ workspaceId, open, onOpenChange: setOpen }: { workspaceId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [s, setS] = useState<PayrollSettings | null>(null);
  const [gr2026Preset, setGr2026Preset] = useState<BracketReductions | null>(null);
  const [rates, setRates] = useState<Record<OvertimeRateKind, number | null>>({ additional_work: null, overtime: null, night: null, sunday_holiday: null });
  const upd = (k: keyof PayrollSettings, v: unknown) => setS((p) => (p ? { ...p, [k]: v } : p));

  const loadSettings = useCallback(async () => {
    setLoading(true); setFailed(false);
    try {
      const res = await hrService.getPayrollSettings(workspaceId);
      setS(res.settings);
      setRates(Object.fromEntries(OVERTIME_RATE_KINDS.map((k) => [k, res.overtime_rates.find((r) => r.kind === k)?.premium_pct ?? null])) as Record<OvertimeRateKind, number | null>);
      setGr2026Preset(res.presets?.greek_2026_bracket_reductions ?? null);
    }
    catch (e) { setFailed(true); toast({ title: 'Failed to load settings', description: (e as Error).message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [workspaceId, toast]);
  useEffect(() => { if (open) void loadSettings(); }, [open, loadSettings]);

  // Young-worker / family band reductions are ON when any age/child band is configured.
  const reliefsOn = !!(s?.bracket_reductions && (
    (s.bracket_reductions.age_bands?.length ?? 0) > 0 || (s.bracket_reductions.child_bands?.length ?? 0) > 0
  ));

  const save = async () => {
    if (!s) return;
    setSaving(true);
    try {
      await hrService.updatePayrollSettings(workspaceId, {
        country_code: s.country_code, currency: s.currency, salaries_per_year: Number(s.salaries_per_year),
        employee_contribution_rate: parseDecimalOr(s.employee_contribution_rate, 0), employer_contribution_rate: parseDecimalOr(s.employer_contribution_rate, 0),
        contribution_monthly_ceiling: s.contribution_monthly_ceiling == null || String(s.contribution_monthly_ceiling) === '' ? null : parseDecimalOr(s.contribution_monthly_ceiling, 0),
        income_tax_brackets: s.income_tax_brackets, tax_credit_base: parseDecimalOr(s.tax_credit_base, 0),
        tax_credit_per_child: s.tax_credit_per_child, tax_credit_taper_per_1000: parseDecimalOr(s.tax_credit_taper_per_1000, 0), tax_credit_taper_floor: parseDecimalOr(s.tax_credit_taper_floor, 0),
        bracket_reductions: s.bracket_reductions ?? {},
        hourly_base_weeks_per_month: s.hourly_base_weeks_per_month ?? null,
      });
      await hrService.updateOvertimeRates(workspaceId, OVERTIME_RATE_KINDS.map((kind) => ({ kind, premium_pct: rates[kind] })));
      toast({ title: 'Payroll settings saved' }); setOpen(false);
    } catch (e) { toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };


  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><Settings2 className="h-4 w-4" />Settings</Button></DialogTrigger>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Payroll Settings</DialogTitle></DialogHeader>
        {!loading && !s && failed ? <HubLoadFailed what="The payroll settings" onRetry={() => void loadSettings()} className="py-6" /> : loading || !s ? <Skeleton className="h-40 w-full" /> : (
          <div className="space-y-5">
            <p className="text-xs text-muted-foreground">Defaults are the Greek 2026 rates. These change yearly — adjust as needed. Set country to “None” to disable auto-tax and enter deductions manually.</p>
            <FormSection title="General">
              <FormGrid cols={3}>
                <FormField label="Country / Mode">
                  <Select value={s.country_code} onValueChange={(v) => upd('country_code', v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="GR">Greece (Auto)</SelectItem><SelectItem value="none">None (manual)</SelectItem></SelectContent>
                  </Select>
                </FormField>
                <FormField label="Salaries / Year"><Input type="number" value={s.salaries_per_year} onChange={(e) => upd('salaries_per_year', Number(e.target.value))} /></FormField>
                <FormField label="Currency"><Input value={s.currency} onChange={(e) => upd('currency', e.target.value)} /></FormField>
              </FormGrid>
            </FormSection>
            <FormSection title="Contributions (EFKA)">
              <FormGrid cols={3}>
                <FormField label="Employee %"><NumField scale={100} value={s.employee_contribution_rate} onChange={(n) => upd('employee_contribution_rate', n ?? 0)} /></FormField>
                <FormField label="Employer %"><NumField scale={100} value={s.employer_contribution_rate} onChange={(n) => upd('employer_contribution_rate', n ?? 0)} /></FormField>
                <FormField label="Monthly Ceiling" optional><NumField allowNull value={s.contribution_monthly_ceiling} onChange={(n) => upd('contribution_monthly_ceiling', n)} placeholder="none" /></FormField>
              </FormGrid>
            </FormSection>
            <FormSection title="Income Tax">
              <FormGrid cols={3}>
                <FormField label="Tax Credit (Base)"><NumField value={s.tax_credit_base} onChange={(n) => upd('tax_credit_base', n ?? 0)} /></FormField>
                <FormField label="Taper /€1,000"><NumField value={s.tax_credit_taper_per_1000} onChange={(n) => upd('tax_credit_taper_per_1000', n ?? 0)} /></FormField>
                <FormField label="Taper Floor"><NumField value={s.tax_credit_taper_floor} onChange={(n) => upd('tax_credit_taper_floor', n ?? 0)} /></FormField>
                <FormField
                  label="Income-Tax Brackets (Annual) — JSON"
                  hint={<>Array of {'{up_to, rate}'}; last entry uses <code>up_to: null</code> for the top band. Rates are fractions (0.09 = 9%).</>}
                  className="sm:col-span-3"
                >
                  <textarea
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-mono min-h-[90px]"
                    value={JSON.stringify(s.income_tax_brackets)}
                    onChange={(e) => { try { upd('income_tax_brackets', JSON.parse(e.target.value)); } catch { /* keep typing */ } }}
                  />
                </FormField>
              </FormGrid>
              {s.country_code !== 'none' && (
                <div className="space-y-2 rounded-md border border-input p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor={`${uid}-reliefs-on`} className="text-sm">Young-worker &amp; family tax reliefs</Label>
                      <p className="text-xs text-muted-foreground">GR 2026 reform: under-25 → 0% up to €20k · 26–30 → 9% on the 10–20k band · reduced band by children. Age is read from each employee’s date of birth.</p>
                    </div>
                    <Switch id={`${uid}-reliefs-on`}
                      checked={reliefsOn}
                      disabled={!gr2026Preset}
                      onCheckedChange={(on) => upd('bracket_reductions', on ? (gr2026Preset ?? {}) : {})}
                    />
                  </div>
                  {reliefsOn && (
                    <p className="text-xs text-primary">Verify these rates against the enacted 2026 law before running production payroll — edit the JSON below to adjust.</p>
                  )}
                  {reliefsOn && (
                    <textarea
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-mono min-h-[90px]"
                      value={JSON.stringify(s.bracket_reductions ?? {}, null, 0)}
                      onChange={(e) => { try { upd('bracket_reductions', JSON.parse(e.target.value)); } catch { /* keep typing */ } }}
                    />
                  )}
                </div>
              )}
            </FormSection>
            <FormSection title="Overtime Pay" description="Overtime is paid at the hourly base × (1 + premium). A premium left empty is not set — a payroll run with approved overtime of that kind is refused until you set it.">
              <FormGrid cols={2}>
                <FormField
                  label="Hourly Base — Weeks per Month"
                  hint="Hourly base of a monthly salary = salary ÷ (weekly hours × this number). Hourly employees use their hourly rate."
                  className="sm:col-span-2"
                >
                  <NumField allowNull decimals={null} value={s.hourly_base_weeks_per_month ?? null} onChange={(n) => upd('hourly_base_weeks_per_month', n)} placeholder="Not set" />
                </FormField>
                {OVERTIME_RATE_KINDS.map((k) => (
                  <FormField key={k} label={`${OVERTIME_RATE_LABELS[k]} — Premium %`}>
                    <NumField allowNull decimals={null} value={rates[k]} onChange={(n) => setRates((p) => ({ ...p, [k]: n }))} placeholder="Not set" />
                  </FormField>
                ))}
              </FormGrid>
            </FormSection>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={save} disabled={saving || !s}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Save Settings</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
