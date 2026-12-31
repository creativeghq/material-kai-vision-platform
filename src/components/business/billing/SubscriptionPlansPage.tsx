import { humanizeLabel } from '@/utils/humanize';
import React, { useState, useEffect } from 'react';
import { CreditCard, Check, Loader2, Crown, Zap, Star, RefreshCw, Mail } from 'lucide-react';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/core/ui/card';
import { HubEmptyState, HubIconTile } from '@/components/core/hub';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { billingService, SubscriptionPlan, UserSubscription } from '@/services/billing.service';
import { supabase } from '@/integrations/supabase/client';
import { tierRank } from '@/services/planAdminService';
import { formatMoney } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';
import { SelfHostingRequestDialog } from './SelfHostingRequestDialog';

export const SubscriptionPlansPage: React.FC = () => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [currentSubscription, setCurrentSubscription] = useState<UserSubscription | null>(null);
  const [processingPlanId, setProcessingPlanId] = useState<string | null>(null);
  const [modules, setModules] = useState<{ name: string; price_tier: string | null; enabled: boolean }[]>([]);
  const [selfHostingOpen, setSelfHostingOpen] = useState(false);

  // Modules a plan unlocks = every enabled module whose tier is at/below the plan's tier.
  const modulesForPlan = (planName: string): string[] => {
    const planRank = tierRank(planName.toLowerCase());
    return modules.filter((m) => m.enabled && tierRank(m.price_tier) <= planRank).map((m) => m.name).sort();
  };

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const [plansData, subscriptionData, modulesRes] = await Promise.all([
        billingService.getSubscriptionPlans(),
        billingService.getUserSubscription().catch(() => null),
        supabase.from('modules').select('name, price_tier, enabled').then((r) => r.data ?? []),
      ]);
      setPlans(plansData);
      setCurrentSubscription(subscriptionData);
      setModules(modulesRes as { name: string; price_tier: string | null; enabled: boolean }[]);
    } catch (error) {
      console.error('Error loading subscription data:', error);
      toast({
        title: 'Could not load subscription plans',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSubscribe = async (planId: string) => {
    try {
      setProcessingPlanId(planId);
      const { url } = await billingService.createSubscriptionCheckout(planId);

      if (url) {
        window.location.href = url;
      } else {
        toast({
          title: 'Info',
          description: 'Stripe integration is not yet configured',
        });
      }
    } catch (error) {
      console.error('Error creating checkout:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to start checkout',
        variant: 'destructive',
      });
    } finally {
      setProcessingPlanId(null);
    }
  };

  const formatPrice = (priceInCents: number, currency: string) => {
    const price = priceInCents / 100;
    return formatMoney(price, currency.toUpperCase());
  };

  const getPlanIcon = (index: number) => {
    const icons = [Zap, Star, Crown];
    return icons[index % icons.length];
  };

  const header = (
    <PageHeader
      icon={CreditCard}
      title="Subscription Plans"
      subtitle="Choose the perfect plan for your needs"
      breadcrumbs={[{ label: 'My Profile', to: '/profile' }, { label: 'Subscription Plans' }]}
    />
  );

  if (loading) {
    return (
      <div>
        {header}
        <div className="flex justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      </div>
    );
  }

  return (
    <div>
      {header}
      <div className="space-y-6 px-4 py-4 sm:px-6">
        {/* Current Subscription Banner */}
        {currentSubscription && (
          <Card>
            <CardContent className="py-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm">Current Plan</p>
                  <p className="text-lg font-medium">
                    {currentSubscription.subscription_plans?.name || 'Unknown Plan'}
                  </p>
                </div>
                <Badge variant={currentSubscription.status === 'active' ? 'success' : 'warning'}>
                  {currentSubscription.status}
                </Badge>
              </div>
            </CardContent>
          </Card>
        )}

      {/* Plans Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {plans.map((plan, index) => {
          const Icon = getPlanIcon(index);
          const isCurrentPlan = currentSubscription?.plan_id === plan.id;
          const isProcessing = processingPlanId === plan.id;

          return (
            <Card
              key={plan.id}
              className={isCurrentPlan ? 'border-primary' : undefined}
            >
              <CardHeader>
                <div className="flex items-start justify-between mb-2">
                  <HubIconTile icon={Icon} />
                  {isCurrentPlan && (
                    <Badge variant="success">Current</Badge>
                  )}
                </div>
                <CardTitle>{plan.display_name || plan.name}</CardTitle>
                <CardDescription className="text-muted-foreground">
                  {plan.description || 'Premium features and benefits'}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4">
                {/* Price */}
                <div className="py-2">
                  {plan.contact_sales ? (
                    <>
                      {/* No figure at all. A"€0" on an enquiry tier reads as free, which is the
                          one thing self hosting is not. */}
                      <div className="text-2xl font-medium">Let&rsquo;s talk</div>
                      <p className="text-muted-foreground text-sm mt-1">priced to your deployment</p>
                    </>
                  ) : (
                    <>
                      <div className="text-4xl font-medium tracking-tight tabular-nums">
                        {formatPrice(plan.price_in_cents, plan.currency)}
                      </div>
                      <p className="text-muted-foreground text-sm mt-1">per month</p>
                    </>
                  )}
                </div>

                {/* Features */}
                {plan.features && (
                  <div className="space-y-2">
                    {Object.entries(plan.features).filter(([, value]) => value !== false).map(([key, value]) => (
                      <div key={key} className="flex items-start gap-2">
                        <Check className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
                        <span className="text-sm">
                          {typeof value === 'boolean' && value
                            ? humanizeLabel(key)
                            : `${humanizeLabel(key)}: ${value === -1 ? 'Unlimited' : value}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Included modules — which features this plan unlocks. */}
                {modulesForPlan(plan.name).length > 0 && (
                  <div className="border-t border-hairline pt-3">
                    <p className="text-sm text-muted-foreground mb-1.5">Includes</p>
                    <div className="flex flex-wrap gap-1.5">
                      {modulesForPlan(plan.name).map((name) => (
                        <span key={name} className="rounded-xs bg-tile px-2 py-0.5 text-xs">{name}</span>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>

              <CardFooter>
                {plan.contact_sales ? (
                  <Button
                    onClick={() => setSelfHostingOpen(true)}
                  >
                    <Mail />Request Self Hosting
                  </Button>
                ) : plan.price_in_cents === 0 && !isCurrentPlan ? null : (
                <Button
                  onClick={() => handleSubscribe(plan.id)}
                  disabled={isCurrentPlan || isProcessing}
                  variant={isCurrentPlan ? 'outline' : 'default'}
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processing...
                    </>
                  ) : isCurrentPlan ? (
                    <><Check />Current Plan</>
                  ) : (
                    <><CreditCard />Subscribe Now</>
                  )}
                </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {plans.length === 0 && (
        <HubEmptyState
          icon={CreditCard}
          title="No subscription plans available"
          action={<Button variant="outline" onClick={() => void loadData()}><RefreshCw />Try Again</Button>}
        />
      )}
      </div>

      <SelfHostingRequestDialog open={selfHostingOpen} onClose={() => setSelfHostingOpen(false)} />
    </div>
  );
};

