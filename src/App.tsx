import { Suspense } from 'react';
import { lazyWithRetry as lazy } from '@/utils/lazyWithRetry';
import { preloadCurrentRoute } from '@/utils/preloadRoute';
// @ts-ignore - QueryClient types are available at runtime (react-query version conflict with React 18 types)
import { HelmetProvider } from 'react-helmet-async';
import { BrowserRouter, Routes, Route, Navigate, useSearchParams } from 'react-router-dom';

import { Toaster } from '@/components/core/ui/toaster';
import { Toaster as Sonner } from '@/components/core/ui/sonner';
import { TooltipProvider } from '@/components/core/ui/tooltip';
import { AuthProvider } from '@/contexts/AuthContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { SupportAccessGate } from '@/components/core/Team/SupportAccessGate';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AuthGuard } from '@/components/core/AuthGuard';
import { AdminGuard } from './components/core/AdminGuard';
import { CapabilityGuard } from './components/core/CapabilityGuard';
import { PRODUCT_BROWSE_ANY } from './auth/capabilities';
import { EntitlementGuard } from './components/core/EntitlementGuard';
import { Layout } from './components/core/Layout';
import { AdminLayout } from './components/Admin/HQ/AdminShell';
import {
  CriticalErrorBoundary,
  PageErrorBoundary,
} from './components/core/ErrorBoundary';

// Critical path pages — keep eager (small, needed immediately)
import Auth from './pages/Auth';
import NotFound from './pages/NotFound';
import HealthPage from './pages/Health';

// ── Lazy-loaded pages ──────────────────────────────────────────────
// Each import() creates a separate chunk, loaded only when the route is visited.
// Named exports use .then(m => ({ default: m.ExportName })) pattern.

// Core user pages
/**
 * `/search` and `/search-hub` used to redirect to the product catalogue, which is the same
 * defect the Cmd-K palette had: on this platform "search" had come to mean "product search", so
 * looking for a person or an invoice silently became a material search. There is no general
 * search PAGE — lookups belong in the palette (instant, deterministic) and questions belong to
 * the agent, which can answer them and now owns `find_records` to look records up by name. So
 * these forward to the agent, carrying whatever the user typed.
 */
const SearchEntryRedirect: React.FC = () => {
  const [params] = useSearchParams();
  const q = params.get('q')?.trim();
  return <Navigate to={q ? `/agent-hub?q=${encodeURIComponent(q)}` : '/agent-hub'} replace />;
};

const Index = lazy(() => import('./pages/Index'));
const SurfaceVisualizerPage = lazy(() => import('./pages/SurfaceVisualizerPage'));
const GuidesPage = lazy(() => import('./pages/Guides/GuidesPage'));
const GuideDetailPage = lazy(() => import('./pages/Guides/GuideDetailPage'));
const GuidePlayerPage = lazy(() => import('./pages/Guides/GuidePlayerPage'));
const UserProfilePage = lazy(() => import('./pages/UserProfilePage').then(m => ({ default: m.UserProfilePage })));
const WebsiteDetailPage = lazy(() => import('./pages/WebsiteDetailPage').then(m => ({ default: m.WebsiteDetailPage })));
const PublicProfilePage = lazy(() => import('./pages/PublicProfilePage').then(m => ({ default: m.PublicProfilePage })));
const DiscoverPage = lazy(() => import('./pages/DiscoverPage').then(m => ({ default: m.DiscoverPage })));
const PublicKnowledgeBasePage = lazy(() => import('./pages/PublicKnowledgeBasePage').then(m => ({ default: m.PublicKnowledgeBasePage })));
const BrandKnowledgePage = lazy(() => import('./pages/BrandKnowledgePage').then(m => ({ default: m.BrandKnowledgePage })));
const BrandsIndexPage = lazy(() => import('./pages/BrandsIndexPage').then(m => ({ default: m.BrandsIndexPage })));
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage').then(m => ({ default: m.AuthCallbackPage })));
const AgentHub = lazy(() => import('./pages/AgentHub'));
const InboxPage = lazy(() => import('./pages/Inbox/InboxPage'));
const PublicInboxThreadPage = lazy(() => import('./pages/PublicInboxThreadPage'));
const MarketplaceNetworkPage = lazy(() => import('./pages/MarketplaceNetworkPage'));
const FinancePage = lazy(() => import('./pages/Admin/FinancePage'));
const CRMPage = lazy(() => import('./modules/crm/pages/CRMPage'));
const CrmContactDetailPage = lazy(() => import('./modules/crm/pages/ContactDetailPage').then(m => ({ default: m.ContactDetailPage })));
const PipelineAnalyticsPage = lazy(() => import('./modules/crm/pages/PipelineAnalyticsPage'));
const DealDetailPage = lazy(() => import('./modules/crm/pages/DealDetailPage').then(m => ({ default: m.DealDetailPage })));
const LeadDetailPage = lazy(() => import('./modules/crm/pages/LeadDetailPage').then(m => ({ default: m.LeadDetailPage })));
const CrmCompanyDetailPage = lazy(() => import('./modules/crm/pages/CompanyDetailPage').then(m => ({ default: m.CompanyDetailPage })));
const InvoiceDetailPage = lazy(() => import('./pages/Admin/InvoiceDetailPage'));
const DeliveryNoteDetailPage = lazy(() => import('./modules/finance/pages/DeliveryNoteDetailPage'));
const CreditNoteDetailPage = lazy(() => import('./modules/finance/pages/CreditNoteDetailPage'));
const CreditNoteDraftPage = lazy(() => import('./modules/finance/pages/CreditNoteDetailPage').then(m => ({ default: m.CreditNoteDraftPage })));
const OrderDetailPage = lazy(() => import('./pages/Admin/OrderDetailPage'));
const PosPage = lazy(() => import('./modules/finance/pages/PosPage'));
const SalesPage = lazy(() => import('./pages/Sales/SalesPage'));
const EmployeeSelfServicePage = lazy(() => import('./modules/hr/pages/EmployeeSelfServicePage'));
const BlueprintLibraryPage = lazy(() => import('./pages/Blueprints/BlueprintLibraryPage').then(m => ({ default: m.BlueprintLibraryPage })));
const BlueprintEditorPage = lazy(() => import('./pages/Blueprints/BlueprintEditorPage').then(m => ({ default: m.BlueprintEditorPage })));
const TemplateLibraryPage = lazy(() => import('./pages/Templates/TemplateLibraryPage').then(m => ({ default: m.TemplateLibraryPage })));
const TemplateEditorPage = lazy(() => import('./pages/Templates/TemplateEditorPage').then(m => ({ default: m.TemplateEditorPage })));

const StartHerePage = lazy(() => import('./pages/StartHere/StartHerePage'));
const QuickFillRoute = lazy(() => import('./pages/QuickFill/QuickFillRoute'));

// Feature pages
const MoodBoardPage = lazy(() => import('./components/business/moodboard/MoodBoardPage').then(m => ({ default: m.MoodBoardPage })));
const MoodBoardDetailPage = lazy(() => import('./components/business/moodboard/MoodBoardDetailPage').then(m => ({ default: m.MoodBoardDetailPage })));

// Billing & quotes (customer-facing)
const SubscriptionPlansPage = lazy(() => import('./components/business/billing/SubscriptionPlansPage').then(m => ({ default: m.SubscriptionPlansPage })));
const CreditPackagesPage = lazy(() => import('./components/business/billing/CreditPackagesPage').then(m => ({ default: m.CreditPackagesPage })));
// Quote pages live in `src/modules/quotes/` — registered through buildModuleRoutes().

// CRM pages live in `src/modules/crm/` — registered through buildModuleRoutes().

// ── Admin pages (only loaded for admin users) ───────────────────────
const AgentHarnessDashboard = lazy(() => import('./components/Admin/AgentHarness/AgentHarnessDashboard'));
const KnowledgeBaseManagement = lazy(() => import('./components/Admin/KnowledgeBase').then(m => ({ default: m.KnowledgeBaseManagement })));
const MaterialsDataPage = lazy(() => import('./components/Admin/MaterialsData').then(m => ({ default: m.MaterialsDataPage })));
const DataHealthPage = lazy(() => import('./components/Admin/DataHealthPage'));
const AgentConfigsPage = lazy(() => import('./components/Admin/AgentConfigs').then(m => ({ default: m.AgentConfigsPage })));
// ApiGatewayAdmin, ModelDebuggingPanel, AIDataPage, BackgroundAgentsPage moved into
// AI Configurations tabs; their old routes now redirect there.
const AdminOverview = lazy(() => import('./components/Admin/HQ/AdminOverview'));
const OperationsRedirect = lazy(() => import('./components/Admin/HQ/OperationsRedirect'));
const SystemHealthPage = lazy(() => import('./components/Admin/HQ/SystemHealthPage'));
const ServicesBillingPage = lazy(() => import('./components/Admin/HQ/ServicesBillingPage'));
const ApprovalsPage = lazy(() => import('./components/Admin/HQ/ApprovalsPage'));
const SearchAnalyticsPage = lazy(() => import('./components/Admin/HQ/SimpleHqPages').then(m => ({ default: m.SearchAnalyticsPage })));
const PlatformOverviewPage = lazy(() => import('./components/Admin/HQ/SimpleHqPages').then(m => ({ default: m.PlatformOverviewPage })));
const IngestionQualityPage = lazy(() => import('./components/Admin/HQ/SimpleHqPages').then(m => ({ default: m.IngestionQualityPage })));
const WebsiteQualityPage = lazy(() => import('./components/Admin/WebsiteQuality/WebsiteQualityPage'));
const WebsiteFactoryPage = lazy(() => import('./components/Admin/WebsiteQuality/WebsiteFactoryPage'));
const PushNotificationsPage = lazy(() => import('./pages/Operator/PushNotificationsPage'));
const AgentOpsPage = lazy(() => import('./components/Admin/HQ/AgentOpsPage'));
const AsyncJobQueueMonitor = lazy(() => import('./components/Admin/AsyncJobQueueMonitor').then(m => ({ default: m.AsyncJobQueueMonitor })));
const PDFDocumentDetails = lazy(() => import('./pages/Admin/PDFDocumentDetails').then(m => ({ default: m.PDFDocumentDetails })));
const DataImportHub = lazy(() => import('./components/Admin/DataImportHub'));
// Quote Settings page lives in `src/modules/quotes/pages/QuoteSettingsPage.tsx` —
// registered through buildModuleRoutes() at /quotes/settings, plus
// embedded in /quotes/requests/manage via a Sheet panel. (Previously here as a
// SystemSettingsPage lazy import.)
// QuoteRequestsAdmin + QuoteDetailPage live in `src/modules/quotes/pages/` — registered through buildModuleRoutes().
// StatusTagsManagement, UpsellsManagement, TimelineStepsManagement live in `src/modules/quotes/pages/` — registered through buildModuleRoutes().
const FlowsManagement = lazy(() => import('./components/Admin/FlowsManagement/FlowsManagement').then(m => ({ default: m.FlowsManagement })));
const MasterCatalogPage = lazy(() => import('./pages/Admin/MasterCatalogPage'));
const PageWatchesPage = lazy(() => import('./pages/PageWatchesPage'));
const SignalsPage = lazy(() => import('./pages/SignalsPage'));
const SupplierPortalPage = lazy(() => import('./pages/SupplierPortalPage'));
// Social Media route (/social-media/accounts) is registered by the `social-media` module via buildModuleRoutes().
const MarketTrendsPage = lazy(() => import('./pages/MarketTrendsPage'));
const MaterialComparePage = lazy(() => import('./pages/MaterialComparePage'));
const PublicMoodBoardPage = lazy(() => import('./pages/PublicMoodBoardPage'));
const SheetSharePage = lazy(() => import('./pages/SheetSharePage'));
const PublicGuidePage = lazy(() => import('./pages/Guides/PublicGuidePage'));
const ToolsHubPage = lazy(() => import('./pages/Tools/ToolsHubPage'));
const PublicCareersPage = lazy(() => import('./pages/Careers/PublicCareersPage'));
const PublicJobPage = lazy(() => import('./pages/Careers/PublicJobPage'));
const ClockInKioskPage = lazy(() => import('./modules/hr/pages/ClockInKioskPage'));
const ProductSearchPage = lazy(() => import('./pages/Tools/ProductSearchPage'));
const PriceScanPage = lazy(() => import('./pages/Tools/PriceScanPage'));
const MentionScanPage = lazy(() => import('./pages/Tools/MentionScanPage'));
const ProjectPlanPage = lazy(() => import('./pages/Tools/ProjectPlanPage'));
const HeatPumpToolPage = lazy(() => import('./pages/Tools/HeatPumpToolPage'));
const HeatingCostPage = lazy(() => import('./pages/Tools/HeatingCostPage'));
const KitchenCostPage = lazy(() => import('./pages/Tools/KitchenCostPage'));
const TileInstallationPage = lazy(() => import('./pages/Tools/TileInstallationPage'));
const PublicQuotePage = lazy(() => import('./pages/PublicQuotePage'));
const PublicShowroomScenePage = lazy(() => import('./pages/PublicShowroomScenePage'));
const PublicClientViewPage = lazy(() => import('./pages/PublicClientViewPage'));
const EmbedPlannerPage = lazy(() => import('./pages/EmbedPlannerPage'));
const InteriorDesignCostPage = lazy(() => import('./pages/Tools/InteriorDesignCostPage'));
const TileCalculatorPage = lazy(() => import('./pages/Tools/TileCalculatorPage'));
const PublicListingPage = lazy(() => import('./pages/PublicListingPage'));
const BuyerPortalPage = lazy(() => import('./pages/BuyerPortalPage'));
const TenantPortalPage = lazy(() => import('./pages/TenantPortalPage'));
const PublicContractSignPage = lazy(() => import('./pages/PublicContractSignPage'));
const PublicBidPage = lazy(() => import('./pages/PublicBidPage'));
// Project Workspace passwordless invite flow (public landing + auth-required accept)
const ProjectInviteLandingPage = lazy(() => import('./modules/projects/pages/InviteLandingPage').then(m => ({ default: m.InviteLandingPage })));
const ProjectAcceptInvitePage = lazy(() => import('./modules/projects/pages/AcceptInvitePage').then(m => ({ default: m.AcceptInvitePage })));
const PublicCatalogPage = lazy(() => import('./components/business/catalogs/PublicCatalogPage').then(m => ({ default: m.PublicCatalogPage })));
const PayInvoicePage = lazy(() => import('./pages/PayInvoicePage'));
const ProviderReturnPage = lazy(() => import('./pages/ProviderReturnPage'));
const PublicAccountStatementPage = lazy(() => import('./pages/PublicAccountStatementPage'));
const PublicDocumentPage = lazy(() => import('./pages/PublicDocumentPage'));
const TripExpensesPage = lazy(() => import('./pages/TripExpensesPage'));
const TravelPage = lazy(() => import('./pages/Travel/TravelPage'));
const ClientPortalPage = lazy(() => import('./pages/ClientPortalPage'));
const MyPropertiesPage = lazy(() => import('./pages/MyPropertiesPage'));
const SharedWithMePage = lazy(() => import('./pages/SharedWithMePage'));
const PublicStorefrontPage = lazy(() => import('./pages/PublicStorefrontPage'));
const PublicRecallPage = lazy(() => import('./pages/PublicRecallPage'));
const TradePortalPage = lazy(() => import('./pages/TradePortalPage'));
const CustomerAccountPage = lazy(() => import('./pages/CustomerAccountPage'));
const ModulesPage = lazy(() => import('./pages/Admin/ModulesPage'));
const ModuleSettingsPage = lazy(() => import('./components/Admin/Secrets/ModuleSettingsPage'));
const PrivacyPolicyPage = lazy(() => import('./pages/legal/PrivacyPolicyPage'));
const TermsOfServicePage = lazy(() => import('./pages/legal/TermsOfServicePage'));
const HomePage = lazy(() => import('./pages/HomePage'));
const ChangelogPage = lazy(() => import('./pages/ChangelogPage'));

// Module system — registers module routes declared in src/modules/*/index.ts
import { buildModuleRoutes } from './modules/_core';

// ── Loading fallback ────────────────────────────────────────────────
// Shared with the module-route guards (ModuleGate / EntitlementGuard) so every route shows the
// same loader while lazy chunks / entitlement checks resolve — no blank screens on navigation.
import { PageLoader } from './components/core/PageLoader';

preloadCurrentRoute();

const App = () => (
  <CriticalErrorBoundary name="Application Root">
    <HelmetProvider>
      <AuthProvider>
        <WorkspaceProvider>
        <ThemeProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <SupportAccessGate />
          <BrowserRouter>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Public routes — no auth required */}
                {/* Public marketing landing / OAuth branding home page (no login). */}
                <Route path="/home" element={<PageErrorBoundary name="Home Landing"><HomePage /></PageErrorBoundary>} />
                <Route path="/board/:id" element={<PageErrorBoundary name="Public Moodboard"><PublicMoodBoardPage /></PageErrorBoundary>} />
                <Route path="/sheets/share/:token" element={<PageErrorBoundary name="Shared Sheet"><SheetSharePage /></PageErrorBoundary>} />
                <Route path="/g/:token" element={<PageErrorBoundary name="Shared Guide"><PublicGuidePage /></PageErrorBoundary>} />
                <Route path="/q/:token" element={<PageErrorBoundary name="Public Quote"><PublicQuotePage /></PageErrorBoundary>} />
                <Route path="/showroom/:sceneId" element={<PageErrorBoundary name="Showroom Scene"><PublicShowroomScenePage /></PageErrorBoundary>} />
                <Route path="/cv/:token" element={<PageErrorBoundary name="Client View"><PublicClientViewPage /></PageErrorBoundary>} />
                {/* The embed's "place it" stage (#341 join 4). PUBLIC and unauthenticated by
                    design: the visitor is a stranger on a merchant's website. The embed key in the
                    query string is what scopes the catalogue, and this page writes nothing. */}
                <Route path="/embed/planner" element={<PageErrorBoundary name="Embed Planner"><EmbedPlannerPage /></PageErrorBoundary>} />
                {/* Public property listing page (anonymous, token-gated) */}
                <Route path="/p/:token" element={<PageErrorBoundary name="Property Listing"><PublicListingPage /></PageErrorBoundary>} />
                {/* Buyer portal: a saved search's shareable matches page (anonymous, token-gated) */}
                <Route path="/buyer/:token" element={<PageErrorBoundary name="Buyer Portal"><BuyerPortalPage /></PageErrorBoundary>} />
                <Route path="/tenant/:token" element={<PageErrorBoundary name="Tenant Portal"><TenantPortalPage /></PageErrorBoundary>} />
                <Route path="/sign/:token" element={<PageErrorBoundary name="Contract Signing"><PublicContractSignPage /></PageErrorBoundary>} />
                <Route path="/bid/:token" element={<PageErrorBoundary name="Tender Bid"><PublicBidPage /></PageErrorBoundary>} />
                {/* Public customer inbox thread (tokenized, no auth) */}
                <Route path="/i/:token" element={<PageErrorBoundary name="Inbox Thread"><PublicInboxThreadPage /></PageErrorBoundary>} />
                <Route path="/careers/:slug" element={<PageErrorBoundary name="Careers"><PublicCareersPage /></PageErrorBoundary>} />
                <Route path="/careers/:slug/:job" element={<PageErrorBoundary name="Job posting"><PublicJobPage /></PageErrorBoundary>} />
                {/* Public workspace clock-in kiosk: app.materialshub.gr/{workspace-slug}/clockin */}
                <Route path="/:slug/clockin" element={<PageErrorBoundary name="Clock-in Kiosk"><ClockInKioskPage /></PageErrorBoundary>} />
                <Route path="/tools" element={<PageErrorBoundary name="Tools Hub"><ToolsHubPage /></PageErrorBoundary>} />
                <Route path="/tools/product-search" element={<PageErrorBoundary name="Material Search"><ProductSearchPage /></PageErrorBoundary>} />
                <Route path="/tools/price-scan" element={<PageErrorBoundary name="Price Scan"><PriceScanPage /></PageErrorBoundary>} />
                <Route path="/tools/mention-scan" element={<PageErrorBoundary name="Mention Scan"><MentionScanPage /></PageErrorBoundary>} />
                <Route path="/tools/project-plan" element={<PageErrorBoundary name="Project Plan Estimator"><ProjectPlanPage /></PageErrorBoundary>} />
                <Route path="/tools/heat-pump" element={<PageErrorBoundary name="Heat Pump Sizer"><HeatPumpToolPage /></PageErrorBoundary>} />
                <Route path="/tools/heating-cost" element={<PageErrorBoundary name="Heating Cost Comparison"><HeatingCostPage /></PageErrorBoundary>} />
                <Route path="/tools/kitchen-cost" element={<PageErrorBoundary name="Kitchen Cost Calculator"><KitchenCostPage /></PageErrorBoundary>} />
                <Route path="/tools/interior-design-cost" element={<PageErrorBoundary name="Interior Design Cost"><InteriorDesignCostPage /></PageErrorBoundary>} />
                <Route path="/tools/tile-calculator" element={<PageErrorBoundary name="Tile Calculator"><TileCalculatorPage /></PageErrorBoundary>} />
                <Route path="/tools/tile-installation" element={<PageErrorBoundary name="Tile Installation Guide"><TileInstallationPage /></PageErrorBoundary>} />
                {/* Public changelog — deliberately outside AuthGuard: a changelog you must log in to
                    read is useless to the two audiences that need it (prospects and API consumers).
                    Only published rows are reachable; the RLS policy enforces that for anon too. */}
                <Route path="/changelog" element={<PageErrorBoundary name="Changelog"><ChangelogPage /></PageErrorBoundary>} />
                {/* Design-system specimen sheet. Deliberately outside AuthGuard: it renders no
                    real data (every row on it is a literal in the file), and a design reference
                    you have to hold a workspace seat to look at is the kind of reference that
                    stops being consulted and then stops being true. */}

                {/* Public legal pages — no auth required */}
                <Route path="/privacy" element={<PageErrorBoundary name="Privacy Policy"><PrivacyPolicyPage /></PageErrorBoundary>} />
                <Route path="/terms" element={<PageErrorBoundary name="Terms of Service"><TermsOfServicePage /></PageErrorBoundary>} />
                <Route path="/privacy-policy" element={<Navigate to="/privacy" replace />} />
                <Route path="/terms-of-service" element={<Navigate to="/terms" replace />} />
                {/* Project Workspace invitations — passwordless flow, no AuthGuard. The accept page
                    expects a Supabase session (established by the magic-link callback) — if it isn't there,
                    its internal redirect bounces back to the invite landing. */}
                <Route path="/projects/invite/:token" element={<PageErrorBoundary name="Project Invite"><ProjectInviteLandingPage /></PageErrorBoundary>} />
                <Route path="/projects/accept-invite" element={<PageErrorBoundary name="Accept Project Invite"><ProjectAcceptInvitePage /></PageErrorBoundary>} />

                <Route
                  path="/auth"
                  element={
                    <PageErrorBoundary name="Auth Page">
                      <Auth />
                    </PageErrorBoundary>
                  }
                />
                <Route
                  path="/"
                  element={
                    <PageErrorBoundary name="Home Page">
                      <AuthGuard>
                        <Index />
                      </AuthGuard>
                    </PageErrorBoundary>
                  }
                />
                <Route path="/quick-fill" element={<PageErrorBoundary name="Quick Fill"><AuthGuard><QuickFillRoute /></AuthGuard></PageErrorBoundary>} />
                <Route
                  path="/start-here"
                  element={
                    <PageErrorBoundary name="Start Here">
                      <AuthGuard>
                        <StartHerePage />
                      </AuthGuard>
                    </PageErrorBoundary>
                  }
                />
                <Route
                  path="/profile"
                  element={
                    <PageErrorBoundary name="User Profile">
                      <AuthGuard>
                        <Layout>
                          <UserProfilePage />
                        </Layout>
                      </AuthGuard>
                    </PageErrorBoundary>
                  }
                />
                <Route
                  path="/websites/:websiteId"
                  element={
                    <PageErrorBoundary name="Website">
                      <AuthGuard>
                        <Layout>
                          <WebsiteDetailPage />
                        </Layout>
                      </AuthGuard>
                    </PageErrorBoundary>
                  }
                />
                {/* The standalone /apps hub was folded into Profile → Modules, which lists the
                    same Hub-grouped catalog plus cost, credit and subscription state. */}
                <Route path="/apps" element={<Navigate to="/profile?tab=modules" replace />} />
                <Route path="/recognition" element={<Navigate to="/agent-hub?capability=visual-search" replace />} />
                <Route
                  path="/network"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="network.manage">
                        <Layout>
                          <MarketplaceNetworkPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/finance"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="finance.manage">
                        <EntitlementGuard moduleSlug="sales-finance" moduleName="Finance">
                          <Layout>
                            <FinancePage />
                          </Layout>
                        </EntitlementGuard>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                {/* Client Portal — customer self-serve account (orders, invoices, receipts, balance).
                    Any authenticated user; non-customers just see the empty state. */}
                <Route
                  path="/portal"
                  element={
                    <AuthGuard>
                      <Layout>
                        <ClientPortalPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/my-properties"
                  element={
                    <AuthGuard>
                      <Layout>
                        <MyPropertiesPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/shared"
                  element={
                    <AuthGuard>
                      <Layout>
                        <SharedWithMePage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                {/* Sales-rep trip expense cards — any authenticated workspace member; NOT finance-gated. */}
                <Route
                  path="/trip-expenses"
                  element={
                    <AuthGuard>
                      <Layout>
                        <TripExpensesPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/travel"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="workspace.read">
                        <EntitlementGuard moduleSlug="travel" moduleName="Travel">
                          <Layout>
                            <TravelPage />
                          </Layout>
                        </EntitlementGuard>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/crm"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <EntitlementGuard moduleSlug="crm" moduleName="CRM">
                          <Layout>
                            <CRMPage />
                          </Layout>
                        </EntitlementGuard>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                {/* Pipeline analytics. Same three gates as the board it analyses — a report over
                    deals is exactly as sensitive as the deals, and gating it more loosely is how a
                    read-only surface becomes the way around a capability check. */}
                <Route
                  path="/crm/pipeline/analytics"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <EntitlementGuard moduleSlug="crm" moduleName="CRM">
                          <Layout>
                            <PipelineAnalyticsPage />
                          </Layout>
                        </EntitlementGuard>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                {/* Employee HR self-service. Gated by hr.self (employees and the operator),
                    so an invited employee sees ONLY their own record and never CRM/sales/finance. */}
                <Route
                  path="/my-hr"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="hr.self">
                        <Layout>
                          <EmployeeSelfServicePage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                {/* CRM record pages — capability-gated (crm.view), never AdminGuard, so sales reps
                    and staff can open a customer. This is the only address for them. */}
                <Route
                  path="/crm/deals/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <Layout>
                          <DealDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/crm/leads/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <Layout>
                          <LeadDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/crm/contacts/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <Layout>
                          <CrmContactDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/crm/companies/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <Layout>
                          <CrmCompanyDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                {/* The procurement inbox merged into the Quotes page as a tab.
                    Keep the old path alive as a redirect for bookmarks/notifications. */}
                <Route path="/requests" element={<Navigate to="/quotes?tab=requests" replace />} />
                {/* Workspace Settings retired — its content merged into Finance → Settings
                    (branding → Business identity, members → Team) and User Profile (credits).
                    Redirect old bookmarks/notifications to Finance. */}
                <Route path="/settings" element={<Navigate to="/profile" replace />} />
                <Route
                  path="/pos"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="invoice.issue">
                        <Layout>
                          <PosPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/sales"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="sales.portal">
                        <Layout>
                          <SalesPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/finance/invoices/:invoiceId"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="finance.manage">
                        <Layout>
                          <InvoiceDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/finance/credit-notes/drafts/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="finance.manage">
                        <Layout>
                          <CreditNoteDraftPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/finance/credit-notes/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="finance.manage">
                        <Layout>
                          <CreditNoteDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/finance/delivery-notes/:id"
                  element={
                    <AuthGuard>
                      <CapabilityGuard anyOf={['finance.manage', 'warehouse.manage']}>
                        <Layout>
                          <DeliveryNoteDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/finance/orders/:orderId"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="finance.manage">
                        <Layout>
                          <OrderDetailPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route path="/room-planner" element={<Navigate to="/agent-hub?capability=interior&quickstart=generation:My%203D%20Rooms" replace />} />
                {/* #447 Phase 1 — a product's face on a room photo, at its real size, drawn in the browser. */}
                <Route
                  path="/visualizer"
                  element={
                    <AuthGuard>
                      <Layout>
                        <SurfaceVisualizerPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/guides"
                  element={
                    <AuthGuard>
                      <EntitlementGuard moduleSlug="installation-guides" moduleName="Installation Guides">
                        <Layout>
                          <GuidesPage />
                        </Layout>
                      </EntitlementGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/guides/:id"
                  element={
                    <AuthGuard>
                      <EntitlementGuard moduleSlug="installation-guides" moduleName="Installation Guides">
                        <Layout>
                          <GuideDetailPage />
                        </Layout>
                      </EntitlementGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/guides/:id/play"
                  element={
                    <PageErrorBoundary name="Installation Guide">
                      <AuthGuard>
                        <EntitlementGuard moduleSlug="installation-guides" moduleName="Installation Guides">
                          <GuidePlayerPage />
                        </EntitlementGuard>
                      </AuthGuard>
                    </PageErrorBoundary>
                  }
                />
                <Route
                  path="/moodboard"
                  element={
                    <AuthGuard>
                      <Layout>
                        <MoodBoardPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/moodboard/:id"
                  element={
                    <AuthGuard>
                      <Layout>
                        <MoodBoardDetailPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <AdminOverview />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/agents"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <AgentHarnessDashboard />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/agent-ops"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <AgentOpsPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/system-health"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <SystemHealthPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/search"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <SearchAnalyticsPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/billing"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <ServicesBillingPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/platform"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <PlatformOverviewPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/approvals"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <ApprovalsPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/ingestion-quality"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <IngestionQualityPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/website-quality"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <WebsiteQualityPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/website-quality/:id"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <WebsiteFactoryPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/push-notifications"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <Layout>
                          <PushNotificationsPage />
                        </Layout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route path="/admin/operations" element={<OperationsRedirect />} />

                <Route
                  path="/admin/knowledge-base"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <KnowledgeBaseManagement />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/materials-data"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <MaterialsDataPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/documents/:documentId"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <PDFDocumentDetails />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/ai-configs"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <AgentConfigsPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />

                <Route
                  path="/admin/data-health"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <DataHealthPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />

                {/* Material Search moved under Discover → Products ("Smart search" mode). The
                    standalone /search + legacy /search-hub now redirect there; the universal
                    Mac-style Spotlight (⌘K) is the always-available quick-search entry point. */}
                <Route
                  path="/search"
                  element={<SearchEntryRedirect />}
                />
                <Route
                  path="/search-hub"
                  element={<SearchEntryRedirect />}
                />
                <Route
                  path="/agent-hub"
                  element={
                    <AuthGuard>
                      <Layout>
                        <AgentHub />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/inbox"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="inbox.use">
                        <EntitlementGuard moduleSlug="inbox" moduleName="Inbox">
                          <Layout>
                            <InboxPage />
                          </Layout>
                        </EntitlementGuard>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/compare"
                  element={
                    <AuthGuard>
                      <Layout>
                        <MaterialComparePage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/async-queue-monitor"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <AsyncJobQueueMonitor />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/admin/data-import"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <DataImportHub />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/auth/callback"
                  element={
                    <PageErrorBoundary name="Auth Callback">
                      <AuthCallbackPage />
                    </PageErrorBoundary>
                  }
                />
                <Route
                  path="/billing/subscriptions"
                  element={
                    <AuthGuard>
                      <Layout>
                        <SubscriptionPlansPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/billing/credits"
                  element={
                    <AuthGuard>
                      <Layout>
                        <CreditPackagesPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                {/* Blueprint Estimating Engine — reusable scope-of-works library. */}
                <Route
                  path="/blueprints"
                  element={
                    <AuthGuard>
                      <Layout>
                        <BlueprintLibraryPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/blueprints/:id"
                  element={
                    <AuthGuard>
                      <Layout>
                        <BlueprintEditorPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                {/* Universal entity templates (#322) — one library for every record type. */}
                <Route
                  path="/templates"
                  element={
                    <AuthGuard>
                      <Layout>
                        <TemplateLibraryPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/templates/:id"
                  element={
                    <AuthGuard>
                      <Layout>
                        <TemplateEditorPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                {/* Quote routes (/quotes, /quotes/:id, /quotes/:id/preview,
                    /quotes/requests, /quotes/requests/manage, /quotes/manage/:id,
                    /quotes/settings/status-tags, /quotes/settings/upsells, /quotes/settings/timeline-steps)
                    are registered by the `quotes` module via buildModuleRoutes(). */}
                {/* Email routes (/emails, /emails/templates/:id/edit)
                    are registered by the `email` module via buildModuleRoutes().
                    Messaging route (/messaging) is registered by the
                    `messaging` module via buildModuleRoutes(). */}
                {/* Operator's platform-default flows (Apps → Operator Hub). Tenants edit theirs at /automations. */}
                <Route
                  path="/flows"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <Layout>
                          <FlowsManagement />
                        </Layout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />
                <Route path="/admin/background-agents" element={<Navigate to="/admin/agent-ops?tab=background-agents" replace />} />
                <Route path="/admin/supplier-claims" element={<Navigate to="/admin/approvals?tab=supplier-claims" replace />} />
                {/*
                  * Master catalog (#324). NOT behind AdminGuard: a confirmed manufacturer
                  * publishes their own products here. Both audiences are gated server-side —
                  * publishing by `supplier_publishing_allowed`, accepting a price by
                  * `is_platform_operator()` — so the page shows only what the caller may do.
                  */}
                <Route
                  path="/catalog-master"
                  element={
                    <AuthGuard>
                      <Layout>
                        <MasterCatalogPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                {/* Page monitoring (#331). Workspace-scoped, not admin-only: watching a
                    supplier's terms page is the job of whoever deals with that supplier.
                    Every action is workspace-verified server-side in `page-watches`. */}
                <Route
                  path="/monitoring/pages"
                  element={
                    <AuthGuard>
                      <EntitlementGuard moduleSlug="page-monitoring" moduleName="Page Monitoring">
                        <Layout>
                          <PageWatchesPage />
                        </Layout>
                      </EntitlementGuard>
                    </AuthGuard>
                  }
                />
                <Route
                  path="/signals"
                  element={
                    <AuthGuard>
                      <CapabilityGuard capability="crm.view">
                        <Layout>
                          <SignalsPage />
                        </Layout>
                      </CapabilityGuard>
                    </AuthGuard>
                  }
                />
                {/* Supplier portal (claimed suppliers; RPC-gated, not admin) */}
                <Route
                  path="/supplier-portal"
                  element={
                    <AuthGuard>
                      <Layout>
                        <SupplierPortalPage />
                      </Layout>
                    </AuthGuard>
                  }
                />
                {/* Platform-wide market trends — workspace admins. Per-supplier analytics live
                    on the CRM company's Market tab, not here (#350). */}
                <Route
                  path="/market-trends"
                  element={
                    <AuthGuard>
                      <Layout>
                        <MarketTrendsPage />
                      </Layout>
                    </AuthGuard>
                  }
                />

                {/* Public Knowledge Base — no auth required. Global (not per-workspace). */}
                <Route
                  path="/knowledge-base"
                  element={
                    <PageErrorBoundary name="Public Knowledge Base">
                      <PublicKnowledgeBasePage />
                    </PageErrorBoundary>
                  }
                />
                {/* Brand/Factory main page + directory (top-level, public). The
                    brand's KB docs live UNDER this page as its Documentation
                    section — it is the canonical "company page" for a brand. */}
                <Route
                  path="/brands"
                  element={
                    <PageErrorBoundary name="Brands Index">
                      <BrandsIndexPage />
                    </PageErrorBoundary>
                  }
                />
                <Route
                  path="/brand/:slug"
                  element={
                    <PageErrorBoundary name="Brand Page">
                      <BrandKnowledgePage />
                    </PageErrorBoundary>
                  }
                />
                {/* Back-compat redirect for the old /knowledge-base brand URLs */}
                <Route path="/knowledge-base/brands" element={<Navigate to="/brands" replace />} />
                <Route path="/knowledge-base/brand/:slug" element={<BrandKnowledgePage />} />
                {/* Individual article — real, slug-based, SEO-friendly URL */}
                <Route
                  path="/knowledge-base/:slug"
                  element={
                    <PageErrorBoundary name="Public Knowledge Base Article">
                      <PublicKnowledgeBasePage />
                    </PageErrorBoundary>
                  }
                />

                {/* Public profile — no auth required */}
                <Route
                  path="/u/:userId"
                  element={
                    <PageErrorBoundary name="Public Profile">
                      <PublicProfilePage />
                    </PageErrorBoundary>
                  }
                />

                {/* Discover — authenticated. Reachable by anyone who works with the catalog
                    (browse + material search): marketplace buyers AND clients who build
                    moodboards/quotes. The Profiles/Marketplace tabs self-gate on
                    marketplace.browse inside the page; the Products tab is open to all who reach it. */}
                <Route
                  path="/discover"
                  element={
                    <PageErrorBoundary name="Discover">
                      <AuthGuard>
                        <CapabilityGuard anyOf={PRODUCT_BROWSE_ANY}>
                          <Layout>
                            <DiscoverPage />
                          </Layout>
                        </CapabilityGuard>
                      </AuthGuard>
                    </PageErrorBoundary>
                  }
                />

                <Route path="/health" element={<AuthGuard><HealthPage /></AuthGuard>} />
                <Route path="/ready" element={<AuthGuard><HealthPage /></AuthGuard>} />
                {/* Public Presentation Catalog (email-gated, no layout) */}
                {/* A catalog slug is unique within its WORKSPACE, so the handle is part of the
                    address. The one-segment form is every link shared before that was true: the
                    page resolves it and redirects onto the canonical URL rather than 404-ing on
                    something a customer already has in their inbox. */}
                <Route path="/c/:handle/:slug" element={<PageErrorBoundary name="Public Catalog"><PublicCatalogPage /></PageErrorBoundary>} />
                <Route path="/c/:slug" element={<PageErrorBoundary name="Public Catalog"><PublicCatalogPage /></PageErrorBoundary>} />

                {/* Public invoice payment (token-gated, no auth, no layout) */}
                <Route path="/pay/:token" element={<PageErrorBoundary name="Pay invoice"><PayInvoicePage /></PageErrorBoundary>} />
                {/* Providers whose return URL is account-configured (Viva) land here
                    with ?t=&s=; we map the order code back to the right invoice. */}
                <Route path="/pay/return" element={<PageErrorBoundary name="Payment return"><ProviderReturnPage /></PageErrorBoundary>} />

                {/* Public account statement (token + VAT/email gated, no auth, no layout) */}
                <Route path="/statement/:token" element={<PageErrorBoundary name="Account statement"><PublicAccountStatementPage /></PageErrorBoundary>} />

                <Route path="/d/:token" element={<PageErrorBoundary name="Document"><PublicDocumentPage /></PageErrorBoundary>} />

                {/* Public online storefront (slug-gated, no auth, no layout) */}
                <Route path="/store/:slug" element={<PageErrorBoundary name="Store"><PublicStorefrontPage /></PageErrorBoundary>} />

                {/* Public product safety recall notice (token-gated, no auth, no layout).
                    GPSR art. 36(2) -- a person who owns the product has to be able to read
                    it from a link in an email or on a shelf card. */}
                <Route path="/recall/:token" element={<PageErrorBoundary name="Recall notice"><PublicRecallPage /></PageErrorBoundary>} />
                {/* #441 -- a trade customer seeing their own account. The link is the identity:
                    personal, expiring, and no account for them to create and forget. */}
                <Route path="/trade/:token" element={<PageErrorBoundary name="Trade Portal"><TradePortalPage /></PageErrorBoundary>} />
                {/* #614 -- a customer signs in to their own account (email code, or a business login). */}
                <Route path="/account" element={<PageErrorBoundary name="Customer Account"><CustomerAccountPage /></PageErrorBoundary>} />

                {/* Admin: Modules registry */}
                <Route
                  path="/admin/modules"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <ModulesPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />

                {/* Admin: Generic per-module Settings page (renders SecretsManagerCard for the slug).
                    Every module that declares secrets in platform_secrets gets this page automatically.
                    Modules with bespoke pages still override via their own route. */}
                <Route
                  path="/admin/modules/:slug/settings"
                  element={
                    <AuthGuard>
                      <AdminGuard>
                        <AdminLayout>
                          <ModuleSettingsPage />
                        </AdminLayout>
                      </AdminGuard>
                    </AuthGuard>
                  }
                />

                {/* Routes contributed by registered modules (see src/modules/*) */}
                {buildModuleRoutes()}

                {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </TooltipProvider>
        </ThemeProvider>
        </WorkspaceProvider>
      </AuthProvider>
    </HelmetProvider>
  </CriticalErrorBoundary>
);

export default App;
