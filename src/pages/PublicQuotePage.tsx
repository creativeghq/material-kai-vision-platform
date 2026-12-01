import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Loader2, Download, ExternalLink, FileText, CheckCircle2, PenLine, CreditCard } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { computeTotalsBreakdown, totalsRows } from '@/modules/quotes/utils/quoteTotals';
import { partsNotInName } from '@/modules/finance/invoice-templates/lineName';

/**
 * /q/:token — public, unauthenticated viewer for a shared quote.
 *
 * Fetches a sanitized quote summary + a fresh signed PDF URL via the
 * `quote-public-share` edge function, which validates the token, enforces
 * `public_share_enabled`, and logs the view (and downloads) as
 * `quote_analytics_events` rows with view_context='public' so admins see
 * external engagement on /quotes/manage/:id → Analytics.
 */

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
}

interface PublicQuote {
  id: string;
  name: string | null;
  quote_number: string | null;
  status: string;
  signed_by: string | null;
  signed_at: string | null;
  currency: string;
  subtotal: number | null;
  vat_rate: number | null;
  vat_amount: number | null;
  grand_total: number | null;
  extras_total: number | null;
  cash_discount_pct: number | null;
  prices_vat_inclusive: boolean | null;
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
  currency: string;
  issued_at: string | null;
  pdf_url: string | null;
}

import { formatMoney as money } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';
import { safeHref } from '@/utils/safeUrl';
import { CustomFieldFactList, CustomFieldFactsCard, type SurfaceField } from '@/components/business/custom-fields/CustomFieldFacts';
import { CustomerFieldsForm, type CustomerFormField } from '@/components/business/custom-fields/CustomerFieldsForm';
import { parseEdgeError } from '@/utils/edgeError';
import { useToast } from '@/hooks/use-toast';

function itemImage(it: PublicQuoteItem) {
  if (!it.image_url) return null;
  return (
    <a href={safeHref(it.image_url)} target="_blank" rel="noreferrer" className="shrink-0">
      <img src={it.image_url} alt={it.name} loading="lazy" className="h-20 w-20 rounded-sm border border-hairline object-cover bg-surface-sunken" />
    </a>
  );
}

function itemText(it: PublicQuoteItem) {
  const parts = partsNotInName(
    it.name,
    it.variant_label ? it.variant_label.split(' · ') : [it.selected_size, it.selected_color],
  );
  const meta = [it.sku, it.room, ...parts, it.dimensions].filter(Boolean) as string[];
  return (
    <div className="min-w-0 flex-1">
      <div className="font-medium break-words">{it.name}</div>
      {meta.length > 0 && <div className="text-xs text-muted-foreground mt-0.5 break-words">{meta.join(' · ')}</div>}
    </div>
  );
}

export default function PublicQuotePage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [seller, setSeller] = useState<QuoteSeller | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [issuedDoc, setIssuedDoc] = useState<IssuedDocument | null>(null);
  const [documents, setDocuments] = useState<QuoteDocumentLink[]>([]);
  const [payable, setPayable] = useState<{
    pay_token: string; number: string; currency: string;
    total: number; amount_due: number; deposit_pct: number | null; deposit_amount: number | null;
    beneficiary?: string | null;
    bank_accounts?: Array<{ name: string; kind: string; iban: string | null; account_ref: string | null }>;
  } | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Stable per-visit session id so repeated downloads from the same visit
  // are attributable to one session in the admin analytics.
  const sessionId = useRef<string>(
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
  );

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

  const handleAccept = async () => {
    if (!signerName.trim()) { setAcceptError('Please enter your name to sign.'); return; }
    setAccepting(true);
    setAcceptError(null);
    try {
      const { data, error } = await supabase.functions.invoke('quote-public-share', {
        body: { token, event: 'accept', signer_name: signerName.trim(), signer_email: signerEmail.trim() || undefined },
      });
      if (error || data?.error) throw new Error(data?.error || 'Could not accept the quote.');
      await load();
    } catch (e) {
      setAcceptError((e as Error)?.message ?? 'Could not accept the quote.');
    } finally {
      setAccepting(false);
    }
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
  });

  return (
    <div className="min-h-screen bg-background py-8 px-4">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Seller branding (white-label) */}
        {seller && (
          <div className="flex items-center gap-3 pb-1 border-b border-white/10">
            {seller.logo_url
              ? <img src={seller.logo_url} alt={seller.name} className="h-9 max-w-[160px] object-contain" />
              : <span className="text-base font-semibold">{seller.name}</span>}
            <div className="ml-auto text-right text-[11px] text-muted-foreground leading-tight">
              {seller.logo_url && <div className="font-medium text-foreground">{seller.name}</div>}
              {seller.website && <div>{seller.website}</div>}
              {seller.phone && <div>{seller.phone}</div>}
            </div>
          </div>
        )}

        {/* Header */}
        <div className="flex items-center gap-2 flex-wrap">
          <FileText className="h-5 w-5 text-primary" />
          <h1 className="text-lg font-semibold">{quote.name || 'Quote'}</h1>
          {quote.quote_number && (
            <span className="text-[11px] font-mono text-muted-foreground bg-white/5 px-2 py-0.5 rounded-full">
              {quote.quote_number}
            </span>
          )}
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground bg-white/5 px-2 py-0.5 rounded-full ml-auto">
            {quote.status}
          </span>
        </div>

        {(quote.client_name || quote.created_at) && (
          <div className="text-xs text-muted-foreground flex items-center gap-4 flex-wrap">
            {quote.client_name && <span>Prepared for {quote.client_name}</span>}
            {quote.created_at && <span>Created {formatDate(quote.created_at)}</span>}
            {quote.expires_at && <span>Valid until {formatDate(quote.expires_at)}</span>}
          </div>
        )}
        <CustomFieldFactList fields={quote.customer_fields} className="text-xs" />

        {/* Issued-document indicator: the quote has been turned into a real invoice/receipt. */}
        {issuedDoc && (
          <div className="flex items-center gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 flex-wrap">
            <FileText className="h-4 w-4 text-emerald-400 shrink-0" />
            <div className="text-sm">
              <span className="font-medium">
                {issuedDoc.kind === 'receipt' ? 'Receipt' : 'Invoice'} {issuedDoc.number} issued
              </span>
              {issuedDoc.total != null && (
                <span className="text-muted-foreground"> · {money(issuedDoc.total, issuedDoc.currency)}</span>
              )}
              {issuedDoc.issued_at && (
                <span className="text-muted-foreground"> · {formatDate(issuedDoc.issued_at)}</span>
              )}
            </div>
            {issuedDoc.pdf_url && (
              <Button size="sm" variant="outline" className="gap-2 ml-auto" onClick={() => window.open(issuedDoc.pdf_url!, '_blank')}>
                <Download className="h-4 w-4" />
                {issuedDoc.kind === 'receipt' ? 'Download receipt' : 'Download invoice'}
              </Button>
            )}
          </div>
        )}

        {/* Items: a table from sm up; stacked cards on a phone, where four columns crush the description. */}
        <Card className="dashboard-card border border-white/10 overflow-hidden">
          {quote.items.length === 0 ? (
            <div className="p-6 text-center text-muted-foreground text-sm">No items on this quote.</div>
          ) : (
            <>
              <ul className="sm:hidden divide-y divide-hairline">
                {quote.items.map((it) => (
                  <li key={it.id} className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      {itemImage(it)}
                      {itemText(it)}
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
                  <thead className="bg-white/5 border-b border-white/10">
                    <tr>
                      <th className="text-left font-medium text-muted-foreground p-3">Item</th>
                      <th className="text-right font-medium text-muted-foreground p-3 w-28">Qty</th>
                      <th className="text-right font-medium text-muted-foreground p-3 w-28">Unit</th>
                      <th className="text-right font-medium text-muted-foreground p-3 w-32">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quote.items.map((it) => (
                      <tr key={it.id} className="border-b border-hairline last:border-0 align-top">
                        <td className="p-3">
                          <div className="flex items-start gap-3">
                            {itemImage(it)}
                            {itemText(it)}
                          </div>
                        </td>
                        <td className="p-3 text-right tabular-nums whitespace-nowrap">{it.quantity}{it.unit ? ` ${it.unit}` : ''}</td>
                        <td className="p-3 text-right tabular-nums whitespace-nowrap">{money(it.discounted_price ?? it.unit_price, currency)}</td>
                        <td className="p-3 text-right tabular-nums whitespace-nowrap font-medium">{money(it.line_total, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>

        {/* Totals — universal 5-line breakdown */}
        <div className="flex justify-end">
          <div className="w-64 space-y-2 text-sm">
            {rows.map((row, i) => row.kind === 'final' ? (
              <div key={i} className="flex justify-between border-t border-white/10 pt-2">
                <span className="font-semibold">{row.label}</span>
                <span className="font-bold text-base">{money(row.value, currency)}</span>
              </div>
            ) : (
              <div key={i} className={`flex justify-between ${row.kind === 'discount' ? 'text-primary' : 'text-muted-foreground'}`}>
                <span>{row.label}</span>
                <span>{row.negative ? '− ' : ''}{money(row.value, currency)}</span>
              </div>
            ))}
          </div>
        </div>

        <CustomFieldFactsCard fields={quote.custom_fields} />

        <CustomerFieldsForm fields={quote.customer_form ?? []} onSave={saveCustomerFields}
          disabled={['accepted', 'rejected', 'expired', 'superseded'].includes(quote.status)}
          onError={(message) => toast({ title: 'Answer not saved', description: message, variant: 'destructive' })} />

        {(quote.notes?.trim() || quote.terms?.trim()) && (
          <Card className="dashboard-card border border-hairline p-4 space-y-4 text-sm">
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
          </Card>
        )}

        {documents.length > 0 && (
          <Card className="dashboard-card border border-hairline p-4 space-y-3 text-sm">
            <h3 className="font-semibold">Documents</h3>
            <ul className="divide-y divide-hairline">
              {documents.map((d) => (
                <li key={`${d.title}-${d.file_name}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
                  <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="flex-1 min-w-[10rem] break-words">{d.title}</span>
                  <div className="flex gap-2 ml-auto">
                  {d.kb_slug && (
                    <Button size="sm" variant="ghost" className="gap-2" asChild>
                      <a href={`/knowledge-base/${encodeURIComponent(d.kb_slug)}`} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="h-4 w-4" />
                        Open page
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

        {/* Sign & Accept (e-sign + audit trail). Shows the accepted banner once signed. */}
        {(quote.status === 'accepted' || quote.signed_by) ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
              <div className="text-sm">
                <span className="font-medium">Accepted</span>
                {quote.signed_by && <span className="text-muted-foreground"> · signed by {quote.signed_by}</span>}
                {quote.signed_at && <span className="text-muted-foreground"> · {formatDate(quote.signed_at)}</span>}
              </div>
            </div>

            {/* Signed → there's a pre-invoice waiting to be paid. */}
            {payable && (
              <Card className="dashboard-card border border-white/10 p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <CreditCard className="h-4 w-4 text-primary" /> Ready to pay
                </div>
                <p className="text-xs text-muted-foreground">
                  Pre-invoice {payable.number} · balance {money(payable.amount_due, payable.currency)}
                  {payable.deposit_amount != null && (
                    <> · a deposit of {money(payable.deposit_amount, payable.currency)} ({payable.deposit_pct}%) is enough to get started.</>
                  )}
                </p>
                <Button className="gap-2" onClick={() => navigate(`/pay/${payable.pay_token}`)}>
                  <CreditCard className="h-4 w-4" />
                  {payable.deposit_amount != null
                    ? `Pay deposit ${money(payable.deposit_amount, payable.currency)}`
                    : `Pay ${money(payable.amount_due, payable.currency)}`}
                </Button>
                {(payable.bank_accounts?.length ?? 0) > 0 && (
                  <div className="space-y-1 border-t border-hairline pt-3 text-xs">
                    <div className="font-medium">Or pay by bank transfer</div>
                    {payable.beneficiary && <div className="text-muted-foreground">Beneficiary: {payable.beneficiary}</div>}
                    {payable.bank_accounts!.map((a) => (
                      <div key={`${a.name}-${a.iban ?? a.account_ref}`} className="text-muted-foreground">
                        {a.name}: <span className="font-mono text-foreground">{a.iban ?? a.account_ref ?? '—'}</span>
                      </div>
                    ))}
                    <div className="text-muted-foreground">Use Pay above for the payment reference, so your transfer is matched automatically.</div>
                  </div>
                )}
              </Card>
            )}
          </div>
        ) : (
          <Card className="dashboard-card border border-white/10 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-medium"><PenLine className="h-4 w-4 text-primary" /> Approve this quote</div>
            <p className="text-xs text-muted-foreground">Type your name to sign and accept this estimate. Your signature is recorded with a timestamp.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input placeholder="Full Name *" value={signerName} onChange={(e) => setSignerName(e.target.value)} />
              <Input placeholder="Email (optional)" value={signerEmail} onChange={(e) => setSignerEmail(e.target.value)} />
            </div>
            {acceptError && <div className="text-xs text-destructive">{acceptError}</div>}
            <Button disabled={accepting || !signerName.trim()} onClick={handleAccept}>
              {accepting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
              Sign &amp; Accept
            </Button>
          </Card>
        )}

        {/* PDF actions */}
        {pdfUrl && (
          <div className="flex items-center gap-2 flex-wrap pt-2">
            <Button size="sm" className="gap-2" onClick={handleDownload}>
              <Download className="h-4 w-4" />
              Download PDF
            </Button>
            <Button variant="ghost" size="sm" className="gap-2" onClick={() => window.open(pdfUrl, '_blank')}>
              <ExternalLink className="h-4 w-4" />
              Open in new tab
            </Button>
          </div>
        )}

        <div className="text-[11px] text-muted-foreground text-center pt-4">
          {seller ? `Prepared by ${seller.name}` : 'Shared from Material Kai'}
        </div>
      </div>
    </div>
  );
}
