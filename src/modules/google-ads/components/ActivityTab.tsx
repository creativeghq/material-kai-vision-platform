import React, { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';

import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';
import { formatDate } from '@/utils/datetime';

import { errorSentence, googleAdsService, type GoogleAdsChangeLogEntry } from '../services/googleAdsService';
import { LoadError, LoadingBlock, type GoogleAdsTabContext } from './shared';

const STATUS: Record<GoogleAdsChangeLogEntry['status'], { label: string; variant: 'success' | 'error' | 'warning' }> = {
  applied: { label: 'Applied', variant: 'success' },
  failed: { label: 'Failed', variant: 'error' },
  unknown: { label: 'Unknown', variant: 'warning' },
};

const NETWORK: Record<GoogleAdsChangeLogEntry['network'], string> = { google: 'Google', meta: 'Facebook & Instagram', limit: 'All Networks' };

export const ActivityTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const { user } = useAuth();
  const [rows, setRows] = useState<GoogleAdsChangeLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await googleAdsService.listChangeLog(ctx.workspaceId));
    } catch (e) {
      setError(errorSentence(e));
    } finally {
      setLoading(false);
    }
  }, [ctx.workspaceId]);

  useEffect(() => { void load(); }, [load]);

  if (loading) return <LoadingBlock text="Loading activity" />;
  if (error) return <Card><LoadError what="the activity log" message={error} onRetry={() => { void load(); }} /></Card>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity</CardTitle>
        <CardDescription>Every change this workspace sent to an ad network, from this page or from the agent, and what came back.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {rows.length === 0 ? (
          <HubEmptyState
            icon={History}
            title="No changes yet"
            description="A launch, a budget edit, a pause or a new negative keyword is recorded here with its outcome."
            action={<Button variant="outline" onClick={() => ctx.goToTab('overview')}>Open Overview</Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Network</TableHead>
                <TableHead>Change</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const status = STATUS[row.status] ?? STATUS.unknown;
                return (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDate(row.created_at, { withTime: true })}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className="mr-1.5">{row.actor_user_id && row.actor_user_id === user?.id ? 'You' : row.actor_user_id ? 'Teammate' : '—'}</span>
                      <Badge variant={row.source === 'agent' ? 'info' : 'neutral'}>{row.source === 'agent' ? 'Agent' : 'UI'}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{NETWORK[row.network] ?? '—'}</TableCell>
                    <TableCell className="min-w-64">{row.summary}</TableCell>
                    <TableCell><Badge variant={status.variant}>{status.label}</Badge></TableCell>
                    <TableCell className="max-w-sm text-xs text-muted-foreground">{row.error ?? '—'}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};
