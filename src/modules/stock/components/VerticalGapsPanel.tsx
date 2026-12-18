/**
 * Forward contracts, holds, processing and supplier standing (#442).
 *
 * Four facts a general ERP holds as integers and a merchant needs as records: the quantity still
 * owed under a container commitment, who a hold is for and when it lapses, what a cut cost and what
 * came back, and whether a supplier has actually been measured.
 */
import React, { useId, useCallback, useEffect, useState } from 'react';
import { Loader2, AlertTriangle, CheckCircle2, Boxes, Timer, Scissors, Gauge, Plus } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/core/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { todayLocalISO, localISODateOffset } from '@/utils/datetime';
import { parseDecimal } from '@/utils/decimal';

const WEIGHT_LABEL = { on_time: 'On Time', quality: 'Quality', price_stability: 'Price Stability' } as const;
import {
  verticalGapService, BLANKET_LABEL, HOLD_VERDICT_LABEL, PROCESSING_LABEL, STANDING_LABEL,
  blanketNeedsAttention, holdNeedsAttention, holdIsLapsed, jobYieldsOffcut, supplierIsUnscored,
  weightsAreComplete, releaseIsOverCommitment,
  EXPIRY_IS_MANDATORY, NOTHING_AUTO_RELEASES, OUTWORKER_IS_A_PLACE, PRICE_ONLY_DISCIPLINE,
  type BlanketOrderRow, type BlanketPosition, type HoldPosition, type Scorecard,
  type ProcessingJob,
} from '@/modules/stock/services/verticalGapService';

export const VerticalGapsPanel: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const uid = useId();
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
  const [holdForm, setHoldForm] = useState<{ name: string; quantity: string; expiresOn: string } | null>(null);
  const [jobForm, setJobForm] = useState<{ input: string; output: string; cost: string } | null>(null);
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
        title, description: err instanceof Error ? err.message : String(err), variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Boxes className="h-4 w-4 text-primary" /> Commitments, holds and processing
        </CardTitle>
        <CardDescription>
          A container bought now and drawn down for months; stock held for somebody with a date on
          it; material sent out to be cut and the offcut that comes back.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        {loading && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading the commitments…
          </p>
        )}

        {!loading && failed && (
          <p className="flex items-start gap-2 text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            This could not be read just now. That is not a statement that nothing is committed or
            held.
          </p>
        )}

        {!loading && !failed && (
          <>
            {blankets.length === 0 && (
              <HubEmptyState
                title="No forward contract"
                description="Commit to a container at a price and release against it over months. Without one, every release is an unrelated purchase order and nothing knows the commitment exists."
              />
            )}

            {blankets.length > 1 && (
              <div className="flex items-center gap-2">
                <Label htmlFor={`${uid}-blanket-id`} className="text-xs">Contract</Label>
                <Select value={blanketId ?? ''} onValueChange={(v) => void openContract(v)}>
                  <SelectTrigger id={`${uid}-blanket-id`} className="h-8 w-72 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {blankets.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {(b.reference || 'Untitled contract')} · from {b.starts_on}{b.ends_on ? ` to ${b.ends_on}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-[11px] text-muted-foreground">{blankets.length} contracts</span>
              </div>
            )}

            {openBlanket && (
              <div
                className={`space-y-1 rounded-md border p-2 ${
                  blanketNeedsAttention(openBlanket)
                    ? 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300'
                    : 'border-hairline bg-surface-sunken text-muted-foreground'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {blanketNeedsAttention(openBlanket)
                    ? <AlertTriangle className="h-3.5 w-3.5" />
                    : <CheckCircle2 className="h-3.5 w-3.5" />}
                  <Badge variant={openBlanket.status === 'over_released' ? 'error' : 'neutral'}>
                    {BLANKET_LABEL[openBlanket.status]}
                  </Badge>
                  <span>{openBlanket.reference ?? '—'}</span>
                  <span className="tabular-nums">
                    committed {openBlanket.committed_value} · remaining {openBlanket.remaining_value}
                    {' '}· allowance {openBlanket.allowance_percent}%
                  </span>
                </div>
                <p>{openBlanket.reason}</p>
                {openBlanket.rows.map((l) => (
                  <p key={l.line_id} className="tabular-nums">
                    {l.description}: {l.released} of {l.committed} {l.unit ?? ''} released,{' '}
                    {l.remaining} left
                    {releaseIsOverCommitment(l) ? ` — past the ${l.ceiling} ceiling` : ''}
                  </p>
                ))}

                <div className="flex flex-wrap items-end gap-2 pt-1">
                  <div>
                    <Label htmlFor="bl-desc" className="text-xs">Committed Item</Label>
                    <Input id="bl-desc" className="mt-1 h-8 w-48 text-xs" value={line.description}
                      onChange={(e) => setLine((l) => ({ ...l, description: e.target.value }))} />
                  </div>
                  <div>
                    <Label htmlFor="bl-qty" className="text-xs">Quantity</Label>
                    <Input id="bl-qty" type="number" min="0" className="mt-1 h-8 w-24 text-xs"
                      value={line.quantity}
                      onChange={(e) => setLine((l) => ({ ...l, quantity: e.target.value }))} />
                  </div>
                  <div>
                    <Label htmlFor="bl-unit" className="text-xs">Unit</Label>
                    <Input id="bl-unit" className="mt-1 h-8 w-20 text-xs" value={line.unit}
                      onChange={(e) => setLine((l) => ({ ...l, unit: e.target.value }))} />
                  </div>
                  <div>
                    <Label htmlFor="bl-price" className="text-xs">Agreed Price</Label>
                    <Input id="bl-price" type="number" min="0" className="mt-1 h-8 w-24 text-xs"
                      value={line.price}
                      onChange={(e) => setLine((l) => ({ ...l, price: e.target.value }))} />
                  </div>
                  <Button
                    size="sm" variant="outline" disabled={busy || !line.description.trim() || !line.quantity}
                    onClick={() => guard(async () => {
                      await verticalGapService.addBlanketLine({
                        blanketOrderId: openBlanket.blanket_order_id,
                        description: line.description.trim(),
                        quantity: Number(line.quantity),
                        unit: line.unit || null,
                        unitPrice: line.price === '' ? null : Number(line.price),
                      });
                      setLine({ description: '', quantity: '', unit: 'm2', price: '' });
                    }, 'Could not add the commitment line')}
                  >
                    <Plus className="mr-1 h-3 w-3" /> Commit a quantity
                  </Button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-end gap-2 rounded-md border border-hairline p-2">
              <div>
                <Label htmlFor="bo-ref" className="text-xs">Contract Reference</Label>
                <Input id="bo-ref" className="mt-1 h-8 w-40 text-xs" value={contract.reference}
                  onChange={(e) => setContract((c) => ({ ...c, reference: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="bo-allow" className="text-xs">Allowance %</Label>
                <Input id="bo-allow" type="number" min="0" max="100" className="mt-1 h-8 w-24 text-xs"
                  value={contract.allowance}
                  onChange={(e) => setContract((c) => ({ ...c, allowance: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="bo-ends" className="text-xs">Runs Until</Label>
                <Input id="bo-ends" type="date" className="mt-1 h-8 w-40 text-xs" value={contract.endsOn}
                  onChange={(e) => setContract((c) => ({ ...c, endsOn: e.target.value }))} />
              </div>
              <Button
                size="sm" disabled={busy}
                onClick={() => guard(async () => {
                  await verticalGapService.createBlanketOrder({
                    workspaceId,
                    reference: contract.reference || null,
                    allowancePercent: Number(contract.allowance) || 0,
                    endsOn: contract.endsOn || null,
                  });
                  setContract({ reference: '', allowance: '5', endsOn: '' });
                }, 'Could not create the contract')}
              >
                <Plus className="mr-1 h-3 w-3" /> Forward contract
              </Button>
            </div>

            {holds && (
              <div
                className={`space-y-1 rounded-md border p-2 ${
                  holds.status === 'lapsed'
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : holdNeedsAttention(holds)
                      ? 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300'
                      : 'border-hairline bg-surface-sunken text-muted-foreground'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <Timer className="h-3.5 w-3.5" />
                  <span className="tabular-nums">
                    {holds.active} held · {holds.expiring} expiring · {holds.lapsed} past their date
                  </span>
                </div>
                <p>{holds.reason}</p>
                <p>{EXPIRY_IS_MANDATORY}</p>
                <p>{NOTHING_AUTO_RELEASES}</p>
                {holds.rows.length > 0 && (
                  <div className="table-scroll">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Held For</TableHead>
                          <TableHead className="text-right">Qty</TableHead>
                          <TableHead>Pool</TableHead>
                          <TableHead className="text-right">Days Left</TableHead>
                          <TableHead>State</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {holds.rows.map((r) => (
                          <TableRow key={r.hold_id}>
                            <TableCell>{r.held_for}</TableCell>
                            <TableCell className="text-right tabular-nums">{r.quantity} {r.unit ?? ''}</TableCell>
                            <TableCell>
                              {[r.lot, r.tone, r.calibre].filter(Boolean).join(' / ') || '—'}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{r.days_left}</TableCell>
                            <TableCell className="space-x-1">
                              <Badge variant={holdIsLapsed(r) ? 'error' : r.verdict === 'expiring' ? 'warning' : 'neutral'}>
                                {HOLD_VERDICT_LABEL[r.verdict]}
                              </Badge>
                              <Button
                                size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={busy}
                                onClick={() => {
                                  if (!confirm(`Release this hold? The ${r.quantity ?? ''} reserved becomes free stock again.`)) return;
                                  void guard(
                                    () => verticalGapService.releaseHold(r.hold_id),
                                    'Could not release the hold',
                                  );
                                }}
                              >
                                Release
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                {holdForm ? (
                  <div className="flex flex-wrap items-end gap-2 rounded-md border border-hairline p-2">
                    <div>
                      <Label htmlFor="hold-name" className="text-xs">Held For</Label>
                      <Input id="hold-name" className="mt-1 h-8 w-48 text-xs" value={holdForm.name}
                        onChange={(e) => setHoldForm({ ...holdForm, name: e.target.value })} placeholder="Customer or job" />
                    </div>
                    <div>
                      <Label htmlFor="hold-qty" className="text-xs">Quantity</Label>
                      <Input id="hold-qty" className="mt-1 h-8 w-24 text-xs" inputMode="decimal" value={holdForm.quantity}
                        onChange={(e) => setHoldForm({ ...holdForm, quantity: e.target.value })} />
                    </div>
                    <div>
                      <Label htmlFor="hold-exp" className="text-xs">Expires</Label>
                      <Input id="hold-exp" type="date" className="mt-1 h-8 w-36 text-xs" value={holdForm.expiresOn}
                        onChange={(e) => setHoldForm({ ...holdForm, expiresOn: e.target.value })} />
                    </div>
                    <Button
                      size="sm" className="h-8 text-xs" disabled={busy}
                      onClick={() => {
                        const qty = parseDecimal(holdForm.quantity);
                        if (!holdForm.name.trim() || qty == null || !(qty > 0) || !holdForm.expiresOn) {
                          toast({ title: 'Say who it is for, how much, and until when', variant: 'destructive' });
                          return;
                        }
                        void guard(async () => {
                          await verticalGapService.placeHold({
                            workspaceId, quantity: qty, expiresOn: holdForm.expiresOn, heldForName: holdForm.name.trim(),
                          });
                          setHoldForm(null);
                        }, 'Could not place the hold');
                      }}
                    >
                      Place hold
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setHoldForm(null)}>Cancel</Button>
                  </div>
                ) : (
                  <Button
                    size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={busy}
                    onClick={() => setHoldForm({ name: '', quantity: '', expiresOn: localISODateOffset(14) })}
                  >
                    <Plus className="mr-1 h-3 w-3" /> Place a hold
                  </Button>
                )}
              </div>
            )}

            <div className="space-y-1 rounded-md border border-hairline p-2">
              <p className="flex items-center gap-2 font-medium">
                <Scissors className="h-3.5 w-3.5" /> Cutting and processing
              </p>
              <p className="text-muted-foreground">{OUTWORKER_IS_A_PLACE}</p>
              {jobs.length === 0 && (
                <p className="text-muted-foreground">
                  Nothing is out being cut. A processing step carries its own cost, and the offcut
                  comes back as stock rather than disappearing.
                </p>
              )}
              {jobs.map((j) => (
                <p key={j.id} className="tabular-nums text-muted-foreground">
                  {PROCESSING_LABEL[j.status]} · in {j.input_quantity ?? '—'} · out{' '}
                  {j.output_quantity ?? '—'} · offcut {j.offcut_quantity ?? 0}
                  {jobYieldsOffcut(j) ? ' (back in stock)' : ' (none recorded)'} · cost{' '}
                  {j.processing_cost ?? '—'}
                </p>
              ))}
              {jobForm ? (
                <div className="flex flex-wrap items-end gap-2 rounded-md border border-hairline p-2">
                  {([['input', 'Quantity In'], ['output', 'Expected Out'], ['cost', 'Processing Cost']] as const).map(([k, label]) => (
                    <div key={k}>
                      <Label htmlFor={`job-${k}`} className="text-xs">{label}</Label>
                      <Input id={`job-${k}`} className="mt-1 h-8 w-28 text-xs" inputMode="decimal" value={jobForm[k]}
                        onChange={(e) => setJobForm({ ...jobForm, [k]: e.target.value })} />
                    </div>
                  ))}
                  <Button
                    size="sm" className="h-8 text-xs" disabled={busy}
                    onClick={() => {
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
                        setJobForm(null);
                      }, 'Could not open the job');
                    }}
                  >
                    Open job
                  </Button>
                  <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setJobForm(null)}>Cancel</Button>
                </div>
              ) : (
                <Button
                  size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={busy}
                  onClick={() => setJobForm({ input: '', output: '', cost: '' })}
                >
                  <Plus className="mr-1 h-3 w-3" /> Processing job
                </Button>
              )}
            </div>

            {score && (
              <div className="space-y-1 rounded-md border border-hairline p-2">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <Gauge className="h-3.5 w-3.5" /> Supplier standing
                  {!weightsAreComplete(score) && (
                    <Badge variant="warning">weights total {score.weights_total}</Badge>
                  )}
                </p>
                <p className="text-muted-foreground">{score.reason}</p>
                {score.rows.map((r) => (
                  <p key={r.supplier_company_id} className="flex flex-wrap items-center gap-2">
                    <Badge variant={r.standing === 'poor' ? 'error' : r.standing === 'good' ? 'success' : 'neutral'}>
                      {STANDING_LABEL[r.standing]}
                    </Badge>
                    <span className="font-medium">{r.name}</span>
                    <span className="tabular-nums text-muted-foreground">
                      on time {r.on_time_percent ?? '—'}% · quality {r.quality_percent ?? '—'}%
                    </span>
                    {supplierIsUnscored(r) && r.unmeasured_reason && (
                      <span className="text-muted-foreground">{r.unmeasured_reason}</span>
                    )}
                  </p>
                ))}
                <div className="flex flex-wrap items-end gap-2 pt-1">
                  {(['on_time', 'quality', 'price_stability'] as const).map((c) => (
                    <div key={c}>
                      <Label htmlFor={`w-${c}`} className="text-xs">{WEIGHT_LABEL[c]}</Label>
                      <Input
                        // Starts from the SAVED weight; tabbing through used to upsert 0 over every one.
                        key={`${c}:${weights?.[c] ?? ''}`}
                        id={`w-${c}`} type="text" inputMode="decimal"
                        className="mt-1 h-8 w-24 text-xs" defaultValue={weights?.[c] ?? ''} placeholder="Not set"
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
                          void guard(
                            () => verticalGapService.setCriterionWeight(workspaceId, c, w),
                            'Could not save the weight',
                          );
                        }}
                      />
                    </div>
                  ))}
                </div>

                <p className="text-[11px] text-muted-foreground">{PRICE_ONLY_DISCIPLINE}</p>

                <div className="space-y-1 pt-1">
                  <Label htmlFor="price-file" className="text-xs">
                    Price Update — one row per line: SKU, cost (or JSON). Prices only
                  </Label>
                  <Textarea
                    id="price-file" rows={3} className="text-[11px] font-mono"
                    placeholder={'ABC-1, 11.20\n{"supplier_sku":"ABC-2","cost":9.80}'}
                    value={priceFile.text}
                    onChange={(e) => setPriceFile((p) => ({ ...p, text: e.target.value }))}
                  />
                  <div className="flex flex-wrap items-end gap-2">
                    {priceSuppliers && priceSuppliers.length === 0 ? (
                      <span className="text-[11px] text-muted-foreground">
                        No supplier has article codes yet, so there is nothing a price row could match.
                      </span>
                    ) : (
                      <Select value={priceFile.supplierId} onValueChange={(v) => setPriceFile((p) => ({ ...p, supplierId: v }))}>
                        <SelectTrigger className="h-8 w-72 text-xs"><SelectValue placeholder={priceSuppliers ? 'Supplier' : 'Loading suppliers…'} /></SelectTrigger>
                        <SelectContent>
                          {(priceSuppliers ?? []).map((sp) => <SelectItem key={sp.id} value={sp.id}>{sp.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                    <Button
                      size="sm" variant="outline" disabled={busy || !priceFile.supplierId || !priceFile.text.trim()}
                      onClick={() => guard(async () => {
                        const rows = parsePriceRows(priceFile.text);
                        if (typeof rows === 'string') { toast({ title: 'Price file not read', description: rows, variant: 'destructive' }); return; }
                        // Preview first: supplier costs change with no undo.
                        const preview = await verticalGapService.applyPriceUpdate(workspaceId, priceFile.supplierId, rows, true);
                        const who = priceSuppliers?.find((x) => x.id === priceFile.supplierId)?.name ?? 'this supplier';
                        if (!confirm(
                          `Update ${preview.updated} price(s) for ${who}?\n\n`
                          + `${preview.unmatched} row(s) match no article code and ${preview.rejected.length} carry more than a price; those are left alone.`,
                        )) return;
                        const res = await verticalGapService.applyPriceUpdate(
                          workspaceId, priceFile.supplierId, rows,
                        );
                        toast({
                          title: `${res.updated} price(s) updated`,
                          description: `${res.unmatched} matched no article code, `
                            + `${res.rejected.length} carried more than a price. ${res.reason}`,
                          variant: res.rejected.length > 0 ? 'destructive' : undefined,
                        });
                        setPriceFile((p) => ({ ...p, text: '' }));
                      }, 'Could not apply the price update')}
                    >
                      Apply prices only
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">As at {todayLocalISO()}.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
};
