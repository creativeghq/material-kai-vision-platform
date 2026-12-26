import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Clock, Loader2, CheckCircle, XCircle, FileText, Gift, AlertCircle, Check, X, ShoppingCart, Boxes, Milestone, RotateCcw, CreditCard, Layers, Files } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { financeService, formatMoney } from '@/modules/finance/services/financeService';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { humanizeLabel } from '@/utils/humanize';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { quotesService, QuoteWithItems, QuoteUpsell, QuoteTimeline, QuoteTotals } from '../services/QuotesService';
import { AddProductsSheet } from '../components/AddProductsSheet';
import { QuoteItemsList } from '../components/QuoteItemsList';
import { QuoteSlab } from '../components/QuoteSlab';
import { QuoteApprovalsCard } from '../components/QuoteApprovalsCard';
import { HubEmptyState, HubPanel, HubProperty, HubPropertyList, HubRecordPage } from '@/components/core/hub';
import { cn } from '@/lib/utils';
import { QuoteStatusBadge } from '@/lib/quoteStatus';
import { QuoteDownloadButtons } from '../components/QuoteDownloadButtons';
import { QuoteShareButton } from '../components/QuoteShareButton';
import { QuoteEmailButton } from '../components/QuoteEmailButton';
import { trackQuoteView } from '@/services/quoteAnalyticsService';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { formatDate } from '@/utils/datetime';
import { QuoteOrderProgressCard } from '@/modules/quotes/components/QuoteOrderProgressCard';
import type { QuoteProgress } from '@/modules/quotes/utils/quoteProgress';
import { CustomFieldFactsCard, type SurfaceField } from '@/components/business/custom-fields/CustomFieldFacts';
import { customFieldsService } from '@/services/customFieldsService';
import { useAuth } from '@/contexts/AuthContext';
import { QuoteDocumentsPanel } from '../components/QuoteDocumentsPanel';

/** The quote as its customer sees it. */
export const QuoteDetailCustomerPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [quote, setQuote] = useState<QuoteWithItems | null>(null);
  const [quoteUpsells, setQuoteUpsells] = useState<QuoteUpsell[]>([]);
  const [quoteTimeline, setQuoteTimeline] = useState<QuoteTimeline[]>([]);
  // The DERIVED money. Null means the derivation could not be read — rendered as a dash, never 0.
  const [totals, setTotals] = useState<QuoteTotals | null>(null);
  const [updatingUpsell, setUpdatingUpsell] = useState<string | null>(null);
  const [acceptingQuote, setAcceptingQuote] = useState(false);
  const [submittingQuote, setSubmittingQuote] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [showAddProducts, setShowAddProducts] = useState(false);
  const [openInvoice, setOpenInvoice] = useState<{ id: string; internal_number: string; amount_due: number; currency: string; status: string } | null>(null);
  const [payingNow, setPayingNow] = useState(false);
  const [progress, setProgress] = useState<QuoteProgress | null>(null);
  const [portalFields, setPortalFields] = useState<SurfaceField[]>([]);

  useEffect(() => {
    if (id) {
      loadQuoteDetails();
      trackQuoteView(id, 'customer');
    }
  }, [id]);

  const loadQuoteDetails = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const [quoteData, upsells, timeline, quoteTotals] = await Promise.all([
        quotesService.getQuote(id),
        quotesService.getQuoteUpsells(id),
        quotesService.getQuoteTimeline(id),
        quotesService.getQuoteTotals(id),
      ]);
      setQuote(quoteData);
      customFieldsService.forSurface('quote', id, 'quote_portal')
        .then(setPortalFields)
        .catch((err) => console.error('[QuoteDetailCustomerPage] custom fields failed', err));
      setQuoteUpsells(upsells);
      setQuoteTimeline(timeline);
      setTotals(quoteTotals);

      // Look up an open invoice for this quote so we can render the Pay-now action.
      if (quoteData?.status === 'accepted') {
        void quotesService.getQuoteProgress(id)
          .then(setProgress)
          .catch((err) => console.error('[QuoteDetailCustomerPage] progress failed', err));
        const { data: inv } = await supabase
          .from('invoices')
          .select('id, internal_number, amount_due, currency, status')
          .eq('quote_id', id)
          .in('status', ['issued', 'partially_paid', 'overdue'])
          .order('issued_at', { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();
        if (inv && Number((inv as any).amount_due) > 0) {
          setOpenInvoice(inv as any);
        }
      }
    } catch (error) {
      console.error('Error loading quote:', error);
      toast({
        title: 'Error',
        description: 'Failed to load quote details',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleUpsellDecision = async (quoteUpsellId: string, accepted: boolean) => {
    try {
      setUpdatingUpsell(quoteUpsellId);
      await quotesService.updateUpsellAcceptance(quoteUpsellId, accepted);
      toast({
        title: 'Success',
        description: `Extra ${accepted ? 'accepted' : 'rejected'}`,
      });
      // Reload to get updated extras_total
      await loadQuoteDetails();
    } catch (error) {
      console.error('Error updating upsell:', error);
      toast({
        title: 'Error',
        description: 'Failed to update extra',
        variant: 'destructive',
      });
    } finally {
      setUpdatingUpsell(null);
    }
  };

  const handleResetUpsellDecision = async (quoteUpsellId: string) => {
    try {
      setUpdatingUpsell(quoteUpsellId);
      await quotesService.resetUpsellDecision(quoteUpsellId);
      toast({
        title: 'Decision Reset',
        description: 'You can now reconsider this extra',
      });
      await loadQuoteDetails();
    } catch (error) {
      console.error('Error resetting upsell decision:', error);
      toast({
        title: 'Error',
        description: 'Failed to reset decision',
        variant: 'destructive',
      });
    } finally {
      setUpdatingUpsell(null);
    }
  };

  const handleSubmitQuote = async () => {
    if (!id) return;
    try {
      setSubmittingQuote(true);
      await quotesService.submitQuote(id, quote?.notes || undefined);
      toast({
        title: 'Quote Submitted!',
        description: 'Your quote has been submitted for review. We will prepare a proposal for you.',
      });
      await loadQuoteDetails();
    } catch (error) {
      console.error('Error submitting quote:', error);
      toast({
        title: 'Error',
        description: 'Failed to submit quote. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setSubmittingQuote(false);
    }
  };

  const handleAcceptQuote = async () => {
    if (!id) return;
    try {
      setAcceptingQuote(true);
      const result = await quotesService.acceptQuote(id);

      if (!result.success) {
        toast({
          title: 'Action Required',
          description: result.error || 'Please decide on all extras before accepting the quote',
          variant: 'destructive',
        });
        return;
      }

      toast({
        title: 'Quote Accepted!',
        description: 'Your quote has been accepted and the project timeline has been initialized.',
      });
      await loadQuoteDetails();
    } catch (error) {
      console.error('Error accepting quote:', error);
      toast({
        title: 'Error',
        description: 'Failed to accept quote. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setAcceptingQuote(false);
    }
  };


  const getTimelineStatusIcon = (status: string) => {
    switch (status) {
      case 'completed': return <CheckCircle className="h-5 w-5 text-[hsl(var(--success))]" />;
      case 'in_progress': return <Clock className="h-5 w-5 text-primary" />;
      case 'skipped': return <XCircle className="h-5 w-5 text-muted-foreground" />;
      default: return <Clock className="h-5 w-5 text-muted-foreground" />;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin" />
        </div>
      </div>
    );
  }

  if (!quote) {
    return (
      <div className="min-h-screen p-3 sm:p-6">
        <HubEmptyState
          icon={ShoppingCart}
          title="Quote Not Found"
          description="The requested quote could not be found."
          action={<Button variant="outline" onClick={() => navigate('/quotes')}><ArrowLeft className="h-4 w-4" />All quotes</Button>}
        />
      </div>
    );
  }

  const itemCount = quote.items?.length || quote.total_items || 0;

  // The accepted-extras total comes from `get_quote_totals`, the same derivation the invoice and
  // the admin page read. This page used to run its OWN reduce over the upsells and fall back to a
  // cached `quotes.extras_total`, so the customer and the operator could see different numbers on
  // the same quote (#358 PQ-6).
  const extrasTotal = totals?.extras_total ?? null;
  const showsPrices = quote.status === 'quoted' || quote.status === 'accepted';

  const pendingUpsells = quoteUpsells.filter(u => u.customer_accepted === null || u.customer_accepted === undefined);
  const hasUpsells = quoteUpsells.length > 0;
  const allUpsellsDecided = pendingUpsells.length === 0;
  const canAcceptQuote = quote.status === 'quoted' && (!hasUpsells || allUpsellsDecided);

  const title = quote.name || 'Untitled Quote';

  return (
    <HubRecordPage
        icon={ShoppingCart}
        title={title}
        subtitle={`Created ${formatDate(quote.created_at)} · Expires ${formatDate(quote.expires_at)}`}
        breadcrumbs={[{ label: 'Quotes', to: '/quotes' }, { label: title }]}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setSaveTemplateOpen(true)}>
              <Layers className="h-4 w-4" /> Save as template
            </Button>
            {quote.status === 'draft' && (
              <Button
                onClick={handleSubmitQuote}
                disabled={submittingQuote || (quote.items?.length || 0) === 0}
                variant="outline" size="sm"
              >
                {submittingQuote ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                Submit Quote Request
              </Button>
            )}
            {quote.status === 'quoted' && (
              <Button
                onClick={handleAcceptQuote}
                disabled={!canAcceptQuote || acceptingQuote}
                size="sm"
              >
                {acceptingQuote ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Accept Quote
              </Button>
            )}
            {openInvoice && (
              <Button
                onClick={async () => {
                  try {
                    setPayingNow(true);
                    const successUrl = `${window.location.origin}/quotes/${quote.id}?payment=success`;
                    const cancelUrl = `${window.location.origin}/quotes/${quote.id}?payment=cancelled`;
                    const res = await financeService.payInvoiceAsCustomer(openInvoice.id, { successUrl, cancelUrl });
                    if (res.checkout_url) {
                      window.location.href = res.checkout_url;
                    } else if (res.error) {
                      toast({ title: 'Cannot pay', description: res.error, variant: 'destructive' });
                    }
                  } catch (err: any) {
                    toast({ title: 'Failed', description: err?.message ?? 'Error', variant: 'destructive' });
                  } finally {
                    setPayingNow(false);
                  }
                }}
                disabled={payingNow}
                size="sm"
              >
                {payingNow ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
                Pay {formatMoney(openInvoice.amount_due, openInvoice.currency)} by card
              </Button>
            )}
            {(quote.items?.length || quote.total_items || 0) > 0 && (
              <>
                <QuoteShareButton
                  quoteId={quote.id}
                  enabled={quote.public_share_enabled ?? false}
                  token={quote.public_share_token ?? null}
                  onChange={loadQuoteDetails}
                />
                <QuoteEmailButton quoteId={quote.id} onSent={loadQuoteDetails} />
                <QuoteDownloadButtons
                  quoteId={quote.id}
                  quoteNumber={quote.quote_number}
                  viewContext="customer"
                />
              </>
            )}
          </>
        }
        left={
          <>
            <HubPanel title="Details">
              <HubPropertyList>
                <HubProperty label="Status" layout="inline"><QuoteStatusBadge status={quote.status} /></HubProperty>
                <HubProperty label="Grand Total" layout="inline">
                  <span className="font-semibold tabular-nums">
                    {showsPrices && totals?.grand_total != null ? formatMoney(totals.grand_total, quote.currency) : 'Not priced yet'}
                  </span>
                </HubProperty>
                <HubProperty label="Items" layout="inline">{itemCount}</HubProperty>
                <HubProperty label="Extras" layout="inline">
                  {quoteUpsells.length}
                  {pendingUpsells.length > 0 && <span className="ml-1 text-primary">({pendingUpsells.length} pending)</span>}
                </HubProperty>
                <HubProperty label="Extras Total" layout="inline">
                  <span className="font-medium tabular-nums">{formatMoney(extrasTotal, quote.currency)}</span>
                </HubProperty>
              </HubPropertyList>
            </HubPanel>
            {quote.custom_request_text && (
              <HubPanel title="Custom Request">
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">{quote.custom_request_text}</p>
              </HubPanel>
            )}
          </>
        }
        overlays={
          <>
            <AddProductsSheet
        currency={quote?.currency}
        open={showAddProducts}
        onOpenChange={setShowAddProducts}
        quoteId={quote.id}
        existingProductIds={quote.items?.map(item => item.product_id) || []}
        customerCompanyId={(quote as any).customer_company_id}
        customerContactId={(quote as any).customer_contact_id}
        onProductsAdded={loadQuoteDetails}
      />
      <SaveAsTemplateDialog
        entityType="quote"
        sourceId={quote.id}
        open={saveTemplateOpen}
        onOpenChange={setSaveTemplateOpen}
        defaultTitle={quote.name || undefined}
      />
          </>
        }
    >
        {(quote.status === 'quoted' || quote.status === 'accepted') && <QuoteSlab items={quote.items || []} currency={quote.currency} />}
        {quote.status === 'quoted' && hasUpsells && !allUpsellsDecided && (
          <div role="alert" className="flex gap-2.5 rounded-lg bg-[hsl(var(--accent-soft))] px-4 py-3.5 text-sm leading-relaxed">
            <AlertCircle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-primary" />
            <div>
              <p className="font-medium">Action Required</p>
              Please accept or reject all {pendingUpsells.length} pending extra(s) before you can accept this quote.
              Go to the <strong>Extras</strong> tab to review them.
            </div>
          </div>
        )}
        {progress?.order_id && <QuoteOrderProgressCard progress={progress} />}
        <QuoteApprovalsCard quoteId={quote.id} />
        <CustomFieldFactsCard fields={portalFields} className="mt-2" />

        <Tabs defaultValue="items" className="w-full mt-2">
          <TabsList className="h-auto w-full flex-nowrap justify-start overflow-x-auto bg-transparent p-0">
            <TabsTrigger value="items" className="flex items-center gap-2">
              <Boxes className="h-4 w-4" />
              Items ({itemCount})
            </TabsTrigger>
            <TabsTrigger value="extras" className="flex items-center gap-2">
              <Gift className="h-4 w-4" />
              Extras ({quoteUpsells.length})
            </TabsTrigger>
            <TabsTrigger value="timeline" className="flex items-center gap-2">
              <Milestone className="h-4 w-4" />
              Timeline
            </TabsTrigger>
            <TabsTrigger value="docs" className="flex items-center gap-2">
              <Files className="h-4 w-4" />
              Docs
            </TabsTrigger>
          </TabsList>

          <TabsContent value="items" className="mt-5">
            <QuoteItemsList
              currency={quote.currency}
              items={quote.items || []}
              showAddButton={quote.status === 'draft'}
              onAddProducts={() => setShowAddProducts(true)}
              onUpdateQuantity={quote.status === 'draft' ? async (itemId, quantity) => {
                try {
                  await quotesService.updateItem(itemId, { quantity });
                  await loadQuoteDetails();
                } catch (error) {
                  console.error('Error updating item:', error);
                  toast({
                    title: 'Error',
                    description: 'Failed to update item quantity',
                    variant: 'destructive',
                  });
                }
              } : undefined}
              onUpdateItem={quote.status === 'draft' ? async (itemId, data) => {
                try {
                  await quotesService.updateItem(itemId, data);
                  await loadQuoteDetails();
                } catch (error) {
                  console.error('Error updating item:', error);
                  toast({
                    title: 'Error',
                    description: 'Failed to update item',
                    variant: 'destructive',
                  });
                }
              } : undefined}
              onRemoveItem={async (itemId) => {
                try {
                  await quotesService.removeItem(itemId);
                  await loadQuoteDetails();
                  toast({
                    title: 'Item Removed',
                    description: 'Product removed from quote',
                  });
                } catch (error) {
                  console.error('Error removing item:', error);
                  toast({
                    title: 'Error',
                    description: 'Failed to remove item from quote',
                    variant: 'destructive',
                  });
                }
              }}
              editable={quote.status === 'draft'}
              editPricing={false}
              showPricing={showsPrices}
              totals={totals ? { grandTotal: totals.grand_total, vatRate: quote.vat_rate, pricesIncludeVat: !!quote.show_prices_incl_vat } : undefined}
            />
          </TabsContent>

          <TabsContent value="extras" className="mt-5">
            <div className="dashboard-card p-6">
              <div className="mb-5">
                <h3 className="flex items-center gap-2 text-lg font-medium tracking-tight [&>svg]:text-primary">
                  <Gift className="h-4 w-4" /> Extras & Add-ons
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">Review and accept or reject additional services. Accepted extras will be added to your total.</p>
              </div>
              <div>
                {quoteUpsells.length > 0 ? (
                  <div className="space-y-4">
                    {quoteUpsells.map((qu) => {
                      const price = qu.metadata?.custom_price ?? qu.upsell?.price ?? 0;
                      const quantity = qu.metadata?.quantity ?? 1;
                      const measurement = qu.metadata?.measurement || '';
                      const totalPrice = price * quantity;
                      const isDecided = qu.customer_accepted !== null && qu.customer_accepted !== undefined;
                      const isUpdating = updatingUpsell === qu.id;

                      return (
                        <div
                          key={qu.id}
                          className={cn('rounded-lg border p-4', isDecided ? 'border-hairline' : 'border-primary')}
                        >
                          <div className="flex items-start justify-between">
                            <div className="flex-1">
                              <div className="flex items-center gap-2">
                                <Gift className="h-4 w-4 text-muted-foreground" />
                                <p className="font-medium">{qu.upsell?.name || 'Unknown Extra'}</p>
                                <Badge variant={!isDecided ? 'warning' : qu.customer_accepted ? 'success' : 'error'}>
                                  {!isDecided ? 'Pending Decision' : qu.customer_accepted ? 'Accepted' : 'Rejected'}
                                </Badge>
                              </div>
                              {qu.upsell?.description && (
                                <p className="text-sm text-muted-foreground mt-1 ml-6">{qu.upsell.description}</p>
                              )}
                              <div className="flex items-center gap-4 mt-2 ml-6 text-sm">
                                <span className="font-semibold tabular-nums">€{price.toFixed(2)}</span>
                                {quantity > 1 && <span className="text-muted-foreground">× {quantity}</span>}
                                {measurement && <span className="text-muted-foreground">{measurement}</span>}
                                {quantity > 1 && (
                                  <span className="font-semibold tabular-nums">= €{totalPrice.toFixed(2)}</span>
                                )}
                              </div>
                            </div>

                            {/* Accept/Reject Buttons - only show when quote is not finalized */}
                            {quote.status !== 'accepted' && quote.status !== 'rejected' && (
                              <div className="flex items-center gap-2 ml-4">
                                {/* If already decided, show reset button only */}
                                {isDecided ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleResetUpsellDecision(qu.id)}
                                    disabled={isUpdating}
                                  >
                                    {isUpdating ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <>
                                        <RotateCcw className="h-4 w-4" />
                                        Change
                                      </>
                                    )}
                                  </Button>
                                ) : (
                                  /* Show accept/reject buttons when not yet decided */
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleUpsellDecision(qu.id, false)}
                                      disabled={isUpdating}
                                    >
                                      {isUpdating ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <>
                                          <X className="h-4 w-4" />
                                          Reject
                                        </>
                                      )}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleUpsellDecision(qu.id, true)}
                                      disabled={isUpdating}
                                    >
                                      {isUpdating ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <>
                                          <Check className="h-4 w-4" />
                                          Accept
                                        </>
                                      )}
                                    </Button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Summary */}
                    <div className="mt-6 pt-4 border-t">
                      <div className="flex justify-between items-center">
                        <span className="text-muted-foreground">Accepted Extras Total:</span>
                        <span className="text-2xl font-medium tabular-nums">{formatMoney(extrasTotal, quote.currency)}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">No extras added to this quote</p>
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="timeline" className="mt-5">
            <div className="dashboard-card p-6">
              <div className="mb-5">
                <h3 className="flex items-center gap-2 text-lg font-medium tracking-tight [&>svg]:text-primary">
                  <Milestone className="h-4 w-4" /> Project Timeline
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">Track the progress of your quote</p>
              </div>
              {quoteTimeline.length > 0 ? (
                <div className="space-y-4">
                  {quoteTimeline.map((step, index) => (
                    <div key={step.id} className="flex items-start gap-4">
                      <div className="flex flex-col items-center">
                        {getTimelineStatusIcon(step.status)}
                        {index < quoteTimeline.length - 1 && (
                          <div className="w-0.5 h-8 bg-border mt-2" />
                        )}
                      </div>
                      <div className="flex-1 pb-4">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-sm">{step.timeline_step?.name || 'Step'}</p>
                          {(step as any).quote_item && (
                            <Badge variant="secondary" className="text-[10px] font-normal">
                              {(step as any).quote_item.product?.name || (step as any).quote_item.custom_product_name || 'Product'}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {step.timeline_step?.description}
                        </p>
                        {step.notes && (
                          <p className="text-xs text-foreground mt-1 bg-muted/50 rounded px-2 py-1">{step.notes}</p>
                        )}
                        <Badge className="mt-2" variant={step.status === 'completed' ? 'success' : step.status === 'in_progress' ? 'warning' : 'neutral'}>
                          {humanizeLabel(step.status)}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground text-center py-8">
                  Timeline not yet initialized for this quote
                </p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="docs" className="mt-5">
            {quote.workspace_id && (
              <QuoteDocumentsPanel quoteId={quote.id} workspaceId={quote.workspace_id} readOnly={quote.user_id !== user?.id} />
            )}
          </TabsContent>
        </Tabs>
    </HubRecordPage>
  );
};

export default QuoteDetailCustomerPage;

