import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Badge } from '@/components/core/ui/badge';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';
import { Loader2, Plus, Trash2, UserRound, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';

type MatchKind = 'name' | 'revolut_counterparty' | 'iban';

const KIND_LABEL: Record<MatchKind, string> = {
  name: 'Name on the Statement',
  revolut_counterparty: 'Revolut Counterparty ID',
  iban: 'IBAN',
};

const KIND_PLACEHOLDER: Record<MatchKind, string> = {
  name: 'e.g. the name shown on the bank feed line',
  revolut_counterparty: 'From the line details in the Bank Feed',
  iban: 'GR16 0110 1250 0000 0001 2300 695',
};

interface CapitalParty {
  id: string;
  match_kind: MatchKind;
  match_value: string;
  label: string | null;
}

export const CapitalPartiesCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<CapitalParty[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<MatchKind>('name');
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('finance_bank_capital_parties')
      .select('id, match_kind, match_value, label')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: true });
    setLoading(false);
    setLoadFailed(!!error);
    if (error) { toast({ title: 'Failed to load capital parties', description: error.message, variant: 'destructive' }); return; }
    setRows((data ?? []) as CapitalParty[]);
  };
  useEffect(() => { void load(); }, [workspaceId]);

  const add = async () => {
    const v = value.trim();
    if (v.length < 2) { toast({ title: 'Enter the value to match', variant: 'destructive' }); return; }
    setBusy(true);
    const { error } = await supabase.from('finance_bank_capital_parties').insert({
      workspace_id: workspaceId, match_kind: kind, match_value: v, label: label.trim() || null,
    });
    setBusy(false);
    if (error) {
      toast({
        title: 'Could not add',
        description: error.code === '23505' ? 'That counterparty is already on the list.' : error.message,
        variant: 'destructive',
      });
      return;
    }
    setValue(''); setLabel(''); setAdding(false);
    toast({ title: 'Added', description: 'Matching bank lines are treated as capital from the next sync.' });
    void load();
  };

  const remove = async (id: string) => {
    if (!confirm('Remove this person or company from the capital list?')) return;
    setBusy(true);
    const { error } = await supabase.from('finance_bank_capital_parties').delete().eq('id', id);
    setBusy(false);
    if (error) { toast({ title: 'Could not remove', description: error.message, variant: 'destructive' }); return; }
    setRows((r) => r.filter((x) => x.id !== id));
  };

  const addButton = <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus /> Add Counterparty</Button>;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Owner &amp; Related-Party Capital</CardTitle>
          <CardDescription>
            Transfers to or from these counterparties are capital movements: they are tagged Capital in the bank feed,
            never matched to invoices or bills, and never raise an unmatched-payment alert.
          </CardDescription>
        </div>
        {rows.length > 0 && !adding && addButton}
      </CardHeader>
      <CardContent className="space-y-4">
        {adding && (
          <div className="space-y-3 border-t border-hairline pt-4">
            <FormGrid cols={3}>
              <FormField label="Match By" htmlFor="capital-kind">
                <Select value={kind} onValueChange={(v) => setKind(v as MatchKind)}>
                  <SelectTrigger id="capital-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(KIND_LABEL) as MatchKind[]).map((k) => (
                      <SelectItem key={k} value={k}>{KIND_LABEL[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={KIND_LABEL[kind]} htmlFor="capital-value">
                <Input id="capital-value" value={value} onChange={(e) => setValue(e.target.value)} placeholder={KIND_PLACEHOLDER[kind]} />
              </FormField>
              <FormField label="Label" optional htmlFor="capital-label">
                <Input id="capital-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Owner" />
              </FormField>
            </FormGrid>
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setAdding(false)} disabled={busy}><X className="h-3.5 w-3.5" /> Cancel</Button>
              <Button size="sm" onClick={() => void add()} disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} Add
              </Button>
            </div>
          </div>
        )}
        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : loadFailed ? (
          <HubEmptyState variant="error" title="Could not load capital parties"
            action={<Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>} />
        ) : rows.length === 0 ? (
          !adding && (
            <HubEmptyState
              icon={UserRound}
              title="No capital counterparties"
              description="Add the owner's name as it appears on the bank feed, their Revolut counterparty, or their IBAN."
              action={addButton}
            />
          )
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Match By</TableHead>
                <TableHead>Value</TableHead>
                <TableHead>Label</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><Badge variant="neutral">{KIND_LABEL[r.match_kind] ?? r.match_kind}</Badge></TableCell>
                  <TableCell className="font-mono text-xs">{r.match_value}</TableCell>
                  <TableCell className="text-sm">{r.label ?? '—'}</TableCell>
                  <TableCell>
                    <Button size="icon" variant="ghost" aria-label={`Remove ${r.match_value}`} disabled={busy} onClick={() => void remove(r.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};
