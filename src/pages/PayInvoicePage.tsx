import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Loader2, CheckCircle2, AlertCircle, CreditCard, FileText, ShieldCheck, ExternalLink, Download, Ban,
} from 'lucide-react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import {
  financeService, formatMoney, type PublicFiscalRecord, type PublicPaymentProof, type PublicPayOtherTotals,
} from '@/modules/finance/services/financeService';
import { formatDate } from '@/utils/datetime';
import { publicDocumentService, type RenderedPublicDocument } from '@/modules/finance/services/publicDocumentService';
import { PublicDocumentView } from '@/modules/finance/components/PublicDocumentView';
import {
  PayPanel as Panel, PublicPaymentPanel, payInfoFromResponse, type PayInfo,
} from '@/modules/finance/components/PublicPaymentPanel';

// Public, no-auth payment page reached from email links, "Pay now" buttons, the storefront and the
// public quote page. The amount is always re-validated + clamped server-side.

const AadeRecordPanel: React.FC<{ fiscal: PublicFiscalRecord }> = ({ fiscal }) => {
  const rows: [string, string | null][] = [
    ['Number', fiscal.legal_number],
    ['MARK', fiscal.mark],
    ['UID', fiscal.uid],
    ['Authentication Code', fiscal.authentication_code],
    ['Issued', fiscal.issued_at ? formatDate(fiscal.issued_at, { withTime: true }) : null],
  ];
  return (
    <div className="rounded-lg border border-hairline text-sm">
      <div className="flex items-center gap-2 border-b border-hairline bg-surface-sunken px-3 py-2 text-xs font-semibold">
        <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Filed with ΑΑΔΕ (myDATA)
      </div>
      <dl className="divide-y divide-hairline">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 px-3 py-1.5">
            <dt className="text-muted-foreground shrink-0">{k}</dt>
            <dd className="font-mono text-xs break-all text-right">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2 border-t border-hairline px-3 py-2">
        {fiscal.provider_url && (
          <a href={fiscal.provider_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
            <ExternalLink className="h-3 w-3" /> Filed copy{fiscal.provider_name ? ` (${fiscal.provider_name})` : ''}
          </a>
        )}
        {fiscal.aade_url && (
          <a href={fiscal.aade_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
            <ExternalLink className="h-3 w-3" /> Verify at ΑΑΔΕ
          </a>
        )}
      </div>
      {fiscal.provider_name && (
        <p className="border-t border-hairline px-3 py-1.5 text-[11px] text-muted-foreground">
          Transmitted via {fiscal.provider_name}{fiscal.provider_website ? ` | ${fiscal.provider_website}` : ''}
        </p>
      )}
    </div>
  );
};

// myDATA header totals: withholdings and deductions reduce what is paid, the rest add to it.
const OTHER_TOTAL_ROWS: Array<[keyof PublicPayOtherTotals, string, 1 | -1]> = [
  ['withheld', 'Withholding Tax', -1],
  ['deductions', 'Deductions', -1],
  ['fees', 'Fees', 1],
  ['stamp_duty', 'Stamp Duty', 1],
  ['other_taxes', 'Other Taxes', 1],
];

const OrderLinesPanel: React.FC<{ info: PayInfo }> = ({ info }) => {
  if (info.lines.length === 0) return null;
  return (
    <Panel title="Order details">
      <ul className="divide-y divide-hairline">
        {info.lines.map((l, i) => (
          <li key={i} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium">{l.description}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {l.sku ? `${l.sku} · ` : ''}{l.quantity}{l.unit ? ` ${l.unit}` : ''} × {formatMoney(l.unit_price, info.currency)}
                {l.discount ? ` − ${formatMoney(l.discount, info.currency)} discount` : ''}
              </p>
            </div>
            <span className="shrink-0 tabular-nums">{formatMoney(l.line_total, info.currency)}</span>
          </li>
        ))}
      </ul>
      <dl className="divide-y divide-hairline border-t border-hairline text-sm">
        {info.subtotal_net != null && (
          <div className="flex justify-between px-4 py-2">
            <dt className="text-muted-foreground">Net amount</dt>
            <dd className="tabular-nums">{formatMoney(info.subtotal_net, info.currency)}</dd>
          </div>
        )}
        {info.vat_amount != null && (
          <div className="flex justify-between px-4 py-2">
            <dt className="text-muted-foreground">VAT</dt>
            <dd className="tabular-nums">{formatMoney(info.vat_amount, info.currency)}</dd>
          </div>
        )}
        {info.other_totals && OTHER_TOTAL_ROWS.filter(([k]) => Math.abs(info.other_totals![k]) > 0.005).map(([k, label, sign]) => (
          <div key={k} className="flex justify-between px-4 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{sign < 0 ? '− ' : ''}{formatMoney(info.other_totals![k], info.currency)}</dd>
          </div>
        ))}
        <div className="flex justify-between px-4 py-2 font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatMoney(info.total, info.currency)}</dd>
        </div>
      </dl>
    </Panel>
  );
};

const PayInvoicePage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [search] = useSearchParams();
  const status = search.get('status'); // 'success' | 'cancelled' (redirect-back from the provider)
  const justPlaced = search.get('placed') === '1';
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<PayInfo | null>(null);
  const [proofs, setProofs] = useState<PublicPaymentProof[]>([]);
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [fiscal, setFiscal] = useState<PublicFiscalRecord | null>(null);
  const [closed, setClosed] = useState<{ status: string; number: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const downloadPdf = async () => {
    if (!token) return;
    setDownloading(true);
    try { window.open(await financeService.payTokenPdf(token), '_blank', 'noopener'); }
    catch (err) { setError((err as Error).message); }
    finally { setDownloading(false); }
  };
  const downloadButton = (
    <Button variant="outline" size="sm" onClick={() => void downloadPdf()} disabled={downloading}>
      {downloading ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-2" />}
      Download PDF
    </Button>
  );
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<RenderedPublicDocument | null>(null);

  // The invoice itself, rendered by the same template as the in-app preview. Best-effort: the
  // payment panel never waits on it.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    publicDocumentService.fetch(token)
      .then((p) => { if (!cancelled) setDoc(publicDocumentService.render(p)); })
      .catch(() => { /* the payment panel and the PDF still work */ });
    return () => { cancelled = true; };
  }, [token]);
  const docSection = doc && (
    <div className="mx-auto w-full max-w-[830px] px-4 pb-10">
      <PublicDocumentView rendered={doc} />
    </div>
  );

  // Load the document + payable options. No session, no side effects. Also runs for
  // status=return (Revolut redirects on EVERY outcome): the server state decides what we say.
  useEffect(() => {
    if (!token || (status && status !== 'return' && status !== 'success')) { setLoading(false); return; }
    void (async () => {
      try {
        const res = await financeService.resolvePayToken(token, { infoOnly: true });
        if (res.error) { setError(res.error); return; }
        setFiscal(res.fiscal ?? null);
        if (res.closed) { setClosed({ status: res.status ?? '', number: res.internal_number ?? '' }); return; }
        if (res.already_paid) { setAlreadyPaid(true); return; }
        setInfo(payInfoFromResponse(res));
        setProofs(res.proofs ?? []);
      } catch (err: any) {
        setError(err?.message ?? 'Failed to resolve payment link');
      } finally {
        setLoading(false);
      }
    })();
  }, [token, status]);

  const shell = (children: React.ReactNode, withDocument = false) => (
    <div className="min-h-screen bg-background">
      <div className="flex justify-center p-4 pt-10">
        <Card className="w-full max-w-md border-0">
          <CardContent className="p-8">{children}</CardContent>
        </Card>
      </div>
      {withDocument && docSection}
    </div>
  );

  // Provider return: ONLY the server-verified state decides what we claim — a URL param is not a receipt.
  if ((status === 'return' || status === 'success') && !loading) {
    if (alreadyPaid) {
      return shell(
        <div className="text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
          <h1 className="mt-4 text-xl font-semibold">Payment received</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Thank you. A receipt will be emailed to you, and the seller sees this within a minute.
          </p>
        </div>,
      );
    }
    return shell(
      <div className="text-center">
        <AlertCircle className="mx-auto h-12 w-12 text-warning" />
        <h1 className="mt-4 text-xl font-semibold">Checking your payment…</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          If you completed the payment, it can take a moment to confirm — refresh this page shortly.
          If you cancelled or it failed, you can simply try again.
        </p>
        {info && (
          <p className="mt-2 text-xs text-muted-foreground">
            Outstanding right now: {formatMoney(info.amount_due, info.currency)}
          </p>
        )}
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" onClick={() => window.location.reload()}>Refresh</Button>
          <Button onClick={() => { window.location.href = `${window.location.origin}/pay/${token}`; }}>
            Try again
          </Button>
        </div>
      </div>,
    );
  }

  if (status === 'cancelled') {
    return shell(
      <div className="text-center">
        <AlertCircle className="mx-auto h-12 w-12 text-muted-foreground" />
        <h1 className="mt-4 text-xl font-semibold">Payment cancelled</h1>
        <p className="mt-2 text-sm text-muted-foreground">You closed the checkout window. Nothing was charged.</p>
        <Button className="mt-6" onClick={() => window.location.assign(`/pay/${token}`)}>
          <CreditCard className="h-4 w-4 mr-2" /> Try again
        </Button>
      </div>,
    );
  }

  if (loading) {
    return shell(
      <div className="text-center">
        <Loader2 className="mx-auto h-8 w-8 animate-spin text-muted-foreground" />
        <p className="mt-4 text-sm text-muted-foreground">Loading payment details…</p>
      </div>,
    );
  }

  if (alreadyPaid) {
    return shell(
      <div className="text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
        <h1 className="mt-4 text-xl font-semibold">Already paid</h1>
        <p className="mt-2 text-sm text-muted-foreground">This document has no outstanding balance.</p>
        <div className="mt-4">{downloadButton}</div>
        {fiscal && <div className="mt-6 text-left"><AadeRecordPanel fiscal={fiscal} /></div>}
      </div>,
      true,
    );
  }

  if (closed) {
    return shell(
      <div className="text-center">
        <Ban className="mx-auto h-12 w-12 text-muted-foreground" />
        <h1 className="mt-4 text-xl font-semibold">
          {closed.status === 'credit_noted' ? 'Credited' : 'Cancelled'} — {closed.number}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {closed.status === 'credit_noted'
            ? 'This document has been reversed by a credit note, so there is nothing to pay on it.'
            : 'This document has been cancelled, so there is nothing to pay on it.'}
        </p>
        <div className="mt-4">{downloadButton}</div>
        {fiscal && <div className="mt-6 text-left"><AadeRecordPanel fiscal={fiscal} /></div>}
      </div>,
      true,
    );
  }

  if (error && !info) {
    return shell(
      <div className="text-center">
        <AlertCircle className="mx-auto h-12 w-12 text-destructive" />
        <h1 className="mt-4 text-xl font-semibold">Payment unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error}</p>
      </div>,
    );
  }

  if (!info || !token) return shell(null);

  const partPaid = info.total > 0 && info.amount_due < info.total - 0.005;
  const docLabel = info.is_pre_invoice ? 'Order' : 'Invoice';
  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <Panel>
          <div className="px-6 py-6 text-center">
            {justPlaced ? (
              <>
                <CheckCircle2 className="mx-auto h-10 w-10 text-success" />
                <p className="mt-3 text-sm text-muted-foreground">Thank you — we have received your order.</p>
              </>
            ) : (
              <FileText className="mx-auto h-8 w-8 text-primary" />
            )}
            <p className="mt-4 text-[11px] font-semibold text-muted-foreground">{docLabel} number</p>
            <h1 className="font-sans text-2xl font-semibold tabular-nums">{info.internal_number}</h1>
          </div>
          <dl className="grid grid-cols-2 border-t border-hairline text-sm">
            <div className="border-b border-r border-hairline px-4 py-3">
              <dt className="text-[11px] font-semibold text-muted-foreground">Date</dt>
              <dd className="mt-0.5 font-medium">{info.created_at ? formatDate(info.created_at) : '—'}</dd>
            </div>
            <div className="border-b border-hairline px-4 py-3">
              <dt className="text-[11px] font-semibold text-muted-foreground">Customer</dt>
              <dd className="mt-0.5 truncate font-medium">{info.customer_display || '—'}</dd>
            </div>
            <div className="border-r border-hairline px-4 py-3">
              <dt className="text-[11px] font-semibold text-muted-foreground">Total</dt>
              <dd className="mt-0.5 font-medium tabular-nums">{formatMoney(info.total, info.currency)}</dd>
            </div>
            <div className="px-4 py-3">
              <dt className="text-[11px] font-semibold text-muted-foreground">{partPaid ? 'Outstanding' : 'To Pay'}</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">{formatMoney(info.amount_due, info.currency)}</dd>
            </div>
          </dl>
        </Panel>

        <PublicPaymentPanel token={token} info={info} initialProofs={proofs} />

        {!doc && <OrderLinesPanel info={info} />}

        {fiscal && <AadeRecordPanel fiscal={fiscal} />}
        {error && <p className="text-center text-xs text-destructive">{error}</p>}
        <div className="flex justify-center">{downloadButton}</div>
      </div>
      {docSection && <div className="mt-6">{docSection}</div>}
    </div>
  );
};

export default PayInvoicePage;
