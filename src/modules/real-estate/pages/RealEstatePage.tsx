import React, { useEffect, useMemo, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PROPERTY_TYPES } from '../realEstateVocabulary';
import { ArrowRight, Building2, Plus, X, Inbox, CalendarClock, LayoutDashboard, Loader2, Store, Handshake, KeyRound, Users, Wrench, Lock, LineChart, Columns3, Link as LinkIcon, Trash2, Upload, Percent, Layers, UserPlus, Contact, ShieldCheck } from 'lucide-react';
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
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { HubCellEmpty, HubCellLink, HubEmptyState, HubFigures, HubLead, HubSection, HubSectionTabs, HubSubViews, type HubFigure, type HubSectionGroup } from '@/components/core/hub';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { realEstateService, feedUrl, inboundLeadUrl, KYC_TYPE_LABELS, type PropertyListItem, type PropertyViewing, type FeedSettings, type SellerLead, type PropertySale, type Tenancy, type MaintenanceWorkOrder, type BuyerRequirement, type PropertyInvestment } from '../services/realEstateService';
import { ListingsOverview } from '../components/overview/ListingsOverview';
import { ListingsTable } from '../components/overview/ListingsTable';
import { useListingCovers } from '../components/overview/useListingCovers';
import { StateBadge } from '../components/StateBadge';
import { PropertyLeads } from '../components/PropertyLeads';
import { PipelineLead } from '../components/PipelineLead';
import { LoadState, NoMatches, PropertyList, useWorkspaceLoad } from '../components/PropertyList';
import { PropertySelect } from '../components/PropertySelect';
import { askingTotals, count, totalsByCurrency, whole } from '../components/askingTotals';
import { Rss, Copy, RefreshCw, Settings, Route } from 'lucide-react';
import { CustomFieldsManager } from '@/components/business/custom-fields/CustomFieldsManager';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { FilterBar, optionsFromRows, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { formatDate, localISODateOffset, todayLocalISO, toLocalISODate } from '@/utils/datetime';
import { displayValue } from '@/utils/labelCase';
import { propertyName } from '@/utils/propertyLabel';

const loadSellers = (ws: string) => realEstateService.listSellers(ws);
const loadViewings = (ws: string) => realEstateService.listViewings(ws);
const loadInvestments = (ws: string) => realEstateService.listInvestments(ws);

const money = (n: number | null, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0 });
const FIELD = 'h-9 w-full rounded-sm border border-hairline bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/20';

const RE_SECTIONS: HubSectionGroup[] = [
  { items: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'listings', label: 'Listings', icon: Building2 },
    { id: 'pipeline', label: 'Pipeline', icon: Columns3 },
    { id: 'leads', label: 'Leads', icon: Inbox },
    { id: 'buyers', label: 'Buyers', icon: Users },
    { id: 'sellers', label: 'Sellers', icon: Store },
    { id: 'viewings', label: 'Viewings', icon: CalendarClock },
    { id: 'sales', label: 'Sales', icon: Handshake },
    { id: 'lettings', label: 'Property Mgmt', icon: KeyRound },
    { id: 'investments', label: 'Investments', icon: LineChart },
    { id: 'syndication', label: 'Syndication', icon: Rss },
    { id: 'settings', label: 'Settings', icon: Settings },
  ] },
];

const listBuyers = (ws: string) => realEstateService.listBuyerRequirements(ws);
const listTenancies = (ws: string) => realEstateService.listTenancies(ws);
const listSales = (ws: string) => realEstateService.listSales(ws);
const listOpenWork = (ws: string) => realEstateService.listMaintenance(ws, { status: 'open' });
const pct = (n?: number) => (n == null ? '—' : `${n}%`);
const WORK_FILTERS: FilterGroupDef[] = [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search jobs…', accessor: (r: MaintenanceWorkOrder) => [r.title, r.property?.title, r.contractor_name] },
    { key: 'priority', type: 'multi', label: 'Priority', accessor: (r: MaintenanceWorkOrder) => r.priority,
      options: [{ value: 'urgent', label: 'Urgent' }, { value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' }] },
  ],
}];

export default function RealEstatePage() {
  const { activeWorkspaceId, loading: wsLoading, workspaceRole } = useWorkspace();
  const { can } = usePermissions();
  const { isModuleAvailable } = useEntitlements();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const canManage = can('realestate.listings.manage');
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
        <div className="p-6"><div className="rounded-[var(--radius-panel)] border border-hairline bg-card p-8 text-center text-base text-muted-foreground">You don’t have access to Real Estate for this workspace. Ask a workspace owner or admin.</div></div>
      </div>
    );
  }

  const actions = canManage ? (
    <>
      <Button onClick={createDraft} disabled={creating}><Plus className="h-4 w-4" />New Listing</Button>
      <Button variant="outline" onClick={() => setTemplatePickerOpen(true)}><Layers className="h-4 w-4" />From Template</Button>
    </>
  ) : undefined;
  const hidden = new Set([...(canManage ? [] : ['syndication']), ...(isWsAdmin ? [] : ['settings'])]);
  const locked = new Set([...(pmEnabled ? [] : ['lettings']), ...(investEnabled ? [] : ['investments'])]);
  const onOverview = tab === 'overview';
  const onTab = (v: string) => setSearchParams(v === 'overview' ? {} : { tab: v }, { replace: true });

  return (
    <Tabs value={tab} onValueChange={onTab} className={onOverview ? 'page-flush' : 'min-h-screen'}>
      <div className={onOverview ? 'page-gutter pt-3' : 'px-4 pt-3 sm:px-6'}>
        <HubSectionTabs
          aria-label="Real Estate"
          activeId={tab}
          onSelect={onTab}
          groups={RE_SECTIONS.map((g) => ({ ...g, items: g.items.filter((i) => !hidden.has(i.id)).map((i) => (locked.has(i.id) ? { ...i, icon: Lock } : i)) }))}
        />
      </div>
      {onOverview
        ? <ListingsOverview ws={ws} actions={actions} onTab={onTab} />
        : <PageHeader icon={Building2} title="Real Estate" subtitle="Listings, leads and viewings" actions={actions} />}

      <div className={onOverview ? 'hidden' : 'space-y-4 px-4 pb-6 sm:px-6'}>
          <TabsContent value="pipeline"><PipelineBoard ws={ws} canManage={canManage} canManageTypes={isWsAdmin} lockedTypeKey="real_estate" analyticsHref="/crm/pipeline/analytics" lead={(t) => <PipelineLead {...t} />} /></TabsContent>
          <TabsContent value="listings"><ListingsPanel ws={ws} canManage={canManage} creating={creating} onCreate={createDraft} /></TabsContent>
          <TabsContent value="leads">
            <HubSubViews
              aria-label="Lead sections"
              views={[
                { id: 'leads', label: 'Leads', icon: Users, content: <PropertyLeads ws={ws} canManage={canManage} /> },
                { id: 'routing', label: 'Routing', icon: Route, content: <LeadRoutingCard ws={ws} canManage={canManage} /> },
              ]}
            />
          </TabsContent>
          <TabsContent value="buyers"><BuyersPanel ws={ws} /></TabsContent>
          <TabsContent value="sellers"><SellersPanel ws={ws} /></TabsContent>
          <TabsContent value="viewings" className="space-y-6"><ViewingsPanel ws={ws} /><CalendarConnectCard ws={ws} /></TabsContent>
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
      </div>

      <TemplatePickerDialog
        entityType="property_listing"
        open={templatePickerOpen}
        onOpenChange={setTemplatePickerOpen}
      />
    </Tabs>
  );
}

/** The AML gate switch, and the reason the whole KYC feature was unreachable. */
const KycPolicyCard: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [s, setS] = useState<FeedSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ws) realEstateService.getFeedSettings(ws).then(setS).catch(() => setFailed(true)); }, [ws]);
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
    <HubSection icon={ShieldCheck} title="AML / KYC policy" actions={
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={!!s?.kyc_required_for_offers} disabled={busy || !s}
          onCheckedChange={(v) => void save({ kyc_required_for_offers: v === true })} /> Require before accepting an offer
      </label>
    }>
      <p className="mb-4 max-w-prose text-base text-muted-foreground">
        Accepting an offer rejects every competing bid, moves the listing to under offer and cancels its viewings. With
        this on, it is refused until the buyer&apos;s checks are recorded. The outstanding ones show on the
        listing&apos;s Offers tab.
      </p>
      {failed && !s && <p className="text-sm text-destructive">These settings could not be loaded. Reload the page to try again.</p>}
      {s && (
        <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(KYC_TYPE_LABELS).map(([t, label]) => (
            <label key={t} className={`flex min-h-12 cursor-pointer items-center gap-2.5 border-b border-hairline text-base ${busy ? 'opacity-60' : ''}`}>
              <Checkbox checked={selected.has(t)} disabled={busy} onCheckedChange={() => toggleType(t)} />
              {label}
            </label>
          ))}
        </div>
      )}
    </HubSection>
  );
};

const FeedCard: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [s, setS] = useState<FeedSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ws) realEstateService.getFeedSettings(ws).then(setS).catch(() => setFailed(true)); }, [ws]);
  if (!ws) return null;

  const patch = async (p: { feed_enabled?: boolean; feed_format?: string; inbound_leads_enabled?: boolean }) => {
    setBusy(true);
    try { setS(await realEstateService.updateFeedSettings(ws, p)); } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); } finally { setBusy(false); }
  };
  const url = s ? feedUrl(s.feed_token, s.feed_format) : '';

  const say = async (work: () => Promise<FeedSettings>, done: string) => {
    setBusy(true);
    try { setS(await work()); toast({ title: done }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const CODE = 'min-w-0 flex-1 basis-64 truncate rounded-xs border border-hairline bg-surface-sunken px-3 py-2 text-sm';

  return (
    <div className="columns-ruled xl:grid-cols-2">
      <HubSection icon={Rss} title="Portal syndication feed" actions={
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={!!s?.feed_enabled} disabled={busy || !s} onCheckedChange={(v) => patch({ feed_enabled: v === true })} /> Enabled
        </label>
      }>
        <p className="mb-4 max-w-prose text-base text-muted-foreground">Portals (Kyero network, OpenImmo-compatible, custom) pull this URL to import your live public listings. Only <span className="font-medium text-foreground">active and public</span> listings are included.</p>
        {failed && !s && <p className="text-sm text-destructive">These settings could not be loaded. Reload the page to try again.</p>}
        {s && (
          <div className="space-y-3">
            <div className="max-w-xs">
              <Label htmlFor="feed-format">Format</Label>
              <select id="feed-format" className={FIELD} value={s.feed_format} disabled={busy} onChange={(e) => patch({ feed_format: e.target.value })}>
                <option value="kyero">Kyero v3 (ES/PT/IT)</option>
                <option value="openimmo">OpenImmo (DACH)</option>
                <option value="generic">Generic XML</option>
              </select>
            </div>
            <code className={`block ${CODE}`}>{s.feed_enabled ? url : 'Enable the feed to reveal the URL'}</code>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={!s.feed_enabled} onClick={() => { void navigator.clipboard.writeText(url); toast({ title: 'Feed URL copied' }); }}><Copy className="h-4 w-4" />Copy URL</Button>
              <Button variant="ghost" size="sm" disabled={busy} title="Rotate token" onClick={() => void say(() => realEstateService.rotateFeedToken(ws), 'Token rotated — update your portals')}><RefreshCw className="h-4 w-4" />Rotate Token</Button>
            </div>
          </div>
        )}
      </HubSection>

      <HubSection icon={Inbox} title="Inbound portal leads" actions={
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={!!s?.inbound_leads_enabled} disabled={busy || !s?.inbound_lead_token}
            onCheckedChange={(v) => patch({ inbound_leads_enabled: v === true })} /> Enabled
        </label>
      }>
        <p className="mb-4 max-w-prose text-base text-muted-foreground">
          Forward portal enquiry emails to this address and they become leads automatically, matched to the listing by its
          reference code and routed by your rules. Works with any inbound-email service (Resend, Mailgun, SendGrid, Cloudflare).
          {!s?.inbound_lead_token && ' Generate a token to begin.'}
        </p>
        {failed && !s && <p className="text-sm text-destructive">These settings could not be loaded. Reload the page to try again.</p>}
        {s && (
          <div className="space-y-3">
            <code className={`block ${CODE}`}>
              {s.inbound_lead_token && s.inbound_leads_enabled ? inboundLeadUrl(s.inbound_lead_token) : s.inbound_lead_token ? 'Enable inbound leads to reveal the URL' : 'Create a token to get the URL'}
            </code>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={!s.inbound_lead_token || !s.inbound_leads_enabled}
                onClick={() => { void navigator.clipboard.writeText(inboundLeadUrl(s.inbound_lead_token as string)); toast({ title: 'Inbound URL copied' }); }}><Copy className="h-4 w-4" />Copy URL</Button>
              <Button variant="ghost" size="sm" disabled={busy}
                onClick={() => void say(() => realEstateService.rotateInboundToken(ws), s.inbound_lead_token ? 'Token rotated — re-point your forwarders' : 'Token generated')}><RefreshCw className="h-4 w-4" />{s.inbound_lead_token ? 'Rotate Token' : 'Generate Token'}</Button>
            </div>
          </div>
        )}
      </HubSection>
    </div>
  );
};

const ListingsLead: React.FC<{ rows: PropertyListItem[] }> = ({ rows }) => {
  const [main, ...others] = askingTotals(rows);
  const at = (status: string) => rows.filter((r) => r.listing_status === status).length;
  const figures: HubFigure[] = [
    { label: 'Listings', value: rows.length },
    { label: 'Active', value: at('active') },
    { label: 'Under Offer', value: at('under_offer') },
    { label: 'Draft', value: at('draft'), note: at('draft') > 0 ? 'Buyers cannot see them' : undefined },
    { label: 'Public', value: rows.filter((r) => r.is_public).length },
  ];
  if (!main) return <HubLead lead={{ label: 'Listings', value: String(rows.length), note: 'No listing for sale is active with a price.' }} figures={figures.slice(1)} />;
  return (
    <HubLead figures={figures} lead={{
      label: 'Asking Price in Total', value: whole(main.total, main.currency),
      note: `${count(main.n, 'listing', 'listings')} for sale on the market${others.length > 0 ? `, plus ${others.map((o) => whole(o.total, o.currency)).join(' and ')}` : ''}`,
    }} />
  );
};

const ListingsPanel: React.FC<{ ws: string | null; canManage: boolean; creating: boolean; onCreate: () => void }> = ({ ws, canManage, creating, onCreate }) => {
  const { data: rows, error, load } = useWorkspaceLoad(ws, realEstateService.listProperties);
  const [importOpen, setImportOpen] = useState(false);
  const covers = useListingCovers(ws);
  const listed = useMemo(() => rows ?? [], [rows]);
  const cfGroup = useCustomFieldFilters('property', listed).group;
  const filterGroups = useMemo<FilterGroupDef[]>(() => [
    {
      key: 'general', label: 'General', icon: Building2,
      fields: [
        { key: 'q', type: 'text', label: 'Search', placeholder: 'Search listings…',
          accessor: (r: PropertyListItem) => [propertyName(r), r.reference_code, r.town, r.region] },
        { key: 'status', type: 'multi', label: 'Status', accessor: (r: PropertyListItem) => r.listing_status,
          options: optionsFromRows(listed, (r) => r.listing_status, displayValue) },
        { key: 'type', type: 'multi', label: 'Property Type', accessor: (r: PropertyListItem) => r.property_type,
          options: optionsFromRows(listed, (r) => r.property_type, displayValue) },
        { key: 'transaction', type: 'multi', label: 'Transaction', accessor: (r: PropertyListItem) => r.transaction_type,
          options: optionsFromRows(listed, (r) => r.transaction_type, displayValue) },
      ],
    },
    ...(cfGroup ? [cfGroup] : []),
  ], [listed, cfGroup]);
  const { values: filterValues, setValues: setFilterValues, filtered: shown, previewCount, reset: resetFilters } =
    useFilters<PropertyListItem>(listed, filterGroups);

  const importer = <ImportListingsDialog ws={ws} open={importOpen} onOpenChange={setImportOpen} onImported={load} />;
  const importButton = <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import Listings</Button>;

  if (error || rows === null) return <LoadState error={error} title="Listings could not be loaded" unknown="How many there are is unknown." onRetry={load} />;
  if (rows.length === 0) return (
    <>
      <HubEmptyState
        icon={Building2}
        title="No listings yet"
        description={canManage ? 'Create your first property, or import the book you already have.' : 'Nobody has added a property yet.'}
        action={canManage ? <><Button variant="secondary" size="sm" onClick={onCreate} disabled={creating}><Plus className="h-4 w-4" />New Listing</Button>{importButton}</> : undefined}
      />
      {importer}
    </>
  );
  return (
    <div className="space-y-6">
      <ListingsLead rows={rows} />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterBar groups={filterGroups} values={filterValues} onChange={setFilterValues} previewCount={previewCount}
            title="Filter listings" searchPlaceholder="Search listings…" />
          {canManage && importButton}
        </div>
        {importer}
        {shown.length === 0 ? <NoMatches noun="listings" onReset={resetFilters} /> : <ListingsTable rows={shown} covers={covers} />}
      </div>
    </div>
  );
};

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
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add {role}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle className="capitalize">Add a {role}</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Pick a CRM contact to track as a {role}, or create them from the search.</p>
            <ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder={`Search CRM contacts to add as ${role}…`} allowCreate />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button className="capitalize" onClick={save} disabled={!contactId || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Add {role}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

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
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Schedule Viewing</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Schedule a Viewing</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><span className="mb-1.5 block text-xs font-medium">Property</span><PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label htmlFor="viewing-when">When</Label><Input id="viewing-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></div>
              <div><Label htmlFor="viewing-type">Type</Label><select id="viewing-type" className={FIELD} value={type} onChange={(e) => setType(e.target.value)}>
                {([['viewing', 'In Person'], ['virtual', 'Virtual'], ['tour', 'Tour'], ['open_house', 'Open House']] as const).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></div>
            </div>
            <div><span className="mb-1.5 block text-xs font-medium">Attendee (optional)</span><ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder="Link a CRM contact…" allowCreate /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button onClick={save} disabled={!propertyId || !when || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}Schedule</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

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
      for (const k of ['type', 'transaction_type', 'location']) if (c[k]) criteria[k] = c[k].trim();
      if (c.beds) criteria.beds = Number(c.beds);
      if (c.price_max) criteria.price_max = Number(c.price_max);
      await realEstateService.upsertBuyerRequirement(ws, { crm_contact_id: contactId, label: label || undefined, criteria });
      toast({ title: 'Buyer added' });
      setOpen(false); setContactId(null); setLabel(''); setC({}); onAdded();
    } catch (e) { toast({ title: 'Could not add buyer', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const choice = (k: string, any: string, values: readonly string[]) => (
    <select aria-label={any} className="h-9 rounded-sm border border-hairline bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/20" value={c[k] ?? ''} onChange={(e) => setC((p) => ({ ...p, [k]: e.target.value }))}>
      <option value="">{any}</option>
      {values.map((v) => <option key={v} value={v}>{displayValue(v)}</option>)}
    </select>
  );
  const field = (k: string, ph: string, t = 'text') => <Input type={t} aria-label={ph} placeholder={ph} value={c[k] ?? ''} onChange={(e) => setC((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add Buyer</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add a Buyer</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label htmlFor="realestatepage-contact">Contact</Label><ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder="Search CRM contacts…" allowCreate /></div>
            <Input id="realestatepage-contact" placeholder="Label (e.g. “3-bed in Athens”)" value={label} onChange={(e) => setLabel(e.target.value)} />
            <div>
              <p className="mb-1.5 text-sm text-muted-foreground">Requirements (optional, matched against new listings)</p>
              <div className="grid grid-cols-2 gap-2">{choice('type', 'Any type', PROPERTY_TYPES)}{choice('transaction_type', 'Sale or rent', ['sale', 'rent', 'short_let'])}{field('location', 'Town or region')}{field('beds', 'Min beds', 'number')}{field('price_max', 'Max price', 'number')}</div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button onClick={save} disabled={!contactId || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Add Buyer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const AddViaPropertyButton: React.FC<{ ws: string; label: string; tab: string }> = ({ ws, label, tab }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [propertyId, setPropertyId] = useState('');
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Choose the property — you’ll continue on its {tab} tab.</p>
            <PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button onClick={() => propertyId && navigate(`/properties/${propertyId}?tab=${tab}`)} disabled={!propertyId}><ArrowRight className="h-4 w-4" />Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const DeleteIconButton: React.FC<{ title: string; confirmText: string; onDelete: () => Promise<void> }> = ({ title, confirmText, onDelete }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await onDelete(); setOpen(false); } finally { setBusy(false); } };
  return (
    <>
      <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" title={title} aria-label={title} onClick={(e) => { e.stopPropagation(); setOpen(true); }}><Trash2 className="h-4 w-4" /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{title}?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{confirmText}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button variant="destructive" onClick={go} disabled={busy}><Trash2 className="h-4 w-4" />{busy ? 'Deleting…' : 'Delete'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const PropertyLink: React.FC<{ id: string; property?: { title: string | null; reference_code?: string | null } | null }> = ({ id, property }) => (
  <>
    <HubCellLink to={`/properties/${id}`}>{property?.title || 'Property'}</HubCellLink>
    {property?.reference_code && <div className="text-sm text-muted-foreground">#{property.reference_code}</div>}
  </>
);

const Person: React.FC<{ contactId: string | null; name: string; detail?: string | null }> = ({ contactId, name, detail }) => (
  <>
    {contactId ? <HubCellLink to={`/crm/contacts/${contactId}`}>{name}</HubCellLink> : <span className="font-medium">{name}</span>}
    {detail && <div className="text-sm text-muted-foreground">{detail}</div>}
  </>
);

const sellerFilters = (rows: SellerLead[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search sellers…', accessor: (r: SellerLead) => [r.contact?.name, r.contact?.email, r.contact?.phone, r.owned_property_address] },
    { key: 'status', type: 'multi', label: 'Status', accessor: (r: SellerLead) => r.contact?.lead_status || 'new', options: optionsFromRows(rows, (r) => r.contact?.lead_status || 'new', displayValue) },
    { key: 'source', type: 'multi', label: 'Source', accessor: (r: SellerLead) => r.contact?.lead_source, options: optionsFromRows(rows, (r) => r.contact?.lead_source, displayValue) },
    { key: 'valued', type: 'bool', label: 'Has an Estimated Value', accessor: (r: SellerLead) => r.owned_property_value != null },
  ],
}];

const SellersPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { data: rows, error, load } = useWorkspaceLoad(ws, loadSellers);
  const [cmaOpen, setCmaOpen] = useState(false);
  const groups = useMemo(() => sellerFilters(rows ?? []), [rows]);
  if (error || rows === null) return <LoadState error={error} title="Sellers could not be loaded" unknown="How many there are is unknown." onRetry={load} />;
  const actions = ws ? (
    <>
      <Button size="sm" variant="outline" onClick={() => setCmaOpen(true)}><LineChart className="h-4 w-4" />Generate CMA</Button>
      <AddPartyButton ws={ws} role="seller" onAdded={load} />
    </>
  ) : undefined;
  const dialog = ws && <CmaReportDialog ws={ws} open={cmaOpen} onOpenChange={setCmaOpen} />;
  if (rows.length === 0) return (
    <>
      <HubEmptyState
        icon={UserPlus}
        title="No seller leads yet"
        description="Valuation requests from your public profile land here. You can also add a vendor yourself, or pitch one with a comparative market analysis."
        action={actions}
      />
      {dialog}
    </>
  );
  const valued = rows.filter((r) => r.owned_property_value != null);
  const fresh = rows.filter((r) => (r.contact?.lead_status || 'new') === 'new').length;
  const estimate = valued.reduce((n, r) => n + Number(r.owned_property_value), 0);
  return (
    <div className="space-y-6">
      <HubLead
        lead={{ label: 'Sellers', value: String(rows.length), note: 'People who may give you their property to sell' }}
        figures={[
          { label: 'New', value: fresh, tone: fresh ? 'attention' : 'default' },
          { label: 'Estimated Value', value: valued.length > 0 ? money(estimate, 'EUR') : '—', note: `${valued.length} of ${rows.length} have an estimate` },
        ]}
      />
      <PropertyList<SellerLead>
        rows={rows} groups={groups} noun="sellers" rowId={(r) => r.crm_contact_id} actions={actions}
        columns={[
          { id: 'name', header: 'Seller', cell: (r) => <Person contactId={r.crm_contact_id} name={r.contact?.name || 'Seller'} detail={[r.contact?.email, r.contact?.phone].filter(Boolean).join(' · ')} /> },
          { id: 'address', header: 'Property Address', cell: (r) => r.owned_property_address || <HubCellEmpty /> },
          { id: 'status', header: 'Status', cell: (r) => <StateBadge value={r.contact?.lead_status || 'new'} /> },
          { id: 'score', header: 'Lead Score', align: 'right', cell: (r) => r.contact?.lead_score ?? <HubCellEmpty /> },
          { id: 'value', header: 'Estimated Value', align: 'right', cell: (r) => (r.owned_property_value == null ? <HubCellEmpty /> : money(r.owned_property_value, 'EUR')) },
          { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => <DeleteIconButton title="Remove seller" confirmText={`Remove ${r.contact?.name || 'this person'} from the sellers list? Their CRM contact stays — only the seller role is removed.`} onDelete={() => realEstateService.unlinkContact(ws as string, r.crm_contact_id).then(load)} /> },
        ]}
      />
      {dialog}
    </div>
  );
};

const viewingFilters = (rows: PropertyViewing[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search viewings…', accessor: (r: PropertyViewing) => [r.property?.title, r.property?.reference_code, r.feedback] },
    { key: 'status', type: 'multi', label: 'Status', accessor: (r: PropertyViewing) => r.status, options: optionsFromRows(rows, (r) => r.status, displayValue) },
    { key: 'type', type: 'multi', label: 'Type', accessor: (r: PropertyViewing) => r.type, options: optionsFromRows(rows, (r) => r.type, displayValue) },
    { key: 'when', type: 'dateRange', label: 'Date', accessor: (r: PropertyViewing) => r.scheduled_at },
  ],
}];
const VIEWING_ENDED = new Set(['completed', 'cancelled', 'no_show']);

const ViewingsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { data: rows, error, load } = useWorkspaceLoad(ws, loadViewings);
  const groups = useMemo(() => viewingFilters(rows ?? []), [rows]);
  if (error || rows === null) return <LoadState error={error} title="Viewings could not be loaded" unknown="What is booked is unknown." onRetry={load} />;
  const add = ws ? <ScheduleViewingButton ws={ws} onAdded={load} /> : undefined;
  if (rows.length === 0) return (
    <HubEmptyState icon={CalendarClock} title="No viewings scheduled" description="Book one for a listing and it shows here and on the listing itself." action={add} />
  );
  const now = Date.now();
  const booked = rows.filter((v) => !VIEWING_ENDED.has(v.status));
  const ahead = booked.filter((v) => Date.parse(v.scheduled_at) >= now).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const today = todayLocalISO();
  const week = localISODateOffset(7);
  const dayOf = (v: PropertyViewing) => toLocalISODate(new Date(v.scheduled_at));
  const unclosed = booked.length - ahead.length;
  return (
    <div className="space-y-6">
      <HubLead
        lead={{ label: 'Viewings Ahead', value: String(ahead.length), note: ahead[0] ? `Next: ${ahead[0].property?.title || 'a listing'}, ${formatDate(ahead[0].scheduled_at, { withTime: true })}` : 'Nothing is booked.' }}
        figures={[
          { label: 'Today', value: ahead.filter((v) => dayOf(v) === today).length },
          { label: 'Next 7 Days', value: ahead.filter((v) => dayOf(v) <= week).length },
          { label: 'Waiting for an Outcome', value: unclosed, tone: unclosed ? 'attention' : 'default', help: 'The time has passed and nobody has marked them completed, cancelled or missed.' },
          { label: 'Completed', value: rows.filter((v) => v.status === 'completed').length },
        ]}
      />
      <PropertyList<PropertyViewing>
        rows={rows} groups={groups} noun="viewings" rowId={(r) => r.id} actions={add}
        columns={[
          { id: 'when', header: 'When', cell: (r) => <span className="whitespace-nowrap font-medium">{formatDate(r.scheduled_at, { withTime: true })}</span> },
          { id: 'property', header: 'Property', cell: (r) => <PropertyLink id={r.property_id} property={r.property} /> },
          { id: 'type', header: 'Type', cell: (r) => displayValue(r.type) },
          { id: 'status', header: 'Status', cell: (r) => <StateBadge value={r.status} /> },
          { id: 'feedback', header: 'Feedback', cell: (r) => (r.feedback ? <span className="block max-w-[22rem] truncate" title={r.feedback}>{r.feedback}</span> : <HubCellEmpty />) },
          { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => <DeleteIconButton title="Delete viewing" confirmText="Delete this viewing from the calendar?" onDelete={() => realEstateService.deleteViewing(ws as string, r.id).then(load)} /> },
        ]}
      />
    </div>
  );
};

const CRITERIA_KEYS: [string, string][] = [['type', ''], ['transaction_type', ''], ['location', ''], ['beds', 'beds ≥'], ['baths', 'baths ≥'], ['price_min', '≥'], ['price_max', '≤']];
const summariseCriteria = (c: Record<string, any>): string => {
  const parts: string[] = [];
  for (const [k, prefix] of CRITERIA_KEYS) { const v = c?.[k]; if (v !== undefined && v !== null && v !== '') parts.push(`${prefix ? prefix + ' ' : ''}${prefix ? v : displayValue(String(v))}`); }
  return parts.length ? parts.join(' · ') : 'Any property';
};
const buyerFilters = (rows: BuyerRequirement[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search buyers…', accessor: (r: BuyerRequirement) => [r.contact?.name, r.contact?.email, r.label, summariseCriteria(r.criteria)] },
    { key: 'town', type: 'multi', label: 'Town', accessor: (r: BuyerRequirement) => r.criteria?.location, options: optionsFromRows(rows, (r) => r.criteria?.location) },
    { key: 'type', type: 'multi', label: 'Property Type', accessor: (r: BuyerRequirement) => r.criteria?.type, options: optionsFromRows(rows, (r) => r.criteria?.type, displayValue) },
    { key: 'active', type: 'bool', label: 'Search Is Active', accessor: (r: BuyerRequirement) => r.is_active },
  ],
}];

const BuyersPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const { data: rows, error, load } = useWorkspaceLoad(ws, listBuyers);
  const groups = useMemo(() => buyerFilters(rows ?? []), [rows]);
  if (error || rows === null) return <LoadState error={error} title="Buyers could not be loaded" unknown="How many there are is unknown." onRetry={load} />;
  const copyPortal = (token?: string | null) => {
    if (!token) { toast({ title: 'This search has no portal link', variant: 'destructive' }); return; }
    void navigator.clipboard.writeText(`${window.location.origin}/buyer/${token}`);
    toast({ title: 'Buyer portal link copied', description: 'Send it to the buyer — it shows their live matches.' });
  };
  const add = ws ? <AddBuyerButton ws={ws} onAdded={load} /> : undefined;
  if (rows.length === 0) return (
    <HubEmptyState
      icon={Contact}
      title="No registered buyers yet"
      description="A buyer requirement is a saved search. Register one and every new listing that satisfies it alerts you the day it goes live — you can also add one from a CRM contact's Property tab."
      action={add}
    />
  );
  const active = rows.filter((r) => r.is_active);
  return (
    <div className="space-y-6">
      <HubLead
        lead={{ label: 'Active Searches', value: String(active.length), note: 'Each new listing is checked against them' }}
        figures={[
          { label: 'Buyers', value: new Set(rows.map((r) => r.crm_contact_id)).size },
          { label: 'Paused', value: rows.length - active.length },
          { label: 'Get the Daily Email', value: active.filter((r) => r.digest_enabled).length, help: 'Buyers on the digest of new matching listings.' },
        ]}
      />
      <PropertyList<BuyerRequirement>
        rows={rows} groups={groups} noun="saved searches" rowId={(r) => r.id} actions={add}
        columns={[
          { id: 'name', header: 'Buyer', cell: (r) => <Person contactId={r.crm_contact_id} name={r.contact?.name || 'Buyer'} detail={r.contact?.email} /> },
          { id: 'label', header: 'Search', cell: (r) => r.label || <HubCellEmpty /> },
          { id: 'criteria', header: 'Looking For', cell: (r) => summariseCriteria(r.criteria) },
          { id: 'status', header: 'Status', cell: (r) => <StateBadge value={r.is_active ? 'active' : 'paused'} /> },
          { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => (
            <span className="inline-flex items-center gap-1">
              <Button size="sm" variant="outline" title="Copy buyer portal link" onClick={() => copyPortal(r.portal_token)}><LinkIcon className="h-4 w-4" />Portal</Button>
              <DeleteIconButton title="Delete buyer" confirmText={`Delete the saved search for ${r.contact?.name || 'this buyer'}? Their CRM contact stays.`} onDelete={() => realEstateService.deleteBuyerRequirement(ws as string, r.id).then(load)} />
            </span>
          ) },
        ]}
      />
    </div>
  );
};

const tenancyFilters = (rows: Tenancy[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search tenancies…', accessor: (r: Tenancy) => [r.property?.title, r.property?.reference_code, r.property?.town, r.tenant?.name, r.landlord?.name] },
    { key: 'status', type: 'multi', label: 'Status', accessor: (r: Tenancy) => r.status, options: optionsFromRows(rows, (r) => r.status, displayValue) },
    { key: 'frequency', type: 'multi', label: 'Rent Paid', accessor: (r: Tenancy) => r.rent_frequency, options: optionsFromRows(rows, (r) => r.rent_frequency, displayValue) },
    { key: 'ends', type: 'dateRange', label: 'Ends', accessor: (r: Tenancy) => r.end_date },
  ],
}];

const LettingsPortfolioPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { data: tenancies, error, load } = useWorkspaceLoad(ws, listTenancies);
  const { data: work, error: workError } = useWorkspaceLoad(ws, listOpenWork);
  const groups = useMemo(() => tenancyFilters(tenancies ?? []), [tenancies]);
  if (error || tenancies === null) return <LoadState error={error} title="Tenancies could not be loaded" unknown="What is let is unknown." onRetry={load} />;
  const freq = (t: Tenancy) => `/${t.rent_frequency.replace('ly', '').replace('month', 'mo').replace('week', 'wk').replace('quarter', 'qtr').replace('year', 'yr')}`;
  const add = ws ? <AddViaPropertyButton ws={ws} label="Add tenancy" tab="lettings" /> : undefined;
  const active = tenancies.filter((t) => t.status === 'active');
  const soon = localISODateOffset(90);
  const urgent = (work ?? []).filter((w) => w.priority === 'urgent' || w.priority === 'high').length;
  return (
    <div className="space-y-6">
      {tenancies.length > 0 && (
        <HubLead
          lead={{ label: 'Active Tenancies', value: String(active.length), note: `${tenancies.length} in total` }}
          figures={[
            { label: 'Not Started', value: tenancies.filter((t) => t.status === 'pending').length },
            { label: 'Ending in 90 Days', value: active.filter((t) => t.end_date && t.end_date <= soon).length },
            { label: 'Notice Given', value: active.filter((t) => t.notice_given_at).length },
            { label: 'Open Maintenance', value: work?.length ?? '—', tone: urgent ? 'attention' : 'default', note: workError ? 'Could not be loaded' : urgent ? `${urgent} urgent or high priority` : undefined },
          ]}
        />
      )}
      <HubSubViews
        aria-label="Property management sections"
        views={[
          { id: 'tenancies', label: 'Active Tenancies', icon: KeyRound, count: tenancies.length, content: tenancies.length === 0 ? (
            <HubEmptyState
              icon={KeyRound}
              title="No tenancies yet"
              description="A tenancy carries the term, the rent and the deposit, and materialises the rent ledger. It is set up on the listing itself — pick a rental and open its Lettings tab."
              action={add}
            />
          ) : (
            <PropertyList<Tenancy>
              rows={tenancies} groups={groups} noun="tenancies" rowId={(r) => r.id} actions={add}
              columns={[
                { id: 'property', header: 'Property', cell: (r) => <PropertyLink id={r.property_id} property={r.property} /> },
                { id: 'tenant', header: 'Tenant', cell: (r) => <Person contactId={r.tenant_contact_id} name={r.tenant?.name || 'No tenant'} /> },
                { id: 'from', header: 'From', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.start_date)}</span> },
                { id: 'to', header: 'To', cell: (r) => (r.end_date ? <span className="whitespace-nowrap">{formatDate(r.end_date)}</span> : <HubCellEmpty />) },
                { id: 'status', header: 'Status', cell: (r) => <StateBadge value={r.status} /> },
                { id: 'rent', header: 'Rent', align: 'right', cell: (r) => <span className="whitespace-nowrap font-medium">{money(r.rent_amount, r.currency)}{freq(r)}</span> },
                { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => <DeleteIconButton title="Delete tenancy" confirmText={`Delete the tenancy for ${r.property?.title || 'this rental'}? Rent charges and history for it are removed.`} onDelete={() => realEstateService.deleteTenancy(ws as string, r.id).then(load)} /> },
              ]}
            />
          ) },
          { id: 'maintenance', label: 'Open Maintenance', icon: Wrench, count: work?.length, hidden: !work || work.length === 0, content: (
            <PropertyList<MaintenanceWorkOrder>
              rows={work ?? []} groups={WORK_FILTERS} noun="jobs" rowId={(r) => r.id}
              columns={[
                { id: 'title', header: 'Job', cell: (r) => <HubCellLink to={`/properties/${r.property_id}`}>{r.title}</HubCellLink> },
                { id: 'property', header: 'Property', cell: (r) => r.property?.title || <HubCellEmpty /> },
                { id: 'reported', header: 'Reported', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.reported_at)}</span> },
                { id: 'contractor', header: 'Contractor', cell: (r) => r.contractor_name || <HubCellEmpty /> },
                { id: 'priority', header: 'Priority', cell: (r) => <StateBadge value={r.priority} /> },
              ]}
            />
          ) },
        ]}
      />
    </div>
  );
};

const saleFilters = (rows: PropertySale[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search sales…', accessor: (r: PropertySale) => [r.property?.title, r.property?.reference_code, r.property?.town, r.seller?.name] },
    { key: 'invoiced', type: 'bool', label: 'Commission Invoiced', accessor: (r: PropertySale) => !!r.invoice_id },
    { key: 'currency', type: 'multi', label: 'Currency', accessor: (r: PropertySale) => r.currency, options: optionsFromRows(rows, (r) => r.currency) },
    { key: 'completed', type: 'dateRange', label: 'Completed', accessor: (r: PropertySale) => r.completed_at },
  ],
}];
const commissionByCurrency = (rows: PropertySale[]) => totalsByCurrency(rows, (s) => s.commission_base ?? 0, (s) => s.currency);

const SalesPanel: React.FC<{ ws: string | null; canManage: boolean }> = ({ ws, canManage }) => {
  const [, setSearchParams] = useSearchParams();
  const [openSplits, setOpenSplits] = useState<string | null>(null);
  const { data: rows, error, load } = useWorkspaceLoad(ws, listSales);
  const groups = useMemo(() => saleFilters(rows ?? []), [rows]);
  const sales = useMemo(() => rows ?? [], [rows]);
  const { values, setValues, filtered: shown, previewCount, reset } = useFilters<PropertySale>(sales, groups);
  if (error || rows === null) return <LoadState error={error} title="Sales could not be loaded" unknown="Completed sales and commission are unknown, not zero." onRetry={load} />;
  if (rows.length === 0) return (
    <HubEmptyState
      icon={Handshake}
      title="No completed sales yet"
      description="A sale is recorded when you close an accepted offer — open a listing, go to its Offers tab, and use “Complete sale & commission”."
      action={<Button size="sm" variant="outline" onClick={() => setSearchParams((p) => { const n = new URLSearchParams(p); n.set('tab', 'listings'); return n; }, { replace: true })}><Building2 className="h-4 w-4" />Go to Listings</Button>}
    />
  );
  const [main, ...others] = commissionByCurrency(rows);
  const sold = totalsByCurrency(rows, (s) => s.sale_price, (s) => s.currency).find((t) => t.currency === main.currency);
  const uninvoiced = rows.filter((s) => !s.invoice_id).length;
  const foot = commissionByCurrency(shown);
  return (
    <div className="space-y-6">
      <HubLead
        lead={{
          label: 'Commission, Net of VAT', value: whole(main.total, main.currency),
          note: others.length > 0 ? `Plus ${others.map((o) => whole(o.total, o.currency)).join(' and ')}, in other currencies.` : `From ${count(rows.length, 'completed sale', 'completed sales')}`,
        }}
        figures={[
          { label: 'Sold For', value: sold ? whole(sold.total, sold.currency) : '—' },
          { label: 'Completed Sales', value: rows.length },
          { label: 'Not Invoiced', value: uninvoiced, tone: uninvoiced ? 'attention' : 'default', note: uninvoiced ? 'Commission still to bill' : undefined },
        ]}
      />
      <FilterBar groups={groups} values={values} onChange={setValues} previewCount={previewCount} title="Filter sales" searchPlaceholder="Search sales…" />
      {shown.length === 0 ? <NoMatches noun="sales" onReset={reset} /> : (
        <div className="table-scroll">
          <table className="w-full min-w-[820px] text-base">
            <thead><tr>
              <th className="px-4 py-3 text-left">Property</th><th className="px-4 py-3 text-left">Seller</th><th className="px-4 py-3 text-left">Completed</th>
              <th className="px-4 py-3 text-left">Invoice</th><th className="px-4 py-3 text-right">Sold For</th><th className="px-4 py-3 text-right">Commission (Net)</th>
              <th className="px-2 py-3"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{shown.map((s) => (
              <React.Fragment key={s.id}>
                <tr className="border-t border-hairline hover:bg-surface-hover">
                  <td className="px-4 py-3"><PropertyLink id={s.property_id} property={s.property} /></td>
                  <td className="px-4 py-3">{s.seller ? <Person contactId={s.seller_contact_id} name={s.seller.name || 'Seller'} /> : s.seller_company ? <Link className="font-medium hover:underline" to={`/crm/companies/${s.seller_company.id}`}>{s.seller_company.name || 'Seller'}</Link> : <HubCellEmpty />}</td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDate(s.completed_at)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{s.invoice_id ? <StateBadge value={s.invoice_status || 'invoiced'} /> : <Badge variant="warning">Not invoiced</Badge>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(s.sale_price, s.currency)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{money(s.commission_base, s.currency)}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-right">
                    <Button size="sm" variant="ghost" aria-expanded={openSplits === s.id} onClick={() => setOpenSplits(openSplits === s.id ? null : s.id)}><Percent className="h-4 w-4" />Splits</Button>
                    <DeleteIconButton title="Delete sale" confirmText="Delete this completed sale? Its commission is removed from your reporting. This does not delete any linked invoice." onDelete={() => realEstateService.deleteSale(ws as string, s.id).then(load)} />
                  </td>
                </tr>
                {openSplits === s.id && <tr><td colSpan={7} className="border-t border-hairline bg-surface-sunken px-4 py-4"><CommissionSplitsCard ws={ws} saleId={s.id} canManage={canManage} /></td></tr>}
              </React.Fragment>
            ))}</tbody>
            <tfoot>{foot.map((t) => (
              <tr key={t.currency} className="border-t border-hairline">
                <td colSpan={5} className="px-4 py-3 font-medium">Commission (net){foot.length > 1 ? ` in ${t.currency}` : ''}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right text-[1.0625rem] font-semibold tabular-nums">{money(t.total, t.currency)}</td>
                <td />
              </tr>
            ))}</tfoot>
          </table>
        </div>
      )}
    </div>
  );
};

const investmentFilters = (rows: PropertyInvestment[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search investments…', accessor: (r: PropertyInvestment) => [r.property?.title, r.property?.reference_code, r.property?.town] },
    { key: 'status', type: 'multi', label: 'Listing Status', accessor: (r: PropertyInvestment) => r.property?.listing_status, options: optionsFromRows(rows, (r) => r.property?.listing_status, displayValue) },
    { key: 'currency', type: 'multi', label: 'Currency', accessor: (r: PropertyInvestment) => r.currency, options: optionsFromRows(rows, (r) => r.currency) },
  ],
}];

const InvestmentsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { data, error, load } = useWorkspaceLoad(ws, loadInvestments);
  const groups = useMemo(() => investmentFilters(data?.investments ?? []), [data]);
  if (error || data === null) return <LoadState error={error} title="Investments could not be loaded" unknown="The portfolio figures are unknown, not zero." onRetry={load} />;
  const { investments, portfolios } = data;
  const add = ws ? <AddViaPropertyButton ws={ws} label="Add investment" tab="investment" /> : undefined;
  if (investments.length === 0) return (
    <HubEmptyState
      icon={LineChart}
      title="No investment analysis yet"
      description="Model a purchase — price, financing and expected rent — and the portfolio figures roll up from it. You can also start one from a listing’s Investment tab."
      action={add}
    />
  );
  return (
    <div className="space-y-6">
      {(portfolios ?? []).map((p, i) => {
        const figures: HubFigure[] = [
          { label: 'Properties', value: p.count, help: 'Listings with an investment analysis in this currency.' },
          { label: 'Cash In', value: money(p.cash_invested, p.currency), help: 'Your own money: the amount invested minus the loans.' },
          { label: 'Annual NOI', value: money(p.annual_noi, p.currency), help: 'A year of income after vacancy and operating costs, before loan payments.' },
          { label: 'Cash Flow / Mo', value: money(p.monthly_cash_flow, p.currency), tone: p.monthly_cash_flow < 0 ? 'bad' : 'default', help: 'Monthly income after vacancy, operating costs and loan payments.' },
          { label: 'Blended Yield', value: p.blended_net_yield_pct == null ? '—' : `${p.blended_net_yield_pct}%`, help: 'Net yield over the whole portfolio.' },
        ];
        const help = 'Purchase price plus acquisition and renovation costs, added over the portfolio.';
        return i === 0
          ? <HubLead key={p.currency} lead={{ label: 'Invested', value: money(p.total_invested, p.currency), help }} figures={figures} />
          : <HubSection key={p.currency} icon={LineChart} title={`${p.currency} Investments`}><HubFigures figures={[{ label: 'Invested', value: money(p.total_invested, p.currency), help }, ...figures]} /></HubSection>;
      })}
      <PropertyList<PropertyInvestment>
        rows={investments} groups={groups} noun="investments" rowId={(r) => r.id} actions={add}
        columns={[
          { id: 'property', header: 'Property', cell: (r) => <PropertyLink id={r.property_id} property={r.property} /> },
          { id: 'total', header: 'Total In', align: 'right', cell: (r) => (r.metrics ? money(r.metrics.total_investment, r.currency) : <HubCellEmpty />) },
          { id: 'yield', header: 'Net Yield', align: 'right', cell: (r) => pct(r.metrics?.net_yield_pct) },
          { id: 'cap', header: 'Cap Rate', align: 'right', cell: (r) => pct(r.metrics?.cap_rate_pct) },
          { id: 'coc', header: 'Cash-on-Cash', align: 'right', cell: (r) => pct(r.metrics?.cash_on_cash_pct) },
          { id: 'flow', header: 'Cash Flow / Mo', align: 'right', cell: (r) => {
            const flow = r.metrics?.monthly_cash_flow;
            return flow == null ? <HubCellEmpty /> : <span className={`font-medium ${flow < 0 ? 'text-[hsl(var(--text-failed))]' : ''}`}>{money(flow, r.currency)}</span>;
          } },
          { id: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (r) => <DeleteIconButton title="Delete investment analysis" confirmText={`Remove the investment analysis for ${r.property?.title || 'this property'}? The listing itself is not affected.`} onDelete={() => realEstateService.deleteInvestment(ws as string, r.property_id).then(load)} /> },
        ]}
      />
    </div>
  );

};
