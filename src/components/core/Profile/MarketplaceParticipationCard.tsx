import React, { useEffect, useState } from 'react';
import { Send, Store, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { useMarketplaceParticipation } from '@/hooks/useMarketplaceParticipation';
import { marketplaceService } from '@/services/marketplaceService';

/**
 * Owner/admin surface to join & toggle the surplus marketplace. Enabling raises an
 * application → the Operator approves in Admin → Operations → Onboarding → Marketplace. Only an
 * approved + enabled workspace can list/browse; listings are capped at `cap`% over market price.
 */
export const MarketplaceParticipationCard: React.FC = () => {
  const { state, loading, busy, canManage, apply, setEnabled } = useMarketplaceParticipation();
  const [cap, setCap] = useState<number>(20);

  useEffect(() => {
    if (!canManage) return;
    marketplaceService.getMarkupCap().then(setCap).catch((err) => console.warn('[marketplace] cap not read', err));
  }, [canManage]);

  if (!canManage) return null;
  const enabled = state === 'active';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Store className="h-4 w-4" /> Surplus Marketplace</CardTitle>
        <p className="text-xs text-muted-foreground">
          List your excess stock to other businesses and buy theirs. To keep it a genuine deal venue,
          listings are capped at <span className="text-foreground font-medium">{cap}% over the market price</span>
          {' '}(checked automatically when you set a price). The operator takes no commission.
        </p>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : state === null ? (
          <p className="text-sm text-muted-foreground">Your marketplace status could not be read. Reload the page to see it.</p>
        ) : state === 'not_joined' || state === 'declined' ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">
              {state === 'declined' ? 'Your previous application was declined. You can re-apply.' : 'Your workspace is not on the marketplace yet.'}
            </span>
            <Button disabled={busy} onClick={apply}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send />}{state === 'declined' ? 'Re-Apply' : 'Apply to Join'}
            </Button>
          </div>
        ) : state === 'pending' ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-[hsl(var(--accent-text))]">Application pending operator approval.</span>
            <Button variant="outline" disabled={busy} onClick={() => setEnabled(false)}>Withdraw</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm">
              {enabled
                ? <span className="text-[hsl(var(--delta-good))]">Active — you can list &amp; browse the marketplace.</span>
                : <span className="text-muted-foreground">Approved, currently paused.</span>}
            </span>
            <Button variant={enabled ? 'outline' : 'default'} disabled={busy} onClick={() => setEnabled(!enabled)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : enabled ? 'Pause' : 'Enable'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default MarketplaceParticipationCard;
