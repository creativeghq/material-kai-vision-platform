/** The Detail column of the Expenses inbox, which answers for BOTH halves of one purchase. */
import React from 'react';
import { X } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { inboundService, type InboundDocument, type InboundLinkSummary } from '@/modules/finance/services/inboundService';
import { needsLineDetail } from '@/modules/finance/utils/inboundProvenance';
import { correlationCellLabel } from '@/modules/finance/utils/inboundCorrelation';
import { InboundMatchReviewDialog } from '@/modules/finance/components/InboundMatchReviewDialog';

export const InboundDetailCell: React.FC<{
  doc: InboundDocument;
  /** The best correlation for this document, from `inboundService.linkSummary`. */
  link: InboundLinkSummary | undefined;
  readOnly: boolean;
  onChanged: () => void;
}> = ({ doc, link, readOnly, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = React.useState(false);
  const [reviewing, setReviewing] = React.useState(false);
  const cell = correlationCellLabel(link);

  const needsDetail = (
    <Badge
      variant="warning"
      title="Value-only lines — nothing here can be received to the warehouse or turned into a product until someone says what was on it."
    >
      Needs Detail
    </Badge>
  );

  // No correlation to report: the column falls back to its own two answers.
  if (!cell) return needsLineDetail(doc) ? needsDetail : <span className="text-xs text-muted-foreground/50">—</span>;

  /**
   * The warning STAYS UP unless this correlation is the thing that answers it.
   *
   * A credit note correlating this invoice, or a cited MARK we never received, tells the operator
   * something real and tells them NOTHING about the missing lines. Rendering it in the detail
   * column in place of "Needs detail" silently clears the one flag saying the document still needs
   * a human — 12 live documents were in that state.
   */
  const stillNeedsDetail = needsLineDetail(doc) && !cell.suppliesDetail;
  const warning = stillNeedsDetail ? needsDetail : null;

  // A settled fact: AADE's own declaration, or a link somebody already accepted.
  if (!cell.actionable) {
    return (
      <span className="flex flex-col items-start gap-1">
        {warning}
        <span
          className="cursor-help whitespace-nowrap border-b border-dotted border-muted-foreground/40 text-xs capitalize text-muted-foreground"
          title={cell.title}
        >
          {cell.text}
        </span>
      </span>
    );
  }

  const rule = async (accept: boolean) => {
    if (!link) return;
    setBusy(true);
    try {
      if (accept) await inboundService.confirmLink(link.link_id);
      else await inboundService.rejectLink(link.link_id);
      onChanged();
    } catch (e: any) {
      toast({
        title: accept ? 'Could not link the documents' : 'Could not dismiss the match',
        description: e?.message,
        variant: 'destructive',
      });
    } finally { setBusy(false); }
  };

  // Accepting happens only in the review, where both documents are on screen.
  return (
    <span className="flex flex-col items-start gap-1">
      {warning}
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <button
          type="button"
          onClick={() => setReviewing(true)}
          className="border-b border-dotted border-primary/40 text-xs capitalize text-[hsl(var(--accent-text))] hover:border-solid"
          title={`${cell.title} Click to compare the two documents.`}
        >
          {cell.text}
        </button>
        {!readOnly && (
          <button
            type="button" disabled={busy} onClick={() => void rule(false)}
            aria-label="Dismiss this match"
            className="rounded-sm p-1 text-muted-foreground hover:bg-surface-sunken hover:text-foreground disabled:opacity-50"
            title="No — dismiss this match. It will not be suggested again."
          ><X className="h-3 w-3" aria-hidden="true" /></button>
        )}
      </span>
      {link && reviewing && (
        <InboundMatchReviewDialog
          docId={doc.id}
          link={link}
          open={reviewing}
          onOpenChange={setReviewing}
          readOnly={readOnly}
          onChanged={onChanged}
        />
      )}
    </span>
  );
};
