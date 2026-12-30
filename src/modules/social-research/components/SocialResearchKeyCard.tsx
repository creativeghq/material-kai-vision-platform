import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Telescope } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { socialResearchService } from '../socialResearchService';
import { getErrorMessage } from '@/utils/errorText';

type Credential = Awaited<ReturnType<typeof socialResearchService.credential>>;

export const SocialResearchKeyCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const [cred, setCred] = useState<Credential | undefined>(undefined);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setCred(await socialResearchService.credential(workspaceId).catch(() => null));
  }, [workspaceId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (disconnect = false) => {
    setBusy(true);
    try {
      if (disconnect) await socialResearchService.disconnect(workspaceId);
      else await socialResearchService.saveKey(workspaceId, key.trim());
      setKey('');
      toast({ title: disconnect ? 'ScrapeCreators key disconnected' : 'ScrapeCreators key connected' });
      await load();
    } catch (e) {
      toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const connected = !!cred?.enabled;
  return (
    <Card className="dashboard-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Telescope className="h-4 w-4 text-primary" /> ScrapeCreators (Social Research)
          {connected ? <Badge variant="success">Connected {cred?.key_hint}</Badge> : <Badge variant="neutral">Not connected</Badge>}
        </CardTitle>
        <CardDescription>
          Social Research reads public TikTok and Instagram posts through your own ScrapeCreators account, so the
          searches are billed by ScrapeCreators to you and there is no shared key. Create a key at
          scrapecreators.com and paste it here. Breaking a post down and analysing its comments also use platform credits.
        </CardDescription>
        {connected && cred?.credits_remaining != null && (
          <p className="text-xs text-muted-foreground">{cred.credits_remaining.toLocaleString()} ScrapeCreators credits left when the key was last checked.</p>
        )}
        {connected && cred?.last_error && <p className="text-xs text-destructive">{cred.last_error}</p>}
      </CardHeader>
      <CardContent className="space-y-3">
        {cred === undefined ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="scrapecreators-key" className="text-xs">{connected ? 'Replace the API key' : 'ScrapeCreators API key'}</Label>
              <Input id="scrapecreators-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void save()} disabled={busy || key.trim().length < 16}>
                {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} {connected ? 'Replace' : 'Connect'}
              </Button>
              {connected && <Button size="sm" variant="outline" onClick={() => void save(true)} disabled={busy}>Disconnect</Button>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};
