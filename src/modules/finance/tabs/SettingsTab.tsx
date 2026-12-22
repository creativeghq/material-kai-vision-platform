import React, { useId, useEffect, useRef, useState } from 'react';
import { Save, Upload, Loader2, ImageIcon, Mail, Send, ExternalLink, Info, SlidersHorizontal, Building2, FileText, Tag, CreditCard, Wrench, Users, Tags, Store, FileSignature, Landmark, Ruler, ShieldCheck, ArrowUpRight, ScrollText, ListPlus, BadgeCheck } from 'lucide-react';
import { CustomFieldsManager } from '@/components/business/custom-fields/CustomFieldsManager';
import { Link, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { CostCodesPanel } from '@/components/business/costCodes/CostCodesPanel';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Switch } from '@/components/core/ui/switch';
import { ACTIVE_EMAIL_PROVIDER } from '@/modules/email/emailProviders';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { HubTabNav } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { supabase } from '@/integrations/supabase/client';
import { financeService, type FinanceSettings } from '@/modules/finance/services/financeService';
import { EDITABLE_SETTING_KEYS } from './settingsKeys';
import { VAT_FILING_FREQUENCIES, VAT_FILING_FREQUENCY_LABEL } from '@/modules/finance/vatReturn';
import { PaymentRoutingCard } from '@/modules/finance/components/PaymentRoutingCard';
import { PaymentProvidersCard } from '@/modules/payments/components/PaymentProvidersCard';
import { BusinessIdentityCard } from '@/modules/finance/components/BusinessIdentityCard';
import { DocumentSetupCard } from '@/modules/finance/components/DocumentSetupCard';
import { InvoiceTemplateCard } from '@/modules/finance/components/InvoiceTemplateCard';
import { FactoryPriceListsCard } from '@/modules/finance/components/FactoryPriceListsCard';
import { PricingRulesCard } from '@/modules/finance/components/PricingRulesCard';
import { BrandMarkupCard } from '@/modules/finance/components/BrandMarkupCard';
import { SupplierMarkupCard } from '@/modules/finance/components/SupplierMarkupCard';
import { UserLevelsCard } from '@/modules/finance/components/UserLevelsCard';
import { LevelCategoryDiscountsCard } from '@/modules/finance/components/LevelCategoryDiscountsCard';
import { CustomPricingRulesCard } from '@/modules/finance/components/CustomPricingRulesCard';
import { PendingDiscountApprovalsCard } from '@/modules/finance/components/PendingDiscountApprovalsCard';
import { ServicesCard } from '@/modules/finance/components/ServicesCard';
import { CategoriesCard } from '@/modules/finance/components/CategoriesCard';
import { BranchesCard } from '@/modules/finance/components/BranchesCard';
import { SelfBillingCard } from '@/modules/finance/components/SelfBillingCard';
import { PosTerminalsCard } from '@/modules/finance/components/PosTerminalsCard';
import { StorefrontCard } from '@/modules/finance/components/StorefrontCard';
import { TeamPanel } from '@/components/core/Team/TeamPanel';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { WorkspaceCreditsCard } from '@/modules/finance/components/WorkspaceCreditsCard';
import { EInvoicingCard } from '@/modules/finance/components/EInvoicingCard';
import { EInvoiceOnboardingCard } from '@/modules/finance/components/EInvoiceOnboardingCard';
import { EInvoicingMandateCard } from '@/modules/finance/components/EInvoicingMandateCard';
import { CbamPositionCard } from '@/modules/finance/components/CbamPositionCard';
import { RecallsCard } from '@/modules/finance/components/RecallsCard';
import { AccessibilityCard } from '@/modules/finance/components/AccessibilityCard';
import { ApprovalsCard } from '@/modules/finance/components/ApprovalsCard';
import { IslandVatTerritoriesCard } from '@/modules/finance/components/IslandVatTerritoriesCard';
import { PosInterconnectionCard } from '@/modules/finance/components/PosInterconnectionCard';
import { ErpDeclarationCard } from '@/modules/finance/components/ErpDeclarationCard';
import { PackagingDeclarationCard } from '@/modules/finance/components/PackagingDeclarationCard';
import { PsdaReadinessCard } from '@/modules/finance/components/PsdaReadinessCard';
import { StandardCoverCard } from '@/modules/finance/components/StandardCoverCard';
import { WarrantyProgramsCard } from '@/modules/finance/components/WarrantyProgramsCard';
import { BankAccountsCard } from '@/modules/finance/components/BankAccountsCard';
import { CapitalPartiesCard } from '@/modules/finance/components/CapitalPartiesCard';
import { MoneyOutCard } from '@/modules/banking-revolut/components/MoneyOutCard';
import { formatDate } from '@/utils/datetime';

interface Props { workspaceId: string; onSettingsChanged: (s: FinanceSettings) => void }

const SETTINGS_SECTIONS = [
  { value: 'general', label: 'General', icon: SlidersHorizontal },
  { value: 'identity', label: 'Business Identity', icon: Building2 },
  { value: 'documents', label: 'Documents', icon: FileText },
  { value: 'einvoicing', label: 'e-Invoicing', icon: FileSignature },
  { value: 'compliance', label: 'Compliance', icon: ShieldCheck },
  { value: 'pricing', label: 'Pricing', icon: Tag },
  { value: 'catalogue', label: 'Catalogue', icon: Tags },
  { value: 'team', label: 'Team', icon: Users },
  { value: 'storefront', label: 'Store', icon: Store },
  { value: 'banks', label: 'Accounts', icon: Landmark },
] as const;

const MONEY_PANES = [
  { id: 'accounts', label: 'Bank Accounts', icon: Landmark },
  { id: 'payouts', label: 'Money Out', icon: ArrowUpRight },
  { id: 'providers', label: 'Payment Providers', icon: CreditCard },
  { id: 'statements', label: 'Statements', icon: ScrollText },
  { id: 'digest', label: 'Digest', icon: Mail },
] as const;
type MoneyPane = (typeof MONEY_PANES)[number]['id'];

const CATALOGUE_PANES = [
  { id: 'categories', label: 'Categories', icon: Tags },
  { id: 'costcodes', label: 'Cost Codes', icon: Ruler },
  { id: 'services', label: 'Services', icon: Wrench },
  { id: 'warranties', label: 'Warranties', icon: BadgeCheck },
  { id: 'custom_fields', label: 'Custom Fields', icon: ListPlus },
] as const;
type CataloguePane = (typeof CATALOGUE_PANES)[number]['id'];
const asCataloguePane = (v: string | null) => CATALOGUE_PANES.find((p) => p.id === v)?.id;

/** Sections that were folded into Accounts; old links land on their pane. */
const LEGACY_SECTION_PANE: Record<string, MoneyPane> = { digest: 'statements', payments: 'providers' };

/** Provider keys (Resend sender, ΑΑΔΕ codes, myDATA Inbox) now live in Profile → Keys. */
const ProviderKeysNote: React.FC = () => (
  <div className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
    <Info className="h-4 w-4 shrink-0 mt-0.5" />
    <span>
      Provider keys — email sender ({ACTIVE_EMAIL_PROVIDER.label}), ΑΑΔΕ Special Access Codes and the myDATA Inbox — are managed in{' '}
      <Link to="/profile?tab=keys" className="text-primary underline">Profile → Keys</Link>.
    </span>
  </div>
);


export const SettingsTab: React.FC<Props> = ({ workspaceId, onSettingsChanged }) => {
  const uid = useId();
  const { toast } = useToast();
  const { isOperator } = usePermissions();
  const { activeWorkspace } = useWorkspace();
  const [settings, setSettings] = useState<FinanceSettings | null>(null);
  // `?section=` is a real deep-link into this pane; links already sent use `section=banks`.
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSection = searchParams.get('section');
  const legacyPane = rawSection ? LEGACY_SECTION_PANE[rawSection] : undefined;
  // Links sent before Catalogue existed name the pane as the section.
  const legacyCatalogue = asCataloguePane(rawSection);
  const [activeTab, setActiveTab] = useState(
    () => (legacyPane ? 'banks'
      : legacyCatalogue ? 'catalogue'
      : rawSection === 'approvals' ? 'team'
      : SETTINGS_SECTIONS.some((s) => s.value === rawSection) ? rawSection! : 'general'),
  );
  const rawPane = searchParams.get('pane');
  const [moneyPane, setMoneyPane] = useState<MoneyPane>(
    () => legacyPane ?? MONEY_PANES.find((p) => p.id === rawPane)?.id ?? 'accounts',
  );
  const [cataloguePane, setCataloguePane] = useState<CataloguePane>(
    () => legacyCatalogue ?? asCataloguePane(rawPane) ?? 'categories',
  );
  // Round-trip it, so the pane you are looking at is the pane a copied URL reopens.
  useEffect(() => {
    const wantPane = activeTab === 'banks' ? moneyPane : activeTab === 'catalogue' ? cataloguePane : null;
    if (searchParams.get('section') === activeTab && searchParams.get('pane') === wantPane) return;
    const next = new URLSearchParams(searchParams);
    next.set('section', activeTab);
    if (wantPane) next.set('pane', wantPane); else next.delete('pane');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, moneyPane, cataloguePane]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<'cover' | 'footer' | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [footerPreviewUrl, setFooterPreviewUrl] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const footerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { void load(); }, [workspaceId]);

  const load = async () => {
    try {
      setLoading(true);
      const s = await financeService.getSettings(workspaceId);
      setSettings(s);
      onSettingsChanged(s);
      await refreshPreview(s);
    } catch (err: any) {
      toast({ title: 'Failed to load settings', description: err?.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const refreshPreview = async (s: FinanceSettings) => {
    if (s.statement_template_cover_path) {
      const { data } = await supabase.storage.from('quote-templates').createSignedUrl(s.statement_template_cover_path, 60 * 60);
      setCoverPreviewUrl(data?.signedUrl ?? null);
    } else {
      setCoverPreviewUrl(null);
    }
    if (s.statement_template_footer_path) {
      const { data } = await supabase.storage.from('quote-templates').createSignedUrl(s.statement_template_footer_path, 60 * 60);
      setFooterPreviewUrl(data?.signedUrl ?? null);
    } else {
      setFooterPreviewUrl(null);
    }
  };

  const set = <K extends keyof FinanceSettings>(key: K, value: FinanceSettings[K]) => {
    if (!settings) return;
    setSettings({ ...settings, [key]: value });
  };

  const save = async () => {
    if (!settings) return;
    try {
      setSaving(true);
      const updated = await financeService.updateSettings(
        workspaceId,
        Object.fromEntries(EDITABLE_SETTING_KEYS.map((k) => [k, settings[k]])) as Partial<FinanceSettings>,
      );
      setSettings(updated);
      onSettingsChanged(updated);
      toast({ title: 'Settings saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const upload = async (kind: 'cover' | 'footer', file: File) => {
    if (!settings) return;
    if (!/^image\/(png|jpeg|jpg)$/.test(file.type)) {
      toast({ title: 'Only PNG or JPG', variant: 'destructive' }); return;
    }
    try {
      setUploading(kind);
      const ext = file.name.split('.').pop()?.toLowerCase() ?? 'png';
      const path = `statement/${workspaceId}-${kind}.${ext}`;
      const { error: upErr } = await supabase.storage.from('quote-templates').upload(path, file, {
        upsert: true, contentType: file.type,
      });
      if (upErr) throw upErr;
      const updated = await financeService.updateSettings(workspaceId, {
        [kind === 'cover' ? 'statement_template_cover_path' : 'statement_template_footer_path']: path,
      });
      setSettings(updated);
      onSettingsChanged(updated);
      await refreshPreview(updated);
      toast({ title: `${kind === 'cover' ? 'Cover' : 'Footer'} uploaded` });
    } catch (err: any) {
      toast({ title: 'Upload failed', description: err?.message, variant: 'destructive' });
    } finally {
      setUploading(null);
    }
  };

  const clearImage = async (kind: 'cover' | 'footer') => {
    if (!settings) return;
    try {
      const updated = await financeService.updateSettings(workspaceId, {
        [kind === 'cover' ? 'statement_template_cover_path' : 'statement_template_footer_path']: null,
      });
      setSettings(updated);
      onSettingsChanged(updated);
      await refreshPreview(updated);
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  if (loading || !settings) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
      <TabsList className="flex h-auto w-full flex-nowrap justify-start gap-2 overflow-x-auto bg-transparent p-0">
        {SETTINGS_SECTIONS.map((s) => (
          <TabsTrigger
            key={s.value}
            value={s.value}
            className="flex shrink-0 items-center gap-2"
          >
            <s.icon className="h-4 w-4" /> {s.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <div className="w-full min-w-0 space-y-4">
        <TabsContent value="identity" className="mt-0 space-y-4">
          <BusinessIdentityCard workspaceId={workspaceId} />
          <ProviderKeysNote />
        </TabsContent>

        <TabsContent value="documents" className="mt-0 space-y-4">
          <BranchesCard workspaceId={workspaceId} />
          <DocumentSetupCard workspaceId={workspaceId} />
          <InvoiceTemplateCard workspaceId={workspaceId} />
          <PosTerminalsCard workspaceId={workspaceId} />
          <ProviderKeysNote />
        </TabsContent>

        <TabsContent value="einvoicing" className="mt-0">
          {/* First: whether this VAT is registered with the provider at all. The card below it
              configures a connection that cannot carry a document until this one says active. */}
          <EInvoiceOnboardingCard workspaceId={workspaceId} onGoToIdentity={() => setActiveTab('identity')} />
          <EInvoicingCard workspaceId={workspaceId} onGoToIdentity={() => setActiveTab('identity')} />
          {/* #444 -- the mandate, and whether we are meeting it. Beside the connection card
              because "connected" and "compliant" are different facts. */}
          <EInvoicingMandateCard workspaceId={workspaceId} />
          <SelfBillingCard workspaceId={workspaceId} />
        </TabsContent>

        {/* Product-regulation obligations that are neither fiscal nor commercial: what we
            import, under which role, and against which threshold. One tab rather than one
            per regulation — they share the same two facts, origin and mass. */}
        <TabsContent value="compliance" className="mt-0 space-y-4">
          <CbamPositionCard workspaceId={workspaceId} />
          <RecallsCard workspaceId={workspaceId} />
          <AccessibilityCard workspaceId={workspaceId} />
          <IslandVatTerritoriesCard />
          {/* #448 -- one terminal taking mixed trade must be interconnected, and the compatibility
              declaration falls on whoever BUILDS the ERP, which for an in-house one is still
              somebody. Both are invisible until an audit. */}
          <PosInterconnectionCard workspaceId={workspaceId} />
          <ErpDeclarationCard workspaceId={workspaceId} />
          {/* #454 -- the EMΠA report and the ΣΣΕΔ declaration must come from ONE derivation: the
              scheme is required to report any difference between them to ΕΟΑΝ. */}
          <PackagingDeclarationCard workspaceId={workspaceId} />
          {/* #407 -- the four Phase B1 legs are recorded and not yet filed, and a leg looks the
              same either way. The route is the open decision, not the code. */}
          <PsdaReadinessCard workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="pricing" className="mt-0 space-y-4">
          <PendingDiscountApprovalsCard workspaceId={workspaceId} />
          <FactoryPriceListsCard workspaceId={workspaceId} />
          <PricingRulesCard workspaceId={workspaceId} />
          <BrandMarkupCard workspaceId={workspaceId} />
          <SupplierMarkupCard workspaceId={workspaceId} />
          <UserLevelsCard workspaceId={workspaceId} />
          <LevelCategoryDiscountsCard workspaceId={workspaceId} />
          <CustomPricingRulesCard workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="catalogue" className="mt-0 space-y-4">
          <HubTabNav
            aria-label="Catalogue sections"
            activeId={cataloguePane}
            onSelect={(id) => setCataloguePane(id as CataloguePane)}
            items={[...CATALOGUE_PANES]}
          />
          {cataloguePane === 'categories' && <CategoriesCard workspaceId={workspaceId} />}
          {cataloguePane === 'costcodes' && <CostCodesPanel workspaceId={workspaceId} />}
          {cataloguePane === 'services' && <ServicesCard workspaceId={workspaceId} />}
          {cataloguePane === 'warranties' && (
            <>
              <StandardCoverCard workspaceId={workspaceId} />
              <WarrantyProgramsCard workspaceId={workspaceId} />
            </>
          )}
          {cataloguePane === 'custom_fields' && <CustomFieldsManager module="finance" />}
        </TabsContent>

        <TabsContent value="team" className="mt-0 space-y-4">
          <TeamPanel workspaceId={workspaceId} workspaceName={activeWorkspace?.name} />
          <ApprovalsCard workspaceId={workspaceId} />
          {/* The operator/root workspace mints & sells credits — it doesn't buy into a pool. */}
          {!isOperator && <WorkspaceCreditsCard workspaceId={workspaceId} />}
        </TabsContent>

        <TabsContent value="storefront" className="mt-0">
          <StorefrontCard workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="banks" className="mt-0 space-y-4">
          <HubTabNav
            aria-label="Accounts and payments sections"
            activeId={moneyPane}
            onSelect={(id) => setMoneyPane(id as MoneyPane)}
            items={[...MONEY_PANES]}
          />
          {moneyPane === 'accounts' && (
            <>
              <BankAccountsCard workspaceId={workspaceId} />
              <CapitalPartiesCard workspaceId={workspaceId} />
            </>
          )}
          {moneyPane === 'payouts' && <MoneyOutCard workspaceId={workspaceId} />}
          {moneyPane === 'providers' && (
            <>
              <PaymentProvidersCard workspaceId={workspaceId} />
              <PaymentRoutingCard workspaceId={workspaceId} />
            </>
          )}
          {moneyPane === 'statements' && (
            <>
      <Card>
        <CardHeader className="border-b border-border/60 px-5 py-3"><CardTitle>Account Statements</CardTitle></CardHeader>
        <CardContent className="space-y-4 p-5">
          <div className="flex items-center justify-between rounded-md border border-border/60 p-3">
            <div>
              <div className="text-sm font-medium">Account statements</div>
              <p className="text-xs text-muted-foreground">When enabled, you can email customers and suppliers a PDF statement of their open invoices/bills with the running balance.</p>
            </div>
            <Switch checked={settings.statements_enabled} onCheckedChange={(v) => set('statements_enabled', v)} />
          </div>

          <div className="space-y-1">
            <Label htmlFor={`${uid}-statement-email-subject`}>Default Email Subject</Label>
            <Input id={`${uid}-statement-email-subject`} value={settings.statement_email_subject ?? ''} onChange={(e) => set('statement_email_subject', e.target.value)} placeholder="Your account statement" />
          </div>

          <div className="space-y-1">
            <Label htmlFor={`${uid}-statement-email-body`}>Default Email Body</Label>
            <Textarea id={`${uid}-statement-email-body`} rows={4} value={settings.statement_email_body ?? ''} onChange={(e) => set('statement_email_body', e.target.value)} placeholder="Optional intro text shown above the PDF link." />
          </div>

          {/* Automatic per-customer statement schedule (off by default) */}
          <div className="rounded-md border border-border/60 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium">Automatic customer statements</div>
                <p className="text-xs text-muted-foreground">
                  Email each customer their own ledger statement on a schedule. Off by default — nothing sends until you turn this on. Customers can be excluded per-party from their CRM record.
                </p>
              </div>
              <Switch
                checked={settings.auto_statement_enabled}
                disabled={!settings.statements_enabled}
                onCheckedChange={(v) => set('auto_statement_enabled', v)}
              />
            </div>

            {settings.auto_statement_enabled && (
              <>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor={`${uid}-auto-statement-frequency`}>Frequency</Label>
                    <Select value={settings.auto_statement_frequency} onValueChange={(v) => set('auto_statement_frequency', v as any)}>
                      <SelectTrigger id={`${uid}-auto-statement-frequency`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="every_n_days">Every N Days</SelectItem>
                        <SelectItem value="weekly">Weekly</SelectItem>
                        <SelectItem value="monthly">Monthly (Day of Month)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {settings.auto_statement_frequency === 'every_n_days' && (
                    <div className="space-y-1">
                      <Label htmlFor={`${uid}-auto-statement-interval-days`}>Interval (Days)</Label>
                      <Input id={`${uid}-auto-statement-interval-days`} type="number" min="1" value={settings.auto_statement_interval_days ?? 30}
                        onChange={(e) => set('auto_statement_interval_days', Math.max(1, parseInt(e.target.value, 10) || 30))} />
                    </div>
                  )}
                  {settings.auto_statement_frequency === 'weekly' && (
                    <div className="space-y-1">
                      <Label htmlFor={`${uid}-day-of-week`}>Day of Week</Label>
                      <Select value={String(settings.auto_statement_day_of_week ?? 1)} onValueChange={(v) => set('auto_statement_day_of_week', parseInt(v, 10))}>
                        <SelectTrigger id={`${uid}-day-of-week`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d, i) => (
                            <SelectItem key={i} value={String(i)}>{d}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  {settings.auto_statement_frequency === 'monthly' && (
                    <div className="space-y-1">
                      <Label htmlFor={`${uid}-auto-statement-day-of-month`}>Day of Month (1–28)</Label>
                      <Input id={`${uid}-auto-statement-day-of-month`} type="number" min="1" max="28" value={settings.auto_statement_day_of_month}
                        onChange={(e) => set('auto_statement_day_of_month', Math.min(28, Math.max(1, parseInt(e.target.value, 10) || 1)))} />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor={`${uid}-auto-statement-hour-utc`}>Hour (UTC, 0–23)</Label>
                    <Input id={`${uid}-auto-statement-hour-utc`} type="number" min="0" max="23" value={settings.auto_statement_hour_utc}
                      onChange={(e) => set('auto_statement_hour_utc', Math.min(23, Math.max(0, parseInt(e.target.value, 10) || 0)))} />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor={`${uid}-auto-statement-side`}>Send to</Label>
                    <Select value={settings.auto_statement_side} onValueChange={(v) => set('auto_statement_side', v as any)}>
                      <SelectTrigger id={`${uid}-auto-statement-side`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="customer">Customers</SelectItem>
                        <SelectItem value="supplier">Suppliers</SelectItem>
                        <SelectItem value="both">Both</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${uid}-auto-statement-min-balance`}>Minimum Balance</Label>
                    <MoneyInput id={`${uid}-auto-statement-min-balance`} value={settings.auto_statement_min_balance}
                      onValueChange={(v) => set('auto_statement_min_balance', v ?? 0)} />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Switch checked={settings.auto_statement_only_outstanding} onCheckedChange={(v) => set('auto_statement_only_outstanding', v)} />
                      Only customers with an outstanding balance
                    </label>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Statements cover the current calendar year. Runs hourly; each workspace fires once when its scheduled hour + day match.
                  {settings.auto_statement_last_run_at && ` Last run: ${formatDate(settings.auto_statement_last_run_at, { withTime: true })}.`}
                </p>
              </>
            )}
          </div>

          <div className="flex justify-end">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
              Save settings
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border/60 px-5 py-3">
          <CardTitle className="flex items-center gap-2"><ImageIcon className="h-4 w-4" /> Statement PDF design</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 p-5">
          <p className="text-xs text-muted-foreground">
            Same dimensions as quote PDFs: A4 (595 × 842 pt). The statement table renders on top of these backdrops. PNG or JPG.
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <BackdropSlot
                title="Cover / Page backdrop"
                previewUrl={coverPreviewUrl}
                uploading={uploading === 'cover'}
                onPick={() => coverInputRef.current?.click()}
                onClear={() => clearImage('cover')}
              />
              <input ref={coverInputRef} type="file" accept="image/png,image/jpeg" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) upload('cover', f); e.target.value = ''; }} />
            </div>

            <div>
              <BackdropSlot
                title="Back cover / Footer (optional)"
                previewUrl={footerPreviewUrl}
                uploading={uploading === 'footer'}
                onPick={() => footerInputRef.current?.click()}
                onClear={() => clearImage('footer')}
              />
              <input ref={footerInputRef} type="file" accept="image/png,image/jpeg" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) upload('footer', f); e.target.value = ''; }} />
            </div>
          </div>
        </CardContent>
      </Card>
            </>
          )}
          {moneyPane === 'digest' && (
      <Card>
        <CardHeader className="border-b border-border/60 px-5 py-3">
          <CardTitle className="flex items-center gap-2"><Mail className="h-4 w-4" /> Finance Digest</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 p-5">
          <DigestPanel
            settings={settings}
            onPatch={(p) => setSettings({ ...settings, ...p })}
            onSave={save}
            saving={saving}
            workspaceId={workspaceId}
          />
        </CardContent>
      </Card>
          )}
        </TabsContent>

        <TabsContent value="general" className="mt-0">
      <Card>
        <CardHeader className="border-b border-border/60 px-5 py-3"><CardTitle>Module Settings</CardTitle></CardHeader>
        <CardContent className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-default-payment-terms-days`}>Default Payment Terms (Days)</Label>
              <Input id={`${uid}-default-payment-terms-days`} type="number" min="0" value={settings.default_payment_terms_days}
                onChange={(e) => set('default_payment_terms_days', parseInt(e.target.value, 10) || 0)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-default-vat-rate`}>Default VAT %</Label>
              <MoneyInput id={`${uid}-default-vat-rate`} value={settings.default_vat_rate} displayDecimals={null}
                onValueChange={(v) => set('default_vat_rate', v ?? 0)} />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="quote-prices-incl-vat">New Quotes</Label>
            <Select value={settings.quote_prices_include_vat ? 'incl' : 'net'}
              onValueChange={(v) => set('quote_prices_include_vat', v === 'incl')}>
              <SelectTrigger id="quote-prices-incl-vat"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="incl">Final Prices, VAT Included</SelectItem>
                <SelectItem value="net">Net Prices, VAT Added On Top</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="vat-filing-frequency">VAT return (Φ.2) filing</Label>
            <Select value={settings.vat_filing_frequency}
              onValueChange={(v) => {
                const f = VAT_FILING_FREQUENCIES.find((x) => x === v);
                if (f) set('vat_filing_frequency', f);
              }}>
              <SelectTrigger id="vat-filing-frequency"><SelectValue /></SelectTrigger>
              <SelectContent>
                {VAT_FILING_FREQUENCIES.map((f) => (
                  <SelectItem key={f} value={f}>{VAT_FILING_FREQUENCY_LABEL[f]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              How often this business files its VAT return. The VAT Return page opens on your last finished period, and the &ldquo;VAT return ready&rdquo; reminder is sent once per period.
            </p>
          </div>

          <div className="space-y-1">
            <Label htmlFor={`${uid}-default-markup-pct`}>Default Catalog Markup %</Label>
            <MoneyInput id={`${uid}-default-markup-pct`} value={settings.default_markup_pct ?? 0} displayDecimals={null}
              onValueChange={(v) => set('default_markup_pct', v ?? 0)} />
            <p className="text-[11px] text-muted-foreground">
              Blanket sell uplift applied over your cost when you add a catalog product to a quote (you can still edit each line).
            </p>
          </div>

          {/* Buyer risk checks enforced at invoice issuance (ΑΑΔΕ status + credit limit). */}
          <div className="rounded-md border border-border/60 p-3 space-y-3">
            <div>
              <div className="text-sm font-medium">Buyer risk checks</div>
              <p className="text-xs text-muted-foreground">
                Checked when you issue an invoice against a CRM customer. Uses the buyer's AADE status and credit limit (set per-company in CRM).
              </p>
            </div>
            <label className="flex items-center justify-between gap-3">
              <span className="text-xs">Block issuance when the buyer VAT number is <strong>AADE-inactive</strong></span>
              <Switch checked={settings.risk_block_inactive_vat} onCheckedChange={(v) => set('risk_block_inactive_vat', v)} />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span className="text-xs">Block issuance when the buyer VAT was <strong>never validated</strong> <span className="text-muted-foreground">(stricter)</span></span>
              <Switch checked={settings.risk_block_unvalidated_vat} onCheckedChange={(v) => set('risk_block_unvalidated_vat', v)} />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span className="text-xs"><strong>Warn</strong> when the invoice pushes the buyer over their credit limit</span>
              <Switch checked={settings.risk_warn_over_credit_limit} onCheckedChange={(v) => set('risk_warn_over_credit_limit', v)} />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span className="text-xs"><strong>Block</strong> (instead of warn) when over the credit limit</span>
              <Switch checked={settings.risk_block_over_credit_limit} onCheckedChange={(v) => set('risk_block_over_credit_limit', v)} />
            </label>

            {/* Quote governance. Both of these were already ENFORCED — QuoteDetailAdminPage
                reads them at :110-111 — but nothing anywhere wrote them, so every workspace
                was silently pinned to the defaults ('warn' / cost visible). They belong here
                with the other finance_settings policy flags. (audit #298) */}
            <div className="pt-2 border-t border-border/60 space-y-3">
              <p className="text-xs font-medium">Quote governance</p>
              <label className="flex items-center justify-between gap-3">
                <span className="text-xs">
                  <strong>Block</strong> saving a quote line that sells below cost
                  <span className="block text-[11px] text-muted-foreground">On: a lower price is refused, and a discount never takes a price under what we pay. Off: the margin is only shown.</span>
                </span>
                <Switch
                  checked={settings.negative_margin_policy === 'block'}
                  onCheckedChange={(v) => set('negative_margin_policy', v ? 'block' : 'warn')}
                />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span className="text-xs">
                  Sales reps can see <strong>cost and margin</strong> on quote lines
                  <span className="block text-[11px] text-muted-foreground">Off hides per-line cost from anyone whose portal is Sales.</span>
                </span>
                <Switch checked={settings.sales_can_see_cost} onCheckedChange={(v) => set('sales_can_see_cost', v)} />
              </label>
            </div>

            <div className="pt-2 border-t border-border/60 space-y-3">
              <p className="text-xs font-medium">Order rules <span className="text-muted-foreground font-normal">— defaults; each customer can override these in CRM</span></p>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1" htmlFor="finance-default-credit-limit">
                  <span className="block text-[11px] text-muted-foreground">Default credit / Balance hold (€)</span>
                  <MoneyInput id="finance-default-credit-limit" value={settings.default_credit_limit}
                    onValueChange={(v) => set('default_credit_limit', v)}
                    placeholder="No limit" className="h-8 w-full rounded border border-border/60 bg-background px-2 text-right text-xs" />
                </label>
                <label className="space-y-1" htmlFor="finance-min-order-value">
                  <span className="block text-[11px] text-muted-foreground">Minimum order value (€)</span>
                  <MoneyInput id="finance-min-order-value" value={settings.min_order_value}
                    onValueChange={(v) => set('min_order_value', v)}
                    placeholder="No minimum" className="h-8 w-full rounded border border-border/60 bg-background px-2 text-right text-xs" />
                </label>
              </div>
              <label className="flex items-center justify-between gap-3">
                <span className="text-xs"><strong>Block</strong> issuance when the order is below the minimum value</span>
                <Switch checked={settings.risk_block_min_order} onCheckedChange={(v) => set('risk_block_min_order', v)} />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span className="text-xs"><strong>Block</strong> issuance while the buyer has an <strong>unpaid / overdue</strong> invoice</span>
                <Switch checked={settings.risk_block_unpaid_invoice} onCheckedChange={(v) => set('risk_block_unpaid_invoice', v)} />
              </label>
              <p className="text-[11px] text-muted-foreground">A blocked issuance raises an approval request and notifies the responsible sales team via Flows; an approver can release it.</p>
            </div>
          </div>

          {/* Expense cards — how an approved expense card (trip, monthly, …) posts to the ledger. */}
          <div className="rounded-md border border-border/60 p-3 space-y-3">
            <div>
              <div className="text-sm font-medium">Expense cards (team expenses)</div>
              <p className="text-xs text-muted-foreground">
                When finance approves a team member's expense card (trip, monthly expenses, …), decide whether the approved total is auto-posted as a reimbursement payable (shows in Planning / Payables and can be marked paid).
              </p>
            </div>
            <label className="flex items-center justify-between gap-3">
              <span className="text-xs">
                <strong>Auto-create a reimbursement payable</strong> on approval
                <span className="block text-muted-foreground">Off = approval-only; finance handles reimbursement outside the platform.</span>
              </span>
              <Switch
                checked={settings.trip_expense_reimbursement_mode === 'planned_payment'}
                onCheckedChange={(v) => set('trip_expense_reimbursement_mode', v ? 'planned_payment' : 'none')}
              />
            </label>
          </div>

          <div className="flex justify-end">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
              Save settings
            </Button>
          </div>
        </CardContent>
      </Card>
        </TabsContent>

      </div>
    </Tabs>
  );
};

// Digest panel — toggle, frequency, day/hour, recipient list, send-now.

const DAY_OPTIONS = [
  { v: 0, label: 'Sunday' }, { v: 1, label: 'Monday' }, { v: 2, label: 'Tuesday' },
  { v: 3, label: 'Wednesday' }, { v: 4, label: 'Thursday' }, { v: 5, label: 'Friday' }, { v: 6, label: 'Saturday' },
];

interface DigestPanelProps {
  settings: FinanceSettings;
  onPatch: (p: Partial<FinanceSettings>) => void;
  onSave: () => Promise<void>;
  saving: boolean;
  workspaceId: string;
}

const DigestPanel: React.FC<DigestPanelProps> = ({ settings, onPatch, onSave, saving, workspaceId }) => {
  const uid = useId();
  const { toast } = useToast();
  // The flow-cron + email-template editors are platform-operator surfaces (/admin/*),
  // so only show the deep-links to operators. The per-workspace config below stays
  // visible to every finance manager who can reach Settings.
  const { isOperator } = usePermissions();
  const [newRecipient, setNewRecipient] = useState('');
  const [testEmail, setTestEmail] = useState('');
  const [sending, setSending] = useState<'configured' | 'test' | null>(null);

  const recipients = settings.digest_recipients ?? [];

  const addRecipient = () => {
    const email = newRecipient.trim();
    if (!email) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast({ title: 'Not a valid email', variant: 'destructive' }); return;
    }
    if (recipients.includes(email)) return;
    onPatch({ digest_recipients: [...recipients, email] });
    setNewRecipient('');
  };

  const removeRecipient = (email: string) => {
    onPatch({ digest_recipients: recipients.filter((r) => r !== email) });
  };

  const sendNow = async (mode: 'configured' | 'test') => {
    try {
      setSending(mode);
      const override = mode === 'test'
        ? (testEmail.trim() ? [testEmail.trim()] : undefined)
        : undefined;
      if (mode === 'test' && !override) {
        toast({ title: 'Enter a test email', variant: 'destructive' });
        setSending(null);
        return;
      }
      const res = await financeService.sendDigestNow({ workspaceId, recipientsOverride: override });
      if (res.ok) {
        toast({
          title: `Digest sent to ${res.recipients_delivered}/${res.recipients_attempted}`,
          description: res.errors.length > 0 ? res.errors.join('; ') : undefined,
          variant: res.errors.length > 0 ? 'destructive' : 'default',
        });
      } else {
        toast({
          title: 'Send failed',
          description: res.errors.join('; ') || 'No recipients delivered',
          variant: 'destructive',
        });
      }
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally {
      setSending(null);
    }
  };

  return (
    <>
      {/* Platform-composition box: entirely operator-facing (template + flow internals
          on /admin/* routes). Hidden for finance managers, who only configure the
          per-workspace recipients/schedule/on-off below. */}
      {isOperator && (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs flex items-start gap-2">
          <Info className="h-4 w-4 mt-0.5 text-primary shrink-0" />
          <div className="flex-1">
            <div className="font-medium text-foreground">Composed from the platform pieces</div>
            <p className="mt-0.5 text-muted-foreground leading-snug">
              Layout lives in the <strong>finance.digest</strong> email template (edit in Email → Templates).
              Schedule lives in the <strong>Finance digest</strong> platform flow (Automations → Platform defaults).
              Per-workspace recipients, frequency, hour and on/off live here.
            </p>
            <div className="mt-2 flex gap-2">
              <Link to="/automations" className="inline-flex items-center gap-1 text-primary hover:underline">
                Open Automations <ExternalLink className="h-3 w-3" />
              </Link>
              <span className="text-muted-foreground">·</span>
              <Link to="/emails" className="inline-flex items-center gap-1 text-primary hover:underline">
                Edit template design <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between rounded-md border border-border/60 p-3">
        <div>
          <div className="text-sm font-medium">Internal digest emails</div>
          <p className="text-xs text-muted-foreground">
            AR, AP, cash-flow forecast, top open balances, planned payments. Goes to the recipients you list below.
          </p>
        </div>
        <Switch checked={settings.digest_enabled} onCheckedChange={(v) => onPatch({ digest_enabled: v })} />
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={`${uid}-digest-frequency`}>Frequency</Label>
          <Select value={settings.digest_frequency} onValueChange={(v) => onPatch({ digest_frequency: v as any })}>
            <SelectTrigger id={`${uid}-digest-frequency`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="daily">Daily</SelectItem>
              <SelectItem value="weekly">Weekly</SelectItem>
              <SelectItem value="monthly">Monthly (1st of Month)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {settings.digest_frequency === 'weekly' && (
          <div className="space-y-1">
            <Label htmlFor={`${uid}-day-of-week`}>Day of Week</Label>
            <Select
              value={settings.digest_day_of_week == null ? '1' : String(settings.digest_day_of_week)}
              onValueChange={(v) => onPatch({ digest_day_of_week: parseInt(v, 10) })}
            >
              <SelectTrigger id={`${uid}-day-of-week`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {DAY_OPTIONS.map((d) => <SelectItem key={d.v} value={String(d.v)}>{d.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor={`${uid}-digest-hour-utc`}>Hour (UTC, 0–23)</Label>
          <Input id={`${uid}-digest-hour-utc`} type="number" min="0" max="23" value={settings.digest_hour_utc}
            onChange={(e) => onPatch({ digest_hour_utc: Math.min(23, Math.max(0, parseInt(e.target.value, 10) || 0)) })} />
        </div>
      </div>

      <div className="space-y-2">
        <span className="text-sm font-semibold leading-none text-foreground">Recipients</span>
        {recipients.length === 0 ? (
          <p className="text-xs text-muted-foreground">No recipients yet. Add one below.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {recipients.map((r) => (
              <div key={r} className="flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-xs">
                <span>{r}</span>
                <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => removeRecipient(r)}>×</button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <Input placeholder="finance@yourcompany.com" value={newRecipient} onChange={(e) => setNewRecipient(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRecipient(); } }} />
          <Button type="button" variant="outline" onClick={addRecipient}>Add</Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={onSave} disabled={saving} variant="default">
          {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
          Save digest settings
        </Button>
        <Button
          onClick={() => sendNow('configured')}
          disabled={sending !== null || recipients.length === 0}
          variant="outline"
        >
          {sending === 'configured' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
          Send now to recipients
        </Button>
      </div>

      <div className="rounded-md border border-border/60 bg-muted/20 p-3 space-y-2">
        <div className="text-xs font-medium">Preview / Test</div>
        <div className="flex gap-2">
          <Input placeholder="your@email.com" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} />
          <Button type="button" variant="outline" onClick={() => sendNow('test')} disabled={sending !== null}>
            {sending === 'test' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
            Send test
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Sends the live digest right now to the address you type — without changing recipients or the next-send schedule.
        </p>
      </div>

      {settings.digest_last_sent_at && (
        <p className="text-[11px] text-muted-foreground">
          Last sent: {formatDate(settings.digest_last_sent_at, { withTime: true })}
        </p>
      )}
    </>
  );
};

const BackdropSlot: React.FC<{
  title: string; previewUrl: string | null; uploading: boolean;
  onPick: () => void; onClear: () => void;
}> = ({ title, previewUrl, uploading, onPick, onClear }) => (
  <div className="space-y-2">
    <Label>{title}</Label>
    <div className="overflow-hidden rounded-md border border-border/60 bg-muted/20">
      {previewUrl ? (
        <img src={previewUrl} alt={title} className="block w-full max-h-[280px] object-contain" />
      ) : (
        <div className="flex h-32 items-center justify-center text-xs text-muted-foreground">
          <ImageIcon className="h-4 w-4 mr-2" /> No image uploaded
        </div>
      )}
    </div>
    <div className="flex items-center gap-2">
      <Button size="sm" variant="outline" onClick={onPick} disabled={uploading}>
        {uploading ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Upload className="h-3 w-3 mr-1" />}
        {previewUrl ? 'Replace' : 'Upload'}
      </Button>
      {previewUrl && <Button size="sm" variant="ghost" onClick={onClear}>Remove</Button>}
    </div>
  </div>
);
