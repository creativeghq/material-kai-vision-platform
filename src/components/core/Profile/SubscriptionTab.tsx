import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRight, Crown, Check, ExternalLink, Loader2, Key, Plus, X, Copy, Shield, Trash2, Lock, Mail, Megaphone } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { StripeService } from '@/services/stripe.service';
import { apiGatewayService, type ApiKey } from '@/services/apiGateway/apiGatewayService';
import { ChangelogList } from './ChangelogList';
import { ApplyForRoleCard } from './ApplyForRoleCard';
import { SelfHostingRequestDialog } from '@/components/business/billing/SelfHostingRequestDialog';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatDate } from '@/utils/datetime';
import { formatMoney, formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/core/errors/utils';

const stripeService = new StripeService();

interface PlanRow {
  id: string;
  name: string;
  display_name: string | null;
  description: string | null;
  price_in_cents: number;
  currency: string;
  contact_sales: boolean | null;
}

export const SubscriptionTab: React.FC = () => {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const changelogSlug = searchParams.get('changelog');
  // When the bell deep-links us with ?changelog=<slug>, default to the
  // Changes Log sub-tab so the entry is visible without an extra click.
  const [devTab, setDevTab] = useState<'api-keys' | 'changelog'>(
    changelogSlug ? 'changelog' : 'api-keys',
  );
  const [loading, setLoading] = useState(false);
  const [currentTier, setCurrentTier] = useState<string>('free');
  const [subscriptionStatus, setSubscriptionStatus] = useState<string>('');
  const [periodEnd, setPeriodEnd] = useState<string>('');

  // API Keys state
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [apiKeysLoading, setApiKeysLoading] = useState(false);
  const [generatingKey, setGeneratingKey] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [showNewKeyForm, setShowNewKeyForm] = useState(false);
  // The plaintext key, held ONLY for the render that follows its creation (#390). It is
  // not stored anywhere and cannot be fetched again — the list returns a prefix.
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; ok: boolean } | null>(null);

  const tiers = stripeService.getSubscriptionTiers();

  /** The plans the SERVER recognises (#360 CB-12): id, name and price. */
  const [planByName, setPlanByName] = useState<Record<string, PlanRow>>({});
  const [selfHostingOpen, setSelfHostingOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from('subscription_plans')
        .select('id, name, display_name, description, price_in_cents, currency, contact_sales')
        .eq('is_active', true);
      if (cancelled) return;
      const map: Record<string, PlanRow> = {};
      for (const row of (data ?? []) as PlanRow[]) map[row.name.toLowerCase()] = row;
      setPlanByName(map);
    })();
    return () => { cancelled = true; };
  }, []);
  const hasSubscription = currentTier !== 'free';

  useEffect(() => {
    loadSubscriptionData();
  }, [user]);

  useEffect(() => {
    if (user && hasSubscription) loadApiKeys();
  }, [user, hasSubscription]);

  const loadSubscriptionData = async () => {
    if (!user) return;

    try {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('subscription_tier, subscription_status, subscription_current_period_end')
        .eq('user_id', user.id)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        setCurrentTier(data.subscription_tier || 'free');
        setSubscriptionStatus(data.subscription_status || '');
        setPeriodEnd(data.subscription_current_period_end || '');
      }
    } catch (error) {
      console.error('Error loading subscription:', error);
    }
  };

  const loadApiKeys = async () => {
    if (!user) return;
    setApiKeysLoading(true);
    try {
      const keys = await apiGatewayService.getUserApiKeys(user.id);
      setApiKeys(keys);
    } catch (err) {
      const detail = err instanceof Error ? err.message : JSON.stringify(err);
      console.error(`Failed to load API keys: ${detail}`);
    } finally {
      setApiKeysLoading(false);
    }
  };

  const generateApiKey = async () => {
    if (!user || !newKeyName.trim()) return;
    setGeneratingKey(true);
    try {
      const key = await apiGatewayService.generateApiKey(user.id, newKeyName.trim(), { workspaceId: activeWorkspaceId });
      setApiKeys((prev) => [key, ...prev]);
      setNewKeyName('');
      setShowNewKeyForm(false);
      // The promise below used to be aspirational — the list returned the plaintext on
      // every read, so the key was shown in full every time. It is true now (#390).
      setNewlyCreatedKey((key as { plaintextOnce?: string }).plaintextOnce ?? null);
      toast({ title: 'API Key Created', description: 'Copy it now — it won\'t be shown in full again.' });
    } catch (err) {
      toast({ title: 'Failed to generate API key', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setGeneratingKey(false);
    }
  };

  const revokeApiKey = async (id: string) => {
    try {
      await apiGatewayService.revokeApiKey(id);
      setApiKeys((prev) => prev.map((k) => k.id === id ? { ...k, is_active: false } : k));
      toast({ title: 'Key Revoked', description: 'The API key has been deactivated.' });
    } catch (err) {
      toast({ title: 'Failed to revoke key', description: getErrorMessage(err), variant: 'destructive' });
    }
  };


  const testApiKey = async (key: ApiKey) => {
    setTestingKeyId(key.id);
    setTestResult(null);
    try {
      // Looked up by `key.api_key` before (#390) — which required the list to return
      // the plaintext credential, for a check that could only ever confirm what the
      // caller already had in hand. The row's own `is_active` is the same answer.
      const { data, error } = await supabase
        .from('api_keys')
        .select('id, is_active, expires_at')
        .eq('id', key.id)
        .maybeSingle();
      const notExpired = !data?.expires_at || new Date(data.expires_at) > new Date();
      const ok = !error && !!data?.is_active && notExpired;
      setTestResult({ id: key.id, ok });
      toast({
        title: ok ? 'Key Active' : 'Key Inactive',
        description: ok
          ? 'This key is active and has not expired.'
          : 'This key is revoked or expired.',
        variant: ok ? 'default' : 'destructive',
      });
      setTimeout(() => setTestResult(null), 5000);
    } catch (error) {
      setTestResult({ id: key.id, ok: false });
      toast({ title: 'Could not verify the API key', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleSubscribe = async (tier: ReturnType<typeof stripeService.getSubscriptionTiers>[number]) => {
    const planId = planByName[tier.id.toLowerCase()]?.id;
    if (!user || !planId) {
      toast({
        title: 'That plan is not available right now',
        description: 'It has no active pricing configured. Try again shortly, or contact support.',
        variant: 'destructive',
      });
      return;
    }

    setLoading(true);
    try {
      const { url } = await stripeService.createSubscriptionCheckoutSession(planId);

      if (url) window.location.href = url;
    } catch (error) {
      console.error('Error creating checkout session:', error);
      toast({
        title: 'Could not start checkout',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleManageSubscription = async () => {
    if (!user) return;

    setLoading(true);
    try {
      const response = await stripeService.createCustomerPortalSession();
      if (response?.url && response.url.startsWith('https://')) {
        window.location.href = response.url;
      } else {
        toast({
          title: 'Unable to open portal',
          description: 'Subscription management is not available yet. Please contact support.',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Error opening customer portal:', error);
      const message = error instanceof Error ? error.message : 'Failed to open subscription management.';
      toast({
        title: 'Error',
        description: message.includes('No Stripe customer')
          ? 'No active subscription found. Subscribe to a plan first.'
          : `${message} Please try again.`,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">

      {/* Current Subscription */}
      {currentTier !== 'free' && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Crown className="h-4 w-4 text-primary" />
              Current Subscription
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-2xl font-medium tracking-tight capitalize">{currentTier} Plan</p>
                <span className="text-sm text-muted-foreground flex items-center gap-1">
                  Status: <Badge variant={subscriptionStatus === 'active' ? 'success' : 'neutral'}>{subscriptionStatus}</Badge>
                </span>
                {periodEnd && (
                  <p className="text-sm text-muted-foreground mt-1">
                    Renews on: {formatDate(periodEnd)}
                  </p>
                )}
              </div>
              <Button onClick={handleManageSubscription} disabled={loading} variant="outline">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                Manage Subscription
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Apply for Dealer / Factory — sits above the plan grid */}
      <ApplyForRoleCard />

      {/* Available Plans */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {tiers.map((tier) => {
          const plan = planByName[tier.id];
          return (
          <Card
            key={tier.id}
            className={`rounded-[var(--radius-panel)] ${
              tier.id === currentTier ? 'ring-2 ring-primary' : ''
            }`}
          >
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                {plan?.display_name || tier.name}
                <div className="flex gap-1">
                  {'popular' in tier && tier.popular && <Badge variant="neutral">Popular</Badge>}
                  {tier.id === currentTier && <Badge variant="success">Current</Badge>}
                </div>
              </CardTitle>
              <CardDescription>
                {plan?.contact_sales ? plan.description : (
                  <>
                    <span className="text-4xl font-medium tracking-tight text-foreground">
                      {plan ? formatMoney(plan.price_in_cents / 100, plan.currency, { decimals: 0 }) : '—'}
                    </span>
                    {!!plan?.price_in_cents && <span className="text-muted-foreground">/month</span>}
                  </>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!plan?.contact_sales && <><p className="text-sm font-medium">{formatNumber(tier.monthlyCredits)} credits/month</p>
              <ul className="space-y-2">
                {tier.features.map((feature, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul></>}
              {plan?.contact_sales && tier.id !== currentTier && (
                <Button onClick={() => setSelfHostingOpen(true)} className="self-start"><Mail />Request self hosting</Button>
              )}
              {tier.id !== currentTier && tier.id !== 'free' && plan && !plan.contact_sales && (
                <Button
                  onClick={() => handleSubscribe(tier)}
                  disabled={loading}
                  className="self-start"
                >
                  {loading ? <Loader2 className="animate-spin" /> : <ArrowRight />}
                  {tiers.indexOf(tier) < tiers.findIndex((t) => t.id === currentTier)
                    ? `Downgrade to ${tier.name}`
                    : `Subscribe to ${tier.name}`}
                </Button>
              )}
              {tier.id === 'free' && currentTier !== 'free' && (
                <Button
                  onClick={handleManageSubscription}
                  disabled={loading}
                  variant="outline"
                  className="self-start"
                >
                  {loading ? <Loader2 className="animate-spin" /> : <X />}
                  Cancel Subscription
                </Button>
              )}
            </CardContent>
          </Card>
          );
        })}
      </div>
      <SelfHostingRequestDialog open={selfHostingOpen} onClose={() => setSelfHostingOpen(false)} />

      {/* Developer Resources — API Keys + Changes Log nested tabs */}
      <Tabs
        value={devTab}
        onValueChange={(v) => {
          setDevTab(v as 'api-keys' | 'changelog');
          // When the user navigates AWAY from the Changes Log tab clear the
          // deep-link param so a refresh doesn't keep snapping them back.
          if (v !== 'changelog' && changelogSlug) {
            const next = new URLSearchParams(searchParams);
            next.delete('changelog');
            setSearchParams(next, { replace: true });
          }
        }}
        className="space-y-4"
      >
        <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
          <TabsTrigger value="api-keys" className="flex items-center gap-2">
            <Key className="h-4 w-4" />
            API Keys
          </TabsTrigger>
          <TabsTrigger value="changelog" className="flex items-center gap-2">
            <Megaphone className="h-4 w-4" />
            Changes Log
          </TabsTrigger>
        </TabsList>

        <TabsContent value="api-keys" className="mt-0">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2"><Key className="h-4 w-4 text-primary" />API Keys</CardTitle>
            {hasSubscription && (
              <Button size="sm" variant="outline" onClick={() => setShowNewKeyForm((v) => !v)}>
                <Plus className="h-3.5 w-3.5" />Generate key
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {!hasSubscription ? (
            <div className="flex items-center gap-3 p-4 rounded-md border bg-muted/30">
              <Lock className="h-5 w-5 text-muted-foreground shrink-0" />
              <div>
                <p className="text-sm font-medium">Subscription Required to Generate API Key</p>
                <p className="text-xs text-muted-foreground">Subscribe to a Pro or Enterprise plan above to unlock API access.</p>
              </div>
            </div>
          ) : (
            <>
              {newlyCreatedKey && (
                <div className="p-3 border border-hairline rounded-sm bg-surface-sunken space-y-2">
                  <p className="text-sm font-semibold">
                    Copy this key now — it cannot be shown again
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-mono break-all">{newlyCreatedKey}</code>
                    <Button aria-label="Copy"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(newlyCreatedKey);
                        setCopiedKeyId('new');
                        setTimeout(() => setCopiedKeyId(null), 2000);
                      }}
                    >
                      {copiedKeyId === 'new'
                        ? <Check className="h-3.5 w-3.5" />
                        : <Copy className="h-3.5 w-3.5" />}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setNewlyCreatedKey(null)}>
                      <Check />Done
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Only a hash is stored. If it is lost, revoke this key and issue another.
                  </p>
                </div>
              )}

              {showNewKeyForm && (
                <div className="flex gap-2 pb-2">
                  <Input
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), generateApiKey())}
                    placeholder="Key name (e.g. My App, Testing…)"
                    className="flex-1"
                    autoFocus
                  />
                  <Button size="sm" onClick={generateApiKey} disabled={!newKeyName.trim() || generatingKey}>
                    {generatingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Create'}
                  </Button>
                  <Button aria-label="Close" size="sm" variant="ghost" onClick={() => { setShowNewKeyForm(false); setNewKeyName(''); }}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}

              {apiKeysLoading ? (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : apiKeys.length > 0 ? (
                <div className="space-y-2">
                  {apiKeys.map((key) => (
                    <div key={key.id} className={`flex items-center justify-between p-3 rounded-md border ${key.is_active ? 'bg-muted/30' : 'bg-destructive/5 border-destructive/20 opacity-70'}`}>
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <Shield className={`h-4 w-4 shrink-0 ${key.is_active ? 'text-[hsl(var(--delta-good))]' : 'text-muted-foreground'}`} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-sm truncate">{key.key_name}</p>
                            {key.is_active ? (
                              <Badge variant="success">Active</Badge>
                            ) : (
                              <Badge variant="error">Revoked</Badge>
                            )}
                          </div>
                          {/* Hashed (#390) — `key_prefix` is what identifies a key to a
                              human. The reveal and copy buttons went with the value they
                              served: a key that can be re-read on demand is a plaintext
                              key with extra steps. Shown in full once, at creation. */}
                          <p className="text-xs text-muted-foreground font-mono">
                            {key.is_active
                              ? `${key.key_prefix ?? 'kai_'}${'•'.repeat(24)}`
                              : '— revoked —'}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Created {formatDate(key.created_at)}
                            {key.last_used_at && ` · Last used ${formatDate(key.last_used_at)}`}
                            {key.expires_at && ` · Expires ${formatDate(key.expires_at)}`}
                          </p>
                        </div>
                      </div>
                      {key.is_active && (
                        <div className="flex items-center gap-1 shrink-0 ml-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            className={`h-8 p-0 text-xs gap-1 ${testResult?.id === key.id ? (testResult.ok ? 'text-[hsl(var(--delta-good))]' : 'text-destructive') : ''}`}
                            onClick={() => testApiKey(key)}
                            disabled={testingKeyId === key.id}
                          >
                            {testingKeyId === key.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : testResult?.id === key.id ? (
                              testResult.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />
                            ) : (
                              <Shield className="h-3.5 w-3.5" />
                            )}
                            <span className="hidden sm:inline">Test</span>
                          </Button>
                          <Button aria-label="Delete" size="sm" variant="ghost" className="h-8 w-8 p-0 text-destructive hover:text-destructive" onClick={() => revokeApiKey(key.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground"><NoneYet>No API keys yet. Generate one to access the Material KAI API.</NoneYet></p>
              )}
            </>
          )}
        </CardContent>
      </Card>
        </TabsContent>

        <TabsContent value="changelog" className="mt-0">
          <ChangelogList highlightSlug={changelogSlug} />
        </TabsContent>
      </Tabs>
    </div>
  );
};

