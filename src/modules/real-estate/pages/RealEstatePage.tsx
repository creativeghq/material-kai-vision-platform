import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { formatMoney } from '@/utils/decimal';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Building2, Plus, Save, UserRound, X, Globe, Inbox, CalendarClock, LayoutDashboard, Loader2, Store, Handshake, KeyRound, Users, Wrench, Lock, LineChart, Columns3, Link as LinkIcon, Trash2, Pencil, Upload, Percent, Layers, UserPlus, Contact, ShieldCheck } from 'lucide-react';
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
import { HubEmptyState, HubListRow, HubSection, HubSectionTabs, HubStatGrid, HubStatTile, HubSubViews, type HubSectionGroup } from '@/components/core/hub';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { realEstateService, feedUrl, inboundLeadUrl, KYC_TYPE_LABELS, type PropertyListItem, type PropertyInquiry, type PropertyViewing, type FeedSettings, type SellerLead, type PropertySale, type Tenancy, type MaintenanceWorkOrder, type BuyerRequirement, type PropertyInvestment, type InvestmentPortfolio } from '../services/realEstateService';
import { ListingsOverview } from '../components/overview/ListingsOverview';
import { ListingsTable } from '../components/overview/ListingsTable';
import { useListingCovers } from '../components/overview/useListingCovers';
import { StateBadge } from '../components/StateBadge';
import { Rss, Copy, RefreshCw, Settings, Route } from 'lucide-react';
import { CustomFieldsManager } from '@/components/business/custom-fields/CustomFieldsManager';
import { useCustomFieldFilters } from '@/components/business/custom-fields/customFieldFilters';
import { FilterBar, optionsFromRows, useFilters, type FilterGroupDef } from '@/components/core/filters';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { formatDate } from '@/utils/datetime';
import { displayValue } from '@/utils/labelCase';
import { propertyName } from '@/utils/propertyLabel';

const money = (n: number | null, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0 });
const FIELD = 'h-9 w-full rounded-sm border border-hairline bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/20';
const TABLE = 'overflow-hidden rounded-[1.25rem] border border-hairline bg-card';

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
      <Button onClick={createDraft} disabled={creating}><Plus className="h-4 w-4" />New listing</Button>
      <Button variant="outline" onClick={() => setTemplatePickerOpen(true)}><Layers className="h-4 w-4" />From template</Button>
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
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ws) realEstateService.getFeedSettings(ws).then(setS).catch(() => {}); }, [ws]);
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
              <Button variant="ghost" size="sm" disabled={busy} title="Rotate token" onClick={() => void say(() => realEstateService.rotateFeedToken(ws), 'Token rotated — update your portals')}><RefreshCw className="h-4 w-4" />Rotate token</Button>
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
        {s && (
          <div className="space-y-3">
            <code className={`block ${CODE}`}>
              {s.inbound_lead_token && s.inbound_leads_enabled ? inboundLeadUrl(s.inbound_lead_token) : s.inbound_lead_token ? 'Enable inbound leads to reveal the URL' : 'Create a token to get the URL'}
            </code>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={!s.inbound_lead_token || !s.inbound_leads_enabled}
                onClick={() => { void navigator.clipboard.writeText(inboundLeadUrl(s.inbound_lead_token as string)); toast({ title: 'Inbound URL copied' }); }}><Copy className="h-4 w-4" />Copy URL</Button>
              <Button variant="ghost" size="sm" disabled={busy}
                onClick={() => void say(() => realEstateService.rotateInboundToken(ws), s.inbound_lead_token ? 'Token rotated — re-point your forwarders' : 'Token generated')}><RefreshCw className="h-4 w-4" />{s.inbound_lead_token ? 'Rotate token' : 'Generate token'}</Button>
            </div>
          </div>
        )}
      </HubSection>
    </div>
  );
};

const ListingsPanel: React.FC<{ ws: string | null; canManage: boolean; creating: boolean; onCreate: () => void }> = ({ ws, canManage, creating, onCreate }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<PropertyListItem[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const covers = useListingCovers(ws);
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
  const importButton = <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import listings</Button>;

  if (rows === null) return <InlineLoader />;
  if (rows.length === 0) return (
    <>
      <HubEmptyState
        icon={Building2}
        title="No listings yet"
        description={canManage ? 'Create your first property, or import the book you already have.' : 'Nobody has added a property yet.'}
        action={canManage ? <><Button variant="secondary" size="sm" onClick={onCreate} disabled={creating}><Plus className="h-4 w-4" />New listing</Button>{importButton}</> : undefined}
      />
      {importer}
    </>
  );
  return (
    <HubSection icon={Building2} title="Listings" note={shown.length === rows.length ? `${rows.length} in total` : `${shown.length} of ${rows.length}`} actions={canManage ? importButton : undefined}>
      <div className="mb-4">
        <FilterBar groups={filterGroups} values={filterValues} onChange={setFilterValues} previewCount={previewCount}
          title="Filter listings" searchPlaceholder="Search listings…" />
      </div>
      {importer}
      {shown.length === 0 ? (
        <HubEmptyState variant="filtered" icon={Building2} title="No listings match your filters"
          description="Your filters excluded every listing."
          action={<Button size="sm" variant="outline" onClick={resetFilters}><X className="h-4 w-4" />Clear filters</Button>} />
      ) : <ListingsTable rows={shown} covers={covers} />}
    </HubSection>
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
  const add = ws ? <AddLeadButton ws={ws} onAdded={load} /> : undefined;
  const publicPage = user?.id ? (
    <Button asChild variant="ghost" size="sm" title="Your public agency page: listings, inquiry form and valuation widget">
      <a href={`/u/${user.id}`} target="_blank" rel="noreferrer"><Globe className="h-4 w-4" />Your public page &amp; inquiry form</a>
    </Button>
  ) : null;

  return (
    <HubSection icon={Inbox} title="Leads" note={rows ? `${rows.length} in total` : undefined} actions={<>{publicPage}{rows?.length ? add : null}</>}>
      {rows === null ? <InlineLoader /> : rows.length === 0 ? (
        <HubEmptyState
          icon={Users}
          title="No leads yet"
          description="Enquiries from your public listing pages land here on their own. You can also add one by hand — a walk-in, a phone call, a referral."
          action={add}
        />
      ) : rows.map((q) => <LeadRow key={q.id} ws={ws as string} q={q} onChanged={load} />)}
    </HubSection>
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

const PropertySelect: React.FC<{ ws: string | null; value: string; onChange: (id: string) => void }> = ({ ws, value, onChange }) => {
  const [opts, setOpts] = useState<PropertyListItem[]>([]);
  useEffect(() => { if (ws) realEstateService.listProperties(ws).then(setOpts).catch(() => setOpts([])); }, [ws]);
  return (
    <SearchableSelect
      value={value} onChange={onChange} placeholder="Select a property…" searchPlaceholder="Search name or reference…" aria-label="Property"
      options={opts.map((p) => ({ value: p.id, label: propertyName(p), hint: p.reference_code ? `#${p.reference_code}` : null }))}
    />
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
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Schedule viewing</Button>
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
  const field = (k: string, ph: string, t = 'text') => <Input type={t} placeholder={ph} value={c[k] ?? ''} onChange={(e) => setC((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add buyer</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add a Buyer</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label htmlFor="realestatepage-contact">Contact</Label><ContactSearchDropdown selectedContactId={contactId} onSelect={setContactId} placeholder="Search CRM contacts…" allowCreate /></div>
            <Input id="realestatepage-contact" placeholder="Label (e.g. “3-bed in Athens”)" value={label} onChange={(e) => setLabel(e.target.value)} />
            <div>
              <p className="mb-1.5 text-sm text-muted-foreground">Requirements (optional, matched against new listings)</p>
              <div className="grid grid-cols-2 gap-2">{field('property_type', 'Type e.g. apartment')}{field('town', 'Town')}{field('bedrooms_min', 'Min beds', 'number')}{field('price_max', 'Max price', 'number')}</div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button onClick={save} disabled={!contactId || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Add buyer</Button>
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
  const field = (k: 'name' | 'email' | 'phone', ph: string, t = 'text') => <Input type={t} placeholder={ph} value={f[k] ?? ''} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add lead</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add a Lead</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label htmlFor="realestatepage-property-they-re-interested-in">Property they’re interested in</Label><PropertySelect ws={ws} value={propertyId} onChange={setPropertyId} /></div>
            <div className="grid grid-cols-2 gap-2">{field('name', 'Name')}{field('email', 'Email', 'email')}</div>
            {field('phone', 'Phone')}
            <Textarea id="realestatepage-property-they-re-interested-in" placeholder="Notes / What they’re after…" rows={2} value={f.message ?? ''} onChange={(e) => setF((p) => ({ ...p, message: e.target.value }))} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button onClick={save} disabled={!propertyId || !f.name?.trim() || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Add lead</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'viewing_booked', 'closed', 'spam'];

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
  const field = (k: 'name' | 'email' | 'phone', ph: string, t = 'text') => <Input type={t} placeholder={ph} value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />;
  return (
    <>
      <HubListRow
        icon={UserRound}
        attention={q.status === 'new'}
        title={<>{q.name || 'Anonymous'}{q.email && <span className="text-sm text-muted-foreground"> · {q.email}</span>}</>}
        detail={<>
          {q.property?.title && <Link to={`/properties/${q.property_id}`} className="text-[hsl(var(--accent-text))] hover:underline">{q.property.title}</Link>}
          {q.property?.title && ' · '}{formatDate(q.created_at, { withTime: true })}{q.message && ` · ${q.message}`}
        </>}
        end={
          <div className="flex items-center gap-1">
            <select className={`${FIELD} !w-auto max-w-[9.5rem]`} value={q.status} onChange={(e) => setStatus(e.target.value)} title="Status" aria-label="Lead status">
              {LEAD_STATUSES.map((s) => <option key={s} value={s}>{displayValue(s)}</option>)}
            </select>
            {q.crm_contact_id && <Button size="icon" variant="ghost" className="hidden h-8 w-8 sm:inline-flex" title="Open CRM contact" aria-label="Open CRM contact" onClick={() => navigate(`/crm/contacts/${q.crm_contact_id}`)}><Contact className="h-4 w-4" /></Button>}
            <Button size="icon" variant="ghost" className="h-8 w-8" title="Edit lead" aria-label="Edit lead" onClick={() => { setF({ name: q.name ?? '', email: q.email ?? '', phone: q.phone ?? '', message: q.message ?? '' }); setEditing(true); }}><Pencil className="h-4 w-4" /></Button>
            <DeleteIconButton title="Delete lead" confirmText={`Delete the lead “${q.name || q.email || 'this lead'}”? This removes the inquiry record.`} onDelete={() => realEstateService.deleteInquiry(ws, q.id).then(() => onChanged())} />
          </div>
        }
      />
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit Lead</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">{field('name', 'Name')}{field('email', 'Email', 'email')}</div>
            {field('phone', 'Phone')}
            <Textarea placeholder="Notes…" rows={2} value={f.message} onChange={(e) => setF((p) => ({ ...p, message: e.target.value }))} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(false)}><X className="h-4 w-4" />Cancel</Button>
            <Button onClick={saveEdit} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const SellersPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<SellerLead[] | null>(null);
  const [cmaOpen, setCmaOpen] = useState(false);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listSellers(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load sellers', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  const add = ws ? <AddPartyButton ws={ws} role="seller" onAdded={load} /> : undefined;
  return (
    <HubSection icon={Store} title="Sellers" note={rows ? `${rows.length} in total` : undefined} actions={ws ? (
      <>
        {rows?.length ? add : null}
        <Button size="sm" variant="outline" onClick={() => setCmaOpen(true)}><LineChart className="h-4 w-4" />Generate CMA</Button>
        <CmaReportDialog ws={ws} open={cmaOpen} onOpenChange={setCmaOpen} />
      </>
    ) : undefined}>
      {rows === null ? <InlineLoader /> : rows.length === 0 ? (
        <HubEmptyState
          icon={UserPlus}
          title="No seller leads yet"
          description="Valuation requests from your public profile land here. You can also add a vendor yourself, or pitch one with a comparative market analysis."
          action={add}
        />
      ) : rows.map((s) => (
        <HubListRow key={s.crm_contact_id} icon={UserRound}
          title={<Link to={`/crm/contacts/${s.crm_contact_id}`} className="hover:underline">{s.contact?.name || 'Seller'}{s.contact?.email && <span className="text-sm text-muted-foreground"> · {s.contact.email}</span>}</Link>}
          detail={<>{s.owned_property_address || 'No property address'}{s.owned_property_value != null ? ` · est. ${money(s.owned_property_value, 'EUR')}` : ''}</>}
          end={
            <div className="flex items-center gap-4">
              {s.contact?.lead_score != null && <span className="hidden sm:inline" title="Lead score">Score <b className="font-medium tabular-nums text-foreground">{s.contact.lead_score}</b></span>}
              <StateBadge value={s.contact?.lead_status || 'new'} />
              <DeleteIconButton title="Remove seller" confirmText={`Remove ${s.contact?.name || 'this person'} from the sellers list? Their CRM contact stays — only the seller role is removed.`} onDelete={() => realEstateService.unlinkContact(ws as string, s.crm_contact_id).then(load)} />
            </div>
          } />
      ))}
    </HubSection>
  );
};

const ViewingsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<PropertyViewing[] | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listViewings(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load viewings', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  const add = ws ? <ScheduleViewingButton ws={ws} onAdded={load} /> : undefined;
  return (
    <HubSection icon={CalendarClock} title="Viewings" note={rows ? `${rows.length} in total` : undefined} actions={rows?.length ? add : undefined}>
      {rows === null ? <InlineLoader /> : rows.length === 0 ? (
        <HubEmptyState icon={CalendarClock} title="No viewings scheduled" description="Book one for a listing and it shows here and on the listing itself." action={add} />
      ) : rows.map((v) => (
        <HubListRow key={v.id} icon={CalendarClock}
          title={<Link to={`/properties/${v.property_id}`} className="hover:underline">{formatDate(v.scheduled_at, { withTime: true })}</Link>}
          detail={`${v.property?.title || 'Listing'} · ${displayValue(v.type)}`}
          end={
            <div className="flex items-center gap-3">
              <StateBadge value={v.status} />
              <DeleteIconButton title="Delete viewing" confirmText="Delete this viewing from the calendar?" onDelete={() => realEstateService.deleteViewing(ws as string, v.id).then(load)} />
            </div>
          } />
      ))}
    </HubSection>
  );
};

const CRITERIA_KEYS: [string, string][] = [['property_type', ''], ['transaction_type', ''], ['town', ''], ['region', ''], ['bedrooms_min', 'beds ≥'], ['price_max', '≤']];
const summariseCriteria = (c: Record<string, any>): string => {
  const parts: string[] = [];
  for (const [k, prefix] of CRITERIA_KEYS) { const v = c?.[k]; if (v !== undefined && v !== null && v !== '') parts.push(`${prefix ? prefix + ' ' : ''}${v}`); }
  return parts.length ? parts.join(' · ') : 'Any property';
};
const BuyersPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<BuyerRequirement[] | null>(null);
  const load = useCallback(() => {
    if (!ws) return;
    realEstateService.listBuyerRequirements(ws).then(setRows).catch((e) => { toast({ title: 'Failed to load buyers', description: (e as Error).message, variant: 'destructive' }); setRows([]); });
  }, [ws, toast]);
  useEffect(() => { load(); }, [load]);
  const copyPortal = (token?: string | null) => {
    if (!token) { toast({ title: 'This search has no portal link', variant: 'destructive' }); return; }
    void navigator.clipboard.writeText(`${window.location.origin}/buyer/${token}`);
    toast({ title: 'Buyer portal link copied', description: 'Send it to the buyer — it shows their live matches.' });
  };
  const add = ws ? <AddBuyerButton ws={ws} onAdded={load} /> : undefined;
  return (
    <HubSection icon={Users} title="Buyers" note={rows ? `${rows.length} saved searches` : undefined} actions={rows?.length ? add : undefined}>
      {rows === null ? <InlineLoader /> : rows.length === 0 ? (
        <HubEmptyState
          icon={Contact}
          title="No registered buyers yet"
          description="A buyer requirement is a saved search. Register one and every new listing that satisfies it alerts you the day it goes live — you can also add one from a CRM contact's Property tab."
          action={add}
        />
      ) : rows.map((r) => {
        const who = <>{r.contact?.name || 'Buyer'}{r.label && <span className="text-sm text-muted-foreground"> · {r.label}</span>}</>;
        return (
          <HubListRow key={r.id} icon={UserRound}
            title={r.crm_contact_id ? <Link to={`/crm/contacts/${r.crm_contact_id}`} className="hover:underline">{who}</Link> : who}
            detail={summariseCriteria(r.criteria)}
            end={
              <div className="flex items-center gap-2">
                {!r.is_active && <StateBadge value="paused" />}
                <Button size="sm" variant="outline" title="Copy buyer portal link" onClick={() => copyPortal(r.portal_token)}><LinkIcon className="h-4 w-4" />Portal</Button>
                <DeleteIconButton title="Delete buyer" confirmText={`Delete the saved search for ${r.contact?.name || 'this buyer'}? Their CRM contact stays.`} onDelete={() => realEstateService.deleteBuyerRequirement(ws as string, r.id).then(load)} />
              </div>
            } />
        );
      })}
    </HubSection>
  );
};

const LettingsPortfolioPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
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
  const add = ws ? <AddViaPropertyButton ws={ws} label="Add tenancy" tab="lettings" /> : undefined;
  return (
    <HubSubViews
      aria-label="Property management sections"
      trailing={tenancies.length > 0 ? add : undefined}
      views={[
        { id: 'tenancies', label: 'Active Tenancies', icon: KeyRound, count: tenancies.length, content: tenancies.length === 0 ? (
          <HubEmptyState
            icon={KeyRound}
            title="No tenancies yet"
            description="A tenancy carries the term, the rent and the deposit, and materialises the rent ledger. It is set up on the listing itself — pick a rental and open its Lettings tab."
            action={add}
          />
        ) : (
          <div className={TABLE}><div className="table-scroll">
            <table className="w-full min-w-[680px] text-base">
              <thead><tr>
                <th className="px-4 py-3 text-left">Property</th><th className="px-4 py-3 text-left">Tenant</th><th className="px-4 py-3 text-left">From</th>
                <th className="px-4 py-3 text-left">Status</th><th className="px-4 py-3 text-right">Rent</th><th className="w-12 px-2 py-3"><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody>{tenancies.map((t) => (
                <tr key={t.id} className="border-t border-hairline hover:bg-surface-hover">
                  <td className="px-4 py-3 font-medium"><Link to={`/properties/${t.property_id}`} className="block truncate hover:text-primary hover:underline">{t.property?.title || 'Rental'}</Link></td>
                  <td className="px-4 py-3"><span className="block truncate">{t.tenant?.name || 'No tenant'}</span></td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDate(t.start_date)}</td>
                  <td className="whitespace-nowrap px-4 py-3"><StateBadge value={t.status} /></td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{money(t.rent_amount, t.currency)}{freq(t)}</td>
                  <td className="px-2 py-3 text-right"><DeleteIconButton title="Delete tenancy" confirmText={`Delete the tenancy for ${t.property?.title || 'this rental'}? Rent charges and history for it are removed.`} onDelete={() => realEstateService.deleteTenancy(ws as string, t.id).then(load)} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div></div>
        ) },
        { id: 'maintenance', label: 'Open Maintenance', icon: Wrench, count: work.length, hidden: work.length === 0, content: (
          <div>
            {work.map((w) => (
              <HubListRow key={w.id} icon={Wrench} attention={w.priority === 'urgent' || w.priority === 'high'}
                title={<Link to={`/properties/${w.property_id}`} className="hover:underline">{w.title}</Link>}
                detail={w.property?.title || 'Property'} end={<StateBadge value={w.priority} />} />
            ))}
          </div>
        ) },
      ]}
    />
  );
};

const SalesPanel: React.FC<{ ws: string | null; canManage: boolean }> = ({ ws, canManage }) => {
  const [, setSearchParams] = useSearchParams();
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
    <HubEmptyState variant="error" title="Sales could not be loaded"
      description={`${salesError}. Completed sales and commission are unknown, not zero.`}
      action={<Button size="sm" variant="outline" onClick={load}><RefreshCw className="h-4 w-4" />Retry</Button>} />
  );
  if (rows === null) return <InlineLoader />;
  if (rows.length === 0) return (
    <HubEmptyState
      icon={Handshake}
      title="No completed sales yet"
      description="A sale is recorded when you close an accepted offer — open a listing, go to its Offers tab, and use “Complete sale & commission”."
      action={<Button size="sm" variant="outline" onClick={() => setSearchParams((p) => { const n = new URLSearchParams(p); n.set('tab', 'listings'); return n; }, { replace: true })}><Building2 className="h-4 w-4" />Go to Listings</Button>}
    />
  );
  const commissionByCurrency = rows.reduce<Record<string, number>>((acc, s) => {
    const cur = s.currency ?? 'EUR';
    acc[cur] = (acc[cur] ?? 0) + Number(s.commission_base ?? 0);
    return acc;
  }, {});
  const commissionEntries = Object.entries(commissionByCurrency).sort((a, b) => b[1] - a[1]);
  const invoiced = rows.filter((s) => s.invoice_id).length;
  return (
    <HubSection icon={Handshake} title="Completed sales" note={`${rows.length} completed, ${invoiced} of ${rows.length} invoiced`}>
      <div className={TABLE}><div className="table-scroll">
        <table className="w-full min-w-[820px] text-base">
          <thead><tr>
            <th className="px-4 py-3 text-left">Property</th><th className="px-4 py-3 text-left">Seller</th><th className="px-4 py-3 text-left">Completed</th>
            <th className="px-4 py-3 text-left">Invoice</th><th className="px-4 py-3 text-right">Sold For</th><th className="px-4 py-3 text-right">Commission (Net)</th>
            <th className="px-2 py-3"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>{rows.map((s) => (
            <React.Fragment key={s.id}>
              <tr className="border-t border-hairline hover:bg-surface-hover">
                <td className="px-4 py-3 font-medium"><Link to={`/properties/${s.property_id}`} className="block truncate hover:text-primary hover:underline">{s.property?.title || 'Property'}</Link></td>
                <td className="px-4 py-3"><span className="block truncate">{s.seller?.name || '—'}</span></td>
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
          <tfoot>{commissionEntries.map(([cur, amt]) => (
            <tr key={cur} className="border-t border-hairline bg-[hsl(var(--table-head))]">
              <td colSpan={5} className="px-4 py-3 font-medium">Commission (net){commissionEntries.length > 1 ? ` in ${cur}` : ''}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right text-[1.0625rem] font-semibold tabular-nums">{money(amt, cur)}</td>
              <td />
            </tr>
          ))}</tfoot>
        </table>
      </div></div>
    </HubSection>
  );
};

const InvestmentsPanel: React.FC<{ ws: string | null }> = ({ ws }) => {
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
    <HubEmptyState variant="error" title="Investments could not be loaded"
      description={`${invError}. The portfolio figures are unknown, not zero.`}
      action={<Button size="sm" variant="outline" onClick={load}><RefreshCw className="h-4 w-4" />Retry</Button>} />
  );
  if (data === null) return <InlineLoader />;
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
    <div className="space-y-9">
      {(portfolios ?? []).map((portfolio, i) => (
        <HubSection key={portfolio.currency} icon={LineChart} title={portfolios.length > 1 ? `${portfolio.currency} investments` : 'Portfolio'} actions={i === 0 ? add : undefined}>
          <HubStatGrid>
            <HubStatTile label="Properties" value={String(portfolio.count)} help="Listings with an investment analysis in this currency." />
            <HubStatTile label="Invested" value={money(portfolio.total_invested, portfolio.currency)} help="Purchase price plus acquisition and renovation costs, added over the portfolio." />
            <HubStatTile label="Cash In" value={money(portfolio.cash_invested, portfolio.currency)} help="Your own money: the amount invested minus the loans." />
            <HubStatTile label="Annual NOI" value={money(portfolio.annual_noi, portfolio.currency)} help="A year of income after vacancy and operating costs, before loan payments." />
            <HubStatTile label="Cash Flow / Mo" value={money(portfolio.monthly_cash_flow, portfolio.currency)} help="Monthly income after vacancy, operating costs and loan payments." />
            <HubStatTile label="Blended Yield" value={portfolio.blended_net_yield_pct == null ? '—' : `${portfolio.blended_net_yield_pct}%`} help="Net yield over the whole portfolio." />
          </HubStatGrid>
        </HubSection>
      ))}
      <HubSection icon={Building2} title="By property" actions={portfolios?.length ? undefined : add}>
        <div className={TABLE}><div className="table-scroll">
          <table className="w-full min-w-[760px] text-base">
            <thead><tr>
              <th className="px-4 py-3 text-left">Property</th><th className="px-4 py-3 text-right">Total In</th><th className="px-4 py-3 text-right">Net Yield</th>
              <th className="px-4 py-3 text-right">Cap Rate</th><th className="px-4 py-3 text-right">Cash-on-Cash</th><th className="px-4 py-3 text-right">Cash Flow / Mo</th>
              <th className="w-12 px-2 py-3"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{investments.map((iv) => {
              const pct = (n?: number) => (n == null ? '—' : `${n}%`);
              const flow = iv.metrics?.monthly_cash_flow;
              return (
                <tr key={iv.id} className="border-t border-hairline hover:bg-surface-hover">
                  <td className="px-4 py-3 font-medium"><Link to={`/properties/${iv.property_id}`} className="block truncate hover:text-primary hover:underline">{iv.property?.title || 'Property'}</Link></td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{iv.metrics ? money(iv.metrics.total_investment, iv.currency) : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{pct(iv.metrics?.net_yield_pct)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{pct(iv.metrics?.cap_rate_pct)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{pct(iv.metrics?.cash_on_cash_pct)}</td>
                  <td className={`whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums ${flow != null && flow < 0 ? 'text-[hsl(var(--text-failed))]' : ''}`}>{flow == null ? '—' : money(flow, iv.currency)}</td>
                  <td className="px-2 py-3 text-right"><DeleteIconButton title="Delete investment analysis" confirmText={`Remove the investment analysis for ${iv.property?.title || 'this property'}? The listing itself is not affected.`} onDelete={() => realEstateService.deleteInvestment(ws as string, iv.property_id).then(load)} /></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div></div>
      </HubSection>
    </div>
  );
};
