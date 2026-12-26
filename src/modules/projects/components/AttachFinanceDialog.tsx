/** Pick an unattached invoice or supplier bill for this project. Attaching only stamps project_id. */
import React, { useCallback, useEffect, useState } from 'react';
import { foldForSearch } from '@/components/core/filters/types';
import { formatDate } from '@/utils/datetime';
import { humanizeLabel } from '@/utils/humanize';
import { Input } from '@/components/core/ui/input';
import { X, Loader2, RefreshCw } from 'lucide-react';
import { formatMoney } from '@/utils/decimal';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { projectsService } from '../services/projectsService';

export const AttachFinanceDialog: React.FC<{
  projectId: string;
  direction: 'receivable' | 'payable';
  onClose: () => void;
  onAttached: () => void;
}> = ({ projectId, direction, onClose, onAttached }) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const needle = foldForSearch(query.trim());
  const shown = candidates.filter((c) => foldForSearch([c.label, c.party, c.total].filter(Boolean).join(' ')).includes(needle));
  const noun = direction === 'receivable' ? 'invoice' : 'supplier bill';

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const { receivables, payables } = await projectsService.listAttachableFinance(projectId);
      setCandidates(direction === 'receivable' ? receivables : payables);
    } catch {
      setFailed(true);
    } finally { setLoading(false); }
  }, [projectId, direction]);
  useEffect(() => { void load(); }, [load]);

  const attach = async (c: any) => {
    setBusy(c.id);
    try {
      await projectsService.setFinanceAttachment(c.kind, c.id, projectId);
      toast({ title: 'Attached' });
      onAttached();
    } catch (err: any) { toast({ title: 'Failed', description: err?.message, variant: 'destructive' }); setBusy(null); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Attach a {noun}</DialogTitle></DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        ) : failed ? (
          <div className="py-4 text-sm text-primary">
            <p>The {noun}s could not be loaded, so we cannot say whether any are unattached.</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void load()}><RefreshCw />Try again</Button>
          </div>
        ) : candidates.length === 0 ? (
          <HubEmptyState
            title={`No unattached ${noun}s found`}
            description={direction === 'receivable'
              ? 'Every invoice for this client is already on a project.'
              : 'Every supplier bill in this workspace is already on a project.'}
          />
        ) : (
          <div className="space-y-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={direction === 'payable' ? 'Search supplier, number or amount…' : 'Search number or amount…'} aria-label={`Search ${noun}s`} />
          {shown.length === 0 && (
            <HubEmptyState variant="filtered" title={`No ${noun}s match`} action={<Button size="sm" variant="outline" onClick={() => setQuery('')}><X className="h-3.5 w-3.5" /> Clear search</Button>} />
          )}
          <div className="max-h-96 overflow-auto rounded-sm border border-hairline divide-y divide-hairline">
            {shown.map((c, i) => (
              <React.Fragment key={`${c.kind}-${c.id}`}>
                {direction === 'payable' && !c.related && (i === 0 || shown[i - 1]?.related) && (
                  <p className="px-3 py-2 text-xs text-muted-foreground bg-surface-sunken">
                    Other unattached bills in this workspace
                  </p>
                )}
                <div className="p-3 flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{[c.party, c.label].filter(Boolean).join(' · ') || 'No number'}</p>
                    <p className="text-xs text-muted-foreground">{[c.issued_at ? formatDate(c.issued_at) : null, humanizeLabel(c.status)].filter(Boolean).join(' · ')}</p>
                  </div>
                  <span className="text-sm tabular-nums">{formatMoney(c.total, c.currency ?? 'EUR')}</span>
                  <Button size="sm" variant="outline" onClick={() => attach(c)} disabled={busy === c.id}>
                    {busy === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Attach'}
                  </Button>
                </div>
              </React.Fragment>
            ))}
          </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
