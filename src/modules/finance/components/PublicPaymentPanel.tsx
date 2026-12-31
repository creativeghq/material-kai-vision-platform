import React, { useEffect, useRef, useState } from 'react';
import { Loader2, CheckCircle2, CreditCard, Landmark, Copy, Check, UploadCloud, Send, Paperclip, X, AtSign, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Textarea } from '@/components/core/ui/textarea';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Tabs, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { amountChoices, partPaymentAllowed, pctLabel } from '@/modules/finance/utils/payChoices';
import {
  financeService, formatMoney, type PublicBankTransfer, type PublicPayLine, type PublicPaymentProof,
  type PublicPayOtherTotals,
} from '@/modules/finance/services/financeService';
import { formatDate } from '@/utils/datetime';

export interface PayInfo {
  invoice_id: string;
  internal_number: string;
  customer_display: string;
  currency: string;
  is_pre_invoice: boolean;
  total: number;
  amount_due: number;
  deposit_pct: number | null;
  deposit_amount: number | null;
  min_amount: number;
  max_amount: number;
  providers: ProviderOption[];
  bank_transfer: PublicBankTransfer | null;
  created_at: string | null;
  subtotal_net: number | null;
  vat_amount: number | null;
  other_totals: PublicPayOtherTotals | null;
  lines: PublicPayLine[];
}

export interface ProviderOption {
  slug: string;
  label: string;
  methods: Array<'card' | 'bank_reference'>;
}

type PayTokenResponse = Awaited<ReturnType<typeof financeService.resolvePayToken>>;

export function payInfoFromResponse(res: PayTokenResponse): PayInfo {
  return {
    invoice_id: res.invoice_id!,
    internal_number: res.internal_number ?? '',
    customer_display: res.customer_display ?? '',
    currency: res.currency ?? 'EUR',
    is_pre_invoice: !!res.is_pre_invoice,
    total: Number(res.total ?? 0),
    amount_due: Number(res.amount_due ?? 0),
    deposit_pct: res.deposit_pct ?? null,
    deposit_amount: res.deposit_amount ?? null,
    min_amount: Number(res.min_amount ?? 0),
    max_amount: Number(res.max_amount ?? 0),
    providers: (res.providers ?? []) as ProviderOption[],
    bank_transfer: res.bank_transfer ?? null,
    created_at: res.created_at ?? null,
    subtotal_net: res.subtotal_net ?? null,
    vat_amount: res.vat_amount ?? null,
    other_totals: res.other_totals ?? null,
    lines: res.lines ?? [],
  };
}

interface PayOption {
  key: string;
  provider: string | null;
  method: 'card' | 'bank_reference' | 'transfer' | 'revtag';
  label: string;
  hint: string;
}

const TRANSFER_KEY = 'transfer';
const REVTAG_KEY = 'revtag';
const PROOF_MAX_BYTES = 5 * 1024 * 1024;

export function buildPayOptions(providers: ProviderOption[], bankTransfer: PublicBankTransfer | null): PayOption[] {
  const out: PayOption[] = [];
  for (const p of providers) {
    for (const m of p.methods) {
      const isRevolut = p.slug === 'revolut';
      out.push({
        key: `${p.slug}:${m}`,
        provider: p.slug,
        method: m,
        label: m === 'card'
          ? (isRevolut ? 'Online Payment — Revolut' : `Card — ${p.label}`)
          : `Bank Payment Code — ${p.label}`,
        hint: m === 'card'
          ? (isRevolut
            ? 'Card, Revolut Pay, Apple/Google Pay or Pay by Bank — on Revolut’s secure page.'
            : 'Pay now by card. You will be redirected to a secure page.')
          : 'Get a payment code to use in your banking app. No IBAN needed.',
      });
    }
  }
  if (bankTransfer?.revtag) {
    out.push({
      key: REVTAG_KEY,
      provider: null,
      method: 'revtag',
      label: `Revolut Transfer — @${bankTransfer.revtag}`,
      hint: 'Send it from your own Revolut app to our Revolut username. Instant, and upload the confirmation here.',
    });
  }
  if (bankTransfer && bankTransfer.accounts.length > 0) {
    out.push({
      key: TRANSFER_KEY,
      provider: null,
      method: 'transfer',
      label: 'Direct Bank Transfer',
      hint: 'Transfer to our bank account and upload the receipt here.',
    });
  }
  return out;
}

function formatIban(iban: string): string {
  return iban.replace(/(.{4})/g, '$1 ').trim();
}

const CopyButton: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-7 w-7 shrink-0"
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      title={copied ? 'Copied' : `Copy ${label}`}
      onClick={() => {
        if (!navigator.clipboard?.writeText) return;
        navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }).catch(() => {});
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-foreground" /> : <Copy className="h-3.5 w-3.5" />}
    </Button>
  );
};

const DetailRow: React.FC<{ label: string; value: string; copyValue?: string; mono?: boolean; strong?: boolean }> = ({
  label, value, copyValue, mono, strong,
}) => (
  <div className="flex items-center justify-between gap-3 py-2">
    <dt className="text-sm text-muted-foreground shrink-0">{label}</dt>
    <dd className="flex min-w-0 items-center gap-1">
      <span className={`text-right text-sm break-all ${mono ? 'font-mono tabular-nums' : ''} ${strong ? 'font-semibold' : ''}`}>{value}</span>
      {copyValue && <CopyButton value={copyValue} label={label} />}
    </dd>
  </div>
);

export const PayPanel: React.FC<{ title?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, children, className }) => (
  <section className={className}>
    {title && (
      <h2 className="mb-3.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight [&_svg]:h-5 [&_svg]:w-5">{title}</h2>
    )}
    {children}
  </section>
);

const PROOF_STATE: Record<PublicPaymentProof['state'], { label: string; variant: 'success' | 'error' | 'warning' | 'info' | 'neutral' }> = {
  checking: { label: 'Checking…', variant: 'neutral' },
  checked: { label: 'Checked, Waiting for the Bank', variant: 'info' },
  received: { label: 'Received, the Seller Will Review It', variant: 'warning' },
  confirmed: { label: 'Payment Confirmed', variant: 'success' },
  rejected: { label: 'Not Accepted', variant: 'error' },
};

const proofStatusBadge = (state: PublicPaymentProof['state']) => {
  const s = PROOF_STATE[state] ?? PROOF_STATE.received;
  return <Badge variant={s.variant}>{state === 'checking' && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{s.label}</Badge>;
};

const ReferenceAndAmount: React.FC<{ reference: string; amount: number; currency: string }> = ({ reference, amount, currency }) => (
  <dl className="divide-y divide-hairline border-y border-hairline">
    <DetailRow label="Reference" value={reference} copyValue={reference} mono strong />
    <DetailRow label="Amount" value={formatMoney(amount, currency)} copyValue={amount.toFixed(2)} mono strong />
  </dl>
);

const BankTransferPanel: React.FC<{
  bank: PublicBankTransfer;
  reference: string;
  amount: number;
  currency: string;
}> = ({ bank, reference, amount, currency }) => (
  <PayPanel title={<span className="flex items-center gap-2"><Landmark className="h-3.5 w-3.5 text-primary" /> Bank Transfer Details</span>}>
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Transfer <strong className="text-foreground">{formatMoney(amount, currency)}</strong> to the account below and
        put <strong className="text-foreground">{reference}</strong> in the transfer reference, so we can match it to your order.
      </p>
      {bank.accounts.map((a) => (
        <div key={a.iban} className="border-t border-hairline">
          {a.bank_name && (
            <div className="border-b border-hairline py-2 text-sm font-semibold">{a.bank_name}</div>
          )}
          <dl className="divide-y divide-hairline">
            {bank.beneficiary && <DetailRow label="Beneficiary" value={bank.beneficiary} copyValue={bank.beneficiary} strong />}
            <DetailRow label="IBAN" value={formatIban(a.iban)} copyValue={a.iban} mono strong />
            {a.bic && <DetailRow label="BIC / SWIFT" value={a.bic} copyValue={a.bic} mono />}
          </dl>
        </div>
      ))}
      <ReferenceAndAmount reference={reference} amount={amount} currency={currency} />
    </div>
  </PayPanel>
);

const RevtagPanel: React.FC<{
  revtag: string;
  beneficiary: string | null;
  reference: string;
  amount: number;
  currency: string;
}> = ({ revtag, beneficiary, reference, amount, currency }) => (
  <PayPanel title={<span className="flex items-center gap-2"><AtSign className="h-3.5 w-3.5 text-primary" /> Revolut Transfer Details</span>}>
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        In your Revolut app choose <strong className="text-foreground">Send</strong>, search for the username below, send{' '}
        <strong className="text-foreground">{formatMoney(amount, currency)}</strong> and
        put <strong className="text-foreground">{reference}</strong> in the note, so we can match it to your order.
      </p>
      <dl className="divide-y divide-hairline border-y border-hairline">
        <DetailRow label="Revolut Username" value={`@${revtag}`} copyValue={`@${revtag}`} mono strong />
        {beneficiary && <DetailRow label="Account Name" value={beneficiary} />}
        <DetailRow label="Reference" value={reference} copyValue={reference} mono strong />
        <DetailRow label="Amount" value={formatMoney(amount, currency)} copyValue={amount.toFixed(2)} mono strong />
      </dl>
    </div>
  </PayPanel>
);

const ProofUploadPanel: React.FC<{
  token: string;
  proofs: PublicPaymentProof[];
  onUploaded: (p: PublicPaymentProof) => void;
}> = ({ token, proofs, onUploaded }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const pick = (f: File | null | undefined) => {
    setErr(null);
    setSent(false);
    if (!f) return;
    if (f.size > PROOF_MAX_BYTES) { setErr('That file is larger than 5 MB.'); return; }
    if (!(f.type === 'application/pdf' || f.type.startsWith('image/') || /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.name))) {
      setErr('Upload a PDF or an image (JPG, PNG, WEBP, HEIC).');
      return;
    }
    setFile(f);
  };

  const submit = async () => {
    if (!file) { setErr('Choose the receipt file first.'); return; }
    setBusy(true);
    setErr(null);
    try {
      const proof = await financeService.uploadPaymentProof(token, file, note.trim());
      onUploaded(proof);
      setFile(null);
      setNote('');
      setSent(true);
      if (inputRef.current) inputRef.current.value = '';
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PayPanel title={<span className="flex items-center gap-2"><UploadCloud className="h-3.5 w-3.5 text-primary" /> Upload Proof of Payment</span>}>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Upload the receipt of your transfer so we can confirm your payment faster.
        </p>

        {proofs.length > 0 && (
          <ul className="divide-y divide-hairline border-y border-hairline text-sm">
            {proofs.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <span className="flex min-w-0 items-center gap-2">
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{p.file_name || 'Receipt'}</span>
                  <span className="shrink-0 text-sm text-muted-foreground">{formatDate(p.created_at, { withTime: true })}</span>
                </span>
                {proofStatusBadge(p.state)}
              </li>
            ))}
          </ul>
        )}

        {sent && (
          <div className="flex items-start gap-2 rounded-md border border-hairline bg-surface-sunken p-3 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
            <span>Thank you, we received your receipt and are checking it. Your order is marked paid once the transfer reaches our bank.</span>
          </div>
        )}

        <div>
          <span className="mb-1 block text-sm font-medium">Receipt file</span>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0]); }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed px-4 py-8 text-center transition-colors ${dragging ? 'border-primary bg-primary/[0.06]' : 'border-hairline bg-surface-sunken hover:border-primary/60'}`}
          >
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic"
              onChange={(e) => pick(e.target.files?.[0])}
            />
            {file ? (
              <span className="flex items-center gap-2 text-sm">
                <Paperclip className="h-4 w-4 text-muted-foreground" />
                <span className="max-w-[16rem] truncate">{file.name}</span>
                <span className="text-sm text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                <button
                  type="button"
                  aria-label="Remove file"
                  className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                  onClick={(e) => { e.preventDefault(); setFile(null); if (inputRef.current) inputRef.current.value = ''; }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ) : (
              <>
                <UploadCloud className="h-6 w-6 text-muted-foreground" />
                <span className="text-sm">Drag the file here or <span className="text-primary underline">browse</span></span>
                <span className="text-sm text-muted-foreground">JPG, PNG or PDF, up to 5 MB</span>
              </>
            )}
          </label>
        </div>

        <div>
          <label htmlFor="proof-note" className="mb-1 block text-sm font-medium">Note (optional)</label>
          <Textarea
            id="proof-note"
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. transfer date, bank branch…"
            className="min-h-[72px] text-sm"
          />
        </div>

        {err && <p className="text-xs text-destructive">{err}</p>}

        <Button onClick={() => void submit()} disabled={busy || !file}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
          Send Proof of Payment
        </Button>
      </div>
    </PayPanel>
  );
};

export const PublicPaymentPanel: React.FC<{
  token: string;
  info: PayInfo;
  initialProofs: PublicPaymentProof[];
}> = ({ token, info, initialProofs }) => {
  const [proofs, setProofs] = useState<PublicPaymentProof[]>(initialProofs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = amountChoices(info);
  const canPart = partPaymentAllowed(info);
  const [choice, setChoice] = useState(choices[0].key);
  const [custom, setCustom] = useState<number | null>(info.deposit_amount ?? info.amount_due);
  const payOptions = buildPayOptions(info.providers, info.bank_transfer);
  const [option, setOption] = useState<string | null>(() => {
    const manual = payOptions.find((o) => o.method === 'transfer' || o.method === 'revtag');
    return (initialProofs.length && manual) ? manual.key : (manual ?? payOptions[0])?.key ?? null;
  });
  const [codeCopied, setCodeCopied] = useState(false);
  const [bankRef, setBankRef] = useState<{ rf_code: string; amount: number; currency: string } | null>(null);

  const checking = proofs.some((p) => p.state === 'checking');
  useEffect(() => {
    if (!checking) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (tries > 30) { clearInterval(timer); return; }
      financeService.pollPaymentProofs(token).then(setProofs).catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [token, checking]);

  const chosenAmount = (): number | undefined =>
    choice === 'custom' ? custom ?? undefined : choices.find((c) => c.key === choice)?.amount;
  const amountProblem = (() => {
    if (choice !== 'custom') return null;
    if (custom == null || !Number.isFinite(custom)) return 'Enter an amount to pay.';
    if (custom < info.min_amount - 0.005) return `The smallest payment for this order is ${formatMoney(info.min_amount, info.currency)}.`;
    if (custom > info.amount_due + 0.005) return `That is more than the ${formatMoney(info.amount_due, info.currency)} still to pay.`;
    return null;
  })();

  const selected = payOptions.find((o) => o.key === option) ?? payOptions[0];
  const isManual = selected?.method === 'transfer' || selected?.method === 'revtag';
  const tabOf = (o: PayOption) => (o.method === 'card' ? 'card' : 'bank');
  const tabs = (['bank', 'card'] as const).filter((t) => payOptions.some((o) => tabOf(o) === t));
  const tab = selected ? tabOf(selected) : null;
  const inTab = payOptions.filter((o) => tabOf(o) === tab);

  const pay = async () => {
    const amount = chosenAmount();
    if (amount == null || amountProblem) return;
    if (!selected || selected.method === 'transfer' || selected.method === 'revtag') return;
    try {
      setBusy(true);
      setError(null);
      const res = await financeService.resolvePayToken(token, {
        amount,
        provider: selected.provider ?? undefined,
        method: selected.method,
        successUrl: `${window.location.origin}/pay/${token}?status=success`,
        cancelUrl: `${window.location.origin}/pay/${token}?status=cancelled`,
      });
      if (res.error) { setError(res.error); setBusy(false); return; }
      if (res.payment_kind === 'bank_reference' && res.rf_code) {
        setBankRef({ rf_code: res.rf_code, amount, currency: info.currency });
        setBusy(false);
        return;
      }
      if (res.checkout_url) {
        window.location.href = res.checkout_url;
        return;
      }
      setError('Could not start the checkout.');
      setBusy(false);
    } catch (err) {
      setError((err as Error)?.message ?? 'Could not start the checkout.');
      setBusy(false);
    }
  };

  if (bankRef) {
    return (
      <PayPanel title={<span className="flex items-center gap-2"><Landmark className="h-3.5 w-3.5 text-primary" /> Pay by Bank Transfer</span>}>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Open your banking app, start a transfer of{' '}
            <strong className="text-foreground">{formatMoney(bankRef.amount, bankRef.currency)}</strong>, and paste this code
            into the <strong className="text-foreground">reference</strong> field. You don&apos;t need an IBAN.
          </p>
          <div className="rounded-md border border-hairline bg-surface-sunken p-4 text-center">
            <p className="text-xs font-semibold text-muted-foreground">Payment code</p>
            <p className="mt-1 font-mono text-lg font-semibold tracking-wider break-all">{bankRef.rf_code}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => { void navigator.clipboard.writeText(bankRef.rf_code); setCodeCopied(true); setTimeout(() => setCodeCopied(false), 2500); }}
            >
              <Copy className="h-3.5 w-3.5 mr-2" /> {codeCopied ? 'Copied!' : 'Copy Code'}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Transfer exactly this amount: banks reject a different one. Your invoice updates
            automatically once the transfer clears, usually within one business day.
          </p>
          <Button variant="ghost" size="sm" onClick={() => setBankRef(null)}><ArrowLeft className="h-4 w-4" />Choose Another Way to Pay</Button>
        </div>
      </PayPanel>
    );
  }

  const radioClass = (on: boolean) =>
    `rounded-md border px-3 py-2 text-sm text-left transition-colors ${on ? 'border-primary bg-primary/[0.08] font-medium' : 'border-hairline hover:bg-surface-sunken'}`;
  const methodIcon = (m: PayOption['method']) => m === 'card'
    ? <CreditCard className="h-3.5 w-3.5 shrink-0" />
    : m === 'revtag' ? <AtSign className="h-3.5 w-3.5 shrink-0" /> : <Landmark className="h-3.5 w-3.5 shrink-0" />;

  return (
    <div className="space-y-9">
      <PayPanel title="Payment">
        <div className="space-y-4">
          {canPart ? (
            <div className="space-y-2">
              <span id="pay-amount-label" className="text-sm font-medium">How much would you like to pay?</span>
              <div className="grid gap-2" role="radiogroup" aria-labelledby="pay-amount-label">
                {choices.map((c) => (
                  <button key={c.key} type="button" role="radio" aria-checked={choice === c.key} onClick={() => setChoice(c.key)}
                    className={`flex items-center justify-between ${radioClass(choice === c.key)}`}>
                    <span>
                      {c.key === 'full' ? 'Pay in full' : 'Part payment'}
                      {c.pct != null && <span className="text-muted-foreground"> ({pctLabel(c.pct)})</span>}
                    </span>
                    <span className="tabular-nums font-medium">{formatMoney(c.amount, info.currency)}</span>
                  </button>
                ))}
                <div className={`flex items-center justify-between gap-3 ${radioClass(choice === 'custom')}`}>
                  <button type="button" role="radio" aria-checked={choice === 'custom'} onClick={() => setChoice('custom')} className="flex-1 text-left">
                    Another Amount
                  </button>
                  {choice === 'custom' && (
                    <MoneyInput aria-label="Amount to pay" className="h-8 w-32 text-right text-sm" value={custom} onValueChange={setCustom} />
                  )}
                </div>
              </div>
              {amountProblem
                ? <p role="alert" className="text-sm text-destructive">{amountProblem}</p>
                : <p className="text-sm text-muted-foreground">Smallest payment now: {formatMoney(info.min_amount, info.currency)}.</p>}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 border-y border-hairline py-3">
              <span className="text-sm text-muted-foreground">Amount to pay</span>
              <span className="text-base font-semibold tabular-nums">{formatMoney(info.amount_due, info.currency)}</span>
            </div>
          )}

          {tabs.length > 0 && (
            <Tabs value={tab ?? undefined} onValueChange={(t) => { setOption(payOptions.find((o) => tabOf(o) === t)?.key ?? null); setError(null); }}>
              <TabsList aria-label="Ways to pay">
                {tabs.map((t) => (
                  <TabsTrigger key={t} value={t}>
                    {t === 'card' ? <CreditCard className="h-4 w-4" /> : <Landmark className="h-4 w-4" />}
                    {t === 'card' ? 'Pay With Card' : 'Bank Account'}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}

          {inTab.length > 1 && (
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={tab === 'card' ? 'Card payment' : 'Bank payment'}>
              {inTab.map((o) => (
                <button key={o.key} type="button" role="radio" aria-checked={selected?.key === o.key}
                  onClick={() => { setOption(o.key); setError(null); }} className={radioClass(selected?.key === o.key)}>
                  <span className="flex items-center gap-2">
                    {methodIcon(o.method)}
                    {o.label}
                  </span>
                  <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{o.hint}</span>
                </button>
              ))}
            </div>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}

          {payOptions.length === 0 ? (
            <div className="rounded-md border border-hairline bg-surface-sunken p-3 text-center">
              <p className="text-sm">Payment is arranged directly with the seller</p>
              <p className="mt-1 text-sm text-muted-foreground">
                There is no online payment for this order. Please contact the seller to agree how to pay.
              </p>
            </div>
          ) : !isManual && (
            <>
              <Button className="w-full" onClick={() => void pay()} disabled={busy || !!amountProblem}>
                {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  : selected?.method === 'bank_reference'
                    ? <Landmark className="h-4 w-4 mr-2" />
                    : <CreditCard className="h-4 w-4 mr-2" />}
                {selected?.method === 'bank_reference'
                  ? `Get a Code for ${formatMoney(chosenAmount() ?? 0, info.currency)}`
                  : `Pay ${formatMoney(chosenAmount() ?? 0, info.currency)}`}
              </Button>
              <p className="text-sm text-muted-foreground text-center">
                {selected?.method === 'bank_reference'
                  ? `Secure payment via ${selected.label.split('—')[1]?.trim() || 'bank transfer'}. You'll get a code to use in your banking app.`
                  : `Secure payment via ${selected?.label.split('—')[1]?.trim() || 'our provider'}. You'll be redirected to complete it.`}
              </p>
            </>
          )}
        </div>
      </PayPanel>

      {selected?.method === 'transfer' && info.bank_transfer && (
        <BankTransferPanel
          bank={info.bank_transfer}
          reference={info.internal_number}
          amount={chosenAmount() ?? info.amount_due}
          currency={info.currency}
        />
      )}
      {selected?.method === 'revtag' && info.bank_transfer?.revtag && (
        <RevtagPanel
          revtag={info.bank_transfer.revtag}
          beneficiary={info.bank_transfer.beneficiary}
          reference={info.internal_number}
          amount={chosenAmount() ?? info.amount_due}
          currency={info.currency}
        />
      )}
      {isManual && (
        <ProofUploadPanel token={token} proofs={proofs} onUploaded={(p) => setProofs((xs) => [p, ...xs])} />
      )}
    </div>
  );
};
