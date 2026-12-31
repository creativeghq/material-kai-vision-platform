import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, UserPlus, Users } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Switch } from '@/components/core/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { parseDecimal } from '@/utils/decimal';
import {
  tradePortalService, type PortalRole, type PortalUserRow, type TradeIdentity,
} from '@/modules/crm/services/tradePortalService';
import { getErrorMessage } from '@/utils/errorText';

const ROLE_OPTIONS: Array<{ value: PortalRole; label: string }> = [
  { value: 'admin', label: 'Administrator' },
  { value: 'buyer', label: 'Buyer' },
  { value: 'viewer', label: 'Viewer' },
];

const parseCap = (v: string): number | null => {
  const n = parseDecimal(v);
  return n !== null && n >= 0 ? n : null;
};

export const TradeColleaguesCard: React.FC<{ identity: TradeIdentity }> = ({ identity }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<PortalUserRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PortalRole>('buyer');
  const [cap, setCap] = useState('');
  const token = 'token' in identity ? identity.token : null;
  const accountId = 'accountId' in identity ? identity.accountId : null;

  const fail = useCallback((title: string, err: unknown) => {
    toast({ title, description: getErrorMessage(err), variant: 'destructive' });
  }, [toast]);

  useEffect(() => {
    tradePortalService.colleagues(token !== null ? { token } : { accountId: accountId ?? '' })
      .then((r) => setRows(r.rows ?? []))
      .catch((err) => { setRows([]); fail('Could not load your colleagues', err); });
  }, [token, accountId, fail]);

  const run = async (title: string, op: () => Promise<{ rows: PortalUserRow[] }>) => {
    setBusy(true);
    try {
      const r = await op();
      setRows(r.rows ?? []);
      return true;
    } catch (err) {
      fail(title, err);
      return false;
    } finally { setBusy(false); }
  };

  const add = async () => {
    const ok = await run('Could not add the colleague', () =>
      tradePortalService.addColleague(identity, { email: email.trim(), role, spendLimit: parseCap(cap) }));
    if (ok) { setEmail(''); setCap(''); setRole('buyer'); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-4 w-4 text-primary" /> Your Colleagues
        </CardTitle>
        <CardDescription>
          Anyone at your company whose email we have gets access when they sign in. You decide their
          role and how much they may order at once; an empty cap means no cap.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {rows === null ? (
          <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <HubEmptyState title="No colleagues yet" description="Add a colleague by email below." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right">Cap Per Order</TableHead>
                <TableHead className="text-right">Active</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{u.display_name || u.email}</div>
                    {u.display_name && <div className="text-muted-foreground">{u.email}</div>}
                  </TableCell>
                  <TableCell>
                    <Select
                      value={u.role}
                      disabled={busy}
                      onValueChange={(v) => void run('Could not change the role', () =>
                        tradePortalService.setColleague(identity, u.id, { role: v as PortalRole }))}
                    >
                      <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {ROLE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right">
                    <Input
                      className="ml-auto h-8 w-28 text-right tabular-nums"
                      inputMode="decimal"
                      defaultValue={u.spend_limit_per_order ?? ''}
                      placeholder="No cap"
                      disabled={busy}
                      onBlur={(e) => {
                        const next = parseCap(e.target.value);
                        if (next === u.spend_limit_per_order) return;
                        void run('Could not change the cap', () =>
                          tradePortalService.setColleague(identity, u.id, { spendLimit: next }));
                      }}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Switch aria-label="Has access"
                      checked={u.is_active}
                      disabled={busy}
                      onCheckedChange={(checked) => void run('Could not change access', () =>
                        tradePortalService.setColleague(identity, u.id, { isActive: checked }))}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <div className="flex flex-wrap items-end gap-2 border-t border-hairline pt-3">
          <div className="min-w-[200px] flex-1">
            <Input type="email" placeholder="colleague@company.com" value={email}
              onChange={(e) => setEmail(e.target.value)} disabled={busy} />
          </div>
          <Select value={role} onValueChange={(v) => setRole(v as PortalRole)} disabled={busy}>
            <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ROLE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input className="w-28 tabular-nums" inputMode="decimal" placeholder="No cap" value={cap}
            onChange={(e) => setCap(e.target.value)} disabled={busy} />
          <Button variant="outline" onClick={add} disabled={busy || !email.trim()}>
            <UserPlus className="mr-1 h-4 w-4" /> Add Colleague
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
