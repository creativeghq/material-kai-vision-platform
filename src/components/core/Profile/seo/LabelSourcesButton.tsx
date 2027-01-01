import React, { useEffect, useState } from 'react';
import { Loader2, Tags } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { linkAndMapService } from '@/services/seo/linkAndMapService';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';

/** Says what kind of site each cited source is. The price comes first; it asks once per site, ever. */
export const LabelSourcesButton: React.FC<{ websiteId: string; onDone: () => Promise<void> | void }> = ({ websiteId, onDone }) => {
  const { toast } = useToast();
  const [cost, setCost] = useState<{ hosts: number; max_credits: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { linkAndMapService.estimateLabels(websiteId).then(setCost, () => setCost(null)); }, [websiteId]);
  const run = async () => {
    setBusy(true);
    try {
      const r = await linkAndMapService.labelSources(websiteId);
      if (r.warning) toast({ title: 'Some sites were not labelled', description: r.warning, variant: 'destructive' });
      await onDone();
    } catch (e) {
      toast({ title: 'Sites not labelled', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
        {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Tags className="mr-1.5 h-4 w-4" />}Label These Sites
      </Button>
      {cost && cost.max_credits > 0 && <span className="text-xs text-muted-foreground">Up to {formatNumber(cost.max_credits)} credits, charged at the real cost.</span>}
    </div>
  );
};
