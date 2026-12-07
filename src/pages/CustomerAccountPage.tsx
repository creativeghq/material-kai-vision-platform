import React, { useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Loader2, Mail, KeyRound, Building2, ArrowLeft } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { FormSection, FormGrid, FormField } from '@/components/core/ui/form-layout';
import { PageLoader } from '@/components/core/PageLoader';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A customer's door to their account (#614). Private customers sign in with an emailed code; a
 * trader keeps a password login. Access follows the CONFIRMED email: whatever a business sent to it
 * is there, with no invitation step.
 */
const CustomerAccountPage: React.FC = () => {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const ws = useMemo(() => {
    const v = params.get('ws');
    return v && UUID_RE.test(v) ? v : null;
  }, [params]);
  const portalPath = `/portal${ws ? `?ws=${ws}` : ''}`;
  const [email, setEmail] = useState((params.get('email') ?? '').trim());

  if (loading) return <PageLoader />;
  if (user) return <Navigate to={portalPath} replace />;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-lg">Your Account</CardTitle>
          <CardDescription>
            Quotes, orders, invoices, receipts and your statement, for every business you buy from on
            this platform.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="code">
            <TabsList className="mb-4">
              <TabsTrigger value="code"><Mail className="mr-1.5 h-3.5 w-3.5" /> Email Code</TabsTrigger>
              <TabsTrigger value="business"><Building2 className="mr-1.5 h-3.5 w-3.5" /> Business Login</TabsTrigger>
            </TabsList>
            <TabsContent value="code">
              <EmailCodeForm email={email} setEmail={setEmail} ws={ws} />
            </TabsContent>
            <TabsContent value="business">
              <BusinessLoginForm email={email} setEmail={setEmail} portalPath={portalPath} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
};

const EmailCodeForm: React.FC<{ email: string; setEmail: (v: string) => void; ws: string | null }> = ({ email, setEmail, ws }) => {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const sendCode = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const { error: fnErr } = await supabase.functions.invoke('customer-account-login', {
        body: { email: email.trim(), ...(ws ? { workspace_id: ws } : {}) },
      });
      if (fnErr) throw new Error(await edgeErrorMessage(fnErr));
      setStep('code');
      setNotice(`We sent a code to ${email.trim()}. It can take a minute to arrive.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not send a code just now.');
    } finally { setBusy(false); }
  };

  const verify = async () => {
    setBusy(true); setError(null);
    try {
      const { error: vErr } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
      if (vErr) throw vErr;
    } catch {
      setError('That code is not valid or has expired. Check it, or ask for a new one.');
    } finally { setBusy(false); }
  };

  if (step === 'code') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void verify(); }}>
        {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
        <FormField label="Sign-In Code">
          <Input inputMode="numeric" autoComplete="one-time-code" autoFocus value={code}
            onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))} className="tracking-[0.3em] tabular-nums" />
        </FormField>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy || code.length < 6}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />}
          Sign in
        </Button>
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
            onClick={() => { setStep('email'); setCode(''); setError(null); }}>
            <ArrowLeft className="h-3.5 w-3.5" /> Different email
          </button>
          <button type="button" className="text-primary hover:underline" disabled={busy} onClick={() => void sendCode()}>
            Send a new code
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void sendCode(); }}>
      <FormField label="Email" hint="Use the address your supplier sends your documents to. No password needed.">
        <Input type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
      </FormField>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || !email.trim()}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
        Email me a code
      </Button>
    </form>
  );
};

interface BusinessDetails { name: string; vat: string; tax_office: string; address: string; city: string; postal_code: string }
const EMPTY_BUSINESS: BusinessDetails = { name: '', vat: '', tax_office: '', address: '', city: '', postal_code: '' };

const BusinessLoginForm: React.FC<{ email: string; setEmail: (v: string) => void; portalPath: string }> = ({ email, setEmail, portalPath }) => {
  const [mode, setMode] = useState<'signin' | 'create'>('signin');
  const [password, setPassword] = useState('');
  const [business, setBusiness] = useState<BusinessDetails>(EMPTY_BUSINESS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const set = (k: keyof BusinessDetails) => (e: React.ChangeEvent<HTMLInputElement>) => setBusiness((b) => ({ ...b, [k]: e.target.value }));

  const signIn = async () => {
    setBusy(true); setError(null);
    const { error: sErr } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (sErr) setError('Email or password is not right. You can also sign in with an emailed code.');
    setBusy(false);
  };

  const create = async () => {
    setBusy(true); setError(null);
    const { error: uErr } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}${portalPath}`,
        data: { customer_account: true, customer_business: business },
      },
    });
    setBusy(false);
    if (uErr) { setError(uErr.message); return; }
    setSent(true);
  };

  if (sent) {
    return (
      <div className="space-y-2 text-sm">
        <p className="font-medium">Check your email</p>
        <p className="text-muted-foreground">
          We sent a confirmation link to {email.trim()}. Once you confirm it, your account opens with
          everything your suppliers have sent to that address.
        </p>
      </div>
    );
  }

  if (mode === 'signin') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void signIn(); }}>
        <FormField label="Email">
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        <FormField label="Password">
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy || !email.trim() || !password}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Sign in
        </Button>
        <div className="flex items-center justify-between text-sm">
          <a className="text-muted-foreground hover:text-foreground" href="/auth">Forgot password?</a>
          <button type="button" className="text-primary hover:underline" onClick={() => { setMode('create'); setError(null); }}>
            Create a business login
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <FormSection title="Login">
        <FormField label="Work Email" hint="The address your suppliers send your documents to.">
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        <FormField label="Password" hint="At least 8 characters.">
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
      </FormSection>
      <FormSection title="Company" description="Your own business details. Your suppliers' records are not changed by them.">
        <FormField label="Company Name"><Input value={business.name} onChange={set('name')} /></FormField>
        <FormGrid cols={2}>
          <FormField label="VAT Number (ΑΦΜ)"><Input value={business.vat} onChange={set('vat')} /></FormField>
          <FormField label="Tax Office (ΔΟΥ)" optional><Input value={business.tax_office} onChange={set('tax_office')} /></FormField>
        </FormGrid>
        <FormField label="Address" optional><Input value={business.address} onChange={set('address')} /></FormField>
        <FormGrid cols={2}>
          <FormField label="City" optional><Input value={business.city} onChange={set('city')} /></FormField>
          <FormField label="Postal Code" optional><Input value={business.postal_code} onChange={set('postal_code')} /></FormField>
        </FormGrid>
      </FormSection>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full"
        disabled={busy || !email.trim() || password.length < 8 || !business.name.trim() || !business.vat.trim()}>
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create business login
      </Button>
      <button type="button" className="text-sm text-muted-foreground hover:text-foreground" onClick={() => { setMode('signin'); setError(null); }}>
        I already have a login
      </button>
    </form>
  );
};

export default CustomerAccountPage;
