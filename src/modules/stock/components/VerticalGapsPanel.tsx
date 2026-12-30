import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { Boxes, Check, FileSpreadsheet, Gauge, Loader2, Lock, Plus, RotateCw, Scissors, Timer, Unlock, X } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  HubCellEmpty, HubEmptyState, HubLead, HubSection, type HubColumn, type HubTableField,
} from '@/components/core/hub';
import { figure } from '../figure';
import { StockList } from './StockList';
import { useToast } from '@/hooks/use-toast';
import { formatDate, localISODateOffset } from '@/utils/datetime';
import { parseDecimal } from '@/utils/decimal';

const WEIGHT_LABEL = { on_time: 'On Time', quality: 'Quality', price_stability: 'Price Stability' } as const;
import {
  verticalGapService, BLANKET_LABEL, HOLD_VERDICT_LABEL, PROCESSING_LABEL, STANDING_LABEL,
  blanketNeedsAttention, holdIsLapsed, jobYieldsOffcut, supplierIsUnscored,
  weightsAreComplete, releaseIsOverCommitment,
  EXPIRY_IS_MANDATORY, NOTHING_AUTO_RELEASES, OUTWORKER_IS_A_PLACE, PRICE_ONLY_DISCIPLINE,
  type BlanketOrderRow, type BlanketPosition, type HoldPosition, type Scorecard,
  type ProcessingJob, type BlanketLine, type HoldRow, type ScorecardRow,
} from '@/modules/stock/services/verticalGapService';
import { getErrorMessage } from '@/utils/errorText';

const LINE_FIELDS: HubTableField<BlanketLine>[] = [
  { id: 'item', sortValue: (l) => l.description, searchText: (l) => l.description },
  { id: 'left', sortValue: (l) => l.remaining },
];
const HOLD_FIELDS: HubTableField<HoldRow>[] = [
  { id: 'for', sortValue: (r) => r.held_for, searchText: (r) => `${r.held_for} ${r.lot ?? ''}` },
  { id: 'days', sortValue: (r) => r.days_left },
  { id: 'state', filterValue: (r) => HOLD_VERDICT_LABEL[r.verdict], filterLabel: 'State' },
];
const JOB_FIELDS: HubTableField<ProcessingJob>[] = [
  { id: 'state', sortValue: (j) => j.status, filterValue: (j) => PROCESSING_LABEL[j.status], filterLabel: 'State' },
  { id: 'cost', sortValue: (j) => j.processing_cost },
];
const SCORE_FIELDS: HubTableField<ScorecardRow>[] = [
  { id: 'supplier', sortValue: (r) => r.name, searchText: (r) => r.name },
  { id: 'standing', filterValue: (r) => STANDING_LABEL[r.standing], filterLabel: 'Standing' },
  { id: 'ontime', sortValue: (r) => r.on_time_percent },
  { id: 'quality', sortValue: (r) => r.quality_percent },
];

type FormName = 'contract' | 'line' | 'hold' | 'job';

const FormDialog: React.FC<{
  title: string; description: string; submit: string; icon: React.ReactNode; busy: boolean; disabled?: boolean;
  onSubmit: () => void; onClose: () => void; children: React.ReactNode;
}> = ({ title, description, submit, icon, busy, disabled, onSubmit, onClose, children }) => (
  <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {children}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}><X className="h-4 w-4" />Cancel</Button>
        <Button onClick={onSubmit} disabled={busy || disabled}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}{submit}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

export const VerticalGapsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [blankets, setBlankets] = useState<BlanketOrderRow[]>([]);
  const [openBlanket, setOpenBlanket] = useState<BlanketPosition | null>(null);
  /** Which contract is open. Every contract is reachable, not only the first one listed. */
  const [blanketId, setBlanketId] = useState<string | null>(null);
  const [holds, setHolds] = useState<HoldPosition | null>(null);
  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [score, setScore] = useState<Scorecard | null>(null);
  /** Saved weights; null while unread, so the inputs never start from a 0 that is not the truth. */
  const [weights, setWeights] = useState<Record<string, number> | null>(null);
  const [holdForm, setHoldForm] = useState({ name: '', quantity: '', expiresOn: '' });
  const [jobForm, setJobForm] = useState({ input: '', output: '', cost: '' });
  const [form, setForm] = useState<FormName | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [contract, setContract] = useState({ reference: '', allowance: '5', endsOn: '' });
  const [priceFile, setPriceFile] = useState({ supplierId: '', text: '' });
  const [priceSuppliers, setPriceSuppliers] = useState<{ id: string; name: string }[] | null>(null);
  const [line, setLine] = useState({ description: '', quantity: '', unit: 'm2', price: '' });

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [b, h, j, s, w] = await Promise.all([
        verticalGapService.blanketOrders(workspaceId),
        verticalGapService.holds(workspaceId),
        verticalGapService.processingJobs(workspaceId),
        verticalGapService.scorecard(workspaceId),
        verticalGapService.criterionWeights(workspaceId),
      ]);
      setBlankets(b); setHolds(h); setJobs(j); setScore(s); setWeights(w); setFailed(false);
      if (b.length > 0) {
        const pick = b.find((x) => x.id === blanketId)?.id ?? b[0].id;
        setBlanketId(pick);
        setOpenBlanket(await verticalGapService.blanketPosition(pick).catch(() => null));
      } else {
        setOpenBlanket(null);
      }
    } catch {
      setBlankets([]); setHolds(null); setJobs([]); setScore(null); setWeights(null); setFailed(true);
    } finally { setLoading(false); }
    // blanketId is read, not tracked: switching contract re-reads only that position below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!workspaceId) return;
    verticalGapService.priceUpdateSuppliers(workspaceId).then(setPriceSuppliers, () => setPriceSuppliers([]));
  }, [workspaceId]);

  /** One row per line: JSON, or `SKU, cost[, currency]`. Names the first bad line instead of a parser error. */
  const parsePriceRows = (text: string): Record<string, unknown>[] | string => {
    const out: Record<string, unknown>[] = [];
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('{')) {
        try { out.push(JSON.parse(l) as Record<string, unknown>); } catch { return `Line ${i + 1} is not valid JSON: ${l.slice(0, 60)}`; }
        continue;
      }
      const [sku, cost, currency] = l.split(/[;,\t]/).map((x) => x.trim());
      const n = cost ? parseDecimal(cost) : null;
      if (!sku || n == null) return `Line ${i + 1} needs an article code and a cost: ${l.slice(0, 60)}`;
      out.push({ supplier_sku: sku, cost: n, ...(currency ? { currency } : {}) });
    }
    return out;
  };

  const openContract = async (id: string) => {
    setBlanketId(id);
    setOpenBlanket(await verticalGapService.blanketPosition(id).catch(() => null));
  };

  const guard = async (fn: () => Promise<unknown>, title: string) => {
    setBusy(true);
    try { await fn(); await load(); } catch (err: unknown) {
      toast({
        title, description: getErrorMessage(err), variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  const addLine = () => guard(async () => {
    if (!openBlanket) return;
    await verticalGapService.addBlanketLine({
      blanketOrderId: openBlanket.blanket_order_id,
      description: line.description.trim(),
      quantity: Number(line.quantity),
      unit: line.unit || null,
      unitPrice: line.price === '' ? null : Number(line.price),
    });
    setLine({ description: '', quantity: '', unit: 'm2', price: '' });
    setForm(null);
  }, 'Could not add the commitment line');

  const addContract = () => guard(async () => {
    await verticalGapService.createBlanketOrder({
      workspaceId,
      reference: contract.reference || null,
      allowancePercent: Number(contract.allowance) || 0,
      endsOn: contract.endsOn || null,
    });
    setContract({ reference: '', allowance: '5', endsOn: '' });
    setForm(null);
  }, 'Could not create the contract');

  const addHold = () => {
    const qty = parseDecimal(holdForm.quantity);
    if (!holdForm.name.trim() || qty == null || !(qty > 0) || !holdForm.expiresOn) {
      toast({ title: 'Say who it is for, how much, and until when', variant: 'destructive' });
      return;
    }
    void guard(async () => {
      await verticalGapService.placeHold({
        workspaceId, quantity: qty, expiresOn: holdForm.expiresOn, heldForName: holdForm.name.trim(),
      });
      setForm(null);
    }, 'Could not place the hold');
  };

  const addJob = () => {
    const input = parseDecimal(jobForm.input);
    const output = jobForm.output.trim() ? parseDecimal(jobForm.output) : null;
    const cost = jobForm.cost.trim() ? parseDecimal(jobForm.cost) : null;
    if (input == null || !(input > 0) || (jobForm.output.trim() && output == null) || (jobForm.cost.trim() && cost == null)) {
      toast({ title: 'Say how much goes in; output and cost are numbers', variant: 'destructive' });
      return;
    }
    void guard(async () => {
      await verticalGapService.saveProcessingJob({
        workspaceId, status: 'planned', inputQuantity: input, outputQuantity: output, processingCost: cost,
      });
      setForm(null);
    }, 'Could not open the job');
  };

  const applyPrices = () => guard(async () => {
    const rows = parsePriceRows(priceFile.text);
    if (typeof rows === 'string') { toast({ title: 'Price file not read', description: rows, variant: 'destructive' }); return; }
    // Preview first: supplier costs change with no undo.
    const preview = await verticalGapService.applyPriceUpdate(workspaceId, priceFile.supplierId, rows, true);
    const who = priceSuppliers?.find((x) => x.id === priceFile.supplierId)?.name ?? 'this supplier';
    if (!confirm(
      `Update ${countOf(preview.updated, 'price')} for ${who}?\n\n`
      + `${countOf(preview.unmatched, 'row matches', 'rows match')} no article code and ${preview.rejected.length} carry more than a price; those are left alone.`,
    )) return;
    const res = await verticalGapService.applyPriceUpdate(
      workspaceId, priceFile.supplierId, rows,
    );
    toast({
      title: `${countOf(res.updated, 'price')} updated`,
      description: `${res.unmatched} matched no article code, `
        + `${res.rejected.length} carried more than a price. ${res.reason}`,
      variant: res.rejected.length > 0 ? 'destructive' : undefined,
    });
    setPriceFile((p) => ({ ...p, text: '' }));
  }, 'Could not apply the price update');

  const startHold = () => { setHoldForm({ name: '', quantity: '', expiresOn: localISODateOffset(14) }); setForm('hold'); };
  const startJob = () => { setJobForm({ input: '', output: '', cost: '' }); setForm('job'); };
  const holdButton = <Button size="sm" variant="outline" disabled={busy} onClick={startHold}><Lock className="h-4 w-4" />Place a hold</Button>;
  const jobButton = <Button size="sm" variant="outline" disabled={busy} onClick={startJob}><Plus className="h-4 w-4" />Processing job</Button>;
  const lineButton = <Button size="sm" variant="outline" disabled={busy} onClick={() => setForm('line')}><Plus className="h-4 w-4" />Commit a quantity</Button>;
  const contractButton = <Button size="sm" disabled={busy} onClick={() => setForm('contract')}><Plus className="h-4 w-4" />Forward contract</Button>;

  const lineColumns: HubColumn<BlanketLine>[] = [
    { id: 'item', header: 'Committed Item', cell: (l) => l.description },
    { id: 'committed', header: 'Committed', align: 'right', cell: (l) => <span className="tabular-nums">{l.committed} {l.unit ?? ''}</span> },
    { id: 'released', header: 'Released', align: 'right', cell: (l) => (
      <span className={`tabular-nums ${releaseIsOverCommitment(l) ? 'text-destructive' : ''}`}>
        {l.released}{releaseIsOverCommitment(l) ? `, past the ${l.ceiling} ceiling` : ''}
      </span>
    ) },
    { id: 'left', header: 'Left', align: 'right', cell: (l) => <span className="tabular-nums">{l.remaining}</span> },
    { id: 'price', header: 'Agreed Price', align: 'right', cell: (l) => l.unit_price ?? <HubCellEmpty /> },
  ];

  const holdColumns: HubColumn<HoldRow>[] = [
    { id: 'for', header: 'Held For', cell: (r) => r.held_for },
    { id: 'pool', header: 'Pool', cell: (r) => [r.lot, r.tone, r.calibre].filter(Boolean).join(' / ') || <HubCellEmpty /> },
    { id: 'state', header: 'State', cell: (r) => (
      <Badge variant={holdIsLapsed(r) ? 'error' : r.verdict === 'expiring' ? 'warning' : 'neutral'}>{HOLD_VERDICT_LABEL[r.verdict]}</Badge>
    ) },
    { id: 'qty', header: 'Quantity', align: 'right', cell: (r) => <span className="tabular-nums">{r.quantity} {r.unit ?? ''}</span> },
    { id: 'days', header: 'Days Left', align: 'right', cell: (r) => <span className="tabular-nums">{r.days_left}</span> },
    { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => (
      <Button
        size="sm" variant="outline" disabled={busy}
        onClick={() => {
          if (!confirm(`Release this hold? The ${r.quantity ?? ''} reserved becomes free stock again.`)) return;
          void guard(() => verticalGapService.releaseHold(r.hold_id), 'Could not release the hold');
        }}
      >
        <Unlock className="h-4 w-4" />Release
      </Button>
    ) },
  ];

  const jobColumns: HubColumn<ProcessingJob>[] = [
    { id: 'state', header: 'State', cell: (j) => <Badge variant="neutral">{PROCESSING_LABEL[j.status]}</Badge> },
    { id: 'in', header: 'Quantity In', align: 'right', cell: (j) => j.input_quantity ?? <HubCellEmpty /> },
    { id: 'out', header: 'Quantity Out', align: 'right', cell: (j) => j.output_quantity ?? <HubCellEmpty /> },
    { id: 'offcut', header: 'Offcut', align: 'right', cell: (j) => (jobYieldsOffcut(j) ? `${j.offcut_quantity ?? 0} back in stock` : 'None recorded') },
    { id: 'cost', header: 'Processing Cost', align: 'right', cell: (j) => j.processing_cost ?? <HubCellEmpty /> },
  ];

  const scoreColumns: HubColumn<ScorecardRow>[] = [
    { id: 'supplier', header: 'Supplier', cell: (r) => (
      <>
        {r.name}
        {supplierIsUnscored(r) && r.unmeasured_reason && <span className="block text-xs text-muted-foreground">{r.unmeasured_reason}</span>}
      </>
    ) },
    { id: 'standing', header: 'Standing', cell: (r) => (
      <Badge variant={r.standing === 'poor' ? 'error' : r.standing === 'good' ? 'success' : 'neutral'}>{STANDING_LABEL[r.standing]}</Badge>
    ) },
    { id: 'ontime', header: 'On Time', align: 'right', cell: (r) => (r.on_time_percent == null ? <HubCellEmpty /> : `${r.on_time_percent}%`) },
    { id: 'quality', header: 'Quality', align: 'right', cell: (r) => (r.quality_percent == null ? <HubCellEmpty /> : `${r.quality_percent}%`) },
  ];

  const known = !loading && !failed;
  const openJobs = jobs.filter((j) => j.status !== 'returned' && j.status !== 'cancelled').length;
  const lead = (
    <HubLead
      lead={{ label: 'Forward Contracts', icon: Boxes, value: figure(blankets.length, known), note: 'Bought now and drawn down over months.' }}
      figures={[
        { label: 'Held', value: figure(holds?.active, known) },
        { label: 'Holds Expiring', value: figure(holds?.expiring, known), tone: (holds?.expiring ?? 0) > 0 ? 'attention' : 'default' },
        { label: 'Holds Past Their Date', value: figure(holds?.lapsed, known), tone: (holds?.lapsed ?? 0) > 0 ? 'bad' : 'default' },
        { label: 'Out for Processing', value: figure(openJobs, known) },
      ]}
    />
  );

  if (failed) {
    return (
      <div className="space-y-6">
        {lead}
        <HubEmptyState
          variant="error" title="This could not be loaded"
          description="This could not be read just now. That is not a statement that nothing is committed or held."
          action={<Button size="sm" variant="outline" onClick={() => void load()}><RotateCw className="h-4 w-4" />Try again</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {lead}

      <HubSection icon={Boxes} title="Forward Contracts">
        {openBlanket && (
          <div className="mb-3 space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Badge variant={openBlanket.status === 'over_released' ? 'error' : blanketNeedsAttention(openBlanket) ? 'warning' : 'neutral'}>{BLANKET_LABEL[openBlanket.status]}</Badge>
              <span className="tabular-nums">Committed {openBlanket.committed_value} · remaining {openBlanket.remaining_value} · allowance {openBlanket.allowance_percent}%</span>
            </div>
            <p className="text-muted-foreground">{openBlanket.reason}</p>
          </div>
        )}
        <StockList
          rows={openBlanket?.rows ?? []} rowId={(l) => l.line_id} columns={lineColumns} fields={LINE_FIELDS} noun="lines" loading={loading}
          failed={blankets.length > 0 && !openBlanket && !loading ? 'This contract could not be read. That is not a statement that nothing is committed.' : null}
          onRetry={() => { if (blanketId) void openContract(blanketId); }}
          leading={blankets.length > 0 && (
            <Select value={blanketId ?? ''} onValueChange={(v) => void openContract(v)}>
              <SelectTrigger className="w-72 max-w-full" aria-label="Contract"><SelectValue /></SelectTrigger>
              <SelectContent>
                {blankets.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {(b.reference || 'Untitled contract')} · from {formatDate(b.starts_on)}{b.ends_on ? ` to ${formatDate(b.ends_on)}` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          actions={blankets.length > 0 && <>{openBlanket && lineButton}{contractButton}</>}
          empty={blankets.length === 0 ? {
            icon: Boxes, title: 'No forward contract',
            description: 'Commit to a container at a price and release against it over months. Without one, every release is an unrelated purchase order and nothing knows the commitment exists.',
            action: contractButton,
          } : {
            icon: Boxes, title: 'Nothing committed yet', description: 'Add what this contract commits you to buy.', action: lineButton,
          }}
        />
      </HubSection>

      <HubSection icon={Timer} title="Holds">
        <p className="mb-3 text-sm text-muted-foreground">{holds?.reason} {EXPIRY_IS_MANDATORY} {NOTHING_AUTO_RELEASES}</p>
        <StockList
          rows={holds?.rows ?? []} rowId={(r) => r.hold_id} columns={holdColumns} fields={HOLD_FIELDS} noun="holds" loading={loading}
          actions={(holds?.rows.length ?? 0) > 0 && holdButton}
          empty={{ icon: Timer, title: 'Nothing is held', description: 'A hold keeps stock for a customer or a job until a date.', action: holdButton }}
        />
      </HubSection>

      <HubSection icon={Scissors} title="Cutting and Processing">
        <p className="mb-3 text-sm text-muted-foreground">{OUTWORKER_IS_A_PLACE}</p>
        <StockList
          rows={jobs} rowId={(j) => j.id} columns={jobColumns} fields={JOB_FIELDS} noun="jobs" loading={loading}
          actions={jobs.length > 0 && jobButton}
          empty={{
            icon: Scissors, title: 'Nothing is out being cut',
            description: 'A processing step carries its own cost, and the offcut comes back as stock rather than disappearing.', action: jobButton,
          }}
        />
      </HubSection>

      {score && (
        <HubSection icon={Gauge} title="Supplier Standing">
          <p className="mb-3 text-sm text-muted-foreground">
            {score.reason}{!weightsAreComplete(score) && ` The weights total ${score.weights_total}.`}
          </p>
          <div className="mb-4 grid max-w-xl gap-3 sm:grid-cols-3">
            {(['on_time', 'quality', 'price_stability'] as const).map((c) => (
              <FormField key={c} label={`${WEIGHT_LABEL[c]} Weight`} htmlFor={`w-${c}`}>
                <Input
                  // Starts from the SAVED weight; tabbing through used to upsert 0 over every one.
                  key={`${c}:${weights?.[c] ?? ''}`}
                  id={`w-${c}`} type="text" inputMode="decimal"
                  defaultValue={weights?.[c] ?? ''} placeholder="Not set"
                  disabled={busy || weights === null}
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    if (raw === String(weights?.[c] ?? '')) return;
                    const w = parseDecimal(raw);
                    if (w == null || w < 0 || w > 100) {
                      toast({ title: 'A weight is 0 to 100', variant: 'destructive' });
                      e.target.value = String(weights?.[c] ?? '');
                      return;
                    }
                    void guard(() => verticalGapService.setCriterionWeight(workspaceId, c, w), 'Could not save the weight');
                  }}
                />
              </FormField>
            ))}
          </div>
          <StockList
            rows={score.rows} rowId={(r) => r.supplier_company_id} columns={scoreColumns} fields={SCORE_FIELDS} noun="suppliers" loading={loading}
            empty={{
              icon: Gauge, title: 'No supplier to score yet', description: 'A supplier is scored from purchase orders that were received.',
              action: <Button size="sm" variant="outline" onClick={() => void load()}><RotateCw className="h-4 w-4" />Check again</Button>,
            }}
          />
        </HubSection>
      )}

      <HubSection icon={FileSpreadsheet} title="Price Update">
        <p className="mb-3 text-sm text-muted-foreground">{PRICE_ONLY_DISCIPLINE}</p>
        <div className="max-w-2xl space-y-3">
          {priceSuppliers && priceSuppliers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No supplier has article codes yet, so there is nothing a price row could match.</p>
          ) : (
            <FormField label="Supplier" htmlFor="price-supplier">
              <Select value={priceFile.supplierId} onValueChange={(v) => setPriceFile((p) => ({ ...p, supplierId: v }))}>
                <SelectTrigger id="price-supplier"><SelectValue placeholder={priceSuppliers ? 'Choose a supplier' : 'Loading suppliers…'} /></SelectTrigger>
                <SelectContent>{(priceSuppliers ?? []).map((sp) => <SelectItem key={sp.id} value={sp.id}>{sp.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Prices, One Row per Line: SKU, Cost (or JSON)" htmlFor="price-file">
            <Textarea
              id="price-file" rows={3} className="font-mono text-xs"
              placeholder={'ABC-1, 11.20\n{"supplier_sku":"ABC-2","cost":9.80}'}
              value={priceFile.text} onChange={(e) => setPriceFile((p) => ({ ...p, text: e.target.value }))}
            />
          </FormField>
          <Button variant="outline" disabled={busy || !priceFile.supplierId || !priceFile.text.trim()} onClick={applyPrices}><Check className="h-4 w-4" />Apply prices only</Button>
        </div>
      </HubSection>

      {form === 'contract' && (
        <FormDialog title="New Forward Contract" description="A commitment you release against over time." submit="Create contract" icon={<Plus className="h-4 w-4" />}
          busy={busy} onSubmit={addContract} onClose={() => setForm(null)}>
          <FormGrid>
            <FormField label="Contract Reference" htmlFor="bo-ref"><Input id="bo-ref" value={contract.reference} onChange={(e) => setContract((x) => ({ ...x, reference: e.target.value }))} /></FormField>
            <FormField label="Allowance %" htmlFor="bo-allow"><Input id="bo-allow" type="number" min="0" max="100" value={contract.allowance} onChange={(e) => setContract((x) => ({ ...x, allowance: e.target.value }))} /></FormField>
            <FormField label="Runs Until (optional)" htmlFor="bo-ends"><Input id="bo-ends" type="date" value={contract.endsOn} onChange={(e) => setContract((x) => ({ ...x, endsOn: e.target.value }))} /></FormField>
          </FormGrid>
        </FormDialog>
      )}
      {form === 'line' && openBlanket && (
        <FormDialog title="Commit a Quantity" description={`Adds a line to ${openBlanket.reference ?? 'this contract'}.`} submit="Commit" icon={<Plus className="h-4 w-4" />}
          busy={busy} disabled={!line.description.trim() || !line.quantity} onSubmit={addLine} onClose={() => setForm(null)}>
          <FormGrid>
            <FormField label="Committed Item" htmlFor="bl-desc"><Input id="bl-desc" value={line.description} onChange={(e) => setLine((l) => ({ ...l, description: e.target.value }))} /></FormField>
            <FormField label="Quantity" htmlFor="bl-qty"><Input id="bl-qty" type="number" min="0" value={line.quantity} onChange={(e) => setLine((l) => ({ ...l, quantity: e.target.value }))} /></FormField>
            <FormField label="Unit" htmlFor="bl-unit"><Input id="bl-unit" value={line.unit} onChange={(e) => setLine((l) => ({ ...l, unit: e.target.value }))} /></FormField>
            <FormField label="Agreed Price (optional)" htmlFor="bl-price"><Input id="bl-price" type="number" min="0" value={line.price} onChange={(e) => setLine((l) => ({ ...l, price: e.target.value }))} /></FormField>
          </FormGrid>
        </FormDialog>
      )}
      {form === 'hold' && (
        <FormDialog title="Place a Hold" description="Keeps stock for somebody until a date." submit="Place hold" icon={<Lock className="h-4 w-4" />}
          busy={busy} onSubmit={addHold} onClose={() => setForm(null)}>
          <FormGrid>
            <FormField label="Held For" htmlFor="hold-name"><Input id="hold-name" value={holdForm.name} placeholder="Customer or job" onChange={(e) => setHoldForm((h) => ({ ...h, name: e.target.value }))} /></FormField>
            <FormField label="Quantity" htmlFor="hold-qty"><Input id="hold-qty" inputMode="decimal" value={holdForm.quantity} onChange={(e) => setHoldForm((h) => ({ ...h, quantity: e.target.value }))} /></FormField>
            <FormField label="Expires" htmlFor="hold-exp"><Input id="hold-exp" type="date" value={holdForm.expiresOn} onChange={(e) => setHoldForm((h) => ({ ...h, expiresOn: e.target.value }))} /></FormField>
          </FormGrid>
        </FormDialog>
      )}
      {form === 'job' && (
        <FormDialog title="New Processing Job" description="Material that goes out to be cut or worked." submit="Open job" icon={<Scissors className="h-4 w-4" />}
          busy={busy} onSubmit={addJob} onClose={() => setForm(null)}>
          <FormGrid>
            {([['input', 'Quantity In'], ['output', 'Expected Out (optional)'], ['cost', 'Processing Cost (optional)']] as const).map(([k, label]) => (
              <FormField key={k} label={label} htmlFor={`job-${k}`}>
                <Input id={`job-${k}`} inputMode="decimal" value={jobForm[k]} onChange={(e) => setJobForm((j) => ({ ...j, [k]: e.target.value }))} />
              </FormField>
            ))}
          </FormGrid>
        </FormDialog>
      )}
    </div>
  );
};
