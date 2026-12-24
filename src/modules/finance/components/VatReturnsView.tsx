import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, Copy, Landmark, Loader2 } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState, HubStatGrid, HubStatTile } from '@/components/core/hub';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { formatMoney } from '@/utils/decimal';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { vatReturnsService } from '@/modules/finance/services/vatReturnsService';
import { RecordVatReturnDialog } from '@/modules/finance/components/VatReturnDialogs';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { settlePlanAfterPayment } from '@/modules/finance/plannedPaymentSettlement';
import { paymentMethodLabel } from '@/modules/finance/services/financeService';
import {
  groupVatFields, latestClosedPeriod, nextVatAction, vatPeriodLabel, vatStateOf,
  type VatObligationPlan, type VatPeriodDetail, type VatTimeline, type VatTimelinePeriod,
} from '@/modules/finance/vatTimeline';

const money = (v: number | null | undefined) => formatMoney(v ?? null, 'EUR');

const AADE_REASON: Record<string, string> = {
  no_data: 'Nothing filed',
  not_collected: 'Not fetched yet',
  collector_failed: 'Could not reach AADE',
  not_connected: 'ΑΑΔΕ codes not set',
};

const outcomeText = (v: number | null) => {
  if (v == null) return '—';
  if (v > 0) return `Pay ${money(v)}`;
  if (v < 0) return `Credit ${money(-v)}`;
  return money(0);
};

const differenceText = (p: VatTimelinePeriod): string | null => {
  const d = p.difference_vs_aade;
  if (d == null || Math.abs(d) < 0.005) return null;
  return d < 0
    ? `The filed return deducts ${money(-d)} more than AADE's pre-fill, with the same credit brought in. The pre-fill cannot see VAT outside myDATA, such as import VAT paid at customs.`
    : `The filed return comes to ${money(d)} more than AADE's pre-fill, with the same credit brought in.`;
};

interface Props {
  workspaceId: string;
  reloadToken: number;
  onRefresh: () => void;
  refreshing: boolean;
}

export const VatReturnsView: React.FC<Props> = ({ workspaceId, reloadToken, onRefresh, refreshing }) => {
  const { toast } = useToast();
  const { canOperateFinance } = usePermissions();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = React.useState(thisYear);
  const [data, setData] = React.useState<VatTimeline | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const [filing, setFiling] = React.useState<VatTimelinePeriod | null>(null);
  const [paying, setPaying] = React.useState<{ plan: VatObligationPlan; title: string } | null>(null);
  const [detailToken, setDetailToken] = React.useState(0);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setData(await vatReturnsService.timeline(workspaceId, year, todayLocalISO()));
      setError(null);
    } catch (e) {
      setData(null);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, year]);

  React.useEffect(() => { void load(); }, [load, reloadToken]);

  const changed = () => {
    setFiling(null);
    setPaying(null);
    setDetailToken((n) => n + 1);
    void load();
  };

  const months = data?.period_months ?? 1;
  const periods = data?.periods ?? [];
  const next = nextVatAction(periods);
  const latest = latestClosedPeriod(periods);
  const lastFiled = [...periods].reverse().find((p) => p.source === 'filed') ?? null;
  const neverFetched = data != null && !data.source.fetched_at;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-2 text-sm text-muted-foreground">
            <Landmark className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div>Each VAT return, period by period: AADE&apos;s pre-fill, what was filed, and what is due and paid.</div>
              <div>A credit carries into the next return until a period has VAT to pay.</div>
            </div>
          </div>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="h-9 w-[120px]" aria-label="Year"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[thisYear, thisYear - 1, thisYear - 2].map((y) => (
                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {loading && !data ? (
        <div className="flex items-center justify-center py-10 text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reading your VAT returns…
        </div>
      ) : error ? (
        <HubEmptyState
          icon={Landmark}
          title="Could not read the VAT returns"
          description={error}
          action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>}
        />
      ) : data && !data.source.connected ? (
        <HubEmptyState
          icon={Landmark}
          title="No ΑΑΔΕ credentials for this workspace"
          description="AADE's VAT figures are read with your own Special Access Codes."
          action={<Button asChild size="sm"><Link to={financeTabUrl(FINANCE_TAB.settings)}>Open Settings → Documents</Link></Button>}
        />
      ) : neverFetched ? (
        <HubEmptyState
          icon={Landmark}
          title="AADE's VAT figures are not fetched yet"
          description="Refresh from AADE and every period of the year fills in."
          action={<Button size="sm" onClick={onRefresh} disabled={refreshing}>Refresh from AADE</Button>}
        />
      ) : data ? (
        <>
          <HubStatGrid>
            <HubStatTile
              label="Next Payment"
              value={next ? money(next.next_instalment ?? next.payable) : 'Nothing due'}
              note={next ? `${vatPeriodLabel(next.period_start, months)} · ${vatStateOf(next.state).label} · by ${formatDate(next.next_due_on)}` : undefined}
              help="The oldest period that still needs a return filed or a payment made. Until the filed return is recorded, the amount is AADE's pre-fill."
            />
            <HubStatTile
              label="Credit Carried Forward"
              value={latest ? money(latest.credit_out ?? 0) : '—'}
              note={latest ? `After ${vatPeriodLabel(latest.period_start, months)}` : undefined}
              help="VAT credit left after the last finished period. It is set against the next period that has VAT to pay."
            />
            <HubStatTile
              label="Last Filed Return"
              value={lastFiled ? outcomeText(lastFiled.outcome) : 'None recorded'}
              note={lastFiled ? vatPeriodLabel(lastFiled.period_start, months) : 'Record a return from the table below.'}
              help="The most recent return recorded here as filed. Returns are filed in myAADE, by you or your accountant."
            />
          </HubStatGrid>

          <Card>
            <CardHeader>
              <CardTitle>VAT Returns {year}</CardTitle>
              <CardDescription>
                {data.source.fetched_at ? `AADE's figures fetched on ${formatDate(data.source.fetched_at)}` : 'Not fetched'}
                {!data.opening_credit_recorded && ` · No credit is recorded as carried into ${vatPeriodLabel(data.chain_starts, months)}, so the chain starts from none`}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {periods.length === 0 ? (
                <HubEmptyState
                  icon={Landmark}
                  title={`No periods in ${year} yet`}
                  description="Pick another year to see its returns."
                  variant="filtered"
                  action={<Button size="sm" variant="outline" onClick={() => setYear(thisYear)}>Back to {thisYear}</Button>}
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Period</TableHead>
                      <TableHead className="text-right">Sales VAT</TableHead>
                      <TableHead className="text-right">Input VAT</TableHead>
                      <TableHead className="text-right">Credit Brought In</TableHead>
                      <TableHead className="text-right">Result</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {periods.map((p) => {
                      const key = p.period_start;
                      const expanded = open === key;
                      const st = vatStateOf(p.state);
                      const hasFigures = p.aade.balance != null;
                      const diff = differenceText(p);
                      return (
                        <React.Fragment key={key}>
                          <TableRow className="cursor-pointer" onClick={() => setOpen(expanded ? null : key)}>
                            <TableCell className="whitespace-nowrap font-medium">
                              <span className="inline-flex items-center gap-1">
                                {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                {vatPeriodLabel(p.period_start, months)}
                              </span>
                            </TableCell>
                            {hasFigures ? (
                              <>
                                <TableCell className="text-right tabular-nums">{money(p.aade.output_vat)}</TableCell>
                                <TableCell className="text-right tabular-nums">{money(p.aade.net_input_vat)}</TableCell>
                              </>
                            ) : (
                              <TableCell colSpan={2} className="text-right text-xs text-muted-foreground">
                                {AADE_REASON[p.aade.status] ?? 'Unknown'}
                              </TableCell>
                            )}
                            <TableCell className="text-right tabular-nums text-muted-foreground">
                              {p.credit_in == null ? '—' : p.credit_in > 0 ? money(p.credit_in) : '—'}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="tabular-nums">{outcomeText(p.outcome)}</div>
                              <div className="text-xs text-muted-foreground">
                                {p.source === 'filed' ? 'Filed' : p.source === 'open' ? 'So far' : "AADE's pre-fill"}
                                {diff && p.difference_vs_aade != null && (
                                  <span className="text-amber-800 dark:text-amber-300">
                                    {' · '}{money(Math.abs(p.difference_vs_aade))} {p.difference_vs_aade < 0 ? 'below' : 'above'} AADE
                                  </span>
                                )}
                              </div>
                              {(p.aade.unclassified_input_vat ?? 0) > 0 && p.source !== 'filed' && (
                                <div className="text-xs text-muted-foreground">
                                  incl. {money(p.aade.unclassified_input_vat)} not classified yet
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-sm">
                              {(p.payable ?? 0) <= 0 ? (
                                <span className="text-muted-foreground">—</span>
                              ) : (p.remaining ?? 0) <= 0 ? (
                                <span>Paid{p.last_paid_on ? ` ${formatDate(p.last_paid_on)}` : ''}</span>
                              ) : (
                                <>
                                  <div className="tabular-nums">{money(p.next_instalment)} by {formatDate(p.next_due_on)}</div>
                                  <div className="text-xs text-muted-foreground">
                                    {p.instalments === 2 ? 'In 2 instalments' : 'One payment'}
                                    {p.paid > 0 && ` · ${money(p.paid)} paid`}
                                  </div>
                                </>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant={st.tone} title={st.hint}>{st.label}</Badge>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                              {canOperateFinance && p.source !== 'open' && hasFigures && (
                                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setFiling(p)}>
                                  {p.source === 'filed' ? 'Edit return' : 'Record return'}
                                </Button>
                              )}
                              {canOperateFinance && p.source === 'filed' && (p.remaining ?? 0) > 0 && (
                                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { const plan = nextOpenPlan(p); if (plan) setPaying({ plan, title: planTitle(p, plan, months) }); }}>
                                  Pay
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                          {expanded && (
                            <TableRow className="hover:bg-transparent">
                              <TableCell colSpan={8} className="bg-surface-sunken p-0">
                                <VatPeriodDetailPanel
                                  workspaceId={workspaceId}
                                  period={p}
                                  months={months}
                                  canOperate={canOperateFinance}
                                  reloadToken={detailToken}
                                  onRecord={() => setFiling(p)}
                                  onPay={(plan) => setPaying({ plan, title: planTitle(p, plan, months) })}
                                  onCopied={() => toast({ title: 'Payment ID copied' })}
                                />
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}

      <RecordVatReturnDialog
        workspaceId={workspaceId}
        period={filing}
        periodMonths={months}
        onClose={() => setFiling(null)}
        onSaved={changed}
      />
      {paying && (
        <RecordPaymentDialog
          workspaceId={workspaceId}
          open
          side="supplier"
          defaultAmount={Number(paying.plan.amount)}
          defaultReference={paying.plan.payment_code ?? undefined}
          onOpenChange={(v) => { if (!v) setPaying(null); }}
          onSaved={async (res) => {
            toast(await settlePlanAfterPayment({ id: paying.plan.id, title: paying.title }, res));
            changed();
          }}
        />
      )}
    </div>
  );
};

const nextOpenPlan = (p: VatTimelinePeriod): VatObligationPlan | undefined =>
  p.plans.find((plan) => plan.status !== 'paid');

const planTitle = (p: VatTimelinePeriod, plan: VatObligationPlan, months: number) =>
  `VAT return ${vatPeriodLabel(p.period_start, months)}${p.plans.length > 1 && plan.instalment_no ? ` — instalment ${plan.instalment_no} of ${p.plans.length}` : ''}`;

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="min-w-0 space-y-2">
    <h4 className="text-xs font-semibold text-foreground">{title}</h4>
    {children}
  </div>
);

const Line: React.FC<{ label: React.ReactNode; value: React.ReactNode; strong?: boolean; muted?: boolean }> = ({
  label, value, strong, muted,
}) => (
  <div className={`flex items-baseline justify-between gap-3 text-xs ${strong ? 'font-semibold' : ''} ${muted ? 'text-muted-foreground' : ''}`}>
    <span className="min-w-0 truncate">{label}</span>
    <span className="shrink-0 tabular-nums">{value}</span>
  </div>
);

const VatPeriodDetailPanel: React.FC<{
  workspaceId: string;
  period: VatTimelinePeriod;
  months: number;
  canOperate: boolean;
  reloadToken: number;
  onRecord: () => void;
  onPay: (plan: VatObligationPlan) => void;
  onCopied: () => void;
}> = ({ workspaceId, period, months, canOperate, reloadToken, onRecord, onPay, onCopied }) => {
  const [detail, setDetail] = React.useState<VatPeriodDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    vatReturnsService.detail(workspaceId, period.period_start, period.period_end)
      .then((d) => { if (live) { setDetail(d); setError(null); } })
      .catch((e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [workspaceId, period.period_start, period.period_end, reloadToken]);

  if (error) return <div className="p-4 text-xs text-red-600 dark:text-red-400">Could not load this period: {error}</div>;
  if (!detail) {
    return (
      <div className="flex items-center p-4 text-xs text-muted-foreground">
        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> Loading the period…
      </div>
    );
  }

  const groups = groupVatFields(detail.fields);
  const notDeducted = detail.purchases_not_fully_deducted;
  const diff = differenceText(period);

  return (
    <div className="grid gap-6 p-4 lg:grid-cols-3">
      <Section title="AADE's Figures">
        {Object.values(groups).every((g) => g.length === 0) ? (
          <p className="text-xs text-muted-foreground">AADE holds no VAT entries for this period.</p>
        ) : (
          <div className="space-y-3">
            {([
              ['output', 'Sales (Φ2 301–339)'],
              ['exempt', 'Sales Without VAT (342–310)'],
              ['input', 'Purchases (Φ2 361–386)'],
              ['add', 'Added to Input VAT (402, 407)'],
              ['subtract', 'Deducted From Input VAT (411, 422, 423)'],
            ] as const).map(([key, title]) => groups[key].length > 0 && (
              <div key={key} className="space-y-1">
                <p className="text-[11px] font-semibold text-muted-foreground">{title}</p>
                {groups[key].map((f) => (
                  <Line
                    key={f.code}
                    label={<><span className="tabular-nums text-muted-foreground">{f.code.replace(/^Unclassified/, '')}</span> {f.label}</>}
                    value={money(f.amount)}
                    muted={!f.isVat}
                  />
                ))}
              </div>
            ))}
            <div className="space-y-1 border-t border-hairline pt-2">
              <Line label="Output VAT (337)" value={money(period.aade.output_vat)} />
              <Line label="Input VAT (387)" value={`− ${money(period.aade.input_vat)}`} />
              {(period.aade.adjustments ?? 0) !== 0 && (
                <Line label="Adjustments (410 − 428)" value={`${(period.aade.adjustments ?? 0) > 0 ? '− ' : '+ '}${money(Math.abs(period.aade.adjustments ?? 0))}`} />
              )}
              <Line label="This Period (337 − 430)" value={money(period.aade.balance)} strong />
              {(period.credit_in ?? 0) > 0 && <Line label="Credit Brought In (401)" value={`− ${money(period.credit_in)}`} />}
              {(period.debit_in ?? 0) > 0 && <Line label="Small Debit Brought In (483)" value={`+ ${money(period.debit_in)}`} />}
              <Line label={period.source === 'filed' ? "Result on AADE's Pre-Fill" : 'Result'} value={outcomeText(period.estimate)} strong />
            </div>
            {(period.aade.unclassified_input_vat ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground">
                AADE pre-fills purchases not classified yet into 361/381 as deductible. Your accountant may reduce that when classifying, for example for fuel, meals or passenger cars.
              </p>
            )}
            <p className="text-xs text-muted-foreground">Grey figures are the values the VAT was charged on; they do not enter the result.</p>
          </div>
        )}
      </Section>

      <Section title="What AADE Does Not Deduct">
        {notDeducted.length === 0 && detail.unclassified.length === 0 ? (
          <p className="text-xs text-muted-foreground">The VAT on every purchase in the platform is deducted in full.</p>
        ) : (
          <div className="space-y-3">
            {notDeducted.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">
                  Purchases whose VAT is not deductible, as your accountant classified them, or that AADE does not count.
                </p>
                {notDeducted.slice(0, 8).map((d) => (
                  <Line
                    key={d.id}
                    label={<span title={d.issuer ?? undefined}>{formatDate(d.issue_date)} · {d.issuer ?? 'Unknown issuer'}{d.in_aade ? '' : ' · not in AADE'}</span>}
                    value={money(d.not_deducted)}
                  />
                ))}
                {notDeducted.length > 8 && <p className="text-xs text-muted-foreground">and {notDeducted.length - 8} more</p>}
                <Line label="Not Deducted" value={money(detail.not_deducted_total)} strong />
              </div>
            )}
            {detail.unclassified.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Not classified yet, so not deductible until your accountant classifies them.</p>
                {detail.unclassified.map((u) => (
                  <Line key={`${u.mark}-${u.issue_date}`} label={`${formatDate(u.issue_date)} · ${u.issuer ?? u.mark ?? '—'}`} value={money(u.vat)} />
                ))}
              </div>
            )}
          </div>
        )}
        {detail.not_in_platform.length > 0 && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            AADE counts {detail.not_in_platform.length} document{detail.not_in_platform.length === 1 ? '' : 's'} in this period that the platform does not hold.
          </p>
        )}
      </Section>

      <Section title="Return & Payments">
        {period.source === 'filed' ? (
          <div className="space-y-1">
            <Line label="Filed" value={period.filed_on ? formatDate(period.filed_on) : 'Date not recorded'} />
            <Line label="Credit Brought In" value={money(period.credit_in ?? 0)} />
            <Line label="Result" value={outcomeText(period.outcome)} strong />
            {(period.payable ?? 0) > 0 && (
              <>
                <Line
                  label={period.instalments === 2 ? 'Instalments' : 'Due'}
                  value={period.instalments === 2 && period.second_due_on
                    ? `${formatDate(period.due_on)} and ${formatDate(period.second_due_on)}`
                    : formatDate(period.due_on)}
                />
                {period.payment_code && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">Payment ID</span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 font-mono tabular-nums hover:text-foreground"
                      onClick={() => { void navigator.clipboard.writeText(period.payment_code ?? ''); onCopied(); }}
                    >
                      {period.payment_code} <Copy className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </>
            )}
            {diff && <p className="pt-1 text-xs text-amber-800 dark:text-amber-300">{diff}</p>}
          </div>
        ) : period.source === 'open' ? (
          <p className="text-xs text-muted-foreground">This period is still running. Its return is due by {formatDate(period.due_on)}.</p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              No filed return is recorded for {vatPeriodLabel(period.period_start, months)}. The result shown is AADE&apos;s pre-fill.
            </p>
            {canOperate && <Button size="sm" variant="outline" onClick={onRecord}>Record return</Button>}
          </div>
        )}

        {period.plans.length > 0 && (
          <div className="space-y-1.5 border-t border-hairline pt-2">
            {period.plans.map((plan) => (
              <div key={plan.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0">
                  <span className="font-medium">
                    {period.plans.length > 1 && plan.instalment_no ? `Instalment ${plan.instalment_no}` : 'Payment'}
                  </span>
                  <span className="text-muted-foreground">
                    {plan.status === 'paid'
                      ? ` · paid ${plan.paid_on ? formatDate(plan.paid_on) : ''}${plan.method ? ` · ${paymentMethodLabel(plan.method)}` : ''}${plan.settled_outside ? ' · outside the platform' : ''}`
                      : ` · due ${formatDate(plan.scheduled_for)}`}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">
                  {money(plan.amount)}
                  {plan.status === 'paid'
                    ? <Badge variant="success">Paid</Badge>
                    : canOperate
                      ? <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => onPay(plan)}>Pay</Button>
                      : <Badge variant={plan.scheduled_for < todayLocalISO() ? 'error' : 'info'}>{plan.scheduled_for < todayLocalISO() ? 'Overdue' : 'Due'}</Badge>}
                </span>
              </div>
            ))}
            <Link to={`${financeTabUrl(FINANCE_TAB.planning)}&pane=taxes`} className="inline-block text-xs text-primary hover:underline">
              All taxes &amp; contributions →
            </Link>
          </div>
        )}

        <Link to={financeTabUrl(FINANCE_TAB.vatReturn)} className="inline-block pt-1 text-xs text-primary hover:underline">
          Compare with your own books →
        </Link>
      </Section>
    </div>
  );
};
