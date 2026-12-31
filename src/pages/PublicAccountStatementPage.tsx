import React, { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Loader2, ShieldCheck, FileText, Download, CreditCard, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubLead } from '@/components/core/hub/HubFigures';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { financeService, formatMoney } from '@/modules/finance/services/financeService';
import { formatDate } from '@/utils/datetime';
import { httpUrlOrNull } from '@/utils/safeUrl';

// Public, no-auth account-statement page reached via a shared /statement/:token link.
// The recipient unlocks it with their VAT + email (verified server-side against the CRM
// party record). On success they see their running ledger (Καρτέλα), can download the PDF,
// and — if they're a customer — pay each open invoice through the existing Stripe /pay flow.

type ViewData = Awaited<ReturnType<typeof financeService.viewStatementShare>>;

const KIND_LABEL: Record<string, string> = {
  invoice: 'Invoice', credit_note: 'Credit Note', payment: 'Payment',
  supplier_bill: 'Supplier Bill', supplier_credit_note: 'Supplier Credit Note',
};

const PublicAccountStatementPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [search] = useSearchParams();
  const justPaid = search.get('paid') === '1';
  const [vat, setVat] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ViewData | null>(null);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (!vat.trim() || !email.trim()) { setError('Enter both your VAT number and email.'); return; }
    setBusy(true); setError(null);
    try {
      const res = await financeService.viewStatementShare({ token, vat: vat.trim(), email: email.trim() });
      if (!res.ok) { setError(res.error ?? 'Could not open the statement.'); return; }
      setData(res);
    } catch (err: any) {
      setError(err?.message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const m = (n: number) => formatMoney(n, data?.currency ?? 'EUR');

  return (
    <div className="min-h-screen bg-background flex items-start justify-center px-4 py-10">
      <div className="w-full max-w-5xl space-y-4">
        {justPaid && !data && (
          // ---- Post-payment thank-you (Stripe redirect target) ----
          <Card className="mx-auto max-w-md">
            <CardHeader className="text-center">
              <CheckCircle2 className="mx-auto mb-2 h-6 w-6 text-success" />
              <CardTitle>Payment Received</CardTitle>
              <p className="text-sm text-muted-foreground">Thank you — your payment was completed. A receipt will be emailed to you. You can close this page, or unlock your statement below to review the balance.</p>
            </CardHeader>
          </Card>
        )}
        {!data ? (
          // ---- Unlock gate ----
          <Card className="mx-auto max-w-md">
            <CardHeader className="text-center">
              <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-primary" />
              <CardTitle>Your Account Statement</CardTitle>
              <p className="text-sm text-muted-foreground">Enter your VAT number and email to view your statement.</p>
            </CardHeader>
            <CardContent>
              <form onSubmit={unlock} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="vat">VAT Number</Label>
                  <Input id="vat" value={vat} onChange={(e) => setVat(e.target.value)} placeholder="e.g. 123456789" autoComplete="off" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" />
                </div>
                {error && (
                  <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
                    <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> {error}
                  </div>
                )}
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                  View statement
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : (
          // ---- Statement (styled to resemble the PDF Καρτέλα) ----
          <div
            className="overflow-hidden rounded-xs"
            style={data.background_url ? { backgroundImage: `url(${data.background_url})`, backgroundSize: 'cover', backgroundPosition: 'top center' } : undefined}
          >
            <div className={`space-y-8 ${data.background_url ? 'bg-card p-5 sm:p-8' : ''}`}>
              {/* Header: logo + title + period + download */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2">
                  {data.logo_url
                    ? <img src={data.logo_url} alt={data.business_name ?? ''} className="max-h-12 max-w-[180px] object-contain" />
                    : data.business_name && <div className="text-base font-semibold">{data.business_name}</div>}
                  <h1 className="text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{data.title ?? 'Account statement'}</h1>
                  <p className="text-base text-muted-foreground">{data.from} → {data.to} · {data.currency}</p>
                </div>
                {httpUrlOrNull(data.pdf_url) && (
                  <Button asChild variant="outline" size="sm"><a href={httpUrlOrNull(data.pdf_url)!} target="_blank" rel="noopener noreferrer"><Download className="h-4 w-4" /> Download PDF</a></Button>
                )}
              </div>

              {/* Issuer / recipient identity columns (mirrors the PDF) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
                {data.issuer && (
                  <div className="space-y-0.5">
                    <div className="text-muted-foreground">From</div>
                    {data.issuer.name && <div className="text-base font-medium text-foreground">{data.issuer.name}</div>}
                    {data.issuer.address && <div className="text-muted-foreground">{data.issuer.address}</div>}
                    {data.issuer.city && <div className="text-muted-foreground">{data.issuer.city}</div>}
                    {data.issuer.vat && <div className="text-muted-foreground">VAT: {data.issuer.vat}</div>}
                    {data.issuer.tax_office && <div className="text-muted-foreground">Tax office: {data.issuer.tax_office}</div>}
                    {data.issuer.email && <div className="text-muted-foreground">{data.issuer.email}</div>}
                  </div>
                )}
                {data.recipient && (
                  <div className="space-y-0.5 sm:text-right">
                    <div className="text-muted-foreground">To</div>
                    {data.recipient.name && <div className="text-base font-medium text-foreground">{data.recipient.name}</div>}
                    {data.recipient.address && <div className="text-muted-foreground">{data.recipient.address}</div>}
                    {data.recipient.city && <div className="text-muted-foreground">{data.recipient.city}</div>}
                    {data.recipient.vat && <div className="text-muted-foreground">VAT: {data.recipient.vat}</div>}
                    {data.recipient.email && <div className="text-muted-foreground">{data.recipient.email}</div>}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-4">
                <HubLead
                  lead={{ label: data.closing_label ?? 'Closing Balance', value: m(Math.abs(Number(data.closing ?? 0))), tone: data.owes ? 'attention' : 'default' }}
                  figures={[
                    { label: 'Opening Balance', value: m(Number(data.opening ?? 0)) },
                  ]}
                />
                {httpUrlOrNull(data.payment_link_url) && Number(data.outstanding ?? 0) > 0 && (
                  <Button asChild><a href={httpUrlOrNull(data.payment_link_url)!}><CreditCard className="h-4 w-4" /> Pay balance {formatMoney(Number(data.outstanding), data.currency)}</a></Button>
                )}
              </div>

              {/* Bank transfer alternative — one detail per row (preserves your typed rows) */}
              {data.bank_transfer && data.bank_transfer.lines.length > 0 && (
                <div className="text-base">
                  <h2 className="mb-2 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">{data.bank_transfer.label}</h2>
                  <div className="space-y-0.5">
                    {data.bank_transfer.lines.map((l, i) => <div key={i}>{l}</div>)}
                  </div>
                </div>
              )}

              {/* Open invoices with per-invoice Stripe pay buttons */}
              {data.invoices && data.invoices.length > 0 && (
                <div>
                  <h2 className="mb-3 flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight"><CreditCard className="h-5 w-5 text-primary" /> Open Invoices</h2>
                  {/* Mirrors the sibling table below — the font-medium invoice number
                      is un-truncated, so a long internal_number pushed the page
                      sideways without a scroll container. */}
                  <div className="table-frame table-scroll">
                  <table className="w-full text-sm">
                    <thead className="bg-table-head text-sm font-semibold">
                      <tr className="border-b">
                        <th className="px-4 py-3 text-left">Invoice</th>
                        <th className="px-4 py-3 text-right">Amount Due</th>
                        <th className="px-4 py-3 text-right">Pay</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.invoices.map((i, idx) => (
                        <tr key={idx} className="border-b border-hairline last:border-0">
                          <td className="px-4 py-3 font-medium">{i.internal_number ?? '—'}</td>
                          <td className="px-4 py-3 text-right tabular-nums">{formatMoney(i.amount_due, i.currency)}</td>
                          <td className="px-4 py-3 text-right">
                            {httpUrlOrNull(i.pay_url)
                              ? <Button asChild size="sm" variant="outline"><a href={httpUrlOrNull(i.pay_url)!}><CreditCard className="h-3.5 w-3.5" /> Pay</a></Button>
                              : <span className="text-xs text-muted-foreground">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              )}

              {/* Running ledger */}
              <div>
                <h2 className="mb-3 flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight"><FileText className="h-5 w-5 text-primary" /> Statement</h2>
                <div className="table-frame table-scroll">
                <table className="w-full text-sm">
                  <thead className="bg-table-head text-sm font-semibold">
                    <tr className="border-b">
                      <th className="px-4 py-3 text-left">Date</th>
                      <th className="px-4 py-3 text-left">Type</th>
                      <th className="px-4 py-3 text-left">Document</th>
                      <th className="px-4 py-3 text-right">Debit</th>
                      <th className="px-4 py-3 text-right">Credit</th>
                      <th className="px-4 py-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-hairline">
                      <td colSpan={5} className="px-4 py-2.5 text-sm text-muted-foreground">Opening balance</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-medium">{m(Number(data.opening ?? 0))}</td>
                    </tr>
                    {(data.rows ?? []).length === 0 ? (
                      <tr><td colSpan={6} className="px-3 py-4 text-center text-xs text-muted-foreground"><NoneYet>No activity in this period.</NoneYet></td></tr>
                    ) : (data.rows ?? []).map((r, idx) => (
                      <tr key={idx} className="border-b border-hairline">
                        <td className="px-4 py-2.5">{r.date ? formatDate(r.date) : '—'}</td>
                        <td className="px-4 py-2.5">{KIND_LABEL[r.kind] ?? r.kind}</td>
                        <td className="px-4 py-2.5 font-medium">{r.doc ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{r.debit ? m(r.debit) : ''}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{r.credit ? m(r.credit) : ''}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium">{m(r.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>

              <p className="text-center text-xs text-muted-foreground">Please contact us with any questions about this statement.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PublicAccountStatementPage;
