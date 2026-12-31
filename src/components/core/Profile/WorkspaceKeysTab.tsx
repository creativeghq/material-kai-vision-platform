/**
 * Profile → Keys: one place for a workspace's third-party access, laid out as a
 * left sidebar of sections + a content pane (instead of one long scroll).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Share2, MessageCircle, ArrowRight,
  FileImage, Landmark, Mail, Users, Truck, Code2, TextCursorInput, KeyRound, Globe, Database,
} from 'lucide-react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { AadeCredentialsCard } from '@/modules/myaade/components/AadeCredentialsCard';
import { WorkspaceEmailConfigCard } from '@/modules/email/components/WorkspaceEmailConfigCard';
import { VivaConfigCard } from '@/modules/payments-viva/components/VivaConfigCard';
import { RevolutConfigCard } from '@/modules/banking-revolut/components/RevolutConfigCard';
import { RevolutMerchantSettingsPanel } from '@/modules/payments-revolut/components/RevolutMerchantSettingsPanel';
import { PaymentRoutingCard } from '@/modules/finance/components/PaymentRoutingCard';
import { WorkspacePdfTemplateCard } from '@/components/core/Profile/WorkspacePdfTemplateCard';
import { PeppolKeyCard } from '@/modules/finance/components/PeppolKeyCard';
import { InboundSetupCard } from '@/modules/finance/components/InboundSetupCard';
import { ErganiCredentialsCard } from '@/modules/hr/components/ErganiCredentialsCard';
import { ShippingCredentialsCard } from '@/modules/stock/components/ShippingCredentialsCard';
import { EmbedKeysCard } from '@/components/core/Profile/EmbedKeysCard';
import { QuickFillPanel } from '@/components/core/Profile/QuickFillPanel';
import { WordPressConnectionCard } from '@/components/core/Profile/WordPressConnectionCard';
import { BrightDataKeyCard } from '@/modules/travel/components/BrightDataKeyCard';
import { SocialResearchKeyCard } from '@/modules/social-research/components/SocialResearchKeyCard';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useModule } from '@/modules/_core';
import { isAdmin } from '@/auth/roles';
import { HubTabNav } from '@/components/core/hub';
import { OFFERED_EMAIL_PROVIDER_NAMES } from '@/modules/email/emailProviders';

interface ConnState {
  social: number;
}

const ConnectionRow: React.FC<{
  icon: React.ElementType;
  title: string;
  description: string;
  status: React.ReactNode;
  to: string;
  manageLabel?: string;
}> = ({ icon: Icon, title, description, status, to, manageLabel = 'Manage' }) => (
  <div className="flex items-center gap-3 rounded-md border border-border/60 p-3">
    <Icon className="h-5 w-5 text-muted-foreground shrink-0" />
    <div className="min-w-0 flex-1">
      <div className="text-sm font-medium">{title}</div>
      <p className="text-xs text-muted-foreground">{description}</p>
    </div>
    <div className="shrink-0">{status}</div>
    <Button asChild size="sm" variant="outline" className="shrink-0">
      <Link to={to}>{manageLabel}<ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
    </Button>
  </div>
);

/** What "leave it blank" actually does (#360 CB-1 / CB-2). */
const ByokRuleNote: React.FC = () => (
  <div className="rounded-sm border border-hairline bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-muted-foreground">
    <span className="font-medium text-foreground">These are your own accounts.</span>{' '}
    Tax, email, payout and messaging connections never fall back to ours: one you leave blank is
    simply <em>off</em> for this workspace — tax submissions, email and payouts that need it will refuse rather than run on
    someone else&apos;s credentials. That is deliberate, and it is what keeps your sending
    reputation, your settlement and your tax filings yours.
  </div>
);

const SectionHead: React.FC<{ icon: React.ElementType; title: string; description: string }> = ({
  icon: Icon, title, description,
}) => (
  <div className="space-y-1">
    <div className="flex items-center gap-2">
      <Icon className="h-4 w-4 text-primary" />
      <h2 className="text-base font-semibold">{title}</h2>
    </div>
    <p className="text-sm text-muted-foreground">{description}</p>
  </div>
);

type SectionId = 'finance' | 'email' | 'documents' | 'hr' | 'shipping' | 'social' | 'publishing' | 'data' | 'embed' | 'quick-fill';

export const WorkspaceKeysTab: React.FC = () => {
  const { activeWorkspaceId, workspaceRole } = useWorkspace();
  const stockModule = useModule('stock');
  const hrModule = useModule('hr');
  const { isModuleAvailable } = useEntitlements();
  const travelEntitled = isModuleAvailable('travel');
  const socialResearchEntitled = isModuleAvailable('social-research') && isModuleAvailable('social-media');
  const [conn, setConn] = useState<ConnState>({ social: 0 });
  const [searchParams, setSearchParams] = useSearchParams();
  // Deep-linkable: `/profile?tab=keys&section=email` lands on the right card (cross-module
  // "configure your key here" links target it). Falls back to finance.
  const VALID_SECTIONS: SectionId[] = ['finance', 'email', 'documents', 'hr', 'shipping', 'social', 'publishing', 'data', 'embed', 'quick-fill'];
  const paramSection = searchParams.get('section') as SectionId | null;
  const [active, setActive] = useState<SectionId>(
    paramSection && VALID_SECTIONS.includes(paramSection) ? paramSection : 'finance',
  );
  // Reflect the current section in the URL so it stays shareable/back-navigable.
  useEffect(() => {
    if (searchParams.get('section') === active) return;
    const next = new URLSearchParams(searchParams);
    next.set('section', active);
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    let cancelled = false;
    (async () => {
      const socialRes = await supabase.from('social_accounts').select('id', { count: 'exact', head: true })
        .eq('workspace_id', activeWorkspaceId).eq('is_active', true);
      if (cancelled) return;
      setConn({ social: socialRes.count ?? 0 });
    })();
    return () => { cancelled = true; };
  }, [activeWorkspaceId]);

  // HR / Shipping only show when their module is enabled.
  const sections = useMemo(
    () => ([
      { id: 'finance' as const, label: 'Finance & Tax', icon: Landmark, available: true },
      { id: 'email' as const, label: 'Email', icon: Mail, available: true },
      { id: 'documents' as const, label: 'Documents', icon: FileImage, available: true },
      { id: 'hr' as const, label: 'HR & Payroll', icon: Users, available: hrModule.enabled },
      { id: 'shipping' as const, label: 'Shipping', icon: Truck, available: stockModule.enabled },
      { id: 'social' as const, label: 'Social & Messaging', icon: Share2, available: true },
      { id: 'publishing' as const, label: 'Publishing', icon: Globe, available: true },
      { id: 'data' as const, label: 'Data & Research', icon: Database, available: travelEntitled },
      { id: 'embed' as const, label: 'Website Embed', icon: Code2, available: true },
      { id: 'quick-fill' as const, label: 'Quick Fill', icon: TextCursorInput, available: true },
    ].filter((s) => s.available)),
    [hrModule.enabled, stockModule.enabled, travelEntitled],
  );

  // Keep the active section valid if a module toggles off underneath us.
  useEffect(() => {
    if (!sections.some((s) => s.id === active)) setActive(sections[0]?.id ?? 'finance');
  }, [sections, active]);

  // Personal, not a credential: everyone gets it, whatever their role.
  const quickFill = (
    <>
      <SectionHead
        icon={TextCursorInput}
        title="Quick Fill"
        description="Fill any form on any website from your knowledge base and templates. Each person adds it to their own browser."
      />
      <QuickFillPanel />
    </>
  );

  if (!activeWorkspaceId) {
    return <p className="text-sm text-muted-foreground">Select a workspace to manage its keys.</p>;
  }

  /**
   * Credential entry is owner/admin work (#360 CB-4).
   *
   * The individual cards self-gate through RLS, which is the wall that matters — but every member
   * of a workspace could reach this screen, read which integrations exist and attempt to change
   * them, and discover the boundary only as a failed save. Connecting a payment provider or a tax
   * account is a money-and-identity capability; it belongs behind the same role that owns the rest
   * of the workspace's commercial settings.
   */
  if (!isAdmin(workspaceRole)) {
    return (
      <div className="space-y-4">
        {quickFill}
        <Card>
          <CardContent className="py-8 text-center">
            <KeyRound className="mx-auto mb-3 h-6 w-6 text-muted-foreground" />
            <p className="text-sm font-medium">Only an owner or admin manages this workspace&apos;s connections</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              Tax credentials, checkout providers, bank access and the sending domain all bill, file
              or settle under this business&apos;s name. Ask an owner to set them up.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const renderSection = (id: SectionId) => {
    switch (id) {
      case 'finance':
        return (
          <>
            <SectionHead
              icon={Landmark}
              title="Finance & Tax"
              description="Tax credentials, the checkout providers buyers pay through, and your own bank connection."
            />
            {/* Subgrouped so the six cards scan as three questions: taxes? checkout? bank? */}
            <p className="text-xs font-medium text-muted-foreground">Tax & e-Invoicing</p>
            <AadeCredentialsCard workspaceId={activeWorkspaceId} />
            <InboundSetupCard workspaceId={activeWorkspaceId} />
            <PeppolKeyCard workspaceId={activeWorkspaceId} />
            <p className="pt-2 text-xs font-medium text-muted-foreground">Checkout Providers — how buyers pay you</p>
            <VivaConfigCard workspaceId={activeWorkspaceId} />
            <RevolutMerchantSettingsPanel />
            {/*
              * The real Stripe Connect control, not a link to it. This row used to be a status
              * chip + a "Manage" button pointing at `/finance`, which is the Finance DASHBOARD:
              * it says nothing about Stripe and has no onboarding affordance, so the button read
              * as doing nothing. The onboarding surface it meant to reach is Finance → Settings →
              * Payments, and that sub-section is not URL-addressable, so no link could have got
              * there either.
              */}
            <PaymentRoutingCard workspaceId={activeWorkspaceId} />
            <p className="pt-2 text-xs font-medium text-muted-foreground">Banking — your own account, feed & payouts</p>
            <RevolutConfigCard workspaceId={activeWorkspaceId} />
          </>
        );
      case 'email':
        return (
          <>
            <SectionHead
              icon={Mail}
              title="Email"
              description={`Send transactional + marketing email from your own ${OFFERED_EMAIL_PROVIDER_NAMES} account and verified sender. Until both the key and the from-address are set, this workspace sends no email.`}
            />
            <WorkspaceEmailConfigCard workspaceId={activeWorkspaceId} />
          </>
        );
      case 'documents':
        return (
          <>
            <SectionHead
              icon={FileImage}
              title="Document templates"
              description="The branded cover / background / back-cover for your quotes, catalogs and proformas. Invoices & receipts keep their own fiscal design."
            />
            <WorkspacePdfTemplateCard />
          </>
        );
      case 'hr':
        return (
          <>
            <SectionHead
              icon={Users}
              title="HR & Payroll"
              description="Connect ΕΡΓΑΝΗ so absences and work-schedule submissions run under your entity."
            />
            <ErganiCredentialsCard workspaceId={activeWorkspaceId} />
          </>
        );
      case 'shipping':
        return (
          <>
            <SectionHead
              icon={Truck}
              title="Shipping"
              description="Your courier credentials so dispatch labels and tracking use your own account."
            />
            <ShippingCredentialsCard workspaceId={activeWorkspaceId} />
          </>
        );
      case 'social':
        return (
          <>
            <SectionHead
              icon={Share2}
              title="Social & Messaging"
              description="Authorized by connecting an account — no key to paste."
            />
            <Card>
              <CardContent className="space-y-3 p-5">
                <ConnectionRow
                  icon={Share2}
                  title="Social Accounts"
                  description="Instagram, Facebook, LinkedIn, TikTok and more (via Zernio)."
                  to="/profile?tab=social-accounts"
                  status={conn.social > 0
                    ? <Badge variant="success">{conn.social} connected</Badge>
                    : <Badge variant="neutral">None</Badge>}
                />
                <ConnectionRow
                  icon={MessageCircle}
                  title="WhatsApp"
                  description="Send & receive WhatsApp messages (via Zernio)."
                  to="/messaging"
                  status={<Badge variant="info">Via Zernio</Badge>}
                />
              </CardContent>
            </Card>
            {socialResearchEntitled && <SocialResearchKeyCard workspaceId={activeWorkspaceId} />}
          </>
        );
      case 'publishing':
        return (
          <>
            <SectionHead
              icon={Globe}
              title="Publishing"
              description="Your own website, so finished SEO articles go out as a draft or a live post without copy and paste."
            />
            <WordPressConnectionCard workspaceId={activeWorkspaceId} />
          </>
        );
      case 'data':
        return (
          <>
            <SectionHead
              icon={Database}
              title="Data & Research"
              description="Read-only data sources. Unlike the connections above, these can run on ours within a free allowance, because a fare looked up on anyone's key is the same fare."
            />
            <BrightDataKeyCard workspaceId={activeWorkspaceId} />
          </>
        );
      case 'embed':
        return (
          <>
            <SectionHead
              icon={Code2}
              title="Website Embed"
              description="Widgets for your own website: a product finder, a single product, the tile visualizer, a configurator or the calculators."
            />
            <EmbedKeysCard />
          </>
        );
      case 'quick-fill':
        return quickFill;
    }
  };

  return (
    <div className="space-y-5">
      <HubTabNav
        aria-label="Key sections"
        items={sections.map((s) => ({ id: s.id, label: s.label, icon: s.icon }))}
        activeId={active}
        onSelect={(id) => setActive(id as SectionId)}
      />
      <section className="min-w-0 space-y-4">
        {active !== 'quick-fill' && <ByokRuleNote />}
        {renderSection(active)}
      </section>
    </div>
  );
};
