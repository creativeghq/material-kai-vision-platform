/** On a brand's profile: ask for its products when this account's catalog access does not include them. */
import React, { useEffect, useState } from 'react';
import { Check, Clock, KeyRound, Loader2 } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { catalogAccessService, type CatalogAccess, type CatalogRule } from '@/services/catalogAccessService';

export const RequestFactoryAccessButton: React.FC<{ brand: string | null; show: boolean }> = ({ brand, show }) => {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [access, setAccess] = useState<CatalogAccess | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAccess(null);
    setAsked(false);
    if (!show || !brand || !activeWorkspaceId) return;
    let live = true;
    catalogAccessService.get(activeWorkspaceId)
      .then((a) => { if (live) setAccess(a); })
      .catch((e: unknown) => console.warn('catalog access unread', e));
    return () => { live = false; };
  }, [show, activeWorkspaceId, brand]);

  if (!show || !brand || !access || !activeWorkspaceId) return null;
  const covers = (r: CatalogRule) => (r.factory_name ?? '').trim().toLowerCase() === brand.trim().toLowerCase();

  if (access.catalog_access === 'operator_catalog' || access.rules.some(covers)) {
    return <Badge variant="success" className="gap-1"><Check className="h-3 w-3" />In your catalog</Badge>;
  }
  if (asked || access.requests.some(covers)) {
    return <Badge variant="neutral" className="gap-1"><Clock className="h-3 w-3" />Access requested</Badge>;
  }

  const request = async () => {
    setBusy(true);
    try {
      await catalogAccessService.request(activeWorkspaceId, brand);
      setAsked(true);
      toast({ title: 'Access requested', description: `Asked for ${brand}.` });
    } catch (e: unknown) {
      toast({ title: 'Request failed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" size="sm" onClick={request} disabled={busy}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}Request catalog access
    </Button>
  );
};
