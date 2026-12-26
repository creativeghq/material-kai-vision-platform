// Public e-signature page — /sign/:token (registered OUTSIDE AuthGuard).
// Resolves a contract sign-token, shows the terms, and captures a typed legal signature.
// The signature + timestamp + IP (server-side) form the audit trail.
import React, { useId, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, FileSignature, CheckCircle2, AlertTriangle } from 'lucide-react';
import { HubFigures, HubLead } from '@/components/core/hub/HubFigures';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { contractsService } from '@/services/contractsService';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';

type Resolved =
  | { kind: 'loading' }
  | { kind: 'not_found' }
  | { kind: 'signed_already'; title?: string }
  | { kind: 'ready'; title: string; body: string | null; counterparty: string | null; effective: string | null; expiry: string | null; value: number | null; currency: string | null; contentHash: string };

export default function PublicContractSignPage() {
  const uid = useId();
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<Resolved>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { setState({ kind: 'not_found' }); return; }
    (async () => {
      try {
        const r = await contractsService.resolveToken(token);
        if (r.signed) setState({ kind: 'signed_already', title: r.contract?.title });
        else if (r.not_found || !r.contract || !r.content_hash) setState({ kind: 'not_found' });
        else setState({
          kind: 'ready',
          title: r.contract.title,
          body: r.contract.body_markdown,
          counterparty: r.contract.counterparty_name,
          effective: r.contract.effective_date,
          expiry: r.contract.expiry_date,
          value: r.contract.value === null || r.contract.value === undefined || r.contract.value === '' ? null : Number(r.contract.value),
          currency: r.contract.currency ?? null,
          contentHash: r.content_hash,
        });
      } catch {
        setState({ kind: 'not_found' });
      }
    })();
  }, [token]);

  const submit = async () => {
    if (!token || !name.trim() || !consent || state.kind !== 'ready') return;
    setSubmitting(true);
    setError(null);
    try {
      await contractsService.sign(token, {
        signer_name: name.trim(),
        signer_email: email.trim() || undefined,
        // Typed legal signature captured as a lightweight marker alongside the server-side audit.
        signature_image: `typed:${name.trim()}`,
        content_hash: state.contentHash,
      });
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit your signature.');
    } finally {
      setSubmitting(false);
    }
  };

  const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="min-h-screen bg-background px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-3xl">{children}</div>
    </div>
  );

  if (state.kind === 'loading') {
    return <Shell><div className="flex items-center justify-center gap-2 py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</div></Shell>;
  }
  if (state.kind === 'not_found') {
    return <Shell><div className="text-center py-12 space-y-2"><AlertTriangle className="h-8 w-8 mx-auto text-muted-foreground" /><h1 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Contract unavailable</h1><p className="text-sm text-muted-foreground">This signing link is invalid, expired, or has been withdrawn.</p></div></Shell>;
  }
  if (state.kind === 'signed_already' || done) {
    const title = state.kind === 'signed_already' ? state.title : undefined;
    return <Shell><div className="text-center py-12 space-y-2"><CheckCircle2 className="h-9 w-9 mx-auto text-success" /><h1 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Signed</h1><p className="text-sm text-muted-foreground">{title ? `"${title}" has been signed.` : 'This contract has been signed. Thank you.'}</p></div></Shell>;
  }

  const hasValue = state.value !== null && Number.isFinite(state.value);
  const dates = [
    ...(state.effective ? [{ label: 'Effective', value: formatDate(state.effective) }] : []),
    ...(state.expiry ? [{ label: 'Expires', value: formatDate(state.expiry) }] : []),
  ];

  return (
    <Shell>
      <h1 className="mb-6 text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{state.title}</h1>
      {hasValue
        ? <HubLead className="mb-7" lead={{ label: 'Contract Value', value: formatMoney(state.value, state.currency || 'EUR') }} figures={dates} />
        : <HubFigures className="mb-7" aria-label="Contract summary" figures={dates} />}

      {state.body && (
        <div className="max-h-[45vh] overflow-y-auto rounded-md border border-hairline bg-card p-5 text-base whitespace-pre-wrap leading-relaxed mb-7">
          {state.body}
        </div>
      )}

      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-name`}>Your full legal name <span className="text-destructive">*</span></Label>
            <Input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder={state.counterparty || 'Full Name'} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-email`}>Email (optional)</Label>
            <Input id={`${uid}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </div>
        </div>

        {name.trim() && (
          <div className="py-1">
            <p className="mb-1 text-sm text-muted-foreground">Signature</p>
            <p className="text-2xl" style={{ fontFamily: 'Segoe Script, "Brush Script MT", cursive' }}>{name.trim()}</p>
          </div>
        )}

        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5"  />
          <span>I have read and agree to the terms above, and I consent to signing this contract electronically.</span>
        </label>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Button className="w-full" disabled={!name.trim() || !consent || submitting} onClick={submit}>
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSignature className="h-4 w-4" />} Sign contract
        </Button>
        <p className="text-xs text-muted-foreground text-center">Your name, the time of signing, and your IP address are recorded for this agreement.</p>
      </div>
    </Shell>
  );
}
