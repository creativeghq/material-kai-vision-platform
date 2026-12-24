import React from 'react';
import { Link } from 'react-router-dom';
import { Copy, FileUp, Landmark, Loader2, Pencil, Plus } from 'lucide-react';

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
import { supabase } from '@/integrations/supabase/client';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { type PlannedPayment, paymentMethodLabel } from '@/modules/finance/services/financeService';
import { taxObligationsService, type TaxObligationRow, type TaxObligations } from '@/modules/finance/services/taxObligationsService';
import { TAX_AUTHORITY_LABEL, TAX_OBLIGATION_META } from '@/modules/finance/taxObligations';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { NewPlannedPaymentDialog, type PlannedPaymentPrefill } from '@/modules/finance/components/NewPlannedPaymentDialog';
import { TaxSlipImport } from '@/modules/finance/components/TaxSlipImport';
import { settlePlanAfterPayment } from '@/modules/finance/plannedPaymentSettlement';

const money = (v: number | null | undefined) => formatMoney(v ?? null, 'EUR');

type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';
const STATUS: Record<string, { label: string; tone: Tone; hint: string }> = {
  planned: { label: 'Due', tone: 'info', hint: 'Not paid yet.' },
  overdue: { label: 'Overdue', tone: 'error', hint: 'The due date has passed and no payment is recorded.' },
  paid: { label: 'Paid', tone: 'success', hint: 'A payment is recorded against it.' },
  to_file: { label: 'To File', tone: 'info', hint: "No filed return is recorded yet. The amount is AADE's pre-fill." },
  not_recorded: { label: 'Return Not Recorded', tone: 'warning', hint: "The deadline has passed and no filed return is recorded. The amount is AADE's pre-fill." },
};
const statusOf = (s: string) => STATUS[s] ?? { label: 'Unknown', tone: 'warning' as Tone, hint: 'An unrecognised status.' };

const periodText = (r: TaxObligationRow): string => {
  if (!r.period_start) return '—';
  const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const a = fmt(r.period_start);
  const b = r.period_end ? fmt(r.period_end) : a;
  return a === b ? a : `${a} – ${b}`;
};

const monthHeading = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

export const TaxObligationsCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const { canOperateFinance } = usePermissions();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = React.useState(thisYear);
  const [data, setData] = React.useState<TaxObligations | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [paying, setPaying] = React.useState<TaxObligationRow | null>(null);
  const [editing, setEditing] = React.useState<PlannedPayment | null>(null);
  const [adding, setAdding] = React.useState<PlannedPaymentPrefill | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setData(await taxObligationsService.list(workspaceId, `${year}-01-01`, `${year}-12-31`, todayLocalISO()));
      setError(null);
    } catch (e) {
      setData(null);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, year]);

  React.useEffect(() => { void load(); }, [load]);

  const openEdit = async (id: string) => {
    const { data: row, error: e } = await supabase.from('planned_payments').select('*').eq('id', id).maybeSingle();
    if (e || !row) {
      toast({ title: 'Could not open it', description: e?.message ?? 'Not found', variant: 'destructive' });
      return;
    }
    setEditing(row as unknown as PlannedPayment);
  };

  const rows = data?.rows ?? [];
  const groups = React.useMemo(() => {
    const out: { month: string; rows: TaxObligationRow[] }[] = [];
    for (const r of rows) {
      const m = r.due_on.slice(0, 7);
      const last = out[out.length - 1];
      if (last && last.month === m) last.rows.push(r);
      else out.push({ month: m, rows: [r] });
    }
    return out;
  }, [rows]);
  const next = data?.summary.next ?? null;
  const addEmpty = () => setAdding({ category: 'tax' });

  return (
    <div className="space-y-4">
      {data && (
        <HubStatGrid>
          <HubStatTile
            label="Next Payment"
            value={next ? money(next.amount) : 'Nothing due'}
            note={next ? `${next.title} · by ${formatDate(next.due_on)}` : undefined}
            help="The most urgent unpaid tax or contribution: anything overdue first, then the earliest due date."
          />
          <HubStatTile
            label="Overdue"
            value={money(data.summary.overdue_total)}
            note={data.summary.overdue_count ? `${data.summary.overdue_count} payment${data.summary.overdue_count === 1 ? '' : 's'}` : 'None'}
            help="Past their due date with no payment recorded against them."
          />
          <HubStatTile
            label="Due in 30 Days"
            value={money(data.summary.due_30_total)}
            help="Unpaid amounts due within the next 30 days, including VAT AADE's pre-fill expects."
          />
          <HubStatTile
            label={`Paid in ${year}`}
            value={money(data.summary.paid_total)}
            help="Tax and contribution payments recorded as paid, by due date in the year."
          />
        </HubStatGrid>
      )}

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1">
            <CardTitle>Taxes &amp; Contributions</CardTitle>
            <CardDescription>What the business owes AADE and e-EFKA: VAT returns, payroll tax and EFKA, income tax, ENFIA.</CardDescription>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger className="h-9 w-[110px]" aria-label="Year"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
            {canOperateFinance && (
              <>
                <TaxSlipImport workspaceId={workspaceId} onPrefill={setAdding} onRecorded={() => void load()}>
                  <Button size="sm" variant="outline"><FileUp className="mr-1 h-4 w-4" /> Read accountant&apos;s slip</Button>
                </TaxSlipImport>
                <Button size="sm" onClick={addEmpty}><Plus className="mr-1 h-4 w-4" /> Add tax payment</Button>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {data && data.summary.not_recorded_count > 0 && (
            <div className="border-b border-hairline bg-surface-sunken px-4 py-2 text-xs text-muted-foreground">
              {data.summary.not_recorded_count} VAT return{data.summary.not_recorded_count === 1 ? ' has' : 's have'} no filed result recorded, so AADE&apos;s pre-fill is shown.{' '}
              <Link to={`${financeTabUrl(FINANCE_TAB.mydataBook)}&view=vat`} className="text-primary hover:underline">Record them in VAT Returns</Link>
            </div>
          )}
          {loading && !data ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reading what is owed…
            </div>
          ) : error ? (
            <HubEmptyState
              icon={Landmark}
              title="Could not read the tax payments"
              description={error}
              action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>}
            />
          ) : rows.length === 0 ? (
            <HubEmptyState
              icon={Landmark}
              title={`No taxes or contributions in ${year}`}
              description="A filed VAT return, a posted payroll run or an accountant's slip each add their payments here."
              action={canOperateFinance ? <Button size="sm" onClick={addEmpty}><Plus className="mr-1 h-4 w-4" /> Add tax payment</Button> : undefined}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Due</TableHead>
                  <TableHead>Obligation</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Payment ID</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((g) => (
                  <React.Fragment key={g.month}>
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={8} className="bg-surface-sunken py-1.5 text-xs font-semibold text-muted-foreground">
                        {monthHeading(`${g.month}-01`)}
                      </TableCell>
                    </TableRow>
                    {g.rows.map((r) => {
                      const st = statusOf(r.status);
                      const meta = TAX_OBLIGATION_META[r.kind] ?? TAX_OBLIGATION_META.other_tax;
                      const open = r.id && (r.status === 'planned' || r.status === 'overdue');
                      return (
                        <TableRow key={r.id ?? `${r.kind}-${r.period_start}`}>
                          <TableCell className="whitespace-nowrap tabular-nums">{formatDate(r.due_on)}</TableCell>
                          <TableCell className="min-w-[14rem]">
                            <div className="font-medium">{r.title}</div>
                            <div className="text-xs text-muted-foreground">
                              {meta.label} ({meta.greek}){r.authority ? ` · ${TAX_AUTHORITY_LABEL[r.authority]}` : ''}
                              {r.source === 'payroll' ? ' · from payroll' : r.source === 'vat_return' ? ' · filed return' : ''}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{periodText(r)}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {r.payment_code ? (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 font-mono text-xs tabular-nums hover:text-foreground"
                                title="Copy payment ID"
                                onClick={() => { void navigator.clipboard.writeText(r.payment_code ?? ''); toast({ title: 'Payment ID copied' }); }}
                              >
                                {r.payment_code} <Copy className="h-3 w-3" />
                              </button>
                            ) : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{money(r.amount)}</TableCell>
                          <TableCell><Badge variant={st.tone} title={st.hint}>{st.label}</Badge></TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {r.status === 'paid' ? (
                              <>
                                <div>{r.paid_on ? formatDate(r.paid_on) : '—'}</div>
                                <div className="text-muted-foreground">
                                  {r.method ? paymentMethodLabel(r.method) : ''}{r.settled_outside ? ' · outside the platform' : ''}
                                </div>
                              </>
                            ) : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            {canOperateFinance && open && (
                              <>
                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPaying(r)}>Pay</Button>
                                <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Edit" onClick={() => void openEdit(r.id as string)}>
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                              </>
                            )}
                            {r.source === 'vat_prefill' && (
                              <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
                                <Link to={`${financeTabUrl(FINANCE_TAB.mydataBook)}&view=vat`}>Record return</Link>
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </React.Fragment>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {paying && paying.id && (
        <RecordPaymentDialog
          workspaceId={workspaceId}
          open
          side="supplier"
          defaultAmount={Number(paying.amount)}
          defaultReference={paying.payment_code ?? undefined}
          initialCounterparty={{ companyId: paying.counterparty_company_id, contactId: paying.counterparty_contact_id }}
          onOpenChange={(v) => { if (!v) setPaying(null); }}
          onSaved={async (res) => {
            toast(await settlePlanAfterPayment({ id: paying.id as string, title: paying.title }, res));
            setPaying(null);
            await load();
          }}
        />
      )}
      {(adding || editing) && (
        <NewPlannedPaymentDialog
          workspaceId={workspaceId}
          open
          defaultCategory="tax"
          editing={editing}
          prefill={editing ? null : adding}
          onOpenChange={(v) => { if (!v) { setAdding(null); setEditing(null); } }}
          onCreated={async () => { setAdding(null); setEditing(null); await load(); }}
        />
      )}
    </div>
  );
};
