import { countOf } from '@/utils/countOf';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, GitCompare, PackageX } from 'lucide-react';
import { HubQueueButton } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import {
  applyEdition,
  listEditions,
  listNeedsNewSource,
  type EditionSummary,
  type NeedsNewSource,
} from '@/services/catalogEditionService';

interface Props {
  workspaceId: string;
  onApplied: () => void;
}

export const CatalogEditionsPanel: React.FC<Props> = ({ workspaceId, onApplied }) => {
  const { toast } = useToast();
  const [editions, setEditions] = useState<EditionSummary[]>([]);
  const [needs, setNeeds] = useState<NeedsNewSource[]>([]);
  const [applying, setApplying] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [e, n] = await Promise.all([listEditions(workspaceId), listNeedsNewSource(workspaceId)]);
      setEditions(e);
      setNeeds(n);
    } catch (error) {
      toast({ title: 'Could not load catalogue editions', description: error instanceof Error ? error.message : String(error), variant: 'destructive' });
    }
  }, [workspaceId, toast]);

  useEffect(() => {
    if (workspaceId) void load();
  }, [workspaceId, load]);

  const handleApply = async (edition: EditionSummary) => {
    if (!confirm(`Apply ${countOf(edition.proposed, 'proposed change')}? New products go live, missing ones are retired or flagged, changed ones are updated.`)) return;
    setApplying(edition.documentId);
    try {
      const r = await applyEdition(edition.documentId);
      toast({
        title: 'Edition applied',
        description: `${r.published} published, ${r.updated} updated, ${r.retired} retired, ${r.needs_replacement} need a new source, ${r.kept} kept.`,
      });
      await load();
      onApplied();
    } catch (error) {
      toast({ title: 'Apply failed', description: error instanceof Error ? error.message : String(error), variant: 'destructive' });
    } finally {
      setApplying(null);
    }
  };

  if (editions.length === 0 && needs.length === 0) return null;

  return (
    <>
      {editions.length > 0 && (
        <HubQueueButton
          icon={GitCompare}
          title="Catalogue Editions"
          label="Catalogue Editions"
          count={editions.filter((e) => e.proposed > 0).length}
          note="Nothing changes until you apply an edition."
        >
          <div className="space-y-3">
            {editions.map((e) => (
              <div key={e.documentId} className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3 last:border-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">
                    {e.label ? `${e.label} · ` : ''}{e.filename}
                  </div>
                  <div className="text-xs text-muted-foreground">Replaces {e.supersedesFilename ?? 'an earlier catalogue'}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Badge variant="success">{e.counts.added} added</Badge>
                    <Badge variant="warning">{e.counts.removed} missing</Badge>
                    <Badge variant="info">{e.counts.changed} changed</Badge>
                    <Badge variant="neutral">{e.counts.unchanged} unchanged</Badge>
                  </div>
                </div>
                <Button size="sm" disabled={e.proposed === 0 || applying === e.documentId} onClick={() => void handleApply(e)}>
                  {applying === e.documentId ? <Loader2 className="h-4 w-4 animate-spin" /> : e.proposed === 0 ? 'Nothing to apply' : `Apply ${e.proposed} ${e.proposed === 1 ? 'change' : 'changes'}`}
                </Button>
              </div>
            ))}
          </div>
        </HubQueueButton>
      )}
      {needs.length > 0 && (
        <HubQueueButton icon={PackageX} title="Needs a New Source" label="Needs a New Source" count={needs.length}>
          <p className="mb-4 text-sm text-muted-foreground">
            The manufacturer dropped these in a newer catalogue. Find another supplier or replace them.
          </p>
          {needs.map((p) => (
            <div key={p.id} className="flex items-center justify-between border-b border-hairline py-2 text-sm last:border-b-0">
              <Link to={`/admin/materials-data?productId=${p.id}`} className="hover:underline">{p.name}</Link>
              <span className="text-xs text-muted-foreground">{p.discontinuedOn ?? ''}</span>
            </div>
          ))}
        </HubQueueButton>
      )}
    </>
  );
};
