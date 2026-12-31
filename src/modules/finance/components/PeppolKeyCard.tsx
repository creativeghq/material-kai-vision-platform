import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Network, Plug, Unplug } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';
import { peppolService, type PeppolConnection } from '@/modules/finance/services/peppolService';

export const PeppolKeyCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [conn, setConn] = useState<PeppolConnection | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [entity, setEntity] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const c = await peppolService.connection(workspaceId);
      setConn(c); setEntity(c ? String(c.legal_entity_id) : ''); setLoadError(null);
    } catch (e) { setConn(null); setLoadError(getErrorMessage(e)); }
  }, [workspaceId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (disconnect = false) => {
    setBusy(true);
    try {
      if (disconnect) await peppolService.disconnect(workspaceId);
      else {
        const out = await peppolService.connect(workspaceId, key.trim(), entity.trim());
        if (out.identifiers === 0) toast({ title: 'This business has no Peppol address yet', description: 'Add your VAT number as a Peppol identifier in Storecove, or nobody can send to you.' });
      }
      setKey('');
      toast({ title: disconnect ? 'Peppol disconnected' : 'Peppol connected' });
      await load();
    } catch (e) {
      toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const connected = !!conn?.enabled;
  return (
    <Card className="dashboard-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Network className="h-4 w-4 text-primary" /> Peppol (Storecove)
          {connected ? <Badge variant="success">Connected {conn?.key_hint}</Badge> : <Badge variant="neutral">Not Connected</Badge>}
        </CardTitle>
        <CardDescription>
          Send invoices to companies abroad and receive theirs as structured documents, with no PDF to read. It runs on your own
          Storecove account, which bills you for each document. Use an account that holds only this business.
        </CardDescription>
        {loadError && <p className="text-xs text-destructive">{loadError}</p>}
        {connected && (
          <p className="text-xs text-muted-foreground">
            {[conn?.legal_entity_name, conn?.identifiers.join(', ') || 'No Peppol address yet', conn?.last_received_at ? `Last checked ${formatDate(conn.last_received_at)}` : 'Never checked for documents'].filter(Boolean).join(' · ')}
          </p>
        )}
        {connected && conn?.last_error && <p className="text-xs text-destructive">{conn.last_error}</p>}
      </CardHeader>
      <CardContent className="space-y-3">
        {conn === undefined ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : (
          <>
            <FormGrid cols={2}>
              <FormField label={connected ? 'New API Key' : 'API Key'} htmlFor="peppol-key">
                <Input id="peppol-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
              </FormField>
              <FormField label="Legal Entity ID" htmlFor="peppol-entity" hint="The number Storecove gives your business.">
                <Input id="peppol-entity" inputMode="numeric" value={entity} onChange={(e) => setEntity(e.target.value.replace(/\D/g, ''))} />
              </FormField>
            </FormGrid>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void save()} disabled={busy || key.trim().length < 16 || !entity}>
                {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Plug className="mr-1.5 h-3.5 w-3.5" />} {connected ? 'Replace' : 'Connect'}
              </Button>
              {connected && <Button size="sm" variant="outline" onClick={() => void save(true)} disabled={busy}><Unplug className="mr-1.5 h-3.5 w-3.5" /> Disconnect</Button>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};
