/**
 * Document setup (images 5 & 6): which myDATA document types this business issues,
 * each type's default income classification, and its numbering series.
 */
import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, ChevronDown, ChevronRight, Check, X } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Switch } from '@/components/core/ui/switch';
import { Badge } from '@/components/core/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { mydataIncomeTypeAllowed } from '@/services/fiscal/fiscalVocabulary';
import { docTypeEnabled } from '../issuableDocTypes';
import { invoicingSetupService, type RefRow, type DocTypeSetting, type DocSeries, type FinanceBranch } from '@/services/invoicingSetupService';
import { SALES_CHANNELS, SALES_CHANNEL_LABEL, type SalesChannel } from '@/modules/commerce/commerceVocabulary';

export const DocumentSetupCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [types, setTypes] = useState<RefRow[]>([]);
  const [incTypes, setIncTypes] = useState<RefRow[]>([]);
  const [incCats, setIncCats] = useState<RefRow[]>([]);
  const [withholdings, setWithholdings] = useState<RefRow[]>([]);
  const [settings, setSettings] = useState<Record<string, DocTypeSetting>>({});
  const [series, setSeries] = useState<DocSeries[]>([]);
  const [branches, setBranches] = useState<FinanceBranch[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Inline add-series form (replaces window.prompt) + per-series next-number edits.
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [newSeries, setNewSeries] = useState('');
  const [newStart, setNewStart] = useState('1');
  const [newBranchId, setNewBranchId] = useState<string>('');
  const [newChannel, setNewChannel] = useState<string>('');
  const [nextEdits, setNextEdits] = useState<Record<string, string>>({});
  const branchLabel = (id: string | null) => {
    const b = branches.find((x) => x.id === id);
    return b ? `#${b.branch_code} ${b.name}` : 'HQ';
  };

  const load = async () => {
    setLoading(true);
    try {
      const [t, ic, icc, wh, s, ser, br] = await Promise.all([
        invoicingSetupService.listReference('invoice_type'),
        invoicingSetupService.listReference('income_classification_type'),
        invoicingSetupService.listReference('income_classification_category'),
        invoicingSetupService.listReference('withholding_tax'),
        invoicingSetupService.getDocTypeSettings(workspaceId),
        invoicingSetupService.listSeries(workspaceId),
        invoicingSetupService.listBranches(workspaceId),
      ]);
      setTypes(t.filter((r) => r.direction === 'issued')); setIncTypes(ic); setIncCats(icc); setWithholdings(wh); setSettings(s); setSeries(ser); setBranches(br);
    } catch (err: any) { toast({ title: 'Failed to load', description: err?.message, variant: 'destructive' }); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (workspaceId) void load(); /* eslint-disable-next-line */ }, [workspaceId]);

  const toggle = async (code: string, enabled: boolean) => {
    setSettings((s) => ({ ...s, [code]: { ...(s[code] ?? { code, default_income_classification_type: null, default_income_classification_category: null, default_withholding_code: null }), enabled } }));
    try { await invoicingSetupService.setDocType(workspaceId, code, { enabled }); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const setDefaultClass = async (code: string, type: string) => {
    setSettings((s) => ({ ...s, [code]: { ...(s[code] ?? { code, enabled: true }), default_income_classification_type: type } as DocTypeSetting }));
    try { await invoicingSetupService.setDocType(workspaceId, code, { default_income_classification_type: type }); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const setDefaultCat = async (code: string, category: string) => {
    const v = category === 'none' ? null : category;
    setSettings((s) => ({ ...s, [code]: { ...(s[code] ?? { code, enabled: true }), default_income_classification_category: v } as DocTypeSetting }));
    try { await invoicingSetupService.setDocType(workspaceId, code, { default_income_classification_category: v }); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const setDefaultWithholding = async (code: string, wh: string) => {
    const v = wh === 'none' ? null : wh;
    setSettings((s) => ({ ...s, [code]: { ...(s[code] ?? { code, enabled: true }), default_withholding_code: v } as DocTypeSetting }));
    try { await invoicingSetupService.setDocType(workspaceId, code, { default_withholding_code: v }); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const startAdd = (code: string) => { setAddingFor(code); setNewSeries(''); setNewStart('1'); setNewChannel(''); setNewBranchId(branches.find((b) => b.branch_code === 0)?.id ?? ''); };
  const submitNewSeries = async (code: string) => {
    if (!newSeries.trim()) { toast({ title: 'Enter a series code (e.g. INV-)', variant: 'destructive' }); return; }
    const start = parseInt(newStart, 10) || 1;
    try {
      await invoicingSetupService.addSeries(workspaceId, code, newSeries.trim(), start, newBranchId || null, newChannel || null);
      setAddingFor(null); await load();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const saveNextNumber = async (s: DocSeries) => {
    const n = parseInt(nextEdits[s.id] ?? String(s.next_number), 10);
    if (!Number.isFinite(n) || n < 1) { toast({ title: 'Invalid number', variant: 'destructive' }); return; }
    try { await invoicingSetupService.updateSeries(s.id, { next_number: n }); toast({ title: 'Next number saved' }); await load(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const toggleSeriesActive = async (s: DocSeries) => {
    try { await invoicingSetupService.updateSeries(s.id, { is_active: !s.is_active }); await load(); }
    catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); }
  };

  const removeSeries = async (id: string) => { if (!confirm('Delete this document series?')) return; try { await invoicingSetupService.deleteSeries(id); await load(); } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); } };

  if (loading) return <Card className="lg:col-span-2"><CardContent className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></CardContent></Card>;

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Document Types &amp; Series</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-surface-sunken text-xs font-semibold text-muted-foreground">
            <tr className="border-b border-hairline">
              <th className="px-4 py-3 text-left w-8"><span className="sr-only">Actions</span></th>
              <th className="px-4 py-3 text-left">Code</th>
              <th className="px-4 py-3 text-left">Document Type</th>
              <th className="px-4 py-3 text-center">Issue</th>
            </tr>
          </thead>
          <tbody>
            {types.map((t) => {
              const st = settings[t.code];
              const on = docTypeEnabled(t.code, settings);
              const isOpen = expanded === t.code;
              const typeSeries = series.filter((s) => s.doc_code === t.code);
              return (
                <React.Fragment key={t.code}>
                  <tr className="border-b border-hairline hover:bg-surface-hover">
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setExpanded(isOpen ? null : t.code)} className="text-muted-foreground hover:text-foreground"
                        aria-label={isOpen ? `Hide ${t.code} settings` : `Show ${t.code} settings`} aria-expanded={isOpen}>{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">{t.code}</td>
                    <td className="px-4 py-3 break-words">{t.description}</td>
                    <td className="px-4 py-3 text-center"><Switch aria-label={`Issue ${t.code}`} checked={on} onCheckedChange={(v) => toggle(t.code, v)} /></td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-hairline bg-surface-sunken"><td></td><td colSpan={3} className="px-4 py-3 space-y-3">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-xs text-muted-foreground w-44 shrink-0">Default income classification</span>
                        <Select value={st?.default_income_classification_type ?? ''} onValueChange={(v) => setDefaultClass(t.code, v)}>
                          <SelectTrigger className="h-8 max-w-md"><SelectValue placeholder="Select…" /></SelectTrigger>
                          <SelectContent>{incTypes.filter((ic) => mydataIncomeTypeAllowed(t.code, ic.code) || ic.code === st?.default_income_classification_type).map((ic) => <SelectItem key={ic.code} value={ic.code}>{ic.code} — {ic.description}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-xs text-muted-foreground w-44 shrink-0">Default classification category</span>
                        <Select value={st?.default_income_classification_category ?? 'none'} onValueChange={(v) => setDefaultCat(t.code, v)}>
                          <SelectTrigger className="h-8 max-w-md"><SelectValue placeholder="Select…" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">— None —</SelectItem>
                            {incCats.map((ic) => <SelectItem key={ic.code} value={ic.code}>{ic.code} — {ic.description}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-xs text-muted-foreground w-44 shrink-0">Default withholding tax</span>
                        <Select value={st?.default_withholding_code ?? 'none'} onValueChange={(v) => setDefaultWithholding(t.code, v)}>
                          <SelectTrigger className="h-8 max-w-md"><SelectValue placeholder="None" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">— None —</SelectItem>
                            {withholdings.map((w) => <SelectItem key={w.code} value={w.code}>{w.description}{w.rate ? ` — ${w.rate}%` : ''}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground">Numbering series &amp; next number</span>
                          {addingFor !== t.code && (
                            <Button size="sm" variant="outline" onClick={() => startAdd(t.code)}><Plus className="h-3.5 w-3.5 mr-1" /> Add series</Button>
                          )}
                        </div>

                        {typeSeries.length === 0 && addingFor !== t.code && (
                          <p className="text-xs text-muted-foreground"><NoneYet>No series yet — one is created automatically on the first document, numbered from 1.</NoneYet></p>
                        )}

                        {typeSeries.map((s) => (
                          <div key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
                            <Badge variant="outline" className="font-mono">{s.series}</Badge>
                            {branches.length > 1 && <Badge variant="secondary" className="text-xs">{branchLabel(s.branch_id)}</Badge>}
                            <Badge variant={s.sales_channel ? 'info' : 'neutral'} className="text-xs">{s.sales_channel ? SALES_CHANNEL_LABEL[s.sales_channel as SalesChannel] ?? s.sales_channel : 'All Sales'}</Badge>
                            <span className="text-xs text-muted-foreground">Next #</span>
                            <Input
                              className="h-7 w-24 text-xs"
                              type="number" min="1"
                              value={nextEdits[s.id] ?? String(s.next_number)}
                              onChange={(e) => setNextEdits((m) => ({ ...m, [s.id]: e.target.value }))}
                            />
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => saveNextNumber(s)}><Check className="h-3.5 w-3.5" /> Save</Button>
                            <button type="button" onClick={() => toggleSeriesActive(s)}>
                              <Badge variant={s.is_active ? 'default' : 'secondary'} className="text-xs cursor-pointer">{s.is_active ? 'active' : 'inactive'}</Badge>
                            </button>
                            <Button aria-label="Delete" size="sm" variant="ghost" className="h-7 px-1" onClick={() => removeSeries(s.id)}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>
                          </div>
                        ))}

                        {addingFor === t.code && (
                          <div className="flex flex-wrap items-end gap-2 border-t border-hairline pt-4">
                            <div className="space-y-1">
                              <span className="text-xs text-muted-foreground">Series</span>
                              <Input className="h-7 w-28 text-xs" value={newSeries} onChange={(e) => setNewSeries(e.target.value)} placeholder="INV-" />
                            </div>
                            <div className="space-y-1">
                              <span className="text-xs text-muted-foreground">Start from #</span>
                              <Input className="h-7 w-24 text-xs" type="number" min="1" value={newStart} onChange={(e) => setNewStart(e.target.value)} />
                            </div>
                            {branches.length > 1 && (
                              <div className="space-y-1">
                                <span className="text-xs text-muted-foreground">Establishment</span>
                                <Select value={newBranchId} onValueChange={setNewBranchId}>
                                  <SelectTrigger className="h-7 w-44 text-xs"><SelectValue placeholder="HQ" /></SelectTrigger>
                                  <SelectContent>
                                    {branches.map((b) => <SelectItem key={b.id} value={b.id}>#{b.branch_code} {b.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                            <div className="space-y-1">
                              <span className="text-xs text-muted-foreground">Applies to</span>
                              <Select value={newChannel || 'all'} onValueChange={(v) => setNewChannel(v === 'all' ? '' : v)}>
                                <SelectTrigger className="h-7 w-52 text-xs"><SelectValue placeholder="All Sales" /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="all">All Sales</SelectItem>
                                  {SALES_CHANNELS.map((c) => <SelectItem key={c} value={c}>{SALES_CHANNEL_LABEL[c]}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                            <Button size="sm" className="h-7" onClick={() => submitNewSeries(t.code)}><Plus className="h-3.5 w-3.5" /> Add</Button>
                            <Button size="sm" variant="ghost" className="h-7" onClick={() => setAddingFor(null)}><X className="h-3.5 w-3.5" /> Cancel</Button>
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">Set the start number to continue from your previous software (e.g. last invoice was 1450 → start at 1451). A range for a channel is used only by that channel&apos;s documents; everything else keeps the “All sales” range.</p>
                      </div>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
      </CardContent>
    </Card>
  );
};
