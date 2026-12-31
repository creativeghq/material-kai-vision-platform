import React, { useState, useEffect } from 'react';
import { X, Calendar, FileText, Package, Check, Loader2, GitBranch, AlertCircle, Timer } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Alert, AlertDescription } from '@/components/core/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { quotesService, QuoteWithItems, Upsell, QuoteUpsell } from '../services/QuotesService';
import { ProjectTimelineModal } from './ProjectTimelineModal';
import { QuoteStatusBadge } from '@/lib/quoteStatus';
import { formatMoney } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';

interface QuoteRequestModalProps {
  quote: QuoteWithItems;
  onClose: () => void;
  onUpdate: () => void;
}

export const QuoteRequestModal: React.FC<QuoteRequestModalProps> = ({
  quote,
  onClose,
  onUpdate,
}) => {
  const { toast } = useToast();
  const [upsells, setUpsells] = useState<Upsell[]>([]);
  const [quoteUpsells, setQuoteUpsells] = useState<QuoteUpsell[]>([]);
  const [loadingUpsells, setLoadingUpsells] = useState(false);
  const [updatingUpsell, setUpdatingUpsell] = useState<string | null>(null);
  const [acceptingQuote, setAcceptingQuote] = useState(false);
  const [showTimelineModal, setShowTimelineModal] = useState(false);

  useEffect(() => {
    loadUpsells();
    loadQuoteUpsells();
  }, [quote.id]);

  const loadUpsells = async () => {
    try {
      const data = await quotesService.getUpsells();
      setUpsells(data.filter(u => u.is_active));
    } catch (error) {
      console.error('Error loading upsells:', error);
    }
  };

  const loadQuoteUpsells = async () => {
    try {
      setLoadingUpsells(true);
      const data = await quotesService.getQuoteUpsells(quote.id);
      setQuoteUpsells(data);
    } catch (error) {
      console.error('Error loading quote upsells:', error);
    } finally {
      setLoadingUpsells(false);
    }
  };

  const handleAcceptUpsell = async (quoteUpsellId: string, accept: boolean) => {
    try {
      setUpdatingUpsell(quoteUpsellId);
      await quotesService.updateUpsellAcceptance(quoteUpsellId, accept);
      toast({
        title: 'Success',
        description: `Upsell ${accept ? 'accepted' : 'rejected'}`,
      });
      await loadQuoteUpsells();
      onUpdate();
    } catch (error) {
      console.error('Error updating upsell:', error);
      toast({
        title: 'Could not update upsell',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setUpdatingUpsell(null);
    }
  };

  const handleAcceptQuote = async () => {
    try {
      setAcceptingQuote(true);

      // Use the acceptQuote method which handles validation and timeline initialization
      const result = await quotesService.acceptQuote(quote.id);

      if (!result.success) {
        toast({
          title: 'Action Required',
          description: result.error || 'Please accept or reject all extras before accepting the quote',
          variant: 'destructive',
        });
        return;
      }

      toast({
        title: 'Quote Accepted!',
        description: 'Your quote has been accepted and the project timeline has been initialized.',
      });

      onUpdate();
      onClose();
    } catch (error) {
      console.error('Error accepting quote:', error);
      toast({
        title: 'Could not accept quote',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setAcceptingQuote(false);
    }
  };

  // Calculate pending upsells for UI feedback
  const pendingUpsellsCount = quoteUpsells.filter(qu => qu.customer_accepted === null).length;
  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <div className="flex items-start justify-between">
            <div>
              <DialogTitle>{quote.name || 'Quote Request'}</DialogTitle>
              <DialogDescription className="mt-1 flex items-center gap-4">
                <span className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" /> Created {formatDate(quote.created_at)}</span>
                {quote.expires_at && (
                  <span className="flex items-center gap-1"><Timer className="h-3.5 w-3.5" /> Expires {formatDate(quote.expires_at)}</span>
                )}
              </DialogDescription>
            </div>
            <QuoteStatusBadge status={quote.status} />
          </div>
        </DialogHeader>

        <div className="space-y-6 mt-4">
          {pendingUpsellsCount > 0 && quote.status !== 'accepted' && quoteUpsells.length > 0 && (
            <Alert className="bg-[hsl(var(--accent-soft))] shadow-none">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                You have {pendingUpsellsCount} extra{pendingUpsellsCount !== 1 ? 's' : ''} pending decision.
                Please accept or reject all extras before accepting the quote.
              </AlertDescription>
            </Alert>
          )}
          <div className="dashboard-card grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Package className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Items</p>
                <p className="text-sm font-semibold">{quote.items?.length || 0}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <FileText className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Quote</p>
                <p className="text-sm font-semibold truncate">{quote.name || 'Untitled'}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Calendar className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Created</p>
                <p className="text-sm font-semibold">{formatDate(quote.created_at)}</p>
              </div>
            </div>
            {quote.expires_at && (
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <Timer className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Expires</p>
                  <p className="text-sm font-semibold">{formatDate(quote.expires_at)}</p>
                </div>
              </div>
            )}
          </div>

          {quote.notes && (
            <div className="dashboard-card">
              <h3 className="text-lg font-medium tracking-tight mb-2">Notes</h3>
              <p className="text-sm text-muted-foreground whitespace-pre-wrap">{quote.notes}</p>
            </div>
          )}

          {quoteUpsells.length > 0 && (
            <div className="dashboard-card">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-medium tracking-tight">
                  Additional Extras
                  <span className="text-sm font-normal text-muted-foreground ml-2">
                    ({quoteUpsells.length} item{quoteUpsells.length !== 1 ? 's' : ''})
                  </span>
                </h3>
                {quote.status === 'accepted' && (
                  <Badge variant="neutral">
                    Locked
                  </Badge>
                )}
              </div>
              {loadingUpsells ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : (
                <>
                  <div className="grid gap-3">
                    {quoteUpsells.map((quoteUpsell) => {
                      const upsell = upsells.find(u => u.id === quoteUpsell.upsell_id);
                      if (!upsell) return null;

                      const isUpdating = updatingUpsell === quoteUpsell.id;
                      const isAccepted = quoteUpsell.customer_accepted === true;
                      const isRejected = quoteUpsell.customer_accepted === false;
                      const isPending = quoteUpsell.customer_accepted === null;
                      const isLocked = quote.status === 'accepted';

                      return (
                        <div
                          key={quoteUpsell.id}
                          className={`rounded-lg border p-4 ${isPending ? 'border-primary' : 'border-hairline'}`}
                        >
                          <div className="flex items-start justify-between">
                            <div >
                              <div className="flex items-center gap-2 mb-1">
                                <Package className="h-4 w-4 text-muted-foreground" />
                                <h4 className="font-medium">{upsell.name}</h4>
                                {isAccepted && (
                                  <Badge variant="success">Accepted</Badge>
                                )}
                                {isRejected && (
                                  <Badge variant="error">Rejected</Badge>
                                )}
                                {isPending && !isLocked && (
                                  <Badge variant="warning">Pending Decision</Badge>
                                )}
                              </div>
                              {upsell.description && (
                                <p className="text-sm text-muted-foreground mb-2">{upsell.description}</p>
                              )}
                              <div className="font-medium tabular-nums">{formatMoney(upsell.price, 'EUR')}</div>
                            </div>
                            <div className="flex items-center gap-2 ml-4">
                              {isUpdating ? (
                                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                              ) : isLocked ? (
                                <span className="text-sm text-muted-foreground italic">Locked</span>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant={isAccepted ? 'default' : 'outline'}
                                    onClick={() => handleAcceptUpsell(quoteUpsell.id, true)}
                                    disabled={isAccepted}
                                  >
                                    <Check className="h-4 w-4" />
                                    Accept
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant={isRejected ? 'destructive' : 'outline'}
                                    onClick={() => handleAcceptUpsell(quoteUpsell.id, false)}
                                    disabled={isRejected}
                                  >
                                    <X className="h-4 w-4" />
                                    Reject
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {quoteUpsells.some(qu => qu.customer_accepted === true) && (
                    <div className="mt-4 pt-4 border-t border-border">
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-muted-foreground">Accepted Extras Total:</span>
                        <span className="font-medium tabular-nums">
                          {formatMoney(
                            quoteUpsells
                              .filter(qu => qu.customer_accepted === true)
                              .reduce((sum, qu) => {
                                const upsell = upsells.find(u => u.id === qu.upsell_id);
                                return sum + (upsell?.price || 0);
                              }, 0),
                            'EUR',
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-4">
            <Button
              onClick={onClose}
              variant="outline"
            >
              <X className="h-4 w-4" />
              Close
            </Button>
            {quote.status === 'accepted' && (
              <Button
                onClick={() => setShowTimelineModal(true)}
              >
                <GitBranch className="h-4 w-4" />
                View Timeline
              </Button>
            )}
            {quote.status !== 'accepted' && quote.status !== 'rejected' && (
              <Button
                onClick={handleAcceptQuote}
                disabled={acceptingQuote}
              >
                {acceptingQuote ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Accepting...
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    Accept Quote
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>

      {showTimelineModal && (
        <ProjectTimelineModal
          quoteId={quote.id}
          quoteName={quote.name || 'Untitled Quote'}
          onClose={() => setShowTimelineModal(false)}
          isAdmin={false}
        />
      )}
    </Dialog>
  );
};

