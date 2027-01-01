import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { marketplaceService, type MarketplaceParticipation } from '@/services/marketplaceService';

export type MarketplaceJoinState = 'not_joined' | 'declined' | 'pending' | 'paused' | 'active';

export function marketplaceJoinState(part: Pick<MarketplaceParticipation, 'status' | 'enabled'> | null): MarketplaceJoinState {
  if (!part) return 'not_joined';
  if (part.status === 'approved') return part.enabled ? 'active' : 'paused';
  if (part.status === 'rejected') return 'declined';
  return part.enabled ? 'pending' : 'not_joined';
}

export function useMarketplaceParticipation() {
  const { toast } = useToast();
  const { activeWorkspaceId, workspaceRole } = useWorkspace();
  const canManage = workspaceRole === 'owner' || workspaceRole === 'admin';
  const [state, setState] = useState<MarketplaceJoinState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setState(null);
    if (!activeWorkspaceId) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    marketplaceService.getParticipation(activeWorkspaceId)
      .then((p) => { if (!cancelled) setState(marketplaceJoinState(p)); })
      .catch((err) => { console.warn('[marketplace] membership not read', err); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeWorkspaceId]);

  const run = useCallback(async (
    work: (workspaceId: string) => Promise<MarketplaceParticipation>,
    done: { title: string; description?: string },
    failed: string,
  ) => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    try {
      setState(marketplaceJoinState(await work(activeWorkspaceId)));
      toast(done);
    } catch (err: any) {
      toast({ title: failed, description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }, [activeWorkspaceId, toast]);

  const apply = () => run(
    (ws) => marketplaceService.applyParticipation(ws),
    { title: 'Application submitted', description: 'We will review it shortly and let you know.' },
    'Could not apply',
  );
  const setEnabled = (enabled: boolean) => run(
    (ws) => marketplaceService.setParticipationEnabled(ws, enabled),
    { title: enabled ? 'Marketplace enabled' : 'Marketplace paused' },
    'Could not update',
  );

  return { state, loading, busy, canManage, apply, setEnabled };
}
