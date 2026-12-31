import React, { useId, useCallback, useEffect, useState } from 'react';
import { Route, Plus, Trash2, Loader2, Save, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { realEstateService, type LeadRoutingRule } from '../services/realEstateService';
import { HubEmptyState } from '@/components/core/hub';

/**
 * Lead routing rules. Inbound leads used to sit on the listing until somebody noticed; response time
 * is the whole game on a buyer enquiry.
 */
export const LeadRoutingCard: React.FC<{ ws: string | null; canManage: boolean }> = ({ ws, canManage }) => {
  const uid = useId();
  const { toast } = useToast();
  const [rules, setRules] = useState<LeadRoutingRule[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ name: string; towns: string; regions: string; postcodes: string; agents: string; priority: string } | null>(null);

  const load = useCallback(async () => {
    if (!ws) return;
    try { setRules(await realEstateService.listRoutingRules(ws)); } catch { setRules([]); }
  }, [ws]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!ws || !draft?.name.trim()) return;
    setBusy(true);
    try {
      await realEstateService.upsertRoutingRule(ws, {
        name: draft.name.trim(),
        match_towns: draft.towns as never, match_regions: draft.regions as never,
        match_postcode_prefixes: draft.postcodes as never, agent_user_ids: draft.agents as never,
        priority: Number(draft.priority) || 100,
      });
      setDraft(null); await load(); toast({ title: 'Routing rule saved' });
    } catch (e) { toast({ title: 'Could not save', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const toggle = async (r: LeadRoutingRule, on: boolean) => {
    if (!ws) return;
    setRules((prev) => prev?.map((x) => x.id === r.id ? { ...x, is_active: on } : x) ?? null);
    try { await realEstateService.upsertRoutingRule(ws, { rule_id: r.id, is_active: on }); }
    catch (e) { void load(); toast({ title: 'Could not update', description: (e as Error).message, variant: 'destructive' }); }
  };

  const remove = async (r: LeadRoutingRule) => {
    if (!confirm('Delete this rule? New enquiries stop following it.')) return;
    if (!ws) return;
    try { await realEstateService.deleteRoutingRule(ws, r.id); await load(); }
    catch (e) { toast({ title: 'Could not delete', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (rules === null) return null;
  if (!canManage && rules.length === 0) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2.5"><Route className="h-5 w-5 text-[hsl(var(--accent-text))]" />Lead routing</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            New leads are dealt automatically. The first matching rule by priority wins; inside it, leads go round-robin.
            Leave a field blank to match anything.
          </p>
        </div>
        {canManage && !draft && (
          <Button size="sm" variant="outline"
            onClick={() => setDraft({ name: '', towns: '', regions: '', postcodes: '', agents: '', priority: '100' })}>
            <Plus className="h-4 w-4" />New Rule
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {rules.length === 0 && !draft && (
          <HubEmptyState
            icon={Route}
            title="No routing rules yet"
            description="Without a rule, an incoming lead sits unassigned until somebody notices it. A rule sends leads for a town, region or postcode straight to the right agent."
            action={
              <Button
                size="sm" variant="outline"
                onClick={() => setDraft({ name: '', towns: '', regions: '', postcodes: '', agents: '', priority: '100' })}
              >
                <Plus className="h-4 w-4" />New Rule
              </Button>
            }
          />
        )}

        {rules.map((r) => (
          <div key={r.id} className="flex min-h-[3.25rem] flex-wrap items-center gap-3 border-b border-hairline py-2 text-base">
            <span className="font-medium">{r.name}</span>
            <span className="text-sm text-muted-foreground">
              {[
                r.match_towns.length ? `towns: ${r.match_towns.join(', ')}` : null,
                r.match_regions.length ? `regions: ${r.match_regions.join(', ')}` : null,
                r.match_postcode_prefixes.length ? `postcodes: ${r.match_postcode_prefixes.join(', ')}*` : null,
              ].filter(Boolean).join(' · ') || 'matches everything'}
            </span>
            <span className="text-sm text-muted-foreground">{r.agent_user_ids.length} agent{r.agent_user_ids.length === 1 ? '' : 's'}</span>
            <span className="text-sm text-muted-foreground">priority {r.priority}</span>
            {canManage && (
              <div className="ml-auto flex items-center gap-2">
                <Switch aria-label="Rule is active" checked={r.is_active} onCheckedChange={(v) => toggle(r, v)} />
                <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" aria-label="Delete rule" title="Delete rule" onClick={() => remove(r)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            )}
          </div>
        ))}

        {draft && (
          <div className="space-y-3 rounded-xs border border-hairline bg-surface-sunken p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div><Label htmlFor={`${uid}-name`} className="text-xs">Rule Name</Label><Input id={`${uid}-name`} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="South desk" /></div>
              <div><Label htmlFor={`${uid}-priority`} className="text-xs">Priority</Label><Input id={`${uid}-priority`} type="number" value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value })} /></div>
              <div><Label htmlFor={`${uid}-towns`} className="text-xs">Towns (Comma-Separated)</Label><Input id={`${uid}-towns`} value={draft.towns} onChange={(e) => setDraft({ ...draft, towns: e.target.value })} placeholder="Glyfada, Voula" /></div>
              <div><Label htmlFor={`${uid}-regions`} className="text-xs">Regions</Label><Input id={`${uid}-regions`} value={draft.regions} onChange={(e) => setDraft({ ...draft, regions: e.target.value })} placeholder="Attica" /></div>
              <div><Label htmlFor={`${uid}-postcodes`} className="text-xs">Postcode Prefixes</Label><Input id={`${uid}-postcodes`} value={draft.postcodes} onChange={(e) => setDraft({ ...draft, postcodes: e.target.value })} placeholder="166, 167" /></div>
              <div><Label htmlFor={`${uid}-agents`} className="text-xs">Agent User IDs (Comma-Separated)</Label><Input id={`${uid}-agents`} value={draft.agents} onChange={(e) => setDraft({ ...draft, agents: e.target.value })} placeholder="uuid, uuid" /></div>
            </div>
            <p className="text-sm text-muted-foreground">Every agent must be a member of this workspace — the API rejects anyone who isn’t.</p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDraft(null)}><X className="h-4 w-4" />Cancel</Button>
              <Button size="sm" disabled={busy || !draft.name.trim()} onClick={save}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save Rule</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
