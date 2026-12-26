import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, ArrowLeft } from 'lucide-react';

import { useUserRole } from '@/hooks/useUserRole';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { PageLoader } from '@/components/core/PageLoader';

interface AdminGuardProps {
  children: React.ReactNode;
  fallbackPath?: string;
}

export const AdminGuard: React.FC<AdminGuardProps> = ({
  children,
  fallbackPath = '/',
}) => {
  // Platform /admin surface is operator-only (owner/admin of the root workspace),
  // NOT every workspace admin — a dealer/architect owner must not reach it.
  const { isPlatformOperator, role, loading } = useUserRole();
  const navigate = useNavigate();

  // A guard that renders null while it decides is a blank SCREEN, not a blank slot: these sit
  // above the route <Suspense>, so nothing else is on the page to carry the wait. A permission
  // check that never resolves then looks exactly like a dead app — dark ground, no spinner, no
  // error, and nothing reported, because the app mounted perfectly well.
  if (loading) return <PageLoader />;

  if (!isPlatformOperator) {
    return (
      <div className="container mx-auto py-12">
        <Card className="max-w-md mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-12 h-12 bg-destructive/10 rounded-full flex items-center justify-center mb-4">
              <Shield className="w-6 h-6 text-destructive" />
            </div>
            <CardTitle className="text-xl">Access Restricted</CardTitle>
            <CardDescription>
              This page is only available to administrators.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="text-center text-sm text-muted-foreground">
              <p>
                Your current role:{' '}
                <span className="font-medium capitalize">{role}</span>
              </p>
              <p>
                Required role: <span className="font-medium">Admin</span>
              </p>
            </div>
            <Button
              onClick={() => navigate(fallbackPath)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  navigate(fallbackPath);
                }
              }}
              className="w-full"
              variant="outline"
            >
              <ArrowLeft className="w-4 h-4 mr-2" />
              Return to dashboard
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
};
