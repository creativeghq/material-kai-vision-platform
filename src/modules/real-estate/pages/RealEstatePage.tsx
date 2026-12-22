import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, Plus, Eye, Globe, Inbox, CalendarClock, LayoutDashboard, Loader2, Store, Handshake, KeyRound, Users, Wrench, Lock, LineChart, Columns3, Link as LinkIcon, Trash2, Pencil, Upload, Percent, Layers, UserPlus, Contact, ShieldCheck } from 'lucide-react';
import { ImportListingsDialog } from '../components/ImportListingsDialog';
import { LeadRoutingCard } from '../components/LeadRoutingCard';
import { CalendarConnectCard } from '../components/CalendarConnectCard';
import { CommissionSplitsCard } from '../components/CommissionSplitsCard';
import { PipelineBoard } from '@/components/business/crm/PipelineBoard';
import { CmaReportDialog } from '../components/CmaReportDialog';
import { ContactSearchDropdown } from '@/components/business/crm/ContactSearchDropdown';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/core/ui/dialog';
import { Checkbox } from '@/components/core/ui/checkbox';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent } from '@/components/core/ui/card';
import { HubEmptyState, HubSubViews } from '@/components/core/hub';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/core/ui/tabs';
import { realEstateService, feedUrl, inboundLeadUrl, KYC_TYPE_LABELS, type PropertyListItem, type PropertyInquiry, type PropertyViewing, type RealEstateDashboard, type FeedSettings, type SellerLead, type PropertySale, type Tenancy, type MaintenanceWorkOrder, type BuyerRequirement, type PropertyInvestment, type InvestmentPortfolio } from '../services/realEstateService';
import { statusTone } from '@/utils/statusTone';
import { Rss, Copy, RefreshCw, Settings, Route } from 'lucide-react';
import { CustomFieldsManager } from '@/components/business/custom-fields/CustomFieldsManager';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { FilterBar, optionsFromRows, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { formatDate } from '@/utils/datetime';
import { propertyName } from '@/utils/propertyLabel';

const money = (n: number | null, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0 });
// Canonical tab trigger styling (design-system.md → Tabs): flat primary active state, icon+label gap.
const RE_TAB = 'flex items-center gap-2 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground';

// Lightweight in-content loader (matches Finance/CRM — never a full-bleed skeleton block).
const InlineLoader: React.FC = () => (
  <div className="flex items-center justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
);

export default function RealEstatePage() {
  const { activeWorkspaceId, loading: wsLoading, workspaceRole } = useWorkspace();
  const { can } = usePermissions();
  const { isModuleAvailable } = useEntitlements();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const canManage = can('realestate.listings.manage');
  /**
   * Same flag CRM passes (#378 F3). Without it `PipelineBoard`'s empty state renders
   * "No deal types configured … Add one and its board appears here" with `action={undefined}` —
   * a surface that names the way out of being empty and does not offer it, to an owner who can
   * do it from /crm. The header's Types button stays hidden regardless, because it is gated on
   * `!lockedTypeKey` and this board is locked to `real_estate`.
   */
  const isWsAdmin = workspaceRole === 'owner' || workspaceRole === 'admin';
  const ws = activeWorkspaceId;
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') || 'overview'; // deep-linkable from the App launcher
  // add-on entitlements (Property Management + Investments). Tabs stay visible so the add-on
  // is discoverable; when not entitled they render an Enable card instead of the (402-gated) panel.
  const pmEnabled = isModuleAvailable('real-estate-management');
  const investEnabled = isModuleAvailable('real-estate-investments');

  const createDraft = async () => {
    if (!ws) return;
    setCreating(true);
    try {
      const p = await realEstateService.createProperty(ws, { title: 'Untitled listing', property_type: 'residential', transaction_type: 'sale' });
      navigate(`/properties/${p.id}`);
    } catch (e) { toast({ title: 'Could not create listing', description: (e as Error).message, variant: 'destructive' }); }
    finally { setCreating(false); }
  };

  if (wsLoading) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={Building2} title="Real Estate" subtitle="Listings, leads and viewings" />
        <div className="flex h-[calc(100vh-200px)] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      </div>
    );
  }
  if (!can('realestate.view')) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={Building2} title="Real Estate" subtitle="Property listings & management" />
        <div className="p-6"><div className="dashboard-card p-8 text-center text-sm text-muted-foreground">You don’t have access to Real Estate for this workspace. Ask a workspace owner or admin.</div></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <PageHeader icon={Building2} title="Real Estate" subtitle="Listings, leads and viewings"
        actions={canManage ? (
          <>
            {/* Same draft, with the shape you always start from (#322). */}
            <Button variant="outline" onClick={() => setTemplatePickerOpen(true)}>
              <Layers className="mr-2 h-4 w-4" /> From template
            </Button>
            <Button onClick={createDraft} disabled={creating}><Plus className="mr-2 h-4 w-4" /> New listing</Button>
          </>
        ) : undefined} />

      <div className="p-3 sm:p-6">
        <Tabs value={tab} onValueChange={(v) => setSearchParams(v === 'overview' ? {} : { tab: v }, { replace: true })}>
          <TabsList className="mb-4 h-auto w-full flex-wrap justify-start gap-2 bg-transparent p-0">
            <TabsTrigger value="overview" className={RE_TAB}><LayoutDashboard className="h-4 w-4" /> Overview</TabsTrigger>
            <TabsTrigger value="listings" className={RE_TAB}><Building2 className="h-4 w-4" /> Listings</TabsTrigger>
            <TabsTrigger value="pipeline" className={RE_TAB}><Columns3 className="h-4 w-4" /> Pipeline</TabsTrigger>
            <TabsTrigger value="leads" className={RE_TAB}><Inbox className="h-4 w-4" /> Leads</TabsTrigger>
            <TabsTrigger value="buyers" className={RE_TAB}><Users className="h-4 w-4" /> Buyers</TabsTrigger>
            <TabsTrigger value="sellers" className={RE_TAB}><Store className="h-4 w-4" /> Sellers</TabsTrigger>
            <TabsTrigger value="viewings" className={RE_TAB}><CalendarClock className="h-4 w-4" /> Viewings</TabsTrigger>
            <TabsTrigger value="sales" className={RE_TAB}><Handshake className="h-4 w-4" /> Sales</TabsTrigger>
            <TabsTrigger value="lettings" className={RE_TAB}><KeyRound className="h-4 w-4" /> Property Mgmt{!pmEnabled && <Lock className="h-3 w-3 text-muted-foreground" />}</TabsTrigger>
            <TabsTrigger value="investments" className={RE_TAB}><LineChart className="h-4 w-4" /> Investments{!investEnabled && <Lock className="h-3 w-3 text-muted-foreground" />}</TabsTrigger>
            {canManage && <TabsTrigger value="syndication" className={RE_TAB}><Rss className="h-4 w-4" /> Syndication</TabsTrigger>}
            {isWsAdmin && <TabsTrigger value="settings" className={RE_TAB}><Settings className="h-4 w-4" /> Settings</TabsTrigger>}
          </TabsList>
          <TabsContent value="overview"><DashboardPanel ws={ws} /></TabsContent>
          {/* The board is a CRM object; Real Estate is one consumer of it, pinned to its own deal type. */}
          <TabsContent value="pipeline"><PipelineBoard ws={ws} canManage={canManage} canManageTypes={isWsAdmin} lockedTypeKey="real_estate" analyticsHref="/crm/pipeline/analytics" /></TabsContent>
          <TabsContent value="listings"><ListingsPanel ws={ws} canManage={canManage} creating={creating} onCreate={createDraft} /></TabsContent>
          <TabsContent value="leads">
            <HubSubViews
              aria-label="Lead sections"
              views={[
                { id: 'leads', label: 'Leads', icon: Users, content: <LeadsPanel ws={ws} /> },
                { id: 'routing', label: 'Routing', icon: Route, content: <LeadRoutingCard ws={ws} canManage={canManage} /> },
              ]}
            />
          </TabsContent>
          <TabsContent value="buyers"><BuyersPanel ws={ws} /></TabsContent>
          <TabsContent value="sellers"><SellersPanel ws={ws} /></TabsContent>
          <TabsContent value="viewings" className="space-y-4"><CalendarConnectCard ws={ws} /><ViewingsPanel ws={ws} /></TabsContent>
          <TabsContent value="sales"><SalesPanel ws={ws} canManage={canManage} /></TabsContent>
          <TabsContent value="lettings">
            <ModuleTabGate moduleSlug="real-estate-management" moduleName="Property Management"
              blurb="Manage rentals end to end: tenancies, rent schedules & payments, maintenance work orders, and landlord statements.">
              <LettingsPortfolioPanel ws={ws} />
            </ModuleTabGate>
          </TabsContent>
          <TabsContent value="investments">
            <ModuleTabGate moduleSlug="real-estate-investments" moduleName="Investments"
              blurb="Model investment properties: purchase + costs + financing + rent → gross/net yield, cap rate, cash-on-cash and monthly cash flow, with a portfolio roll-up.">
              <InvestmentsPanel ws={ws} />
            </ModuleTabGate>
          </TabsContent>
          {canManage && (
            <TabsContent value="syndication">
              <HubSubViews
                aria-label="Syndication sections"
                views={[
                  { id: 'feed', label: 'Listing Feed', icon: Rss, content: <FeedCard ws={ws} /> },
                  { id: 'aml', label: 'AML Policy', icon: ShieldCheck, content: <KycPolicyCard ws={ws} /> },
                ]}
              />
            </TabsContent>
          )}
          {isWsAdmin && <TabsContent value="settings" className="space-y-4"><CustomFieldsManager module="real_estate" /></TabsContent>}
        </Tabs>
      </div>

      <TemplatePickerDialog
        entityType="property_listing"
        open={templatePickerOpen}
        onOpenChange={setTemplatePickerOpen}
      />
    </div>
  );
}

const DashboardPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [d, setD] = useState<RealEstateDashboard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!ws) return;
    setLoadError(null);
    realEstateService.dashboard(ws).then(setD).catch((e) => {
      setLoadError((e as Error).message);
      toast({ title: 'Failed to load overview', description: (e as Error).message, variant: 'destructive' });
    });
  }, [ws, toast]);

  if (loadError) return <div className="p-6 text-center text-sm text-amber-800 dark:text-amber-400">Could not load the overview: {loadError}</div>;
  if (!d) return <InlineLoader />;

  const kpi = (label: string, value: number, tint = 'text-foreground') => (
    <Card><CardContent className="p-4"><div className={`text-2xl font-semibold ${tint}`}>{value}</div><div className="mt-0.5 text-xs text-muted-foreground">{label}</div></CardContent></Card>
  );
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {kpi('Listings', d.totals.listings)}
        {kpi('Active', d.totals.active, 'text-emerald-700 dark:text-emerald-500')}
        {kpi('Public', d.totals.public, 'text-emerald-700 dark:text-emerald-500')}
        {kpi('Draft', d.totals.draft, 'text-muted-foreground')}
        {kpi('Under Offer', d.totals.under_offer, 'text-amber-800 dark:text-amber-500')}
        {kpi('New leads', d.new_leads, 'text-primary')}
      </div>
      {(d.commission ?? []).filter((c) => c.sold_count > 0).map((c) => {
        const money = (n: number) => formatMoney(n, c.currency || 'EUR', { decimals: 0, maxDecimals: 0 });
        return (
          <Card key={c.currency}><CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 p-4">
            <div className="text-sm font-semibold">Commissions <span className="text-xs font-normal text-muted-foreground">(year to date{d.commission.length > 1 ? `, ${c.currency}` : ''})</span></div>
            <div><div className="text-[11px] text-muted-foreground">Sold</div><div className="text-base font-semibold">{c.sold_count}</div></div>
            <div><div className="text-[11px] text-muted-foreground">Gross sales</div><div className="text-base font-semibold">{money(c.gross_sales)}</div></div>
            <div><div className="text-[11px] text-muted-foreground">Commission (net)</div><div className="text-base font-semibold text-emerald-700 dark:text-emerald-500">{money(c.commission_net)}</div></div>
            <div><div className="text-[11px] text-muted-foreground">Invoiced</div><div className="text-base font-semibold">{c.invoiced_count}/{c.sold_count}</div></div>
          </CardContent></Card>
        );
      })}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardContent className="p-0">
          <div className="border-b border-border px-4 py-2.5 text-sm font-semibold">Upcoming viewings (7 days)</div>
          {d.upcoming_viewings.length === 0 ? <div className="p-6 text-center text-sm text-muted-foreground">None scheduled.</div> : (
            <div className="divide-y divide-border">{d.upcoming_viewings.map((v) => (
              <button key={v.id} onClick={() => navigate(`/properties/${v.property_id}`)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40">
                <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="flex-1"><div className="font-medium">{formatDate(v.scheduled_at, { withTime: true })}</div><div className="text-xs text-muted-foreground">{v.property?.title || 'Listing'}</div></div>
                <span className={`text-[11px] capitalize ${statusTone(v.status)}`}>{v.status.replace('_', ' ')}</span>
              </button>
            ))}</div>
          )}
        </CardContent></Card>
        <Card><CardContent className="p-0">
          <div className="border-b border-border px-4 py-2.5 text-sm font-semibold">Recent leads</div>
          {d.recent_leads.length === 0 ? <div className="p-6 text-center text-sm text-muted-foreground">No leads yet.</div> : (
            <div className="divide-y divide-border">{d.recent_leads.map((q) => (
              <button key={q.id} onClick={() => navigate(`/properties/${q.property_id}`)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40">
                <div className="flex-1"><div className="font-medium">{q.name || 'Anonymous'}</div><div className="text-xs text-muted-foreground">{q.property?.title || 'Listing'}</div></div>
                <span className={`text-[11px] capitalize ${statusTone(q.status)}`}>{q.status.replace('_', ' ')}</span>
              </button>
            ))}</div>
          )}
        </CardContent></Card>
      </div>
    </div>
  );
};

/** The AML gate switch, and the reason the whole KYC feature was unreachable. */
const KycPolicyCard: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [s, setS] = useState<FeedSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ws) realEstateService.getFeedSettings(ws).then(setS).catch(() => {}); }, [ws]);
  if (!ws) return null;

  const selected = new Set(s?.kyc_required_types ?? []);
  const save = async (fields: { kyc_required_for_offers?: boolean; kyc_required_types?: string[] }) => {
    setBusy(true);
    try {
      const policy = await realEstateService.updateKycPolicy(ws, fields);
      setS((prev) => (prev ? { ...prev, ...policy } : prev));
    } catch (e) {
      toast({ title: 'Could not update the AML policy', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };
  const toggleType = (t: string) => {
    const next = new Set(selected);
    if (next.has(t)) next.delete(t); else next.add(t);
    // The API refuses an empty list rather than silently disabling the gate, so say so here
    // instead of sending a request that can only fail.
    if (next.size === 0) { toast({ title: 'Keep at least one check', description: 'Turn the gate off instead if no check is required.' }); return; }
    void save({ kyc_required_types: [...next] });
  };

  return (
    <Card><CardContent className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-primary" />
        <span className="text-sm font-semibold">AML / KYC policy</span>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={!!s?.kyc_required_for_offers} disabled={busy || !s}
            onCheckedChange={(v) => void save({ kyc_required_for_offers: v === true })} /> Require before accepting an offer
        </label>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Accepting an offer rejects every competing bid, moves the listing to under offer and cancels its viewings — it is
        the point of no return. With this on, it is refused until the buyer&apos;s checks are recorded, and the outstanding
        ones show on the listing&apos;s Buyer panel rather than surfacing at the worst moment.
      </p>
      {s && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(KYC_TYPE_LABELS).map(([t, label]) => (
            <label key={t} className={`flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs ${busy ? 'opacity-60' : ''}`}>
              <Checkbox checked={selected.has(t)} disabled={busy} onCheckedChange={() => toggleType(t)} />
              {label}
            </label>
          ))}
        </div>
      )}
    </CardContent></Card>
  );
};

const FeedCard: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [s, setS] = useState<FeedSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ws) realEstateService.getFeedSettings(ws).then(setS).catch(() => {}); }, [ws]);
  if (!ws) return null;

  const patch = async (p: { feed_enabled?: boolean; feed_format?: string; inbound_leads_enabled?: boolean }) => {
    setBusy(true);
    try { setS(await realEstateService.updateFeedSettings(ws, p)); } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); } finally { setBusy(false); }
  };
  const url = s ? feedUrl(s.feed_token, s.feed_format) : '';

  return (
    <>
    <Card><CardContent className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <Rss className="h-4 w-4 text-primary" />
        <span className="text-sm font-semibold">Portal syndication feed</span>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={!!s?.feed_enabled} disabled={busy || !s} onCheckedChange={(v) => patch({ feed_enabled: v === true })} /> Enabled
        </label>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">Portals (Kyero network, OpenImmo-compatible, custom) pull this URL to import your live public listings. Only <span className="font-medium">active + public</span> listings are included.</p>
      {s && (
        <>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Format</span>
            <select className="h-8 rounded-md border bg-background px-2 text-xs" value={s.feed_format} disabled={busy} onChange={(e) => patch({ feed_format: e.target.value })}>
              <option value="kyero">Kyero v3 (ES/PT/IT)</option>
              <option value="openimmo">OpenImmo (DACH)</option>
              <option value="generic">Generic XML</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 text-[11px]">{s.feed_enabled ? url : 'Enable the feed to reveal the URL'}</code>
            <Button variant="ghost" size="sm" disabled={!s.feed_enabled} onClick={() => { void navigator.clipboard.writeText(url); toast({ title: 'Feed URL copied' }); }}><Copy className="h-3.5 w-3.5" /></Button>
            <Button variant="ghost" size="sm" disabled={busy} title="Rotate token" onClick={async () => { setBusy(true); try { setS(await realEstateService.rotateFeedToken(ws)); toast({ title: 'Token rotated — update your portals' }); } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); } finally { setBusy(false); } }}><RefreshCw className="h-3.5 w-3.5" /></Button>
          </div>
        </>
      )}
    </CardContent></Card>

    {/* Inbound is the other direction, and it belongs beside the feed: an agency thinking about
        portals is thinking about both halves at once. */}
    <Card className="mt-4"><CardContent className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <Inbox className="h-4 w-4 text-primary" />
        <span className="text-sm font-semibold">Inbound portal leads</span>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={!!s?.inbound_leads_enabled} disabled={busy || !s?.inbound_lead_token}
            onCheckedChange={(v) => patch({ inbound_leads_enabled: v === true })} /> Enabled
        </label>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Forward portal enquiry emails to this address and they become leads automatically — matched to the listing by its
        reference code and routed by your rules. Works with any inbound-email service (Resend, Mailgun, SendGrid, Cloudflare).
        {!s?.inbound_lead_token && ' Generate a token to begin.'}
      </p>
      {s && (
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 text-[11px]">
            {s.inbound_lead_token && s.inbound_leads_enabled ? inboundLeadUrl(s.inbound_lead_token) : s.inbound_lead_token ? 'Enable inbound leads to reveal the URL' : 'No token yet'}
          </code>
          <Button variant="ghost" size="sm" disabled={!s.inbound_lead_token || !s.inbound_leads_enabled}
            onClick={() => { void navigator.clipboard.writeText(inboundLeadUrl(s.inbound_lead_token as string)); toast({ title: 'Inbound URL copied' }); }}><Copy className="h-3.5 w-3.5" /></Button>
          <Button variant="ghost" size="sm" disabled={busy} title={s.inbound_lead_token ? 'Rotate token' : 'Generate token'}
            onClick={async () => { setBusy(true); try { setS(await realEstateService.rotateInboundToken(ws)); toast({ title: s.inbound_lead_token ? 'Token rotated — re-point your forwarders' : 'Token generated' }); } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); } finally { setBusy(false); } }}><RefreshCw className="h-3.5 w-3.5" /></Button>
        </div>
      )}
    </CardContent></Card>
    </>
  );
};

const ListingsPanel: React.FC<{ ws: string | null; canManage: boolean; creating: boolean; onCreate: () => void }> = ({ ws, canManage, creating, onCreate }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [rows, setRows] = useState<PropertyListItem[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const load = useCallback(async () => {
    if (!ws) return;
    try { setRows(await realEstateService.listProperties(ws)); }
    catch (e) { toast({ title: 'Failed to load listings', description: (e as Error).message, variant: 'destructive' }); setRows([]); }
  }, [ws, toast]);
  useEffect(() => { void load(); }, [load]);
  const listed = useMemo(() => rows ?? [], [rows]);
  const cfGroup = useCustomFieldFilters('property', listed).group;
  const filterGroups = useMemo<FilterGroupDef[]>(() => [
    {
      key: 'general', label: 'General', icon: Building2,
      fields: [
        { key: 'q', type: 'text', label: 'Search', placeholder: 'Search listings…',
          accessor: (r: PropertyListItem) => [propertyName(r), r.reference_code, r.town, r.region] },
        { key: 'status', type: 'multi', label: 'Status', accessor: (r: PropertyListItem) => r.listing_status,
          options: optionsFromRows(listed, (r) => r.listing_status, (v) => v.replace('_', ' ')) },
        { key: 'type', type: 'multi', label: 'Property Type', accessor: (r: PropertyListItem) => r.property_type,
          options: optionsFromRows(listed, (r) => r.property_type) },
        { key: 'transaction', type: 'multi', label: 'Transaction', accessor: (r: PropertyListItem) => r.transaction_type,
          options: optionsFromRows(listed, (r) => r.transaction_type, (v) => v.replace('_', ' ')) },
      ],
    },
    ...(cfGroup ? [cfGroup] : []),
  ], [listed, cfGroup]);
  const { values: filterValues, setValues: setFilterValues, filtered: shown, previewCount, reset: resetFilters } =
    useFilters<PropertyListItem>(listed, filterGroups);

  // The importer belongs on BOTH states. An agency arriving with an existing book hits the empty
  // screen first, and "create your first property" is the wrong instruction for someone holding a
  // 300-row export.
  const importer = <ImportListingsDialog ws={ws} open={importOpen} onOpenChange={setImportOpen} onImported={load} />;

  if (rows === null) return <InlineLoader />;
  if (rows.length === 0) return (
    <div className="dashboard-card p-10 text-center">
      <Building2 className="mx-auto mb-3 h-9 w-9 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">No listings yet.{canManage ? ' Create your first property, or import the book you already have.' : ''}</p>
      {canManage && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button onClick={onCreate} disabled={creating}><Plus className="mr-2 h-4 w-4" /> New listing</Button>
          <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="mr-2 h-4 w-4" /> Import listings</Button>
        </div>
      )}
      {importer}
    </div>
  );
  return (
    <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <FilterBar groups={filterGroups} values={filterValues} onChange={setFilterValues} previewCount={previewCount}
        title="Filter listings" searchPlaceholder="Search listings…" />
      {canManage && <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="mr-1.5 h-4 w-4" /> Import</Button>}
    </div>
    {importer}
    {shown.length === 0 ? (
      <Card><CardContent className="p-0">
        <HubEmptyState variant="filtered" icon={Building2} title="No listings match your filters"
          description="Your filters excluded every listing."
          action={<Button size="sm" variant="outline" onClick={resetFilters}>Clear filters</Button>} />
      </CardContent></Card>
    ) : (
    <Card><CardContent className="p-0"><div className="divide-y divide-border">
      {shown.map((r) => (
        <button key={r.id} onClick={() => navigate(`/properties/${r.id}`)} className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-muted/40">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><span className="truncate font-medium">{propertyName(r)}</span>{r.reference_code && <span className="shrink-0 text-xs text-muted-foreground">#{r.reference_code}</span>}</div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">{[r.property_type, r.transaction_type.replace('_', ' '), [r.town, r.region].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="hidden shrink-0 text-sm font-medium sm:block">{money(r.price, r.currency)}</div>
          <div className="flex shrink-0 items-center gap-2">
            {r.is_public && <Globe className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-500" aria-label="Public" />}
            {r.view_count > 0 && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Eye className="h-3 w-3" />{r.view_count}</span>}
            <span className={`text-[11px] capitalize ${statusTone(r.listing_status)}`}>{r.listing_status.replace('_', ' ')}</span>
          </div>
        </button>
      ))}
    </div></CardContent></Card>
    )}
    </>
  );
};

const LeadsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const { user } = useAuth();
  const [rows, setRows] = useState<PropertyInquiry[] | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listInquiries(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load leads', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  // Leads are captured by the inquiry form on the agency's public page (/u/{userId}: listings +
  // valuation widget). Surface it so agents know where public leads come from / what to share.
  const header = ws ? (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      {user?.id
        ? <a href={`/u/${user.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary" title="Your public agency page — listings, inquiry form & valuation widget"><Globe className="h-3.5 w-3.5" /> Where leads come from → your public page &amp; inquiry form</a>
        : <span />}
      <AddLeadButton ws={ws} onAdded={load} />
    </div>
  ) : null;

  if (rows === null) return <>{header}<InlineLoader /></>;
  if (rows.length === 0) return (
    <>{header}
      <Card><CardContent className="p-0">
        <HubEmptyState
          icon={Users}
          title="No leads yet"
          description="Enquiries from your public listing pages land here on their own. You can also add one by hand — a walk-in, a phone call, a referral."
          action={ws ? <AddLeadButton ws={ws} onAdded={load} /> : undefined}
        />
      </CardContent></Card>
    </>
  );
  return (
    <>{header}
    <Card><CardContent className="p-0"><div className="divide-y divide-border">
      {rows.map((q) => <LeadRow key={q.id} ws={ws as string} q={q} onChanged={load} />)}
    </div></CardContent></Card>
    </>
  );
};

// Link an existing CRM contact into Real Estate as a buyer/seller (writes
// property_contacts_ext.contact_role). The manual counterpart to the inbound capture paths
// (public valuation widget / listing inquiries): the cross-module "connect" affordance — pick a
// contact from the shared CRM spine and give it a real-estate role.
const AddPartyButton: React.FC<{ ws: string; role: 'seller' | 'buyer'; onAdded: () => void }> = ({ ws, role, onAdded }) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [contactId, setContactId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!contactId) return;
    setBusy(true);
    try {
      await realEstateService.upsertContactExt(ws, contactId, { contact_role: role });
      toast({ title: `Added as ${role}` });
      setOpen(false); setContactId(null); onAdded();
    } catch (e) { toast({ title: 'Could not add', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add {role}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle className="capitalize">Add a {role}</DialogTitle></DialogHeader>
          <div className="space-y-2">
            {/* The instruction used to be "New person? Create them in CRM first, then link here."
                — the product telling the operator to leave the screen and come back. The dropdown
                has always been able to create from a search that came back empty; this page just
                never turned it on (#378 F2). */}
            <p className="text-sm text-muted-foreground">Pick a CRM contact to track as a {role}, or create them from the search.</p>
            <ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder={`Search CRM contacts to add as ${role}…`} allowCreate />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button className="capitalize" onClick={save} disabled={!contactId || busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add {role}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

// Shared property picker for the global "add" flows whose create is property-scoped
// (schedule viewing / add tenancy / add investment) — pick the listing first.
const PropertySelect: React.FC<{ ws: string | null; value: string; onChange: (id: string) => void }> = ({ ws, value, onChange }) => {
  const [opts, setOpts] = useState<PropertyListItem[]>([]);
  useEffect(() => { if (ws) realEstateService.listProperties(ws).then(setOpts).catch(() => setOpts([])); }, [ws]);
  return (
    <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Select a property…</option>
      {opts.map((p) => <option key={p.id} value={p.id}>{propertyName(p)}{p.reference_code ? ` · #${p.reference_code}` : ''}</option>)}
    </select>
  );
};

// Schedule a viewing from the global Viewings tab (inline — createViewing is simple).
const ScheduleViewingButton: React.FC<{ ws: string; onAdded: () => void }> = ({ ws, onAdded }) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [propertyId, setPropertyId] = useState('');
  const [when, setWhen] = useState('');
  const [type, setType] = useState('viewing');
  const [contactId, setContactId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!propertyId || !when) return;
    setBusy(true);
    try {
      await realEstateService.createViewing(ws, { property_id: propertyId, scheduled_at: new Date(when).toISOString(), type, crm_contact_id: contactId ?? undefined });
      toast({ title: 'Viewing scheduled' });
      setOpen(false); setPropertyId(''); setWhen(''); setContactId(null); onAdded();
    } catch (e) { toast({ title: 'Could not schedule', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Schedule viewing</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Schedule a Viewing</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><span className="mb-1 block text-xs text-muted-foreground">Property</span><PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label htmlFor="viewing-when" className="mb-1 block text-xs text-muted-foreground">When</label><input id="viewing-when" type="datetime-local" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={when} onChange={(e) => setWhen(e.target.value)} /></div>
              <div><label htmlFor="viewing-type" className="mb-1 block text-xs text-muted-foreground">Type</label><select id="viewing-type" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={type} onChange={(e) => setType(e.target.value)}>{/* These values are real-estate-api's VIEWING_TYPES. The select used to emit 'in_person' and 'virtual', neither of which the allowlist knew, and the API SUBSTITUTED rather than rejected — so two of three options, including the default, were silently stored as an ordinary viewing. */}
                {([['viewing', 'in person'], ['virtual', 'virtual'], ['tour', 'tour'], ['open_house', 'open house']] as const).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></div>
            </div>
            {/* A viewing is very often the first time a buyer exists as a record at all, so this
                is exactly the search that comes back empty (#378 F2). */}
            <div><span className="mb-1 block text-xs text-muted-foreground">Attendee (optional)</span><ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder="Link a CRM contact…" allowCreate /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={!propertyId || !when || busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Schedule</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

// Add a buyer (saved-search requirement) from the global Buyers tab (inline).
const AddBuyerButton: React.FC<{ ws: string; onAdded: () => void }> = ({ ws, onAdded }) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [contactId, setContactId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [c, setC] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!contactId) return;
    setBusy(true);
    try {
      const criteria: Record<string, any> = {};
      if (c.property_type) criteria.property_type = c.property_type;
      if (c.town) criteria.town = c.town;
      if (c.bedrooms_min) criteria.bedrooms_min = Number(c.bedrooms_min);
      if (c.price_max) criteria.price_max = Number(c.price_max);
      await realEstateService.upsertBuyerRequirement(ws, { crm_contact_id: contactId, label: label || undefined, criteria });
      toast({ title: 'Buyer added' });
      setOpen(false); setContactId(null); setLabel(''); setC({}); onAdded();
    } catch (e) { toast({ title: 'Could not add buyer', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const field = (k: string, ph: string, t = 'text') => <input type={t} placeholder={ph} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={c[k] ?? ''} onChange={(e) => setC((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add buyer</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add a Buyer</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><label htmlFor="realestatepage-contact" className="mb-1 block text-xs text-muted-foreground">Contact</label><ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder="Search CRM contacts…" allowCreate /></div>
            <input id="realestatepage-contact" placeholder="Label (e.g. “3-bed in Athens”)" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} />
            <div>
              <div className="mb-1 text-xs text-muted-foreground">Requirements (optional — auto-matches new listings)</div>
              <div className="grid grid-cols-2 gap-2">{field('property_type', 'Type e.g. apartment')}{field('town', 'Town')}{field('bedrooms_min', 'Min beds', 'number')}{field('price_max', 'Max price', 'number')}</div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={!contactId || busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add buyer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

// Pick a property then jump to its detail tab where the full contextual form lives
// (tenancy / investment — heavy forms not worth duplicating in a global dialog).
const AddViaPropertyButton: React.FC<{ ws: string; label: string; tab: string }> = ({ ws, label, tab }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [propertyId, setPropertyId] = useState('');
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Choose the property — you’ll continue on its {tab} tab.</p>
            <PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => propertyId && navigate(`/properties/${propertyId}?tab=${tab}`)} disabled={!propertyId}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

// Manually add a lead (off-web contact) from the global Leads tab. property_inquiries requires a
// property, so a lead is property-scoped; the backend also creates the CRM contact (D9).
const AddLeadButton: React.FC<{ ws: string; onAdded: () => void }> = ({ ws, onAdded }) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [propertyId, setPropertyId] = useState('');
  const [f, setF] = useState<{ name?: string; email?: string; phone?: string; message?: string }>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!propertyId || !f.name?.trim()) return;
    setBusy(true);
    try {
      await realEstateService.createInquiry(ws, { property_id: propertyId, name: f.name.trim(), email: f.email, phone: f.phone, message: f.message });
      toast({ title: 'Lead added' });
      setOpen(false); setPropertyId(''); setF({}); onAdded();
    } catch (e) { toast({ title: 'Could not add lead', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const field = (k: 'name' | 'email' | 'phone', ph: string, t = 'text') => <input type={t} placeholder={ph} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f[k] ?? ''} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add lead</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add a Lead</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><label htmlFor="realestatepage-property-they-re-interested-in" className="mb-1 block text-xs text-muted-foreground">Property they’re interested in</label><PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} /></div>
            <div className="grid grid-cols-2 gap-2">{field('name', 'Name')}{field('email', 'Email', 'email')}</div>
            {field('phone', 'Phone')}
            <textarea id="realestatepage-property-they-re-interested-in" placeholder="Notes / What they’re after…" rows={2} className="w-full rounded-md border bg-background px-2 py-1.5 text-sm" value={f.message ?? ''} onChange={(e) => setF((p) => ({ ...p, message: e.target.value }))} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={!propertyId || !f.name?.trim() || busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add lead</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'viewing_booked', 'closed', 'spam'];

// Reusable destructive-confirm icon button for list rows.
const DeleteIconButton: React.FC<{ title: string; confirmText: string; onDelete: () => Promise<void> }> = ({ title, confirmText, onDelete }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await onDelete(); setOpen(false); } finally { setBusy(false); } };
  return (
    <>
      <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 text-red-700 dark:text-red-400 hover:bg-red-500/10 hover:text-red-600" title={title} onClick={(e) => { e.stopPropagation(); setOpen(true); }}><Trash2 className="h-3.5 w-3.5" /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{title}?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{confirmText}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={go} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

// A lead row with inline status change + edit + delete (the Leads tab is a plain list, not a link).
const LeadRow: React.FC<{ ws: string; q: PropertyInquiry; onChanged: () => void }> = ({ ws, q, onChanged }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: q.name ?? '', email: q.email ?? '', phone: q.phone ?? '', message: q.message ?? '' });
  const setStatus = async (status: string) => {
    try { await realEstateService.editInquiry(ws, q.id, { status }); onChanged(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const saveEdit = async () => {
    setBusy(true);
    try { await realEstateService.editInquiry(ws, q.id, f); toast({ title: 'Lead updated' }); setEditing(false); onChanged(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const field = (k: 'name' | 'email' | 'phone', ph: string, t = 'text') => <input type={t} placeholder={ph} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <div className="flex items-start gap-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{q.name || 'Anonymous'} <span className="text-xs text-muted-foreground">{q.email}</span></div>
        {q.property?.title && <button onClick={() => navigate(`/properties/${q.property_id}`)} className="text-xs text-primary hover:underline">{q.property.title}</button>}
        {q.message && <div className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">{q.message}</div>}
        <div className="mt-0.5 text-[11px] text-muted-foreground">{formatDate(q.created_at, { withTime: true })}</div>
      </div>
      <select className="h-7 shrink-0 rounded-md border bg-background px-1.5 text-xs capitalize" value={q.status} onChange={(e) => setStatus(e.target.value)} title="Status">
        {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
      </select>
      {q.crm_contact_id && <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Open CRM contact" onClick={() => navigate(`/crm/contacts/${q.crm_contact_id}`)}><Users className="h-3.5 w-3.5" /></Button>}
      <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Edit lead" onClick={() => { setF({ name: q.name ?? '', email: q.email ?? '', phone: q.phone ?? '', message: q.message ?? '' }); setEditing(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
      <DeleteIconButton title="Delete lead" confirmText={`Delete the lead “${q.name || q.email || 'this lead'}”? This removes the inquiry record.`} onDelete={() => realEstateService.deleteInquiry(ws, q.id).then(() => onChanged())} />
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit Lead</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">{field('name', 'Name')}{field('email', 'Email', 'email')}</div>
            {field('phone', 'Phone')}
            <textarea placeholder="Notes…" rows={2} className="w-full rounded-md border bg-background px-2 py-1.5 text-sm" value={f.message} onChange={(e) => setF((p) => ({ ...p, message: e.target.value }))} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            <Button onClick={saveEdit} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const SellersPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [rows, setRows] = useState<SellerLead[] | null>(null);
  const [cmaOpen, setCmaOpen] = useState(false);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listSellers(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load sellers', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  const cmaButton = ws ? (
    <div className="mb-3 flex justify-end gap-2">
      <AddPartyButton ws={ws} role="seller" onAdded={load} />
      <Button size="sm" variant="outline" onClick={() => setCmaOpen(true)}><LineChart className="mr-1.5 h-4 w-4" /> Generate CMA</Button>
      <CmaReportDialog ws={ws} open={cmaOpen} onOpenChange={setCmaOpen} />
    </div>
  ) : null;
  if (rows === null) return <>{cmaButton}<InlineLoader /></>;
  if (rows.length === 0) return (
    <>{cmaButton}
      <div className="dashboard-card">
        <HubEmptyState
          icon={UserPlus}
          title="No seller leads yet"
          description="Valuation requests from your public profile land here. You can also add a vendor yourself, or pitch one with a comparative market analysis."
          action={ws ? <AddPartyButton ws={ws} role="seller" onAdded={load} /> : undefined}
        />
      </div>
    </>
  );
  return (
    <>
    {cmaButton}
    <Card><CardContent className="p-0"><div className="divide-y divide-border">
      {rows.map((s) => (
        <div key={s.crm_contact_id} className="flex items-center hover:bg-muted/40">
          <button onClick={() => navigate(`/crm/contacts/${s.crm_contact_id}`)} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 text-left">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{s.contact?.name || 'Seller'} <span className="text-xs text-muted-foreground">{s.contact?.email}</span></div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{s.owned_property_address || '—'}{s.owned_property_value != null ? ` · est. ${money(s.owned_property_value, 'EUR')}` : ''}</div>
            </div>
            {s.contact?.lead_score != null && <Badge className="border-0 bg-primary/15 text-[11px] text-primary" title="Lead score">{s.contact.lead_score}</Badge>}
            <span className={`text-[11px] capitalize ${statusTone(s.contact?.lead_status || 'new')}`}>{(s.contact?.lead_status || 'new').replace('_', ' ')}</span>
          </button>
          <div className="pr-3"><DeleteIconButton title="Remove seller" confirmText={`Remove ${s.contact?.name || 'this person'} from the sellers list? Their CRM contact stays — only the seller role is removed.`} onDelete={() => realEstateService.unlinkContact(ws as string, s.crm_contact_id).then(load)} /></div>
        </div>
      ))}
    </div></CardContent></Card>
    </>
  );
};

const ViewingsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [rows, setRows] = useState<PropertyViewing[] | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listViewings(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load viewings', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  const header = ws ? <div className="mb-3 flex justify-end"><ScheduleViewingButton ws={ws} onAdded={load} /></div> : null;

  if (rows === null) return <>{header}<InlineLoader /></>;
  if (rows.length === 0) return <>{header}<div className="dashboard-card p-10 text-center text-sm text-muted-foreground">No viewings scheduled.</div></>;
  return (
    <>{header}
    <Card><CardContent className="p-0"><div className="divide-y divide-border">
      {rows.map((v) => (
        <div key={v.id} className="flex items-center hover:bg-muted/40">
          <button onClick={() => navigate(`/properties/${v.property_id}`)} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 text-left text-sm">
            <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1"><div className="font-medium">{formatDate(v.scheduled_at, { withTime: true })}</div><div className="text-xs text-muted-foreground">{v.property?.title || 'Listing'} · <span className="capitalize">{v.type.replace('_', ' ')}</span></div></div>
            <span className={`text-[11px] capitalize ${statusTone(v.status)}`}>{v.status.replace('_', ' ')}</span>
          </button>
          <div className="pr-3"><DeleteIconButton title="Delete viewing" confirmText="Delete this viewing from the calendar?" onDelete={() => realEstateService.deleteViewing(ws as string, v.id).then(load)} /></div>
        </div>
      ))}
    </div></CardContent></Card>
    </>
  );
};

// Registered buyers (saved searches) across the portfolio.
const CRITERIA_KEYS: [string, string][] = [['property_type', ''], ['transaction_type', ''], ['town', ''], ['region', ''], ['bedrooms_min', 'beds ≥'], ['price_max', '≤']];
const summariseCriteria = (c: Record<string, any>): string => {
  const parts: string[] = [];
  for (const [k, prefix] of CRITERIA_KEYS) { const v = c?.[k]; if (v !== undefined && v !== null && v !== '') parts.push(`${prefix ? prefix + ' ' : ''}${v}`); }
  return parts.length ? parts.join(' · ') : 'Any property';
};
const BuyersPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [rows, setRows] = useState<BuyerRequirement[] | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listBuyerRequirements(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load buyers', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  const header = ws ? <div className="mb-3 flex justify-end"><AddBuyerButton ws={ws} onAdded={load} /></div> : null;
  if (rows === null) return <>{header}<InlineLoader /></>;
  if (rows.length === 0) return (
    <>{header}
      <div className="dashboard-card">
        <HubEmptyState
          icon={Contact}
          title="No registered buyers yet"
          description="A buyer requirement is a saved search. Register one and every new listing that satisfies it alerts you the day it goes live — you can also add one from a CRM contact's Property tab."
          action={ws ? <AddBuyerButton ws={ws} onAdded={load} /> : undefined}
        />
      </div>
    </>
  );
  const copyPortal = (token?: string | null) => {
    if (!token) { toast({ title: 'No portal link for this search yet', variant: 'destructive' }); return; }
    void navigator.clipboard.writeText(`${window.location.origin}/buyer/${token}`);
    toast({ title: 'Buyer portal link copied', description: 'Send it to the buyer — it shows their live matches.' });
  };
  return (
    <>{header}
    <Card><CardContent className="p-0"><div className="divide-y divide-border">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
          <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
          <button onClick={() => r.crm_contact_id && navigate(`/crm/contacts/${r.crm_contact_id}`)} className="min-w-0 flex-1 text-left">
            <div className="font-medium">{r.contact?.name || 'Buyer'} {r.label && <span className="text-xs text-muted-foreground">· {r.label}</span>}</div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">{summariseCriteria(r.criteria)}</div>
          </button>
          {!r.is_active && <span className={`text-[11px] ${statusTone('paused')}`}>paused</span>}
          <Button size="sm" variant="ghost" title="Copy buyer portal link" onClick={() => copyPortal(r.portal_token)}><LinkIcon className="mr-1 h-3.5 w-3.5" /> Portal</Button>
          <DeleteIconButton title="Delete buyer" confirmText={`Delete the saved search for ${r.contact?.name || 'this buyer'}? Their CRM contact stays.`} onDelete={() => realEstateService.deleteBuyerRequirement(ws as string, r.id).then(load)} />
        </div>
      ))}
    </div></CardContent></Card>
    </>
  );
};

// Portfolio lettings: active tenancies + open maintenance across all rentals.
const LettingsPortfolioPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [tenancies, setTenancies] = useState<Tenancy[] | null>(null);
  const [work, setWork] = useState<MaintenanceWorkOrder[]>([]);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listTenancies(ws).then(setTenancies).catch((e) => { toast({ title: 'Failed to load lettings', description: (e as Error).message, variant: 'destructive' }); setTenancies([]); });
    realEstateService.listMaintenance(ws, { status: 'open' }).then(setWork).catch(() => setWork([]));
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  if (tenancies === null) return <InlineLoader />;
  const freq = (t: Tenancy) => `/${t.rent_frequency.replace('ly', '').replace('month', 'mo').replace('week', 'wk').replace('quarter', 'qtr').replace('year', 'yr')}`;
  return (
    <HubSubViews
      aria-label="Property management sections"
      trailing={ws ? <AddViaPropertyButton ws={ws} label="Add tenancy" tab="lettings" /> : undefined}
      views={[
        { id: 'tenancies', label: 'Active Tenancies', icon: KeyRound, count: tenancies.length, content: (<>
        {tenancies.length === 0 ? (
          <div className="dashboard-card">
            <HubEmptyState
              icon={KeyRound}
              title="No tenancies yet"
              description="A tenancy carries the term, the rent and the deposit, and materialises the rent ledger. It is set up on the listing itself — pick a rental and open its Lettings tab."
              action={ws ? <AddViaPropertyButton ws={ws} label="Add tenancy" tab="lettings" /> : undefined}
            />
          </div>
        ) : (
          <Card><CardContent className="p-0"><div className="divide-y divide-border">
            {tenancies.map((t) => (
              <div key={t.id} className="flex items-center hover:bg-muted/40">
                <button onClick={() => navigate(`/properties/${t.property_id}`)} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 text-left">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{t.property?.title || 'Rental'} <span className="text-xs text-muted-foreground">· {t.tenant?.name || 'no tenant'}</span></div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{money(t.rent_amount, t.currency)}{freq(t)} · from {formatDate(t.start_date)}</div>
                  </div>
                  <span className={`text-[11px] capitalize ${statusTone(t.status)}`}>{t.status}</span>
                </button>
                <div className="pr-3"><DeleteIconButton title="Delete tenancy" confirmText={`Delete the tenancy for ${t.property?.title || 'this rental'}? Rent charges and history for it are removed.`} onDelete={() => realEstateService.deleteTenancy(ws as string, t.id).then(load)} /></div>
              </div>
            ))}
          </div></CardContent></Card>
        )}
        </>) },
        { id: 'maintenance', label: 'Open Maintenance', icon: Wrench, count: work.length, hidden: work.length === 0, content: (
          <Card><CardContent className="p-0"><div className="divide-y divide-border">
            {work.map((w) => (
              <button key={w.id} onClick={() => navigate(`/properties/${w.property_id}`)} className="flex w-full items-center gap-4 px-4 py-3 text-left text-sm hover:bg-muted/40">
                <Wrench className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="flex-1"><div className="font-medium">{w.title}</div><div className="text-xs text-muted-foreground">{w.property?.title || 'Property'}</div></div>
                <span className="text-[11px] capitalize text-muted-foreground">{w.priority}</span>
              </button>
            ))}
          </div></CardContent></Card>
        ) },
      ]}
    />
  );
};

// Completed sales + commission (the portfolio view of "how much have we earned").
const SalesPanel: React.FC<{ ws: string | null; canManage: boolean }> = ({ ws, canManage }) => {
  const navigate = useNavigate();
  // Switching tabs is a search-param edit on whatever path this page is mounted at — reading the
  // hook here rather than hardcoding "/real-estate?tab=" keeps the link correct if the route moves.
  const [, setSearchParams] = useSearchParams();
  // Which sale's splits are expanded. Splits are per-sale detail, so they open in place rather than
  // adding a column nobody reads at a glance.
  const [openSplits, setOpenSplits] = useState<string | null>(null);
  const { toast } = useToast();
  const [rows, setRows] = useState<PropertySale[] | null>(null);
  const [salesError, setSalesError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    setSalesError(null);
    realEstateService.listSales(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load sales', description: (e as Error).message, variant: 'destructive' }); setSalesError((e as Error).message); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  if (salesError) return (
    <Card><CardContent className="p-6 text-center text-sm text-amber-800 dark:text-amber-400">
      Sales could not be loaded: {salesError}. Completed sales and commission are unknown, not zero.{' '}
      <Button size="sm" variant="outline" className="ml-2" onClick={load}>Retry</Button>
    </CardContent></Card>
  );
  if (rows === null) return <InlineLoader />;
  // A sale is not created here — it is the OUTCOME of completing an accepted offer, so the way
  // out of this empty screen is the listings tab, not a create button that would invent a sale
  // with no offer behind it.
  if (rows.length === 0) return (
    <Card><CardContent className="p-0">
      <HubEmptyState
        icon={Handshake}
        title="No completed sales yet"
        description="A sale is recorded when you close an accepted offer — open a listing, go to its Offers tab, and use “Complete sale & commission”."
        action={<Button size="sm" onClick={() => setSearchParams((p) => { const n = new URLSearchParams(p); n.set('tab', 'listings'); return n; }, { replace: true })}>Go to Listings</Button>}
      />
    </CardContent></Card>
  );
  // #356 `RE-11`. This summed `commission_base` across every row and then labelled the total
  // with `rows[0].currency`, so a €5,000 and a £4,000 commission rendered as "€9,000" — a number
  // that is not true in any currency. Money is only additive within one currency, so the total is
  // grouped and each is shown in its own; one currency (the ordinary case) is unchanged.
  const commissionByCurrency = rows.reduce<Record<string, number>>((acc, s) => {
    const cur = s.currency ?? 'EUR';
    acc[cur] = (acc[cur] ?? 0) + Number(s.commission_base ?? 0);
    return acc;
  }, {});
  const commissionEntries = Object.entries(commissionByCurrency).sort((a, b) => b[1] - a[1]);
  return (
    <div className="space-y-4">
      <Card><CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 p-4">
        <div><div className="text-[11px] text-muted-foreground">Completed</div><div className="text-base font-semibold">{rows.length}</div></div>
        <div><div className="text-[11px] text-muted-foreground">Commission (net)</div><div className="text-base font-semibold text-emerald-700 dark:text-emerald-500">{commissionEntries.length === 0 ? money(0, 'EUR') : commissionEntries.map(([cur, amt]) => money(amt, cur)).join(' · ')}</div></div>
        <div><div className="text-[11px] text-muted-foreground">Invoiced</div><div className="text-base font-semibold">{rows.filter((s) => s.invoice_id).length}/{rows.length}</div></div>
      </CardContent></Card>
      <Card><CardContent className="p-0"><div className="divide-y divide-border">
        {rows.map((s) => (
          <div key={s.id}>
          <div className="flex items-center hover:bg-muted/40">
            <button onClick={() => navigate(`/properties/${s.property_id}`)} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 text-left">
              <Handshake className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{s.property?.title || 'Property'} <span className="text-xs text-muted-foreground">· sold {money(s.sale_price, s.currency)}</span></div>
                <div className="mt-0.5 text-xs text-muted-foreground">{s.seller?.name ? `${s.seller.name} · ` : ''}{formatDate(s.completed_at)}</div>
              </div>
              <div className="text-right">
                <div className="text-sm font-semibold text-emerald-700 dark:text-emerald-500">{money(s.commission_base, s.currency)}</div>
                {s.invoice_id
                  ? <span className={`text-[10px] capitalize ${statusTone(s.invoice_status || 'invoiced')}`}>{s.invoice_status || 'invoiced'}</span>
                  : <span className="text-[10px] text-muted-foreground">not invoiced</span>}
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-1 pr-3">
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setOpenSplits(openSplits === s.id ? null : s.id)}>
                <Percent className="mr-1 h-3 w-3" /> Splits
              </Button>
              <DeleteIconButton title="Delete sale" confirmText="Delete this completed sale? Its commission is removed from your reporting. This does not delete any linked invoice." onDelete={() => realEstateService.deleteSale(ws as string, s.id).then(load)} />
            </div>
          </div>
          {openSplits === s.id && <div className="border-t bg-muted/20 p-3"><CommissionSplitsCard ws={ws} saleId={s.id} canManage={canManage} /></div>}
          </div>
        ))}
      </div></CardContent></Card>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => (
  <div className={`dashboard-card p-3 ${accent ? 'ring-1 ring-primary/30' : ''}`}>
    <div className="text-[11px] text-muted-foreground">{label}</div>
    <div className={`mt-0.5 text-base font-semibold ${accent ? 'text-primary' : ''}`}>{value}</div>
  </div>
);

// Investments portfolio: per-property yield/cash-flow + roll-up.
const InvestmentsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState<{ investments: PropertyInvestment[]; portfolios: InvestmentPortfolio[] } | null>(null);
  const [invError, setInvError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    setInvError(null);
    realEstateService.listInvestments(ws)
      .then(setData)
      .catch((e) => { toast({ title: 'Failed to load investments', description: (e as Error).message, variant: 'destructive' }); setInvError((e as Error).message); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  if (invError) return (
    <Card><CardContent className="p-6 text-center text-sm text-amber-800 dark:text-amber-400">
      Investments could not be loaded: {invError}. The portfolio figures are unknown, not zero.{' '}
      <Button size="sm" variant="outline" className="ml-2" onClick={load}>Retry</Button>
    </CardContent></Card>
  );
  if (data === null) return <InlineLoader />;
  const { investments, portfolios } = data;
  const header = ws ? <div className="mb-3 flex justify-end"><AddViaPropertyButton ws={ws} label="Add investment" tab="investment" /></div> : null;
  if (investments.length === 0) return (
    <>{header}
      <Card><CardContent className="p-0">
        <HubEmptyState
          icon={LineChart}
          title="No investment analysis yet"
          description="Model a purchase — price, financing and expected rent — and the portfolio figures above roll up from it. You can also start one from a listing’s Investments tab."
          action={ws ? <AddViaPropertyButton ws={ws} label="Add investment" tab="investment" /> : undefined}
        />
      </CardContent></Card>
    </>
  );
  return (
    <>{header}
    <div className="space-y-4">
      {(portfolios ?? []).map((portfolio) => (
        <div key={portfolio.currency} className="space-y-1">
          {portfolios.length > 1 && <div className="text-xs font-semibold text-muted-foreground">{portfolio.currency} Investments</div>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Properties" value={String(portfolio.count)} />
            <Stat label="Invested" value={money(portfolio.total_invested, portfolio.currency)} />
            <Stat label="Cash In" value={money(portfolio.cash_invested, portfolio.currency)} />
            <Stat label="Annual NOI" value={money(portfolio.annual_noi, portfolio.currency)} />
            <Stat label="Cash Flow / Mo" value={money(portfolio.monthly_cash_flow, portfolio.currency)} accent />
            <Stat label="Blended Yield" value={portfolio.blended_net_yield_pct == null ? '—' : `${portfolio.blended_net_yield_pct}%`} accent />
          </div>
        </div>
      ))}
      <Card><CardContent className="p-0"><div className="divide-y divide-border">
        {investments.map((iv) => (
          <div key={iv.id} className="flex items-center hover:bg-muted/40">
            <button onClick={() => navigate(`/properties/${iv.property_id}`)} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 text-left">
              <LineChart className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{iv.property?.title || 'Property'} <span className="text-xs text-muted-foreground">· {money(iv.metrics?.total_investment ?? 0, iv.currency)} in</span></div>
                <div className="mt-0.5 text-xs text-muted-foreground">net yield {iv.metrics?.net_yield_pct ?? 0}% · cap {iv.metrics?.cap_rate_pct ?? 0}% · CoC {iv.metrics?.cash_on_cash_pct ?? 0}%</div>
              </div>
              <div className={`shrink-0 text-sm font-semibold ${(iv.metrics?.monthly_cash_flow ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-500' : 'text-red-700 dark:text-red-400'}`}>{money(iv.metrics?.monthly_cash_flow ?? 0, iv.currency)}/mo</div>
            </button>
            <div className="pr-3"><DeleteIconButton title="Delete investment analysis" confirmText={`Remove the investment analysis for ${iv.property?.title || 'this property'}? The listing itself is not affected.`} onDelete={() => realEstateService.deleteInvestment(ws as string, iv.property_id).then(load)} /></div>
          </div>
        ))}
      </div></CardContent></Card>
    </div>
    </>
  );
};
