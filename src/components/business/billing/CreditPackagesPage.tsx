import React, { useState, useEffect } from 'react';
import { Coins, Loader2, Sparkles, Zap, Rocket, RefreshCw } from 'lucide-react';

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
import { billingService, CreditPackage, UserCredits } from '@/services/billing.service';
import { formatMoney } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';

export const CreditPackagesPage: React.FC = () => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [packages, setPackages] = useState<CreditPackage[]>([]);
  const [userCredits, setUserCredits] = useState<UserCredits | null>(null);
  const [processingPackageId, setProcessingPackageId] = useState<string | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const [packagesData, creditsData] = await Promise.all([
        billingService.getCreditPackages(),
        billingService.getUserCredits().catch(() => null),
      ]);
      setPackages(packagesData);
      setUserCredits(creditsData);
    } catch (error) {
      console.error('Error loading credit packages:', error);
      toast({
        title: 'Could not load credit packages',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handlePurchase = async (packageId: string) => {
    try {
      setProcessingPackageId(packageId);
      const { url } = await billingService.purchaseCredits(packageId);

      if (url) {
        window.location.href = url;
      } else {
        toast({
          title: 'Info',
          description: 'Stripe integration is not yet configured',
        });
      }
    } catch (error) {
      console.error('Error purchasing credits:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to purchase credits',
        variant: 'destructive',
      });
    } finally {
      setProcessingPackageId(null);
    }
  };

  const formatPrice = (priceInCents: number, currency: string) => {
    const price = priceInCents / 100;
    return formatMoney(price, currency.toUpperCase());
  };

  const formatCredits = (credits: number) => {
    return new Intl.NumberFormat('en-US').format(credits);
  };

  const getPackageIcon = (index: number) => {
    const icons = [Sparkles, Zap, Rocket];
    return icons[index % icons.length];
  };

  const calculateValuePerCredit = (priceInCents: number, credits: number, currency: string) =>
    formatMoney(priceInCents / credits / 100, currency.toUpperCase(), { decimals: 4, maxDecimals: 4 });

  const header = (
    <PageHeader
      icon={Coins}
      title="Credit Packages"
      subtitle="Purchase credits to use AI features"
      breadcrumbs={[{ label: 'My Profile', to: '/profile' }, { label: 'Credit Packages' }]}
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
        {/* Current Balance */}
        {userCredits && (
          <Card className="max-w-md">
            <CardContent className="py-6">
              <div>
                <p className="text-sm mb-2">Current Balance</p>
                <div className="text-5xl font-medium tracking-tight tabular-nums">
                  {formatCredits(userCredits.balance)}
                </div>
                <p className="text-muted-foreground text-sm mt-2">credits available</p>
              </div>
            </CardContent>
          </Card>
        )}

      {/* Packages Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {packages.map((pkg, index) => {
          const Icon = getPackageIcon(index);
          const isProcessing = processingPackageId === pkg.id;
          const valuePerCredit = calculateValuePerCredit(pkg.price_in_cents, pkg.credits, pkg.currency);

          return (
            <Card key={pkg.id}>
              <CardHeader>
                <div className="flex items-start justify-between mb-2">
                  <HubIconTile icon={Icon} />
                  {index === packages.length - 1 && (
                    <Badge variant="info">Best Value</Badge>
                  )}
                </div>
                <CardTitle>{pkg.name}</CardTitle>
                <CardDescription className="text-muted-foreground">
                  {formatCredits(pkg.credits)} credits
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4">
                {/* Price */}
                <div className="py-2">
                  <div className="text-4xl font-medium tracking-tight tabular-nums">
                    {formatPrice(pkg.price_in_cents, pkg.currency)}
                  </div>
                  <p className="text-muted-foreground text-sm mt-1">
                    {valuePerCredit} per credit
                  </p>
                </div>

                {/* Features */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span>AI Image Analysis</span>
                    <span className="font-semibold">{Math.floor(pkg.credits / 10)} uses</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>PDF Processing</span>
                    <span className="font-semibold">{Math.floor(pkg.credits / 50)} documents</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>AI Search Queries</span>
                    <span className="font-semibold">{Math.floor(pkg.credits / 5)} queries</span>
                  </div>
                </div>
              </CardContent>

              <CardFooter>
                <Button
                  onClick={() => handlePurchase(pkg.id)}
                  disabled={isProcessing}
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processing...
                    </>
                  ) : (
                    <>
                      <Coins className="h-4 w-4" />
                      Purchase Now
                    </>
                  )}
                </Button>
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {packages.length === 0 && (
        <HubEmptyState
          icon={Coins}
          title="No credit packages available"
          action={<Button variant="outline" onClick={() => void loadData()}><RefreshCw />Try again</Button>}
        />
      )}
      </div>
    </div>
  );
};

