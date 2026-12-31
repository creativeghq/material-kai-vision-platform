/** Procurement requests routed up from child workspaces, priced or escalated line by line. */
import React, { useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { useNavigate } from 'react-router-dom';
import { Check, X, Inbox, Loader2, ArrowRight, ArrowUpCircle, CheckCircle2, XCircle, Send, ChevronDown, ChevronRight } from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/core/ui/badge';
import { HubEmptyState } from '@/components/core/hub';
import { humanizeLabel } from '@/utils/humanize';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { masterRequestsService, type MasterRequest, type MasterRequestLine } from '@/services/masterRequestsService';
import { formatDate } from '@/utils/datetime';

const money = (n: number | null, c: string | null) => formatMoney(n, c ?? 'EUR');

const TONE: Record<string, BadgeProps['variant']> = {
  new: 'warning', in_review: 'warning', priced: 'success', escalated: 'info', cancelled: 'neutral',
};

export const RequestsInboxPanel: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { activeWorkspaceId } = useWorkspace();
  const { can } = usePermissions();
  const [incoming, setIncoming] = useState<MasterRequest[]>([]);
  const [mine, setMine] = useState<MasterRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  // per-request expand + lazy-loaded lines, per-line cost drafts + busy, per-request save-back.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [linesById, setLinesById] = useState<Record<string, MasterRequestLine[]>>({});
  const [linesLoading, setLinesLoading] = useState<Record<string, boolean>>({});
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});
  const [lineBusy, setLineBusy] = useState<string | null>(null);
  const [saveBack, setSaveBack] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const [inbox, sent] = await Promise.all([
        masterRequestsService.listInbox(activeWorkspaceId),
        masterRequestsService.listMine(activeWorkspaceId),
      ]);
      setIncoming(inbox);
      setMine(sent);
    } catch (err: any) {
      toast({ title: 'Failed to load requests', description: err?.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, toast]);
  useEffect(() => { load(); }, [load]);

  const loadLines = useCallback(async (requestId: string): Promise<MasterRequestLine[]> => {
    setLinesLoading((s) => ({ ...s, [requestId]: true }));
    try {
      const lines = await masterRequestsService.listLines(requestId);
      setLinesById((s) => ({ ...s, [requestId]: lines }));
      return lines;
    } catch (err: any) {
      toast({ title: 'Failed to load lines', description: err?.message, variant: 'destructive' });
      return [];
    } finally {
      setLinesLoading((s) => ({ ...s, [requestId]: false }));
    }
  }, [toast]);
  // Notifying the requester when the owner finishes is handled server-side by the
  // _notify_rfq_lifecycle DB trigger (master_requests → 'priced') — no client emit needed.

  const toggleExpand = useCallback((requestId: string) => {
    setExpanded((s) => {
      const next = !s[requestId];
      if (next && !linesById[requestId] && !linesLoading[requestId]) void loadLines(requestId);
      return { ...s, [requestId]: next };
    });
  }, [linesById, linesLoading, loadLines]);

  const returnPriced = async (r: MasterRequest) => {
    setBusy(r.id);
    try { await masterRequestsService.returnPriced(r.id); toast({ title: 'Returned to requester as priced' }); await load(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const escalate = async (r: MasterRequest) => {
    setBusy(r.id);
    try { await masterRequestsService.escalate(r.id); toast({ title: 'Escalated to your parent node' }); await load(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const priceLine = async (requestId: string, line: MasterRequestLine) => {
    const draft = costDrafts[line.id] ?? '';
    const n = Number(draft);
    if (draft.trim() === '' || Number.isNaN(n) || n < 0) return;
    setLineBusy(line.id);
    try {
      await masterRequestsService.priceLine(line.id, n);
      await loadLines(requestId);
      await load();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setLineBusy(null); }
  };
  const declineLine = async (requestId: string, line: MasterRequestLine) => {
    setLineBusy(line.id);
    try {
      await masterRequestsService.declineLine(line.id);
      await loadLines(requestId);
      await load();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setLineBusy(null); }
  };
  const applyPrices = async (r: MasterRequest) => {
    setBusy(r.id);
    try {
      const count = await masterRequestsService.applyPrices(r.id, !!saveBack[r.id]);
      toast({ title: `Applied ${count} price${count === 1 ? '' : 's'}` });
      await load();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  if (!can('network.manage')) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          This area is for workspaces that manage a downstream network.
        </CardContent>
      </Card>
    );
  }

  if (loading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const renderLinesLoading = () => (
    <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="border-b border-border/60 py-3"><CardTitle className="flex items-center gap-2"><Inbox className="h-4 w-4" /> Incoming ({incoming.filter((r) => r.status === 'new' || r.status === 'in_review').length})</CardTitle></CardHeader>
        <CardContent className="p-0">
          {incoming.length === 0 ? (
            <HubEmptyState icon={Inbox} title="No requests from your network yet" description="A quote a child workspace sends up for pricing lands here." />
          ) : (
            <div className="divide-y divide-border/40">
              {incoming.map((r) => {
                const isOpen = !!expanded[r.id];
                const lines = linesById[r.id];
                return (
                  <div key={r.id}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => toggleExpand(r.id)} title={isOpen ? 'Collapse' : 'Expand lines'}>
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </Button>
                      <div className="min-w-0 flex-[1_1_12rem]">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium truncate">{r.requester?.name ?? 'Child workspace'}</span>
                          <span className="text-xs text-muted-foreground">{r.quote?.quote_number || r.quote?.name || `Quote ${r.quote_id.slice(0, 8)}`}</span>
                          <Badge variant={TONE[r.status] ?? 'neutral'}>{humanizeLabel(r.status)}</Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">{money(r.amount, r.currency)} · {formatDate(r.created_at)}</div>
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => navigate(`/quotes/${r.quote_id}`)} title="Open quote"><ArrowRight className="h-4 w-4" /></Button>
                      {(r.status === 'new' || r.status === 'in_review') && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => returnPriced(r)}>
                            {busy === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <><CheckCircle2 className="h-4 w-4" /> Return Priced</>}
                          </Button>
                          <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => escalate(r)} title="Escalate to your parent"><ArrowUpCircle className="h-4 w-4" /></Button>
                        </>
                      )}
                    </div>
                    {isOpen && (
                      <div className="bg-muted/20 px-4 pb-3">
                        {linesLoading[r.id] && !lines ? renderLinesLoading() : (lines && lines.length === 0) ? (
                          <div className="py-4 text-center text-xs text-muted-foreground"><NoneYet>No lines on this request.</NoneYet></div>
                        ) : lines ? (
                          <div className="divide-y divide-border/40 rounded-md border border-border/40">
                            {lines.map((line) => {
                              const draft = costDrafts[line.id] ?? '';
                              const n = Number(draft);
                              const invalid = draft.trim() === '' || Number.isNaN(n) || n < 0;
                              return (
                                <div key={line.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                                  <div className="min-w-0 flex-[1_1_12rem]">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-xs font-medium truncate">{line.product?.name || 'Product'}</span>
                                      {line.product?.sku && <span className="text-xs text-muted-foreground">{line.product.sku}</span>}
                                      <span className="text-xs text-muted-foreground">× {line.quantity}</span>
                                    </div>
                                  </div>
                                  {line.status === 'pending' && (
                                    <div className="flex items-center gap-2">
                                      <Input
                                        type="number"
                                        min={0}
                                        step="any"
                                        placeholder="Unit Cost"
                                        value={draft}
                                        onChange={(e) => setCostDrafts((s) => ({ ...s, [line.id]: e.target.value }))}
                                        className="h-8 w-28"
                                      />
                                      <Button size="sm" className="h-8" disabled={invalid || lineBusy === line.id} onClick={() => priceLine(r.id, line)}>
                                        {lineBusy === line.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Check className="h-4 w-4" />Price</>}
                                      </Button>
                                      <Button size="sm" variant="ghost" className="h-8" disabled={lineBusy === line.id} onClick={() => declineLine(r.id, line)}><X className="h-4 w-4" />Decline</Button>
                                    </div>
                                  )}
                                  {line.status === 'priced' && (
                                    <span className="flex items-center gap-1 text-xs text-foreground">
                                      <CheckCircle2 className="h-4 w-4" /> {money(line.priced_unit_cost, line.priced_currency)}
                                    </span>
                                  )}
                                  {line.status === 'declined' && (
                                    <span className="text-xs text-muted-foreground">
                                      Declined{line.decline_reason ? ` · ${line.decline_reason}` : ''}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : renderLinesLoading()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border/60 py-3"><CardTitle className="flex items-center gap-2"><Send className="h-4 w-4" /> Sent to Your Supplier Network</CardTitle></CardHeader>
        <CardContent className="p-0">
          {mine.length === 0 ? (
            <HubEmptyState icon={Send} title="You haven’t submitted any procurement requests" description="Open a quote and send it to your parent workspace for pricing." action={<Button size="sm" variant="outline" onClick={() => navigate('/quotes')}><ArrowRight className="h-4 w-4" />My Quotes</Button>} />
          ) : (
            <div className="divide-y divide-border/40">
              {mine.map((r) => {
                const isOpen = !!expanded[r.id];
                const lines = linesById[r.id];
                return (
                  <div key={r.id}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => toggleExpand(r.id)} title={isOpen ? 'Collapse' : 'Expand lines'}>
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </Button>
                      <div className="min-w-0 flex-[1_1_12rem]">
                        <span className="font-medium">{r.quote?.quote_number || r.quote?.name || `Quote ${r.quote_id.slice(0, 8)}`}</span>
                        <div className="text-xs text-muted-foreground">{money(r.amount, r.currency)} · {formatDate(r.created_at)}</div>
                      </div>
                      {(r.status === 'priced' || (linesById[r.id]?.some((l) => l.status === 'priced'))) && (
                        <>
                          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Checkbox
                              className="h-3 w-3 accent-primary"
                              checked={!!saveBack[r.id]}
                              onCheckedChange={(v) => setSaveBack((s) => ({ ...s, [r.id]: v === true }))}
                             />
                            Save to catalog
                          </label>
                          <Button size="sm" disabled={busy === r.id} onClick={() => applyPrices(r)}>
                            {busy === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Check className="h-4 w-4" />Apply to Quote</>}
                          </Button>
                        </>
                      )}
                      <Badge variant={TONE[r.status] ?? 'neutral'}>{humanizeLabel(r.status)}</Badge>
                    </div>
                    {isOpen && (
                      <div className="bg-muted/20 px-4 pb-3">
                        {linesLoading[r.id] && !lines ? renderLinesLoading() : (lines && lines.length === 0) ? (
                          <div className="py-4 text-center text-xs text-muted-foreground"><NoneYet>No lines on this request.</NoneYet></div>
                        ) : lines ? (
                          <div className="divide-y divide-border/40 rounded-md border border-border/40">
                            {lines.map((line) => (
                              <div key={line.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                                <div className="min-w-0 flex-[1_1_12rem]">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-medium truncate">{line.product?.name || 'Product'}</span>
                                    {line.product?.sku && <span className="text-xs text-muted-foreground">{line.product.sku}</span>}
                                    <span className="text-xs text-muted-foreground">× {line.quantity}</span>
                                  </div>
                                </div>
                                {line.status === 'priced' ? (
                                  <span className="flex items-center gap-1 text-xs text-foreground">
                                    <CheckCircle2 className="h-4 w-4" /> {money(line.priced_unit_cost, line.priced_currency)}
                                  </span>
                                ) : line.status === 'declined' ? (
                                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <XCircle className="h-4 w-4" /> Declined{line.decline_reason ? ` · ${line.decline_reason}` : ''}
                                  </span>
                                ) : (
                                  <span className="text-xs text-muted-foreground">Awaiting</span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : renderLinesLoading()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default RequestsInboxPanel;
