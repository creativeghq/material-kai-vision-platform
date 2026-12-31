import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Loader2, Download, ExternalLink, FileText, CheckCircle2, PenLine, Check, Clock, Ban, Mail, Phone, Globe,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { computeTotalsBreakdown, totalsRows } from '@/modules/quotes/utils/quoteTotals';
import { partsNotInName } from '@/modules/finance/invoice-templates/lineName';
import { financeService, type PublicPaymentProof } from '@/modules/finance/services/financeService';
import { PublicPaymentPanel, payInfoFromResponse, type PayInfo } from '@/modules/finance/components/PublicPaymentPanel';
import { pctLabel } from '@/modules/finance/utils/payChoices';
import { formatMoney as money } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';
import { safeHref } from '@/utils/safeUrl';
import { CustomFieldFactList, CustomFieldFactsCard, type SurfaceField } from '@/components/business/custom-fields/CustomFieldFacts';
import { CustomerFieldsForm, type CustomerFormField } from '@/components/business/custom-fields/CustomerFieldsForm';
import { parseEdgeError } from '@/utils/edgeError';
import { useToast } from '@/hooks/use-toast';
import { HubIconTile, HubLead, HubMaterialImage } from '@/components/core/hub';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { PublicBillingDetailsCard, type BillingParty } from '@/modules/quotes/components/PublicBillingDetailsCard';
import { QuoteOrderProgressCard, QuoteTimelineCard, type CustomerQuoteProgress, type CustomerTimelineStep } from '@/modules/quotes/components/QuoteOrderProgressCard';

const ProductLab = lazy(() => import('@/components/features/labs/ProductLab').then((m) => ({ default: m.ProductLab })));

// /q/:token — the public page of a shared quote: review, sign, then pay, all in one place.

interface PublicQuoteItem {
  id: string;
  name: string;
  sku: string | null;
  image_url?: string | null;
  unit?: string | null;
  quantity: number;
  selected_size: string | null;
  selected_color: string | null;
  variant_label?: string | null;
  room: string | null;
  dimensions: string | null;
  unit_price: number | null;
  discounted_price: number | null;
  line_total: number | null;
  labs?: Array<{ slug: string; fields: Record<string, unknown> }>;
}

interface QuoteLab { slug: string; title: string; metadata: unknown }

interface PublicQuote {
  id: string;
  name: string | null;
  quote_number: string | null;
  status: string;
  can_accept?: boolean;
  signed_by: string | null;
  signed_at: string | null;
  currency: string;
  subtotal: number | null;
  vat_rate: number | null;
  vat_amount: number | null;
  grand_total: number | null;
  extras_total: number | null;
  cash_discount_pct: number | null;
  prices_include_vat?: boolean;
  expires_at: string | null;
  created_at: string | null;
  client_name: string | null;
  client_email?: string | null;
  customer_fields?: SurfaceField[];
  custom_fields?: SurfaceField[];
  customer_form?: CustomerFormField[];
  notes?: string | null;
  terms?: string | null;
  items: PublicQuoteItem[];
  labs?: QuoteLab[];
  version_hash?: string;
}

interface QuoteSeller {
  name: string;
  logo_url: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
}

interface QuoteDocumentLink {
  title: string;
  file_name: string;
  url: string | null;
  error: string | null;
  /** Public knowledge-base page of the document, when it has one. */
  kb_slug?: string | null;
}

interface IssuedDocument {
  kind: 'invoice' | 'receipt';
  number: string;
  status: string;
  total: number | null;
  amount_due?: number | null;
  currency: string;
  issued_at: string | null;
  pdf_url: string | null;
}

interface Payable {
  pay_token: string;
  number: string;
  currency: string;
  total: number;
  amount_due: number;
  deposit_pct: number | null;
  deposit_amount: number | null;
}


type BadgeVariant = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const STATUS_TAG: Record<string, { label: string; variant: BadgeVariant }> = {
  draft: { label: 'Draft', variant: 'neutral' },
  submitted: { label: 'Awaiting Your Approval', variant: 'info' },
  quoted: { label: 'Awaiting Your Approval', variant: 'info' },
  accepted: { label: 'Accepted', variant: 'success' },
  rejected: { label: 'Declined', variant: 'error' },
  expired: { label: 'Expired', variant: 'warning' },
  superseded: { label: 'Replaced', variant: 'neutral' },
};

interface BillingState {
  required: boolean;
  prefill: { name: string | null; email: string | null } | null;
}

const STEPS = ['Review', 'Sign & Accept', 'Payment', 'Delivery', 'Completed'];
const STEPS_WITH_BILLING = ['Review', 'Sign & Accept', 'Billing Details', 'Payment', 'Delivery', 'Completed'];

/** Where the customer is: `done` steps are behind them, the next one is current. */
function StepTrack({ done, steps }: { done: number; steps: string[] }) {
  return (
    <ol className="flex gap-1 overflow-x-auto text-sm">
      {steps.map((label, i) => {
        const state = i < done ? 'done' : i === done ? 'current' : 'todo';
        return (
          <li key={label} className="min-w-[7rem] flex-1" aria-current={state === 'current' ? 'step' : undefined}>
            <span
              aria-hidden="true"
              className={`block h-3 rounded-[2px] ${state === 'todo' ? 'bg-[hsl(var(--track))]' : state === 'current' ? 'bg-[hsl(var(--accent-text)/0.45)]' : 'bg-[hsl(var(--accent-text))]'}`}
            />
            <span className={`mt-2 flex items-center gap-1.5 ${state === 'current' ? 'font-semibold' : 'text-muted-foreground'}`}>
              {state === 'done' && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}{label}
              {state === 'done' && <span className="sr-only">, done</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function itemMeta(it: PublicQuoteItem): string[] {
  const parts = partsNotInName(
    it.name,
    it.variant_label ? it.variant_label.split(' · ') : [it.selected_size, it.selected_color],
  );
  return [it.sku, it.room, ...parts, it.dimensions].filter(Boolean) as string[];
}

function itemImage(it: PublicQuoteItem, onOpen: (it: PublicQuoteItem) => void) {
  if (!it.image_url) return <HubMaterialImage className="h-12 w-12 shrink-0 rounded-xs" iconClassName="h-5 w-5" />;
  return (
    <button type="button" onClick={() => onOpen(it)} className="shrink-0 cursor-zoom-in" aria-label={`View ${it.name}`}>
      <img src={it.image_url} alt={it.name} loading="lazy" className="h-12 w-12 rounded-xs bg-tile object-cover" />
    </button>
  );
}

function itemText(it: PublicQuoteItem, onOpen: (it: PublicQuoteItem) => void) {
  const meta = itemMeta(it);
  return (
    <div className="min-w-0 flex-1">
      <button type="button" onClick={() => onOpen(it)} className="text-left font-medium break-words hover:text-primary hover:underline">
        {it.name}
      </button>
      {meta.length > 0 && <div className="text-xs text-muted-foreground mt-0.5 break-words">{meta.join(' · ')}</div>}
      {(it.labs ?? []).length > 0 && (
        <button type="button" onClick={() => onOpen(it)} className="mt-0.5 text-xs text-[hsl(var(--accent-text))] hover:underline">See How It Performs</button>
      )}
    </div>
  );
}

function ItemDialog({ item, labs, currency, onClose }: { item: PublicQuoteItem | null; labs: QuoteLab[]; currency: string; onClose: () => void }) {
  return (
    <Dialog open={item != null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {item && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words">{item.name}</DialogTitle>
            </DialogHeader>
            {item.image_url && (
              <img src={safeHref(item.image_url)} alt={item.name} className="max-h-[60vh] w-full rounded-sm border border-hairline bg-surface-sunken object-contain" />
            )}
            {itemMeta(item).length > 0 && <p className="text-sm text-muted-foreground break-words">{itemMeta(item).join(' · ')}</p>}
            <dl className="grid grid-cols-3 gap-2 border-t border-hairline pt-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Qty</dt>
                <dd className="tabular-nums">{item.quantity}{item.unit ? ` ${item.unit}` : ''}</dd>
              </div>
              <div className="text-right">
                <dt className="text-xs text-muted-foreground">Unit Price</dt>
                <dd className="tabular-nums">{money(item.discounted_price ?? item.unit_price, currency)}</dd>
              </div>
              <div className="text-right">
                <dt className="text-xs text-muted-foreground">Total</dt>
                <dd className="font-semibold tabular-nums">{money(item.line_total, currency)}</dd>
              </div>
            </dl>
            {(item.labs ?? []).map(({ slug, fields }) => {
              const lab = labs.find((l) => l.slug === slug);
              return lab && (
                <section key={slug} className="space-y-3 border-t border-hairline pt-4">
                  <h3 className="text-base font-semibold">{lab.title}</h3>
                  <Suspense fallback={<Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}>
                    <div className="-mx-4 sm:-mx-6"><ProductLab metadata={lab.metadata} product={{ name: item.name, fields, size: item.selected_size }} /></div>
                  </Suspense>
                  <a href={`/knowledge-base/${slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm text-[hsl(var(--accent-text))] hover:underline">
                    Read the Full Article<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </section>
              );
            })}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function PublicQuotePage() {
  const { token } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [seller, setSeller] = useState<QuoteSeller | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [issuedDoc, setIssuedDoc] = useState<IssuedDocument | null>(null);
  const [documents, setDocuments] = useState<QuoteDocumentLink[]>([]);
  const [payable, setPayable] = useState<Payable | null>(null);
  const [progress, setProgress] = useState<CustomerQuoteProgress | null>(null);
  const [timeline, setTimeline] = useState<CustomerTimelineStep[]>([]);
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [pay, setPay] = useState<{ info: PayInfo; proofs: PublicPaymentProof[] } | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [openItem, setOpenItem] = useState<PublicQuoteItem | null>(null);

  // Stable per-visit session id so repeated downloads from the same visit
  // are attributable to one session in the admin analytics.
  const sessionId = useRef<string>(
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
  );
  const paymentRef = useRef<HTMLDivElement>(null);
  const signRef = useRef<HTMLDivElement>(null);
  const justAccepted = useRef(false);

  const { toast } = useToast();
  const [signerName, setSignerName] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!token) { setLoading(false); setNotFound(true); return; }
    try {
      const { data } = await supabase.functions.invoke('quote-public-share', {
        body: { token, session_id: sessionId.current },
      });
      setQuote(data?.quote ?? null);
      setSeller(data?.seller ?? null);
      setPdfUrl(data?.pdf_url ?? null);
      setIssuedDoc(data?.issued_document ?? null);
      setDocuments(Array.isArray(data?.documents) ? data.documents : []);
      setPayable(data?.payable ?? null);
      setProgress(data?.progress ?? null);
      setTimeline(Array.isArray(data?.timeline) ? data.timeline : []);
      setBilling(data?.billing ?? null);
      setNotFound(!!data?.not_found || !data?.quote);
    } catch {
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!quote) return;
    setSignerName((v) => v || quote.client_name || '');
    setSignerEmail((v) => v || quote.client_email || '');
  }, [quote]);

  // The ways to pay come from the pay token itself, so this page offers exactly what /pay/:token does.
  const payToken = payable?.pay_token ?? null;
  useEffect(() => {
    if (!payToken) { setPay(null); return; }
    let cancelled = false;
    setPayError(null);
    financeService.resolvePayToken(payToken, { infoOnly: true })
      .then((res) => {
        if (cancelled) return;
        if (res.error) { setPayError(res.error); return; }
        if (res.closed || res.already_paid) { setPay(null); return; }
        setPay({ info: payInfoFromResponse(res), proofs: res.proofs ?? [] });
      })
      .catch((e) => { if (!cancelled) setPayError((e as Error)?.message ?? 'The payment options could not be loaded.'); });
    return () => { cancelled = true; };
  }, [payToken]);

  useEffect(() => {
    if (!pay || !justAccepted.current) return;
    justAccepted.current = false;
    paymentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [pay]);

  useEffect(() => {
    if (!billing?.required || quote?.status !== 'accepted' || !justAccepted.current) return;
    justAccepted.current = false;
    paymentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [billing, quote]);

  const handleAccept = async () => {
    if (!signerName.trim()) { setAcceptError('Please enter your name to sign.'); return; }
    setAccepting(true);
    setAcceptError(null);
    try {
      const { data, error } = await supabase.functions.invoke('quote-public-share', {
        body: { token, event: 'accept', signer_name: signerName.trim(), signer_email: signerEmail.trim() || undefined, version_hash: quote?.version_hash },
      });
      if (error) throw new Error((await parseEdgeError(error, 'Could not accept the quote.')).message);
      if (data?.error) throw new Error(data.error);
      justAccepted.current = true;
      await load();
    } catch (e) {
      setAcceptError((e as Error)?.message ?? 'Could not accept the quote.');
    } finally {
      setAccepting(false);
    }
  };

  const saveBillingDetails = async (party: BillingParty) => {
    const { data, error } = await supabase.functions.invoke('quote-public-share', {
      body: { token, event: 'billing_details', party },
    });
    if (error) throw new Error((await parseEdgeError(error, 'Your details could not be saved.')).message);
    if (data?.error) throw new Error(data.error);
    justAccepted.current = true;
    await load();
  };

  const saveCustomerFields = async (values: Record<string, unknown>): Promise<CustomerFormField[]> => {
    const { data, error } = await supabase.functions.invoke('quote-public-share', {
      body: { token, event: 'custom_fields', values },
    });
    if (error) throw new Error((await parseEdgeError(error, 'Your answer could not be saved.')).message);
    return (data?.customer_form ?? []) as CustomerFormField[];
  };

  const handleDownload = async () => {
    if (!pdfUrl) return;
    // Log the public download (best-effort) then open the PDF.
    supabase.functions
      .invoke('quote-public-share', { body: { token, event: 'download', session_id: sessionId.current } })
      .catch(() => {});
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = `quote-${quote?.quote_number || 'document'}.pdf`;
    a.target = '_blank';
    a.click();
  };

  const itemsTotal = useMemo(
    () => (quote?.items ?? []).reduce((s, it) => s + (it.line_total ?? 0), 0),
    [quote],
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (notFound || !quote) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <Card className="dashboard-card p-8 text-center max-w-md space-y-2">
          <h2 className="text-base font-semibold">Quote unavailable</h2>
          <p className="text-sm text-muted-foreground">
            This link is invalid, has been turned off, or the quote no longer exists.
          </p>
        </Card>
      </div>
    );
  }

  const currency = quote.currency || 'EUR';
  // Universal 5-line totals breakdown (Price / Discount / Price after Discount / VAT / Final).
  const breakdown = computeTotalsBreakdown({
    subtotal: quote.subtotal ?? itemsTotal,
    cashDiscountPct: quote.cash_discount_pct,
    vatAmount: quote.vat_amount,
    vatRate: quote.vat_rate,
    grandTotal: quote.grand_total,
  });
  const rows = totalsRows(breakdown, {
    extras: quote.extras_total ? [{ label: 'Extras', value: quote.extras_total }] : [],
  }).map((r) => !quote.prices_include_vat ? r
    : r.kind === 'price' ? { ...r, label: 'Price (Excl. VAT)' }
    : r.kind === 'final' ? { ...r, label: 'Total (Incl. VAT)' } : r)
    .filter((r, _i, all) => !(quote.prices_include_vat && all.every((x) => ['price', 'vat', 'final'].includes(x.kind)) && r.kind !== 'final'));
  const finalRow = rows.find((r) => r.kind === 'final');

  const accepted = quote.status === 'accepted' || !!quote.signed_by;
  const pastValidity = !!quote.expires_at && new Date(quote.expires_at).getTime() < Date.now();
  const expired = !accepted && (quote.status === 'expired' || pastValidity);
  const canAccept = !accepted && !expired && (quote.can_accept ?? ['submitted', 'quoted'].includes(quote.status));
  const paid = accepted && !payable && issuedDoc?.amount_due != null && issuedDoc.amount_due <= 0.005;
  const needsBilling = !!billing?.required;
  const billingNow = accepted && needsBilling;
  const steps = needsBilling ? STEPS_WITH_BILLING : STEPS;
  const paidInFull = progress?.payment_status ? progress.payment_status === 'paid' : paid;
  const delivered = progress?.stage === 'delivered' || progress?.stage === 'completed';
  const stepsDone = !accepted ? 1
    : billingNow ? steps.indexOf('Billing Details')
    : !paidInFull ? steps.indexOf('Payment')
    : !delivered ? steps.indexOf('Delivery')
    : steps.length;
  const tag = expired ? STATUS_TAG.expired : (STATUS_TAG[quote.status] ?? { label: quote.status, variant: 'neutral' as BadgeVariant });
  const partPaid = !!payable && payable.amount_due < payable.total - 0.005;

  const sellerContact = seller && (seller.email || seller.phone) && (
    <p className="text-sm text-muted-foreground">
      Questions? Contact {seller.name}
      {seller.email && <> at <a className="text-primary hover:underline" href={`mailto:${seller.email}`}>{seller.email}</a></>}
      {seller.phone && <>{seller.email ? ' or ' : ' on '}{seller.phone}</>}.
    </p>
  );

  const downloadButtons = pdfUrl && (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={handleDownload}>
        <Download className="h-4 w-4" />
        Download PDF
      </Button>
      <Button variant="ghost" onClick={() => window.open(pdfUrl, '_blank')}>
        <ExternalLink className="h-4 w-4" />
        Open in New Tab
      </Button>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <header>
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center gap-x-6 gap-y-2 px-4 pt-5 sm:px-6">
          {seller?.logo_url
            ? <img src={seller.logo_url} alt={seller.name} className="h-9 max-w-[180px] object-contain" />
            : <span className="font-sans text-base font-semibold">{seller?.name ?? 'Quote'}</span>}
          {seller && (
            <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {seller.logo_url && <span className="font-semibold text-foreground">{seller.name}</span>}
              {seller.website && <span className="inline-flex items-center gap-1"><Globe className="h-3 w-3" />{seller.website}</span>}
              {seller.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{seller.phone}</span>}
              {seller.email && (
                <a href={`mailto:${seller.email}`} className="inline-flex items-center gap-1 hover:text-foreground">
                  <Mail className="h-3 w-3" />{seller.email}
                </a>
              )}
            </div>
          )}
        </div>
      </header>

      <main className={`mx-auto max-w-[1380px] space-y-7 px-4 py-7 sm:px-6 ${canAccept ? 'pb-24 lg:pb-6' : ''}`}>
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <div className="min-w-0 flex-[1_1_20rem]">
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-base text-muted-foreground">
              <FileText className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
              <span>Quote{quote.quote_number ? ` ${quote.quote_number}` : ''}</span>
              <Badge variant={tag.variant}>{tag.label}</Badge>
            </div>
            <h1 className="max-w-[22em] text-balance break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{quote.name || 'Quote'}</h1>
            <CustomFieldFactList fields={quote.customer_fields} className="mt-3 text-sm" />
          </div>
          {downloadButtons}
        </div>

        <HubLead
          lead={{ label: 'Total', value: money(finalRow?.value ?? quote.grand_total, currency) }}
          figures={[
            { label: 'Prepared For', value: quote.client_name || '—' },
            { label: 'Date', value: quote.created_at ? formatDate(quote.created_at) : '—' },
            { label: 'Valid Until', value: quote.expires_at ? formatDate(quote.expires_at) : '—', tone: expired ? 'bad' : 'default' },
          ]}
        />

        <StepTrack done={stepsDone} steps={steps} />

        {accepted && (
          <div ref={paymentRef} className="scroll-mt-4 space-y-4">
            <Card>
              <CardContent className="flex flex-wrap items-center gap-3">
                <HubIconTile icon={CheckCircle2} />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-semibold">
                    {progress?.stage === 'completed' ? 'Order completed — thank you'
                      : delivered ? 'Your order has been delivered'
                      : paidInFull ? 'Accepted and paid in full' : billingNow ? 'Quote accepted — one more step' : 'Quote accepted — thank you'}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {quote.signed_by && <>Signed by {quote.signed_by}</>}
                    {quote.signed_at && <> on {formatDate(quote.signed_at)}</>}
                    {payable && (
                      <> · {partPaid ? 'Outstanding' : 'To pay'} {money(payable.amount_due, payable.currency)} on order {payable.number}</>
                    )}
                  </div>
                </div>
                {issuedDoc && (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <FileText className="h-4 w-4" />
                    <span>
                      {issuedDoc.kind === 'receipt' ? 'Receipt' : 'Invoice'} {issuedDoc.number}
                      {issuedDoc.issued_at && <> · {formatDate(issuedDoc.issued_at)}</>}
                    </span>
                    {issuedDoc.pdf_url && (
                      <Button size="sm" variant="outline" className="gap-2" onClick={() => window.open(issuedDoc.pdf_url!, '_blank')}>
                        <Download className="h-4 w-4" />
                        {issuedDoc.kind === 'receipt' ? 'Download Receipt' : 'Download Invoice'}
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {progress && <QuoteOrderProgressCard progress={progress} />}
            {timeline.length > 0 && <QuoteTimelineCard steps={timeline} />}

            {billingNow && (
              <PublicBillingDetailsCard prefill={billing?.prefill ?? null} onSubmit={saveBillingDetails} />
            )}

            {!billingNow && payable && (
              <div className="grid gap-x-10 gap-y-5 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-w-0">
                  {pay ? (
                    <PublicPaymentPanel key={payable.pay_token} token={payable.pay_token} info={pay.info} initialProofs={pay.proofs} />
                  ) : payError ? (
                    <Card>
                      <CardContent className="space-y-3 text-sm">
                        <p>The payment options could not be loaded here.</p>
                        <p className="text-sm text-muted-foreground">{payError}</p>
                        <Button asChild size="sm" variant="outline">
                          <a href={`/pay/${payable.pay_token}`}><ExternalLink className="h-4 w-4" />Open the Payment Page</a>
                        </Button>
                      </CardContent>
                    </Card>
                  ) : (
                    <Card>
                      <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" /> Loading the ways to pay…
                      </CardContent>
                    </Card>
                  )}
                </div>
                <Card className="self-start">
                  <CardHeader>
                    <CardTitle>What Happens Next</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm text-muted-foreground">
                    <p>
                      Choose how you would like to pay
                      {payable.deposit_amount != null && <> — a deposit of {money(payable.deposit_amount, payable.currency)} ({pctLabel(payable.deposit_pct ?? 0)}) is enough to get started</>}.
                    </p>
                    <p>Once your payment is confirmed we issue your invoice or receipt, and it appears on this page.</p>
                    <p>You can come back to this link at any time to pay or to download your documents.</p>
                    {sellerContact}
                  </CardContent>
                </Card>
              </div>
            )}

            {!billingNow && !payable && !paid && (
              <Card>
                <CardContent className="space-y-1 text-sm">
                  <p>{seller?.name ?? 'The seller'} has been notified and will be in touch about the next steps.</p>
                  {sellerContact}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        <div className="grid gap-x-10 gap-y-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-5">
            {/* Items: a table from sm up; stacked cards on a phone, where four columns crush the description. */}
            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle>Items</CardTitle>
                <CardDescription>{quote.items.length} {quote.items.length === 1 ? 'line' : 'lines'}</CardDescription>
              </CardHeader>
              {quote.items.length === 0 ? (
                <div className="p-6 text-center text-muted-foreground text-sm"><NoneYet>No items on this quote.</NoneYet></div>
              ) : (
                <>
                  <ul className="sm:hidden divide-y divide-hairline">
                    {quote.items.map((it) => (
                      <li key={it.id} className="px-[var(--panel-pad)] py-4 space-y-3">
                        <div className="flex items-start gap-3">
                          {itemImage(it, setOpenItem)}
                          {itemText(it, setOpenItem)}
                        </div>
                        <dl className="grid grid-cols-3 gap-2 text-sm">
                          <div>
                            <dt className="text-xs text-muted-foreground">Qty</dt>
                            <dd className="tabular-nums">{it.quantity}{it.unit ? ` ${it.unit}` : ''}</dd>
                          </div>
                          <div className="text-right">
                            <dt className="text-xs text-muted-foreground">Unit</dt>
                            <dd className="tabular-nums">{money(it.discounted_price ?? it.unit_price, currency)}</dd>
                          </div>
                          <div className="text-right">
                            <dt className="text-xs text-muted-foreground">Total</dt>
                            <dd className="tabular-nums font-medium">{money(it.line_total, currency)}</dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden sm:block table-scroll">
                    <table className="w-full text-sm">
                      <thead className="border-b border-hairline bg-table-head">
                        <tr>
                          <th className="text-left pl-[var(--panel-pad)] pr-4 py-3 text-sm font-semibold">Item</th>
                          <th className="text-right px-4 py-3 text-sm font-semibold w-28">Qty</th>
                          <th className="text-right px-4 py-3 text-sm font-semibold w-28">Unit Price</th>
                          <th className="text-right pl-4 pr-[var(--panel-pad)] py-3 text-sm font-semibold w-32">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {quote.items.map((it) => (
                          <tr key={it.id} className="border-b border-hairline last:border-0 align-top">
                            <td className="pl-[var(--panel-pad)] pr-4 py-3">
                              <div className="flex items-start gap-3">
                                {itemImage(it, setOpenItem)}
                                {itemText(it, setOpenItem)}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">{it.quantity}{it.unit ? ` ${it.unit}` : ''}</td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">{money(it.discounted_price ?? it.unit_price, currency)}</td>
                            <td className="pl-4 pr-[var(--panel-pad)] py-3 text-right tabular-nums whitespace-nowrap font-medium">{money(it.line_total, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>

            <CustomFieldFactsCard fields={quote.custom_fields} />

            <CustomerFieldsForm fields={quote.customer_form ?? []} onSave={saveCustomerFields}
              disabled={['accepted', 'rejected', 'expired', 'superseded'].includes(quote.status)
                || !!(quote.expires_at && new Date(quote.expires_at).getTime() < Date.now())}
              onError={(message) => toast({ title: 'Answer not saved', description: message, variant: 'destructive' })} />

            {(quote.notes?.trim() || quote.terms?.trim()) && (
              <Card>
                <CardContent className="space-y-4 text-sm">
                  {quote.notes?.trim() && (
                    <div className="space-y-1">
                      <h3 className="font-semibold">Notes</h3>
                      <p className="whitespace-pre-line text-muted-foreground">{quote.notes}</p>
                    </div>
                  )}
                  {quote.terms?.trim() && (
                    <div className="space-y-1">
                      <h3 className="font-semibold">Terms &amp; Conditions</h3>
                      <p className="whitespace-pre-line text-muted-foreground">{quote.terms}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {documents.length > 0 && (
              <Card className="overflow-hidden">
                <CardHeader>
                  <CardTitle>Documents</CardTitle>
                  <CardDescription>{accepted ? 'Part of this quote — available here any time.' : 'Part of this quote — please read them before you sign.'}</CardDescription>
                </CardHeader>
                <ul className="divide-y divide-hairline border-t border-hairline text-sm">
                  {documents.map((d) => (
                    <li key={`${d.title}-${d.file_name}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-[var(--panel-pad)] py-3">
                      <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="flex-1 min-w-[10rem] break-words">{d.title}</span>
                      <div className="flex gap-2 ml-auto">
                        {d.kb_slug && (
                          <Button size="sm" variant="ghost" className="gap-2" asChild>
                            <a href={`/knowledge-base/${encodeURIComponent(d.kb_slug)}`} target="_blank" rel="noopener noreferrer">
                              <ExternalLink className="h-4 w-4" />
                              Open Page
                            </a>
                          </Button>
                        )}
                        {d.url ? (
                          <Button size="sm" variant="outline" className="gap-2" asChild>
                            <a href={safeHref(d.url)} target="_blank" rel="noopener noreferrer" download={d.file_name}>
                              <Download className="h-4 w-4" />
                              Download
                            </a>
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">{d.error ?? 'Unavailable'}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>

          <aside className="space-y-4 self-start lg:sticky lg:top-4">
            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle>Summary</CardTitle>
              </CardHeader>
              <dl className="text-sm">
                {rows.map((row, i) => row.kind === 'final' ? (
                  <div key={i} className="flex items-baseline justify-between gap-3 border-t border-hairline bg-surface-sunken px-[var(--panel-pad)] py-3">
                    <dt className="font-semibold">{row.label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(row.value, currency)}</dd>
                  </div>
                ) : (
                  <div key={i} className={`flex justify-between gap-3 px-[var(--panel-pad)] py-2 ${row.kind === 'discount' ? 'text-primary' : 'text-muted-foreground'}`}>
                    <dt>{row.label}</dt>
                    <dd className="tabular-nums">{row.negative ? '− ' : ''}{money(row.value, currency)}</dd>
                  </div>
                ))}
              </dl>
            </Card>

            {canAccept && (
              <Card ref={signRef} className="scroll-mt-4">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><PenLine className="h-4 w-4 text-primary" /> Sign &amp; Accept</CardTitle>
                  <CardDescription>
                    Type your name to sign. Your signature is recorded with a timestamp
                    {needsBilling ? '; next you enter the billing details, then the ways to pay appear.' : ', and the ways to pay appear right after.'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="signer-name" className="text-xs">Full Name</Label>
                    <Input id="signer-name" autoComplete="name" value={signerName} onChange={(e) => setSignerName(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="signer-email" className="text-xs">Email (optional)</Label>
                    <Input id="signer-email" type="email" autoComplete="email" value={signerEmail} onChange={(e) => setSignerEmail(e.target.value)} />
                    <p className="text-sm text-muted-foreground">We send your confirmation here.</p>
                  </div>
                  {acceptError && <div className="text-xs text-destructive">{acceptError}</div>}
                  <Button className="w-full" disabled={accepting || !signerName.trim()} onClick={handleAccept}>
                    {accepting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    Accept {money(finalRow?.value ?? quote.grand_total, currency)}
                  </Button>
                  {sellerContact}
                </CardContent>
              </Card>
            )}

            {!accepted && !canAccept && (
              <Card>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex items-center gap-2 font-semibold">
                    {expired ? <Clock className="h-4 w-4 text-warning" /> : <Ban className="h-4 w-4 text-muted-foreground" />}
                    {expired ? 'This quote has expired' : quote.status === 'draft' ? 'This quote is still being prepared' : 'This quote is closed'}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {expired
                      ? 'Its prices are no longer guaranteed. Ask for an updated quote to go ahead.'
                      : quote.status === 'draft'
                        ? 'You can review it here; it can be accepted once it has been sent to you.'
                        : 'It can no longer be accepted from this page.'}
                  </p>
                  {sellerContact}
                </CardContent>
              </Card>
            )}
          </aside>
        </div>

        <footer className="pt-2 text-center text-sm text-muted-foreground">
          {seller ? `Prepared by ${seller.name}` : 'Shared from Material Kai'}
        </footer>
      </main>

      {canAccept && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 border-t border-hairline bg-card px-4 py-3 lg:hidden">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-muted-foreground">Total</div>
            <div className="text-base font-semibold tabular-nums">{money(finalRow?.value ?? quote.grand_total, currency)}</div>
          </div>
          <Button onClick={() => signRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
            <PenLine className="h-4 w-4" /> Sign &amp; Accept
          </Button>
        </div>
      )}
      <ItemDialog item={openItem} labs={quote.labs ?? []} currency={currency} onClose={() => setOpenItem(null)} />
    </div>
  );
}
