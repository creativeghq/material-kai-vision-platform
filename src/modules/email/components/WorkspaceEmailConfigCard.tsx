/**
 * Per-workspace email BYOK: the workspace picks a provider (Resend or send.io) and brings its own
 * key + verified sender. Keys are never returned to the browser, only whether one is set; each
 * provider keeps its own key, so switching back does not ask for it again.
 */
import React, { useId, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { Badge } from '@/components/core/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Loader2, Save, Mail, ExternalLink, ShieldCheck, Send, SlidersHorizontal } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { emailService, isSenderNotConfigured } from '@/modules/email/services/emailService';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Link } from 'react-router-dom';
import { DEFAULT_EMAIL_PROVIDER, EMAIL_PROVIDERS, OFFERED_EMAIL_PROVIDER_IDS, OFFERED_EMAIL_PROVIDER_NAMES, emailProviderOf } from '@/modules/email/emailProviders';
import type { EmailProviderId } from '@/modules/email/emailProviders';

export const WorkspaceEmailConfigCard: React.FC<{ workspaceId: string; onSaved?: () => void }> = ({ workspaceId, onSaved }) => {
  const uid = useId();
  const { toast } = useToast();
  // The operator edits the PLATFORM sender itself (email_settings) at
  // /admin/modules/email/settings. Everyone else can only bring their own Resend.
  const { isPlatformOperator } = useWorkspace();
  const [apiKey, setApiKey] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [provider, setProvider] = useState<EmailProviderId>(DEFAULT_EMAIL_PROVIDER);
  const [savedProvider, setSavedProvider] = useState<EmailProviderId>(DEFAULT_EMAIL_PROVIDER);
  const [keysSet, setKeysSet] = useState<Record<EmailProviderId, boolean>>({ resend: false, sendio: false });
  const [enabled, setEnabled] = useState(true);
  const [limit, setLimit] = useState<number | null>(null);
  const [sentToday, setSentToday] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  // Set when sends currently resolve to the platform default sender (no own Resend in effect).
  const [platformSender, setPlatformSender] = useState<{ email: string | null; name: string | null } | null>(null);
  const [platformReply, setPlatformReply] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const c = await emailService.getWorkspaceConfig(workspaceId).catch(() => null);
      if (cancelled) return;
      setFromEmail(c?.from_email ?? '');
      setFromName(c?.from_name ?? '');
      setReplyTo(c?.reply_to ?? '');
      setApiKey('');
      const p = emailProviderOf(c?.provider).id;
      setProvider(p);
      setSavedProvider(p);
      setKeysSet({ resend: !!c?.has_resend_key, sendio: !!c?.has_sendio_key });
      setEnabled(c?.enabled ?? true);
      setLimit(c?.effective_daily_limit ?? null);
      setSentToday(c?.sent_today ?? 0);
      setPlatformSender(c?.source === 'platform' ? { email: c.platform_from_email, name: c.platform_from_name } : null);
      setPlatformReply(c?.platform_reply_to ?? '');
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [workspaceId]);

  // Prefill the test recipient with the signed-in user's email.
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => { if (data.user?.email) setTestTo(data.user.email); });
  }, []);

  const sendTest = async () => {
    if (!testTo.trim()) { toast({ title: 'Enter a recipient', variant: 'destructive' }); return; }
    setTesting(true);
    try {
      await emailService.sendTestEmail(workspaceId, testTo.trim());
      toast({ title: 'Test email sent', description: `Check ${testTo.trim()} (and spam).` });
    } catch (err: any) {
      if (isSenderNotConfigured(err)) {
        toast({ title: 'Connect your email first', description: `Save a ${EMAIL_PROVIDERS[provider].label} API key + verified sender above, then test.`, variant: 'destructive' });
      } else {
        toast({ title: 'Test failed', description: err?.message ?? 'Unknown error', variant: 'destructive' });
      }
    } finally { setTesting(false); }
  };

  const save = async () => {
    if (!fromEmail.trim()) {
      toast({ title: 'Sender email required', description: `Enter the verified sender address on your ${EMAIL_PROVIDERS[provider].label} domain.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await emailService.saveWorkspaceConfig(workspaceId, {
        provider,
        apiKey: apiKey.trim() || undefined,
        fromEmail: fromEmail.trim(),
        fromName: fromName.trim() || null,
        replyTo: replyTo.trim() || null,
        enabled,
      });
      if (apiKey.trim()) setKeysSet((k) => ({ ...k, [provider]: true }));
      setSavedProvider(provider);
      setApiKey('');
      toast({ title: 'Email settings saved' });
      onSaved?.();
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  if (loading) return <Card><CardContent className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></CardContent></Card>;

  // What a send resolves to right now: your own values when you have them, the platform's
  // otherwise. The form fields hold YOUR override and stay empty until you set one — these are
  // what actually goes on the message.
  const effectiveFrom = fromEmail.trim() || platformSender?.email || '';
  const effectiveName = fromName.trim() || (fromEmail.trim() ? '' : platformSender?.name || '');
  const platformReplyTo = platformSender ? platformReply : '';
  const info = EMAIL_PROVIDERS[provider];
  const hasKey = keysSet[provider];

  return (
    <Card>
      <CardHeader className="border-b border-border/60 px-5 py-3">
        <CardTitle className="flex items-center gap-2"><Mail className="h-4 w-4" /> Email Sender (Bring Your Own Provider)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 p-5">
        {/* ALWAYS shown when a send currently resolves to the platform sender. This used to be
            suppressed in the BYOK-required context (Email Marketing), which removed the only
            statement on the page of which address mail actually goes out from — leaving an empty
            form under a "configured" banner. Whether your own Resend is REQUIRED is a separate
            question from what is in effect today, and the second one always deserves an answer. */}
        {platformSender && (platformSender.email || platformSender.name) && (
          <div className="rounded-md border border-hairline bg-surface-sunken p-3 space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-foreground" />
              <span className="text-sm font-medium">Platform default sender is active</span>
              <Badge className="bg-surface-sunken text-foreground border-hairline">In Use</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Your emails currently go out as{' '}
              <code className="font-mono">{platformSender.name ? `${platformSender.name} <${platformSender.email ?? ''}>` : platformSender.email}</code>.
              Nothing to set up — connect your own {OFFERED_EMAIL_PROVIDER_NAMES} below only to send from your own domain instead.
            </p>
            {/* For the operator this IS their sending identity, and it is editable — just not
                here. Without the link the page showed the address and no way to change it, which
                reads as "not configurable" rather than "configured somewhere else". */}
            {isPlatformOperator && (
              <Link
                to="/admin/modules/email/settings"
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <SlidersHorizontal className="h-3 w-3" /> Edit the platform sender
              </Link>
            )}
          </div>
        )}
        {/* One description, because this card has one job. It used to carry a second, conditional
            copy block reading "This is required to unlock Templates and Campaigns" — an ACTIVATION
            prompt that Email Marketing showed permanently, including on the settings tab you reach
            after everything is already unlocked. Activation copy belongs at the activation step. */}
        <p className="text-xs text-muted-foreground">
          Send your invoices, statements, quotes, catalog emails and bulk campaigns from <strong>your own</strong>{' '}
          email provider account — pick the provider, paste its API key and a sender address on a domain
          you've verified there. Tenant marketing campaigns require this; transactional mail falls back
          to the platform sender without it.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {OFFERED_EMAIL_PROVIDER_IDS.length > 1 && (
          <div className="space-y-1">
            <Label htmlFor={`${uid}-provider`} className="text-xs">Provider</Label>
            <Select value={provider} onValueChange={(v) => { setProvider(v as EmailProviderId); setApiKey(''); }}>
              <SelectTrigger id={`${uid}-provider`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {OFFERED_EMAIL_PROVIDER_IDS.map((id) => (
                  <SelectItem key={id} value={id}>
                    {EMAIL_PROVIDERS[id].label}{keysSet[id] ? ' · Key Saved' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">{info.label} API Key</Label>
            <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="new-password" placeholder={hasKey ? '•••••••• (configured — leave blank to keep)' : `${info.keyPrefix}...`} />
            <p className="text-xs text-muted-foreground">Use a full-access key. A sending-only key sends, but cannot read open/click stats or sync contacts.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <a href={info.keysUrl} target="_blank" rel="noreferrer" className="text-primary underline inline-flex items-center gap-1">
            Create a {info.label} API key <ExternalLink className="h-3 w-3" />
          </a>
          <a href={info.domainsUrl} target="_blank" rel="noreferrer" className="text-primary underline inline-flex items-center gap-1">
            Verify your domain at {info.label} <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        {provider !== savedProvider && (
          <p className="text-xs text-[hsl(var(--accent-text))]">
            Saving switches every send from {EMAIL_PROVIDERS[savedProvider].label} to {info.label}
            {hasKey ? '.' : ` — paste a ${info.label} key first, or this workspace has no sender of its own.`}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Placeholders show the INHERITED value, not an invented example. An empty field under
              a "sender configured" banner reads as broken; the same field showing the address that
              is actually in use reads as "inherited, override if you want" — which is the truth. */}
          <div className="space-y-1">
            <Label htmlFor={`${uid}-from-email`} className="text-xs">From Email</Label>
            <Input id={`${uid}-from-email`} value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} placeholder={platformSender?.email || 'billing@yourdomain.com'} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-from-name`} className="text-xs">From name <span className="text-muted-foreground">(optional)</span></Label>
            <Input id={`${uid}-from-name`} value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder={platformSender?.name || 'Your Company'} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-reply-to`} className="text-xs">Reply-to <span className="text-muted-foreground">(optional)</span></Label>
          <Input id={`${uid}-reply-to`} value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder={platformReplyTo || 'Same as From email'} type="email" />
          <p className="text-[11px] text-muted-foreground">
            Where customer replies go. Leave blank to reply to the From email. Applied to every email
            you send — quotes, invoices, statements, catalog and campaigns.
          </p>
        </div>
        {/* What the recipient actually sees — for the sender that is IN EFFECT, which is the
            platform one until you save your own. This used to render only when `fromEmail` was
            filled, so the one workspace whose fields are legitimately empty (the operator's, on
            the platform sender) was also the one shown nothing. */}
        {effectiveFrom && (
          <div className="rounded-md border border-border/60 bg-muted/20 p-3 text-xs space-y-0.5">
            <div className="text-muted-foreground">
              Recipients will see{!fromEmail.trim() && platformSender ? ' (from the platform sender)' : ''}:
            </div>
            <div><span className="text-muted-foreground">From:</span>{' '}
              <code className="font-mono">{effectiveName ? `${effectiveName} <${effectiveFrom}>` : effectiveFrom}</code></div>
            <div><span className="text-muted-foreground">Reply-to:</span>{' '}
              <code className="font-mono">{replyTo.trim() || platformReplyTo || effectiveFrom}</code></div>
          </div>
        )}
        <div className="flex items-center justify-between rounded-md border border-border/60 p-3">
          <div className="text-sm">Use my {info.label} account</div>
          <Switch aria-label={`Use my ${info.label} account`} checked={enabled} onCheckedChange={setEnabled} />
        </div>
        {limit != null && (
          <p className="text-xs text-muted-foreground">
            Daily send limit: <strong>{sentToday}/{limit}</strong> used today. This cap is set by the platform.
          </p>
        )}
        <div>
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />} Save
          </Button>
        </div>

        {/* Test send — verifies the saved sender end-to-end (uses BYOK when configured). */}
        <div className="border-t border-border/60 pt-3 space-y-1.5">
          <Label htmlFor={`${uid}-test-to`} className="text-xs">Send a test email</Label>
          <div className="flex items-center gap-2">
            <Input id={`${uid}-test-to`} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" type="email" className="flex-1" />
            <Button size="sm" variant="outline" onClick={sendTest} disabled={testing} className="shrink-0">
              {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />} Send Test
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Sends using your saved sender above. Save first if you just changed the key.</p>
        </div>
      </CardContent>
    </Card>
  );
};
