import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Route } from 'react-router-dom';

import { AuthGuard } from '@/components/core/AuthGuard';
import { AdminGuard } from '@/components/core/AdminGuard';
import { WorkspaceAdminGuard } from '@/components/core/WorkspaceAdminGuard';
import { EntitlementGuard } from '@/components/core/EntitlementGuard';
import { Layout } from '@/components/core/Layout';
import { lazyWithRetry } from '@/utils/lazyWithRetry';
import { PageErrorBoundary } from '@/components/core/ErrorBoundary';
import { PageLoader } from '@/components/core/PageLoader';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Button } from '@/components/core/ui/button';

import { registeredModules } from './registry';
import { useModule } from './useEnabledModules';

// Lazy on purpose: AdminShell → Layout → Sidebar → modules/_core is a cycle back to this file,
// and a static import made pages evaluating that cycle first render blank.
const AdminLayout = lazyWithRetry(() => import('@/components/Admin/HQ/AdminShell').then((m) => ({ default: m.AdminLayout })));

const ModuleGate: React.FC<{ slug: string; children: React.ReactNode }> = ({ slug, children }) => {
  const { enabled, isLoading, failed } = useModule(slug);
  // Show the shared loader (not a blank screen) while the module-enabled lookup resolves, so
  // navigating to a module route matches the loading state every other page shows.
  if (isLoading) return <PageLoader />;
  if (failed) {
    return (
      <HubEmptyState
        variant="error"
        title="This did not load"
        description="The connection failed before the page could open. Nothing was lost."
        action={<Button variant="outline" onClick={() => window.location.reload()}><RefreshCw className="h-4 w-4" /> Try Again</Button>}
      />
    );
  }
  if (!enabled) {
    return (
      <div className="container mx-auto py-12 text-center text-sm text-muted-foreground">
        This part of the platform is switched off. <a href="/profile?tab=modules" className="text-primary underline">See your modules</a>
      </div>
    );
  }
  return <>{children}</>;
};

/**
 * Generates <Route> elements for every registered module.
 * Use as a direct child of <Routes> in App.tsx.
 */
export function buildModuleRoutes(): React.ReactElement[] {
  const elements: React.ReactElement[] = [];

  for (const mod of registeredModules) {
    for (const route of mod.routes) {
      const Component = route.component;
      const requireAdmin = route.requireAdmin ?? false;
      const requireWorkspaceAdmin = route.requireWorkspaceAdmin ?? false;

      // Admin routes are operator platform-management surfaces → gated by AdminGuard only.
      // Tenant-facing module routes additionally require the ACTIVE workspace to OWN the module
      //  — EntitlementGuard shows an upsell otherwise. (The operator root is entitled
      // to everything, and free-tier modules are available to all, so neither is affected.)
      const tree = (
        <AuthGuard>
          <ModuleGate slug={mod.manifest.slug}>
            {requireAdmin ? (
              <AdminGuard>
                <AdminLayout>
                  <Component />
                </AdminLayout>
              </AdminGuard>
            ) : route.openToRecipient ? (
              <Layout>
                <Component />
              </Layout>
            ) : (
              <EntitlementGuard moduleSlug={mod.manifest.slug} moduleName={mod.manifest.name}>
                {/* A module's CONFIGURATION pages add the workspace-admin rung. Entitlement alone
                    answers "does this workspace own the module?", which lets every member rewire
                    the company's channels; AdminGuard answers "are you the platform operator?",
                    which lets nobody outside this building in at all. */}
                {requireWorkspaceAdmin ? (
                  <WorkspaceAdminGuard>
                    <Layout>
                      <Component />
                    </Layout>
                  </WorkspaceAdminGuard>
                ) : (
                  <Layout>
                    <Component />
                  </Layout>
                )}
              </EntitlementGuard>
            )}
          </ModuleGate>
        </AuthGuard>
      );

      elements.push(
        <Route
          key={`${mod.manifest.slug}:${route.path}`}
          path={route.path}
          element={
            <PageErrorBoundary name={`Module: ${mod.manifest.name}`}>
              {tree}
            </PageErrorBoundary>
          }
        />,
      );
    }
  }

  return elements;
}
