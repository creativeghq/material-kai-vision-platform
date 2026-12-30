/** Accounts asking to see a brand. Shown on Network and in Admin → Approvals; granting adds one access line. */
import React, { useCallback, useEffect, useState } from 'react';
import { Check, KeyRound, Loader2, X } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { useToast } from '@/hooks/use-toast';
import { catalogAccessService, ruleLabel, type CatalogAccess } from '@/services/catalogAccessService';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

export const CatalogAccessRequests: React.FC<{ accounts: CatalogAccess[]; onDecided: () => void }> = ({ accounts, onDecided }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const rows = accounts.flatMap((a) => a.requests.map((r) => ({ ...r, account: a.workspace_name })));

  const decide = async (id: string, approve: boolean) => {
    setBusy(id);
    try {
      await catalogAccessService.decide(id, approve);
      toast({ title: approve ? 'Access granted' : 'Request declined' });
      onDecided();
    } catch (e: unknown) {
      toast({ title: 'Failed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4" />Catalog Access Requests</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {rows.length === 0 ? (
          <HubEmptyState title="No requests waiting" description="An account asks from a brand's profile, or when it adds a product you already carry." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Asked For</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.account}</TableCell>
                  <TableCell>{ruleLabel(r)}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(r.requested_at)}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => decide(r.id, true)}>
                        {busy === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Grant
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => decide(r.id, false)}>
                        <X className="h-4 w-4" />Decline
                      </Button>
                    </div>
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

export const CatalogAccessRequestsTab: React.FC = () => {
  const [accounts, setAccounts] = useState<CatalogAccess[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await catalogAccessService.listManaged());
      setError(null);
    } catch (e: unknown) {
      setError(getErrorMessage(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return <p role="alert" className="text-sm text-destructive">The requests could not be loaded: {error}</p>;
  if (!accounts) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  return <CatalogAccessRequests accounts={accounts} onDecided={() => void load()} />;
};
