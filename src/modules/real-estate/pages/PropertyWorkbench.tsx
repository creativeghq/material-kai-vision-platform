import React, { useId, useCallback, useEffect, useRef, useState } from 'react';
import { CustomFieldsPanel } from '@/components/business/custom-fields/CustomFieldsPanel';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { AssessmentPanel } from '@/components/features/assessment/AssessmentPanel';
import type { LucideIcon } from 'lucide-react';
import {
  Building2, ArrowLeft, Save, Globe, EyeOff, Upload, Star, Trash2, Copy, ExternalLink, Sparkles,
  FileText, UserPlus, Home, Tag, MapPin, Ruler, ListChecks, Zap, Loader2, ChevronLeft, ChevronRight,
  Contact, CalendarClock, Image as ImageIcon, Gavel, Check, X, FileSignature,
  KeyRound, Wrench, Receipt, LineChart, RotateCw, Layers, Gauge, MoreHorizontal, BedDouble, Bath, DoorOpen, Percent, ClipboardCheck,
} from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { sceneStudioService } from '@/services/sceneStudioService';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { InfoHint } from '@/components/core/ui/info-hint';
import { AddressMapLink } from '@/components/business/crm/AddressMapLink';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/core/ui/tabs';
import { HubEmptyState, HubRecordHero, HubHeroChip, HubSubViews, type HubHeroFact } from '@/components/core/hub';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import {
  realEstateService, isPublishBlocked,
  type Property, type PropertyPhoto, type PropertyInquiry, type PropertyViewing, type PropertyOffer,
  type Tenancy, type RentCharge, type MaintenanceWorkOrder, type LandlordStatement, type PropertySale,
  type InvestmentMetrics, type PropertyDocument, type OpenHouse, type TenancyInspection, DOC_TYPE_LABELS,
} from '../services/realEstateService';
import { ContractsSection } from '@/components/features/contracts/ContractsSection';
import { statusTone } from '@/utils/statusTone';
import { INSPECTION_TYPES, INSPECTION_CONDITIONS } from '../realEstateVocabulary';
import { PartySearchDropdown, partyColumns, partyRefOf } from '@/components/business/crm/PartySearchDropdown';
import { NewInvoiceDialog } from '@/modules/finance/components/NewInvoiceDialog';
import { CmaReportDialog } from '../components/CmaReportDialog';
import { ListingPerformancePanel } from '../components/ListingPerformancePanel';
import { KycPanel } from '../components/KycPanel';
import { ShortLetTab } from '../components/ShortLetTab';
import { PropertyCommercialCard } from '../components/PropertyCommercialCard';
import { PropertyProjectsCard } from '../components/PropertyProjectsCard';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/core/ui/dialog';
import { formatMoney } from '@/utils/decimal';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { MYDATA_EXEMPTION_CATEGORIES } from '@/lib/mydataExemptionCategories';
import { propertyName } from '@/utils/propertyLabel';

// Canonical tab trigger styling (design-system.md → Tabs): underline, icon+label gap.
const RE_TAB = 'flex items-center gap-2';

/**
 * Listing paperwork. `property_documents` had existed since the module shipped, was read by
 * get-property, and had no write path or UI — so it was permanently empty. The gap that mattered:
 * the GR publish gate hard-blocks on `energy_class` (ΠΕΑ) and `electronic_building_id`
 * (Ηλ. Ταυτότητα), both plain text fields, with nowhere to attach the certificate behind the claim.
 *
 * The bucket is private: the download link is a 1h signed URL minted per read and never persisted
 * (pipeline convention §7).
 */
const DocumentsTab: React.FC<{ ws: string | null; propertyId: string; canManage: boolean }> = ({ ws, propertyId, canManage }) => {
  const { toast } = useToast();
  const [docs, setDocs] = useState<PropertyDocument[] | null>(null);
  const [docType, setDocType] = useState('energy_certificate');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!ws) return;
    try { setDocs(await realEstateService.listDocuments(ws, propertyId)); } catch { setDocs([]); }
  }, [ws, propertyId]);
  useEffect(() => { void load(); }, [load]);

  const upload = async (file: File) => {
    if (!ws) return;
    setBusy(true);
    try { await realEstateService.uploadDocument(ws, propertyId, file, docType); await load(); toast({ title: 'Document uploaded' }); }
    catch (e) { toast({ title: 'Upload failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const remove = async (docId: string) => {
    if (!ws) return;
    try { await realEstateService.deleteDocument(ws, docId); await load(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (docs === null) return <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">Loading…</div>;
  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <select className="h-9 rounded-md border bg-background px-2 text-sm" value={docType} onChange={(e) => setDocType(e.target.value)}>
            {Object.entries(DOC_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input ref={fileRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
          <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />} Upload document
          </Button>
          <span className="text-[11px] text-muted-foreground">Private — links expire after an hour.</span>
        </div>
      )}
      {docs.length === 0 ? (
        <div className="dashboard-card">
          <HubEmptyState
            icon={FileText}
            title="No documents yet"
            description="Attach the ΠΕΑ, the electronic building ID, the title deed and the agency agreement — stored privately, links expire after an hour."
            action={canManage ? (
              <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
                <Upload className="mr-1 h-4 w-4" /> Upload document
              </Button>
            ) : undefined}
          />
        </div>
      ) : (
        <Card><CardContent className="p-0"><div className="divide-y divide-border">
          {docs.map((d) => (
            <div key={d.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">{d.title || 'Document'}</span>
              <span className="text-xs text-muted-foreground">{DOC_TYPE_LABELS[d.doc_type] ?? d.doc_type}</span>
              <span className="ml-auto text-xs text-muted-foreground">{formatDate(d.created_at)}</span>
              {d.url && <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary"><a href={d.url} target="_blank" rel="noreferrer"><ExternalLink className="mr-1 h-3 w-3" /> Open</a></Button>}
              {canManage && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => remove(d.id)}><Trash2 className="h-3 w-3" /></Button>}
            </div>
          ))}
        </div></CardContent></Card>
      )}
    </div>
  );
};

import { ListingSocialPostsCard } from '@/modules/real-estate/components/ListingSocialPostsCard';
import { PROPERTY_TYPES } from '../realEstateVocabulary'; // one source (#391)
const TRANSACTION_TYPES = ['sale', 'rent', 'short_let', 'business_transfer', 'auction'];
const LISTING_STATUSES = ['draft', 'active', 'under_offer', 'sold', 'rented', 'withdrawn', 'archived'];
const ENERGY_CLASSES = ['A+', 'A', 'B+', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const CONSTRUCTION = ['', 'new', 'under_construction', 'resale', 'renovated'];

// Amenity boolean fields (Spitogatos-aligned) rendered as a checkbox grid.
const AMENITIES: readonly (readonly [string, string])[] = [
  ['elevator', 'Elevator'], ['storage', 'Storage'], ['fireplace', 'Fireplace'], ['garden', 'Garden'],
  ['pool', 'Pool'], ['has_view', 'View'], ['air_conditioning', 'A/C'], ['underfloor_heating', 'Underfloor heating'],
  ['solar_heater', 'Solar heater'], ['security_door', 'Security door'], ['double_glazing', 'Double glazing'],
  ['screens', 'Screens (σήτες)'], ['awning', 'Awnings (τέντες)'], ['alarm', 'Alarm'], ['night_current', 'Night rate'],
  ['pets_allowed', 'Pets allowed'], ['is_new_development', 'New development'],
];

const FORM_FIELDS = [
  // basics
  // `vendor_company_id` alongside its twin (#376): a vendor is a company as often as a person in
  // Greek property, and FORM_FIELDS is the allowlist the payload is built from — a column missing
  // here is silently dropped on save, which is how the company side would have stayed empty.
  'title', 'reference_code', 'property_type', 'subtype', 'transaction_type', 'listing_status', 'open_for_all',
  'vendor_contact_id', 'vendor_company_id',
  // pricing
  'price', 'currency', 'price_period', 'price_on_request', 'common_charges', 'previous_price',
  // location
  'country_code', 'region', 'prefecture', 'municipality', 'town', 'postcode', 'address', 'street_number', 'hide_exact_address', 'lat', 'lng',
  // energy & legal
  'energy_class', 'electronic_building_id', 'atak', 'heating_type', 'heating_medium', 'short_term_rental_license', 'land_use',
  // residential physical
  'bedrooms', 'rooms', 'bathrooms', 'wc', 'kitchens', 'living_rooms', 'area_built', 'area_plot', 'floor', 'floors_total',
  'levels', 'year_built', 'year_renovated', 'condition', 'furnished', 'orientation', 'parking_spaces', 'parking_type', 'balcony_area',
  // amenities
  ...AMENITIES.map(([k]) => k), 'open_parking_spots', 'closed_parking_spots', 'construction_status', 'view_types', 'suitable_for',
  // commercial / business
  'gross_area', 'net_area', 'frontage', 'ceiling_height', 'floors_included', 'wc_count', 'storefront_windows',
  'loading_dock', 'goods_lift', 'three_phase_power', 'power_capacity_kva', 'fire_safety_cert', 'accessibility_amea',
  'current_use', 'permitted_use', 'operating_license', 'occupancy_status', 'current_rent', 'cap_rate', 'lease_expiry', 'remaining_lease_term',
  'key_money', 'business_type', 'annual_turnover', 'staff_count', 'inventory_included', 'reason_for_sale',
  // land / plot
  'plot_area', 'buildable', 'building_coefficient', 'coverage_ratio', 'max_building_height', 'allowed_floors',
  'inside_city_plan', 'within_settlement', 'frontage_to_road', 'road_access', 'slope', 'corner_plot',
  'distance_to_sea', 'existing_structures', 'utilities_available', 'legal_clearances',
  // short-let
  'max_guests', 'bed_config', 'min_stay_nights', 'check_in_time', 'check_out_time', 'cleaning_fee', 'deposit',
  'instant_book', 'cancellation_policy', 'house_rules', 'smoking_allowed', 'events_allowed',
  // content & agent
  'features', 'amenities', 'description_i18n', 'virtual_tour_url', 'video_url', 'walkthrough_floor_plan_id', 'agent_name', 'agent_phone', 'agent_email', 'agent_website',
] as const;

const ARRAY_FIELDS = new Set(['features', 'amenities', 'utilities_available', 'legal_clearances', 'view_types', 'suitable_for']);

const STEPS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'basics', label: 'Basics', icon: Home },
  { id: 'pricing', label: 'Pricing', icon: Tag },
  { id: 'location', label: 'Location', icon: MapPin },
  { id: 'details', label: 'Details', icon: Ruler },
  { id: 'amenities', label: 'Amenities', icon: ListChecks },
  { id: 'energy', label: 'Energy & Legal', icon: Zap },
  { id: 'content', label: 'Content & Agent', icon: Contact },
];

export default function PropertyWorkbench() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams(); // deep-linkable tab (?tab=lettings|investment|…) from the global Add flows
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { can } = usePermissions();
  const { isModuleAvailable } = useEntitlements();
  const pmEnabled = isModuleAvailable('real-estate-management');   // Property Management add-on
  const investEnabled = isModuleAvailable('real-estate-investments'); // Investments add-on
  const { toast } = useToast();
  const navigate = useNavigate();
  const canManage = can('realestate.listings.manage');

  const [property, setProperty] = useState<Property | null>(null);
  const [canEdit, setCanEdit] = useState(true);
  const [cmaOpen, setCmaOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [photos, setPhotos] = useState<PropertyPhoto[]>([]);
  const [inquiries, setInquiries] = useState<PropertyInquiry[]>([]);
  const [viewings, setViewings] = useState<PropertyViewing[]>([]);
  const [form, setForm] = useState<Record<string, any>>({});
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newViewingAt, setNewViewingAt] = useState('');
  const [openHouses, setOpenHouses] = useState<OpenHouse[]>([]);
  const [newOpenHouseAt, setNewOpenHouseAt] = useState('');
  const [newOpenHouseNote, setNewOpenHouseNote] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const ws = activeWorkspaceId;
  const [rooms3d, setRooms3d] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!ws) return;
    let alive = true;
    void sceneStudioService.walkable(ws).then((r) => { if (alive) setRooms3d(r); }).catch(() => { if (alive) setRooms3d([]); });
    return () => { alive = false; };
  }, [ws]);

  const load = useCallback(async () => {
    if (!ws || !id) return;
    try {
      const r = await realEstateService.getProperty(ws, id);
      setProperty(r.property); setCanEdit(r.can_edit !== false); setPhotos(r.photos); setInquiries(r.inquiries); setViewings(r.viewings);
      setOpenHouses(r.open_houses ?? []);
      const f: Record<string, any> = {};
      for (const k of FORM_FIELDS) f[k] = ARRAY_FIELDS.has(k) ? (r.property[k] ?? []).join(', ') : r.property[k];
      f.description_en = r.property.description_i18n?.en ?? '';
      f.description_el = r.property.description_i18n?.el ?? '';
      setForm(f);
    } catch (e) { toast({ title: 'Failed to load listing', description: (e as Error).message, variant: 'destructive' }); }
  }, [ws, id, toast]);

  useEffect(() => { void load(); }, [load]);

  const coverPath = (photos.find((p) => p.is_cover) ?? photos[0])?.storage_path ?? null;
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!coverPath) { setCoverUrl(null); return; }
    let alive = true;
    import('@/integrations/supabase/client').then(({ supabase }) =>
      supabase.storage.from('property-media').createSignedUrl(coverPath, 3600)
        .then(({ data }) => { if (alive) setCoverUrl(data?.signedUrl ?? null); }));
    return () => { alive = false; };
  }, [coverPath]);

  const set = (k: string, v: any) => setForm((p) => ({ ...p, [k]: v }));

  const save = async () => {
    if (!ws) return;
    setSaving(true);
    try {
      const payload: Record<string, any> = {};
      for (const k of FORM_FIELDS) {
        if (k === 'description_i18n') continue;
        if (ARRAY_FIELDS.has(k)) { payload[k] = String(form[k] ?? '').split(',').map((s) => s.trim()).filter(Boolean); continue; }
        payload[k] = form[k] === '' ? null : form[k];
      }
      payload.description_i18n = { en: form.description_en || undefined, el: form.description_el || undefined };
      const updated = await realEstateService.updateProperty(ws, id, payload);
      setProperty(updated);
      toast({ title: 'Saved' });
    } catch (e) { toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  const publish = async () => {
    if (!ws) return;
    setBusy(true);
    try {
      const { property: p, warnings } = await realEstateService.publishProperty(ws, id);
      setProperty(p);
      toast({ title: 'Published', description: warnings.length ? `Warnings: ${warnings.join(', ')}` : 'Listing is now live.' });
    } catch (e) {
      if (isPublishBlocked(e)) toast({ title: 'Cannot publish yet', description: `Missing: ${e.errors.join(', ')}`, variant: 'destructive' });
      else toast({ title: 'Publish failed', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const unpublish = async () => {
    if (!ws) return;
    setBusy(true);
    try { setProperty(await realEstateService.unpublishProperty(ws, id)); toast({ title: 'Unpublished' }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const del = async () => {
    if (!ws) return;
    setBusy(true);
    try { await realEstateService.deleteProperty(ws, id); toast({ title: 'Listing deleted' }); navigate('/properties'); }
    catch (e) { toast({ title: 'Could not delete', description: (e as Error).message, variant: 'destructive' }); setBusy(false); }
  };

  /** Swap one photo with its neighbour and persist the whole order. `reorder-photos` takes the
   *  full id list and rewrites sort_order from it, so sending the swapped array is the whole
   *  operation — there is no per-photo index to keep in step. */
  const movePhoto = async (index: number, delta: -1 | 1) => {
    if (!ws) return;
    const to = index + delta;
    if (to < 0 || to >= photos.length) return;
    const next = [...photos];
    [next[index], next[to]] = [next[to], next[index]];
    setPhotos(next); // optimistic: the grid must not lurch back before the round trip lands
    setBusy(true);
    try { await realEstateService.reorderPhotos(ws, next.map((p) => p.id)); await load(); }
    catch (err) { toast({ title: 'Could not reorder', description: (err as Error).message, variant: 'destructive' }); await load(); }
    finally { setBusy(false); }
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); if (!ws || !files.length) return;
    setBusy(true);
    try { for (const f of files) await realEstateService.uploadPhoto(ws, id, f); await load(); toast({ title: `Added ${files.length} photo(s)` }); }
    catch (err) { toast({ title: 'Upload failed', description: (err as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const copyPublicLink = () => {
    const url = `${window.location.origin}/p/${property?.public_listing_token}`;
    void navigator.clipboard.writeText(url); toast({ title: 'Public link copied' });
  };

  // Loading state — header + centered spinner (matches Finance/CRM), never a full-page skeleton block.
  if (wsLoading || !property) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={Building2} title="Listing" subtitle="Loading…" />
        <div className="flex h-[calc(100vh-200px)] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      </div>
    );
  }

  // Edits require the listings-manage capability AND ownership (own listing or broker). An estate
  // agent viewing an "open for all" listing they don't own gets a read-only view.
  const editable = canManage && canEdit;

  const isGRbuilding = ['EL', 'GR'].includes(String(form.country_code ?? '').toUpperCase());
  const cat = form.property_type;
  const isResidential = cat === 'residential' || cat === 'other';
  const isCommercial = cat === 'commercial';
  const isLand = cat === 'land';
  const isShortLet = form.transaction_type === 'short_let';
  const isBusinessSale = form.transaction_type === 'business_transfer';
  const isRental = form.transaction_type === 'rent' || form.listing_status === 'rented';
  // The tabs actually rendered below. Kept next to the value passed to <Tabs> so the two cannot
  // drift: a conditional trigger added without a matching entry here would silently reintroduce
  // the blank-page state this exists to prevent.
  const availableTabs = [
    'overview', 'media', 'inquiries', 'offers', 'viewings', 'documents', 'performance',
    ...(isShortLet ? ['shortlet'] : []),
    ...(canManage && isRental && pmEnabled ? ['lettings'] : []),
    ...(canManage && investEnabled ? ['investment'] : []),
    ...(canManage ? ['transaction'] : []),
    // Gated on the permission, not the module: the pane itself carries the ModuleTabGate, so a
    // workspace without the add-on sees what it is missing rather than a tab that is not there.
    ...(canManage ? ['assessment'] : []),
  ];
  const requestedTab = sp.get('tab') || 'overview';
  const activeTab = availableTabs.includes(requestedTab) ? requestedTab : 'overview';

  const humanize = (v: unknown) => String(v ?? '').replace(/_/g, ' ');
  const area = property.area_built ?? property.gross_area ?? property.plot_area ?? null;
  const place = [property.town, property.municipality || property.region].filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const heroFacts: HubHeroFact[] = [
    { icon: MapPin, label: 'Location', value: place || '—' },
    ...(area ? [{ icon: Ruler, label: 'Area', value: `${area} m²` }] : []),
    ...(property.bedrooms ? [{ icon: BedDouble, label: 'Bedrooms', value: property.bedrooms }] : []),
    ...(property.bathrooms ? [{ icon: Bath, label: 'Bathrooms', value: property.bathrooms }] : []),
    ...(property.energy_class ? [{ icon: Zap, label: 'Energy', value: property.energy_class }] : []),
    { icon: Contact, label: 'Leads', value: inquiries.length, hint: `${viewings.length} ${viewings.length === 1 ? 'viewing' : 'viewings'}` },
  ];
  const heroPrice = property.price_on_request
    ? 'Price on Request'
    : property.price
      ? `${offerMoney(Number(property.price), property.currency)}${isRental && property.price_period ? ` / ${property.price_period}` : ''}`
      : undefined;
  const heroDescription: string | null = property.description_i18n?.en || property.description_i18n?.el || null;
  const openTab = (v: string) => setSp((p) => { const n = new URLSearchParams(p); n.set('tab', v); n.delete('view'); return n; }, { replace: true });

  const publicUrl = property.public_listing_token ? `${window.location.origin}/p/${property.public_listing_token}` : null;
  const stepId = STEPS[step].id;

  return (
    <div className="min-h-screen">
      <PageHeader recordTitle icon={Building2} title={propertyName({ title: property.title, address: property.address })} subtitle={property.reference_code ? `#${property.reference_code}` : 'Listing workbench'}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => navigate('/properties')}><ArrowLeft className="mr-1 h-4 w-4" /> Portfolio</Button>
            {editable && (property.is_public
              ? <Button variant="outline" size="sm" onClick={unpublish} disabled={busy}><EyeOff className="mr-1 h-4 w-4" /> Unpublish</Button>
              : <Button size="sm" onClick={publish} disabled={busy}><Globe className="mr-1 h-4 w-4" /> Publish</Button>)}
            {editable && <Button size="sm" onClick={save} disabled={saving}><Save className="mr-1 h-4 w-4" /> {saving ? 'Saving…' : 'Save'}</Button>}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={busy} onSelect={async () => {
                  setBusy(true);
                  try { const r = await realEstateService.generateBrochure(id); if (r.pdf_url) window.open(r.pdf_url, '_blank'); toast({ title: 'Brochure ready', description: `${r.page_count} page(s)` }); }
                  catch (e) { toast({ title: 'Brochure failed', description: (e as Error).message, variant: 'destructive' }); }
                  finally { setBusy(false); }
                }}><FileText className="mr-2 h-4 w-4" /> Brochure</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setCmaOpen(true)}><LineChart className="mr-2 h-4 w-4" /> CMA report</DropdownMenuItem>
                {/* Reuse this listing's shape — type, condition, features, boilerplate copy (#322). */}
                {editable && <DropdownMenuItem onSelect={() => setSaveTemplateOpen(true)}><Layers className="mr-2 h-4 w-4" /> Save as template</DropdownMenuItem>}
                {editable && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={busy} onSelect={() => setDelOpen(true)}><Trash2 className="mr-2 h-4 w-4" /> Delete listing</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        } />

      <div className="p-3 sm:p-6">
        {publicUrl && property.is_public && (
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-2 text-sm">
            <Globe className="h-4 w-4 text-emerald-700 dark:text-emerald-500" /> <span className="text-muted-foreground">Live at</span>
            <code className="truncate text-xs">{publicUrl}</code>
            <Button variant="ghost" size="sm" className="ml-auto" onClick={copyPublicLink}><Copy className="mr-1 h-3.5 w-3.5" /> Copy</Button>
            <Button asChild variant="ghost" size="sm"><a href={publicUrl} target="_blank" rel="noreferrer"><ExternalLink className="mr-1 h-3.5 w-3.5" /> Open</a></Button>
          </div>
        )}

        {/* `?tab=` is deep-linked from the global "Add tenancy"/"Add investment" flows, but three
            of these tabs are conditional. Requesting one that is not rendered — e.g. Add tenancy
            on a SALE listing, since PropertySelect lists every property — left Radix with a value
            matching no trigger and no content: a blank page with no tab selected and no error
            Clamping to the tabs actually present covers every conditional
            tab, not just lettings, and keeps the deep link working whenever it is legitimate. */}
        <Tabs value={activeTab} onValueChange={openTab}>
          <TabsList className="mb-4 w-full justify-start gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsTrigger value="overview" className={RE_TAB}><Home className="h-4 w-4" /> Overview</TabsTrigger>
            <TabsTrigger value="media" className={RE_TAB}><ImageIcon className="h-4 w-4" /> Media {photos.length > 0 && <Badge className="ml-0.5 border-0 bg-primary/15 text-[10px]">{photos.length}</Badge>}</TabsTrigger>
            <TabsTrigger value="inquiries" className={RE_TAB}><Contact className="h-4 w-4" /> Leads {inquiries.length > 0 && <Badge className="ml-0.5 border-0 bg-primary/15 text-[10px]">{inquiries.length}</Badge>}</TabsTrigger>
            <TabsTrigger value="offers" className={RE_TAB}><Gavel className="h-4 w-4" /> Offers</TabsTrigger>
            <TabsTrigger value="viewings" className={RE_TAB}><CalendarClock className="h-4 w-4" /> Viewings {viewings.length > 0 && <Badge className="ml-0.5 border-0 bg-primary/15 text-[10px]">{viewings.length}</Badge>}</TabsTrigger>
            <TabsTrigger value="documents" className={RE_TAB}><FileText className="h-4 w-4" /> Documents</TabsTrigger>
            <TabsTrigger value="performance" className={RE_TAB}><LineChart className="h-4 w-4" /> Performance</TabsTrigger>
            {isShortLet && <TabsTrigger value="shortlet" className={RE_TAB}><CalendarClock className="h-4 w-4" /> Short-let</TabsTrigger>}
            {canManage && isRental && pmEnabled && <TabsTrigger value="lettings" className={RE_TAB}><KeyRound className="h-4 w-4" /> Lettings</TabsTrigger>}
            {canManage && investEnabled && <TabsTrigger value="investment" className={RE_TAB}><LineChart className="h-4 w-4" /> Investment</TabsTrigger>}
            {canManage && <TabsTrigger value="transaction" className={RE_TAB}><FileSignature className="h-4 w-4" /> Transaction</TabsTrigger>}
            {canManage && <TabsTrigger value="assessment" className={RE_TAB}><Gauge className="h-4 w-4" /> AI Assessment</TabsTrigger>}
          </TabsList>

          {/* ── AI Assessment ── */}
          {canManage && (
            <TabsContent value="assessment" className="space-y-4">
              <ModuleTabGate
                moduleSlug="real-estate-assessment"
                moduleName="AI Assessment — Real Estate"
                blurb="Ask why this listing is not moving, and what to fix first."
              >
                <AssessmentPanel
                  subject="real_estate"
                  subjectId={property.id}
                  canRun={canManage}
                  subjectName={property.title || property.reference_code || 'This listing'}
                />
              </ModuleTabGate>
            </TabsContent>
          )}

          {/* ── Overview / multi-step edit form ── */}
          <TabsContent value="overview" className="space-y-4">
            <HubRecordHero
              imageUrl={coverUrl}
              placeholder={<div className="flex flex-col items-center gap-2 text-sm"><ImageIcon className="h-8 w-8" />No photos yet</div>}
              badges={<>
                <HubHeroChip>{property.is_public ? <><Globe className="h-3 w-3" /> Live</> : 'Not published'}</HubHeroChip>
                <HubHeroChip>{humanize(property.listing_status)}</HubHeroChip>
                <HubHeroChip>{humanize(property.transaction_type)}</HubHeroChip>
                {property.subtype && <HubHeroChip>{property.subtype}</HubHeroChip>}
              </>}
              headline={heroPrice}
              description={heroDescription}
              facts={heroFacts}
              actions={
                <Button variant="secondary" size="sm" className="h-8 border-white/30 bg-black/50 text-white hover:bg-black/70" onClick={() => openTab('media')}>
                  <ImageIcon className="mr-1.5 h-3.5 w-3.5" /> {photos.length > 0 ? `${photos.length} photos` : 'Add photos'}
                </Button>
              }
            />

            {canManage && !canEdit && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                <EyeOff className="h-3.5 w-3.5" /> This listing belongs to another agent (shared “open for all”) — read-only.
              </div>
            )}
            {!property.is_public && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-2 text-xs text-muted-foreground">
                <Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-800 dark:text-amber-500" />
                <span><span className="font-medium text-foreground">To publish{isGRbuilding ? ' in Greece' : ''}:</span>{' '}
                  title/description + price{isShortLet ? ', short-let licence (ΑΜΑ)' : isLand ? ', land use / zoning' : ', energy class + Electronic Building ID'}
                  {isGRbuilding ? ' are required.' : ' are recommended.'}</span>
              </div>
            )}

            {/* What has been bought, sold and spent ON this building — the read side of
                `orders.property_id` / `supplier_bills.property_id`. Renders nothing until
                something is linked, and the linking happens on the order or the expense, so this
                never asks the agent to do anything. Not gated on `canManage`: an agent who can see
                the listing can see what it cost, and the RPC is SECURITY INVOKER, so the real
                boundary is each table's own RLS rather than this condition. */}
            <div className="grid items-start gap-4 empty:hidden lg:grid-cols-2">
            <PropertyCommercialCard propertyId={id} />

            {/* The read side of `projects.property_id` — the picker that writes it is on the
                project's Overview tab, so until now the link only worked in one direction.
                Same rule as the card above: renders nothing until something is linked. */}
            <PropertyProjectsCard propertyId={id} />
            </div>

            {id && <CustomFieldsPanel recordType="property" recordId={id} record={property as unknown as Record<string, unknown>} placement="all" asCard canEdit={canManage} />}

            {/* Form sections as a side rail beside the fields. */}
            <Tabs value={stepId} onValueChange={(v) => setStep(Math.max(0, STEPS.findIndex((x) => x.id === v)))} orientation="vertical" className="flex flex-col gap-4 lg:flex-row lg:items-start">
              <TabsList aria-label="Listing sections" className="section-rail flex h-auto w-full shrink-0 flex-row flex-wrap gap-1 bg-transparent p-0 lg:w-56 lg:flex-col lg:flex-nowrap">
                {STEPS.map((s, i) => {
                  const Icon = s.icon;
                  return (
                    <TabsTrigger key={s.id} value={s.id} className="w-full justify-start">
                      <Icon className="mr-2 h-4 w-4" /> {s.label}
                      <span className="ml-auto pl-2 text-[11px] tabular-nums text-muted-foreground">{i + 1}</span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>

              <div className="min-w-0 flex-1 space-y-4">
            {/* Step content */}
            {stepId === 'basics' && (
              <FormSection title="Classification" icon={Home}>
                <F label="Title"><Input value={form.title ?? ''} onChange={(e) => set('title', e.target.value)} /></F>
                <F label="Reference Code"><Input value={form.reference_code ?? ''} onChange={(e) => set('reference_code', e.target.value)} /></F>
                <F label="Category"><Sel value={form.property_type} opts={PROPERTY_TYPES} onChange={(v) => set('property_type', v)} /></F>
                <F label="Subtype"><Input value={form.subtype ?? ''} onChange={(e) => set('subtype', e.target.value)} placeholder="apartment, warehouse, plot…" /></F>
                <F label="Transaction"><Sel value={form.transaction_type} opts={TRANSACTION_TYPES} onChange={(v) => set('transaction_type', v)} /></F>
                <F label="Status"><Sel value={form.listing_status} opts={LISTING_STATUSES} onChange={(v) => set('listing_status', v)} /></F>
                <F label="Vendor / Owner (CRM)" wide>
                  <PartySearchDropdown
                    value={partyRefOf(form.vendor_company_id, form.vendor_contact_id)}
                    onSelect={(party) => {
                      // Both halves together: setting one without clearing the other trips
                      // `properties_vendor_one_party` with a raw 23514 the operator cannot act on.
                      const cols = partyColumns('vendor_company_id', 'vendor_contact_id', party);
                      set('vendor_company_id', cols.vendor_company_id);
                      set('vendor_contact_id', cols.vendor_contact_id);
                    }}
                    placeholder="Link the seller/owner — a company or a person…"
                  />
                </F>
                <Chk label="Open for all agents (visible to the whole team)" checked={!!form.open_for_all} onChange={(v) => set('open_for_all', v)} />
              </FormSection>
            )}

            {stepId === 'pricing' && (
              <FormSection title="Pricing" icon={Tag}>
                <F label="Price"><NumInput v={form.price} on={(x) => set('price', x)} /></F>
                <F label="Currency"><Input value={form.currency ?? 'EUR'} onChange={(e) => set('currency', e.target.value)} /></F>
                <F label="Period (Rent)"><Input value={form.price_period ?? ''} onChange={(e) => set('price_period', e.target.value)} placeholder="month, year…" /></F>
                <F label="Previous price (was)"><NumInput v={form.previous_price} on={(x) => set('previous_price', x)} /></F>
                <F label="Common Charges"><NumInput v={form.common_charges} on={(x) => set('common_charges', x)} /></F>
                <Chk label="Price on Request" checked={!!form.price_on_request} onChange={(v) => set('price_on_request', v)} />
              </FormSection>
            )}

            {stepId === 'location' && (
              <FormSection
                title="Location"
                icon={MapPin}
                action={(
                  <AddressMapLink
                    address={{
                      street: form.address as string | null,
                      street_number: form.street_number as string | null,
                      postal_code: form.postcode as string | null,
                      city: (form.town || form.municipality) as string | null,
                      state: form.prefecture as string | null,
                      country_code: form.country_code as string | null,
                    }}
                    lat={form.lat as number | null}
                    lng={form.lng as number | null}
                    variant="button"
                    label="Map"
                  />
                )}
              >
                <F label="Country Code"><Input value={form.country_code ?? ''} onChange={(e) => set('country_code', e.target.value.toUpperCase())} placeholder="EL, GR, ES…" /></F>
                <F label="Region"><Input value={form.region ?? ''} onChange={(e) => set('region', e.target.value)} /></F>
                <F label="Prefecture (Νομός)"><Input value={form.prefecture ?? ''} onChange={(e) => set('prefecture', e.target.value)} /></F>
                <F label="Municipality (Δήμος)"><Input value={form.municipality ?? ''} onChange={(e) => set('municipality', e.target.value)} /></F>
                <F label="Town"><Input value={form.town ?? ''} onChange={(e) => set('town', e.target.value)} /></F>
                <F label="Postcode"><Input value={form.postcode ?? ''} onChange={(e) => set('postcode', e.target.value)} /></F>
                <F label="Address"><Input value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} /></F>
                <F label="Street Number"><Input value={form.street_number ?? ''} onChange={(e) => set('street_number', e.target.value)} /></F>
                <F label="Latitude"><NumInput v={form.lat} on={(x) => set('lat', x)} /></F>
                <F label="Longitude"><NumInput v={form.lng} on={(x) => set('lng', x)} /></F>
                <Chk label="Hide exact address publicly" checked={!!form.hide_exact_address} onChange={(v) => set('hide_exact_address', v)} />
              </FormSection>
            )}

            {stepId === 'details' && (
              <>
                {isResidential && (
                  <FormSection title="Physical" icon={Ruler}>
                    <F label="Bedrooms"><NumInput v={form.bedrooms} on={(x) => set('bedrooms', x)} /></F>
                    <F label="Rooms (Total)"><NumInput v={form.rooms} on={(x) => set('rooms', x)} /></F>
                    <F label="Bathrooms"><NumInput v={form.bathrooms} on={(x) => set('bathrooms', x)} /></F>
                    <F label="WC"><NumInput v={form.wc} on={(x) => set('wc', x)} /></F>
                    <F label="Kitchens"><NumInput v={form.kitchens} on={(x) => set('kitchens', x)} /></F>
                    <F label="Living Rooms"><NumInput v={form.living_rooms} on={(x) => set('living_rooms', x)} /></F>
                    <F label="Built Area (m²)"><NumInput v={form.area_built} on={(x) => set('area_built', x)} /></F>
                    <F label="Plot Area (m²)"><NumInput v={form.area_plot} on={(x) => set('area_plot', x)} /></F>
                    <F label="Floor"><Input value={form.floor ?? ''} onChange={(e) => set('floor', e.target.value)} placeholder="ground, 2, penthouse…" /></F>
                    <F label="Floors Total"><NumInput v={form.floors_total} on={(x) => set('floors_total', x)} /></F>
                    <F label="Levels"><NumInput v={form.levels} on={(x) => set('levels', x)} /></F>
                    <F label="Year Built"><NumInput v={form.year_built} on={(x) => set('year_built', x)} /></F>
                    <F label="Year Renovated"><NumInput v={form.year_renovated} on={(x) => set('year_renovated', x)} /></F>
                    <F label="Condition"><Input value={form.condition ?? ''} onChange={(e) => set('condition', e.target.value)} placeholder="new / good / needs renovation" /></F>
                    <F label="Orientation"><Input value={form.orientation ?? ''} onChange={(e) => set('orientation', e.target.value)} placeholder="south, east…" /></F>
                    <F label="Furnished"><Input value={form.furnished ?? ''} onChange={(e) => set('furnished', e.target.value)} placeholder="yes / no / partial" /></F>
                    <F label="Balcony Area (m²)"><NumInput v={form.balcony_area} on={(x) => set('balcony_area', x)} /></F>
                  </FormSection>
                )}
                {isCommercial && (
                  <FormSection title="Commercial / Business" icon={Building2}>
                    <F label="Gross Area (m²)"><NumInput v={form.gross_area} on={(x) => set('gross_area', x)} /></F>
                    <F label="Net / Usable Area (m²)"><NumInput v={form.net_area} on={(x) => set('net_area', x)} /></F>
                    <F label="Frontage / πρόσοψη (m)"><NumInput v={form.frontage} on={(x) => set('frontage', x)} /></F>
                    <F label="Ceiling Height (m)"><NumInput v={form.ceiling_height} on={(x) => set('ceiling_height', x)} /></F>
                    <F label="Floors Included"><NumInput v={form.floors_included} on={(x) => set('floors_included', x)} /></F>
                    <F label="WC count"><NumInput v={form.wc_count} on={(x) => set('wc_count', x)} /></F>
                    <F label="Permitted Use / χρήση γης"><Input value={form.permitted_use ?? ''} onChange={(e) => set('permitted_use', e.target.value)} /></F>
                    <F label="Current Use"><Input value={form.current_use ?? ''} onChange={(e) => set('current_use', e.target.value)} /></F>
                    <F label="Operating Licence"><Input value={form.operating_license ?? ''} onChange={(e) => set('operating_license', e.target.value)} /></F>
                    <F label="Power Capacity (kVA)"><NumInput v={form.power_capacity_kva} on={(x) => set('power_capacity_kva', x)} /></F>
                    <F label="Occupancy Status"><Input value={form.occupancy_status ?? ''} onChange={(e) => set('occupancy_status', e.target.value)} placeholder="vacant / tenanted" /></F>
                    <F label="Current Rent"><NumInput v={form.current_rent} on={(x) => set('current_rent', x)} /></F>
                    <F label="Yield / Cap Rate (%)"><NumInput v={form.cap_rate} on={(x) => set('cap_rate', x)} /></F>
                    <F label="Lease Expiry"><Input type="date" value={form.lease_expiry ?? ''} onChange={(e) => set('lease_expiry', e.target.value)} /></F>
                    <ChkGrid items={[['three_phase_power', 'Three-phase (τριφασικό)'], ['storefront_windows', 'Storefront (βιτρίνα)'], ['loading_dock', 'Loading dock'], ['goods_lift', 'Goods lift'], ['fire_safety_cert', 'Fire-safety cert'], ['accessibility_amea', 'Accessibility (ΑμεΑ)']]} form={form} set={set} />
                  </FormSection>
                )}
                {isBusinessSale && (
                  <FormSection title="Business for Sale (Going Concern)" icon={Tag}>
                    <F label="Key Money / αέρας"><NumInput v={form.key_money} on={(x) => set('key_money', x)} /></F>
                    <F label="Business Type"><Input value={form.business_type ?? ''} onChange={(e) => set('business_type', e.target.value)} /></F>
                    <F label="Annual Turnover"><NumInput v={form.annual_turnover} on={(x) => set('annual_turnover', x)} /></F>
                    <F label="Staff Count"><NumInput v={form.staff_count} on={(x) => set('staff_count', x)} /></F>
                    <Chk label="Inventory Included" checked={!!form.inventory_included} onChange={(v) => set('inventory_included', v)} />
                    <F label="Reason for Sale" wide><Input value={form.reason_for_sale ?? ''} onChange={(e) => set('reason_for_sale', e.target.value)} /></F>
                  </FormSection>
                )}
                {isLand && (
                  <FormSection title="Land / Plot" icon={Ruler}>
                    <F label="Plot Area (m²)"><NumInput v={form.plot_area} on={(x) => set('plot_area', x)} /></F>
                    <F label="Building Coefficient (ΣΔ)"><NumInput v={form.building_coefficient} on={(x) => set('building_coefficient', x)} /></F>
                    <F label="Coverage Ratio"><NumInput v={form.coverage_ratio} on={(x) => set('coverage_ratio', x)} /></F>
                    <F label="Max Building Height (m)"><NumInput v={form.max_building_height} on={(x) => set('max_building_height', x)} /></F>
                    <F label="Allowed Floors"><NumInput v={form.allowed_floors} on={(x) => set('allowed_floors', x)} /></F>
                    <F label="Land Use / Zoning"><Input value={form.land_use ?? ''} onChange={(e) => set('land_use', e.target.value)} /></F>
                    <F label="Road Frontage (m)"><NumInput v={form.frontage_to_road} on={(x) => set('frontage_to_road', x)} /></F>
                    <F label="Distance to Sea (m)"><NumInput v={form.distance_to_sea} on={(x) => set('distance_to_sea', x)} /></F>
                    <F label="Slope / Terrain"><Input value={form.slope ?? ''} onChange={(e) => set('slope', e.target.value)} /></F>
                    <ChkGrid items={[['buildable', 'Buildable (άρτιο)'], ['inside_city_plan', 'Inside city plan'], ['within_settlement', 'Within settlement'], ['road_access', 'Road access'], ['corner_plot', 'Corner plot']]} form={form} set={set} />
                    <F label="Utilities Available (Comma)" wide><Input value={form.utilities_available ?? ''} onChange={(e) => set('utilities_available', e.target.value)} placeholder="water, electricity, sewage, gas" /></F>
                    <F label="Legal Clearances (Comma)" wide><Input value={form.legal_clearances ?? ''} onChange={(e) => set('legal_clearances', e.target.value)} placeholder="topographic, forestry, archaeological" /></F>
                    <F label="Existing Structures" wide><Input value={form.existing_structures ?? ''} onChange={(e) => set('existing_structures', e.target.value)} /></F>
                  </FormSection>
                )}
                {isShortLet && (
                  <FormSection title="Short-let" icon={CalendarClock}>
                    <F label="Licence (ΑΜΑ)"><Input value={form.short_term_rental_license ?? ''} onChange={(e) => set('short_term_rental_license', e.target.value)} /></F>
                    <F label="Max Guests"><NumInput v={form.max_guests} on={(x) => set('max_guests', x)} /></F>
                    <F label="Bed Config"><Input value={form.bed_config ?? ''} onChange={(e) => set('bed_config', e.target.value)} placeholder="1 double, 2 single" /></F>
                    <F label="Min Stay (Nights)"><NumInput v={form.min_stay_nights} on={(x) => set('min_stay_nights', x)} /></F>
                    <F label="Check-In Time"><Input value={form.check_in_time ?? ''} onChange={(e) => set('check_in_time', e.target.value)} placeholder="15:00" /></F>
                    <F label="Check-Out Time"><Input value={form.check_out_time ?? ''} onChange={(e) => set('check_out_time', e.target.value)} placeholder="11:00" /></F>
                    <F label="Cleaning Fee"><NumInput v={form.cleaning_fee} on={(x) => set('cleaning_fee', x)} /></F>
                    <F label="Deposit"><NumInput v={form.deposit} on={(x) => set('deposit', x)} /></F>
                    <F label="Cancellation Policy"><Input value={form.cancellation_policy ?? ''} onChange={(e) => set('cancellation_policy', e.target.value)} /></F>
                    <ChkGrid items={[['instant_book', 'Instant book'], ['smoking_allowed', 'Smoking allowed'], ['events_allowed', 'Events allowed']]} form={form} set={set} />
                    <F label="House Rules" wide><Textarea rows={2} value={form.house_rules ?? ''} onChange={(e) => set('house_rules', e.target.value)} /></F>
                  </FormSection>
                )}
              </>
            )}

            {stepId === 'amenities' && (
              <FormSection title="Amenities & Parking" icon={ListChecks}>
                <ChkGrid items={AMENITIES} form={form} set={set} />
                <F label="Parking Spaces"><NumInput v={form.parking_spaces} on={(x) => set('parking_spaces', x)} /></F>
                <F label="Open parking spots"><NumInput v={form.open_parking_spots} on={(x) => set('open_parking_spots', x)} /></F>
                <F label="Closed Parking Spots"><NumInput v={form.closed_parking_spots} on={(x) => set('closed_parking_spots', x)} /></F>
                <F label="Parking Type"><Input value={form.parking_type ?? ''} onChange={(e) => set('parking_type', e.target.value)} placeholder="garage, pilotis, street" /></F>
                <F label="Construction Status"><Sel value={form.construction_status ?? ''} opts={CONSTRUCTION} onChange={(v) => set('construction_status', v)} /></F>
                <F label="View types (comma)"><Input value={form.view_types ?? ''} onChange={(e) => set('view_types', e.target.value)} placeholder="sea, mountain, city" /></F>
                <F label="Suitable for (Comma)"><Input value={form.suitable_for ?? ''} onChange={(e) => set('suitable_for', e.target.value)} placeholder="family, investment, airbnb" /></F>
              </FormSection>
            )}

            {stepId === 'energy' && (
              <FormSection title="Energy & Compliance" icon={Zap}>
                <F label="Energy Class"><Sel value={form.energy_class ?? ''} opts={['', ...ENERGY_CLASSES]} onChange={(v) => set('energy_class', v)} /></F>
                <F label={`Electronic Building ID${isGRbuilding ? ' *' : ''}`}><Input value={form.electronic_building_id ?? ''} onChange={(e) => set('electronic_building_id', e.target.value)} /></F>
                <F label="ΑΤΑΚ (tax id, internal)"><Input value={form.atak ?? ''} onChange={(e) => set('atak', e.target.value)} /></F>
                <F label="Heating Type"><Input value={form.heating_type ?? ''} onChange={(e) => set('heating_type', e.target.value)} placeholder="autonomous, central, none" /></F>
                <F label="Heating Medium"><Input value={form.heating_medium ?? ''} onChange={(e) => set('heating_medium', e.target.value)} placeholder="gas, oil, heat pump" /></F>
                {isShortLet && <F label="Short-Let Licence (ΑΜΑ)"><Input value={form.short_term_rental_license ?? ''} onChange={(e) => set('short_term_rental_license', e.target.value)} /></F>}
                {isLand && <F label="Land Use / Zoning"><Input value={form.land_use ?? ''} onChange={(e) => set('land_use', e.target.value)} /></F>}
              </FormSection>
            )}

            {stepId === 'content' && (
              <>
                <FormSection title="Content" icon={FileText}>
                  {editable && (
                    <div className="sm:col-span-2 lg:col-span-3">
                      <Button variant="outline" size="sm" disabled={busy} onClick={async () => {
                        if (!ws) return;
                        setBusy(true);
                        try {
                          const copy = await realEstateService.draftDescription(ws, id);
                          setForm((p) => ({ ...p, title: p.title || copy.title, description_en: copy.description_en, description_el: copy.description_el }));
                          toast({ title: 'Draft generated', description: `${copy.credits} credit(s) used — review, then Save.` });
                        } catch (e) { toast({ title: 'Generation failed', description: (e as Error).message, variant: 'destructive' }); }
                        finally { setBusy(false); }
                      }}><Sparkles className="mr-1.5 h-4 w-4" /> Generate description with AI</Button>
                      <p className="mt-1 text-[11px] text-muted-foreground">Uses the listing’s facts. Review before saving — you’re responsible for the published copy.</p>
                    </div>
                  )}
                  <F label="Description (EN)" wide><Textarea rows={4} value={form.description_en ?? ''} onChange={(e) => set('description_en', e.target.value)} /></F>
                  <F label="Description (EL)" wide><Textarea rows={4} value={form.description_el ?? ''} onChange={(e) => set('description_el', e.target.value)} /></F>
                  <F label="Features (Comma-Separated)" wide><Input value={form.features ?? ''} onChange={(e) => set('features', e.target.value)} /></F>
                  <F label="Amenities Notes (Comma-Separated)" wide><Input value={form.amenities ?? ''} onChange={(e) => set('amenities', e.target.value)} /></F>
                  <F label="Virtual Tour URL"><Input type="url" value={form.virtual_tour_url ?? ''} onChange={(e) => set('virtual_tour_url', e.target.value)} placeholder="https://my.matterport.com/…" /></F>
                  <F label="Video URL (YouTube / Vimeo)"><Input type="url" value={form.video_url ?? ''} onChange={(e) => set('video_url', e.target.value)} placeholder="https://youtu.be/…" /></F>
                  <F label="3D Walkthrough">
                    <Select value={form.walkthrough_floor_plan_id || 'none'} onValueChange={(v) => set('walkthrough_floor_plan_id', v === 'none' ? null : v)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {rooms3d.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-xs text-muted-foreground">Buyers scroll through this 3D room on the public listing. Make one in the Interior Designer.</p>
                  </F>
                </FormSection>
                <FormSection title="Listing Agent" icon={Contact}>
                  <F label="Agent Name"><Input value={form.agent_name ?? ''} onChange={(e) => set('agent_name', e.target.value)} /></F>
                  <F label="Agent Phone"><Input value={form.agent_phone ?? ''} onChange={(e) => set('agent_phone', e.target.value)} /></F>
                  <F label="Agent Email"><Input value={form.agent_email ?? ''} onChange={(e) => set('agent_email', e.target.value)} /></F>
                  <F label="Agent Website"><Input value={form.agent_website ?? ''} onChange={(e) => set('agent_website', e.target.value)} /></F>
                </FormSection>
              </>
            )}

            {/* Step nav */}
            <div className="flex items-center justify-between">
              <Button variant="outline" size="sm" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}><ChevronLeft className="mr-1 h-4 w-4" /> Back</Button>
              <span className="text-xs text-muted-foreground">Step {step + 1} of {STEPS.length} · {STEPS[step].label}</span>
              {step < STEPS.length - 1
                ? <Button size="sm" onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>Next <ChevronRight className="ml-1 h-4 w-4" /></Button>
                : (editable && <Button size="sm" onClick={save} disabled={saving}><Save className="mr-1 h-4 w-4" /> {saving ? 'Saving…' : 'Save'}</Button>)}
            </div>
              </div>
            </Tabs>
          </TabsContent>

          {/* ── Media ── */}
          <TabsContent value="media">
            <div className="mb-4 flex flex-wrap gap-2">
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onUpload} />
              {editable && <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}><Upload className="mr-2 h-4 w-4" /> Upload photos</Button>}
              {editable && photos.length > 0 && (
                <Button variant="outline" disabled={busy} onClick={async () => {
                  if (!ws) return;
                  setBusy(true);
                  try { const r = await realEstateService.analyzePhotos(ws, id); await load(); toast({ title: 'Photos analyzed', description: `Tagged ${r.tagged}, cover auto-picked · ${r.credits} credit(s)` }); }
                  catch (e) { toast({ title: 'Analysis failed', description: (e as Error).message, variant: 'destructive' }); }
                  finally { setBusy(false); }
                }}><Sparkles className="mr-2 h-4 w-4" /> AI tag &amp; pick cover</Button>
              )}
            </div>
            {photos.length === 0 ? (
              <div className="dashboard-card">
                <HubEmptyState
                  icon={ImageIcon}
                  title="No photos yet"
                  description="Photos are the listing. Add them here and the AI can tag rooms and pick the cover for you."
                  action={editable ? (
                    <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
                      <Upload className="mr-1 h-4 w-4" /> Upload photos
                    </Button>
                  ) : undefined}
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {photos.map((ph, i) => (
                  <PhotoCard key={ph.id} photo={ph} ws={ws!} canManage={editable}
                    canMoveBack={i > 0} canMoveForward={i < photos.length - 1}
                    onMove={editable ? (delta) => void movePhoto(i, delta) : null}
                    onCover={async () => { await realEstateService.setCover(ws!, id, ph.id); await load(); }}
                    onDelete={async () => { await realEstateService.deletePhoto(ws!, ph.id); await load(); }} />
                ))}
              </div>
            )}
          </TabsContent>

          {/* ── Leads / inquiries ── */}
          <TabsContent value="inquiries" className="space-y-4">
            <BuyersForListing ws={ws} propertyId={id} />
            {inquiries.length === 0 ? <div className="dashboard-card p-10 text-center text-sm text-muted-foreground">No inquiries yet.</div> : (
              <Card><CardContent className="p-0"><div className="divide-y divide-border">
                {inquiries.map((q) => (
                  <div key={q.id} className="flex items-start gap-4 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{q.name || 'Anonymous'} <span className="text-xs text-muted-foreground">{q.email}</span></div>
                      {q.message && <div className="mt-0.5 text-sm text-muted-foreground line-clamp-2">{q.message}</div>}
                      <div className="mt-0.5 text-[11px] text-muted-foreground">{formatDate(q.created_at, { withTime: true })}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {!q.crm_contact_id && editable && (
                        <Button variant="outline" size="sm" className="text-xs" disabled={busy} onClick={async () => {
                          setBusy(true);
                          try { await realEstateService.convertInquiry(ws!, q.id); await load(); toast({ title: 'Converted to CRM lead' }); }
                          catch (e) { toast({ title: 'Convert failed', description: (e as Error).message, variant: 'destructive' }); }
                          finally { setBusy(false); }
                        }}><UserPlus className="mr-1 h-3.5 w-3.5" /> To lead</Button>
                      )}
                      <select className="rounded-md border bg-background px-2 py-1 text-xs" value={q.status}
                        onChange={async (e) => { const upd = await realEstateService.updateInquiry(ws!, q.id, e.target.value); setInquiries((prev) => prev.map((x) => x.id === q.id ? upd : x)); }}>
                        {['new', 'contacted', 'qualified', 'viewing_booked', 'closed', 'spam'].map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  </div>
                ))}
              </div></CardContent></Card>
            )}
          </TabsContent>

          {/* ── Offers ── */}
          <TabsContent value="offers" className="space-y-6">
            <HubSubViews
              aria-label="Offer sections"
              className="space-y-6"
              views={[
                { id: 'offers', label: 'Offers', icon: Gavel, content: (<>
                  {/* AML checks sit ABOVE the offers, because accept-offer refuses on them. */}
                  <KycPanel ws={ws} contactId={property.vendor_contact_id ?? null} canManage={editable} />
                  <OffersTab ws={ws} propertyId={id} canManage={editable} onAccepted={load} />
                </>) },
                { id: 'commission', label: 'Commission', icon: Percent, content: <CommissionPanel ws={ws} propertyId={id} property={property} canManage={editable} onCompleted={load} /> },
              ]}
            />
          </TabsContent>

          {/* ── Transaction (Contracts module: Memorandum of Sale / agency agreement + e-sign) ── */}
          {canManage && isRental && pmEnabled && <TabsContent value="lettings"><LettingsTab ws={ws} propertyId={id} canManage={editable} /></TabsContent>}

          {canManage && investEnabled && <TabsContent value="investment"><InvestmentTab ws={ws} propertyId={id} canManage={editable} /></TabsContent>}

          {canManage && <TabsContent value="transaction"><ModuleTabGate moduleSlug="contracts" moduleName="Contracts & e-Signature" blurb="Transaction documents & e-signature (memoranda of sale, agency & reservation agreements)."><TransactionTab ws={ws} propertyId={id} canEdit={editable} /></ModuleTabGate></TabsContent>}

          {/* ── Viewings ── */}
          <TabsContent value="viewings" className="space-y-4">
            <HubSubViews
              aria-label="Viewing sections"
              views={[
                { id: 'viewings', label: 'Viewings', icon: CalendarClock, count: viewings.length, content: (<>
            {editable && (
              <div className="flex flex-wrap items-end gap-2">
                <input type="datetime-local" value={newViewingAt} onChange={(e) => setNewViewingAt(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" />
                <Button size="sm" disabled={!newViewingAt || busy} onClick={async () => {
                  if (!ws || !newViewingAt) return;
                  setBusy(true);
                  try {
                    const created = await realEstateService.createViewing(ws, { property_id: id, scheduled_at: new Date(newViewingAt).toISOString() });
                    // Push to the agent's Google Calendar if they've connected one. Best-effort by
                    // design: a calendar problem must never stop a viewing being booked, and the
                    // connection records last_sync_error either way.
                    realEstateService.calendarPushViewing(ws, created.id).catch(() => {});
                    setNewViewingAt(''); await load(); toast({ title: 'Viewing scheduled' });
                  }
                  catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
                  finally { setBusy(false); }
                }}><CalendarClock className="mr-1 h-4 w-4" /> Schedule viewing</Button>
                <span className="text-[11px] text-muted-foreground">Added to your calendar with a reminder.</span>
              </div>
            )}
            {viewings.length === 0 ? <div className="dashboard-card p-10 text-center text-sm text-muted-foreground">No viewings scheduled.</div> : (
              <Card><CardContent className="p-0"><div className="divide-y divide-border">
                {viewings.map((v) => (
                  <div key={v.id} className="flex items-center gap-4 px-4 py-3 text-sm">
                    <div className="flex-1">{formatDate(v.scheduled_at, { withTime: true })} · <span className="capitalize text-muted-foreground">{v.type.replace('_', ' ')}</span></div>
                    {editable && (
                      <select className="rounded-md border bg-background px-2 py-1 text-xs" value={v.status}
                        onChange={async (e) => {
                          const upd = await realEstateService.updateViewing(ws!, v.id, { status: e.target.value });
                          setViewings((prev) => prev.map((x) => x.id === v.id ? upd : x));
                          // Cancelling here must clear it from the agent's phone, not leave a ghost.
                          realEstateService.calendarPushViewing(ws!, v.id).catch(() => {});
                        }}>
                        {['scheduled', 'completed', 'cancelled', 'no_show'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                      </select>
                    )}
                  </div>
                ))}
              </div></CardContent></Card>
            )}
                </>) },
                { id: 'openhouses', label: 'Open Houses', icon: DoorOpen, content: (
            <div className="pt-2">
              <div className="mb-2 text-sm font-semibold">Open houses</div>
              {editable && (
                <div className="mb-3 flex flex-wrap items-end gap-2">
                  <input type="datetime-local" value={newOpenHouseAt} onChange={(e) => setNewOpenHouseAt(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" />
                  <Input className="h-9 w-56" placeholder="Note (optional)" value={newOpenHouseNote} onChange={(e) => setNewOpenHouseNote(e.target.value)} />
                  <Button variant="outline" disabled={!newOpenHouseAt || busy} onClick={async () => {
                    if (!ws || !newOpenHouseAt) return;
                    setBusy(true);
                    try {
                      const oh = await realEstateService.upsertOpenHouse(ws, id, { starts_at: new Date(newOpenHouseAt).toISOString(), note: newOpenHouseNote || null });
                      setOpenHouses((prev) => [...prev, oh].sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
                      setNewOpenHouseAt(''); setNewOpenHouseNote(''); toast({ title: 'Open house scheduled' });
                    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
                    finally { setBusy(false); }
                  }}>Add open house</Button>
                </div>
              )}
              {openHouses.length === 0 ? <div className="dashboard-card p-6 text-center text-sm text-muted-foreground">No open houses scheduled.</div> : (
                <Card><CardContent className="p-0"><div className="divide-y divide-border">
                  {openHouses.map((o) => (
                    <div key={o.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <span>{formatDate(o.starts_at, { withTime: true })}</span>
                      {o.note && <span className="text-xs text-muted-foreground">{o.note}</span>}
                      {editable && (
                        <Button size="sm" variant="ghost" className="ml-auto h-7 px-2 text-xs text-destructive" onClick={async () => {
                          try { await realEstateService.deleteOpenHouse(ws!, o.id); setOpenHouses((prev) => prev.filter((x) => x.id !== o.id)); }
                          catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
                        }}><Trash2 className="h-3 w-3" /></Button>
                      )}
                    </div>
                  ))}
                </div></CardContent></Card>
              )}
            </div>
                ) },
              ]}
            />
          </TabsContent>

          <TabsContent value="documents"><DocumentsTab ws={ws} propertyId={id} canManage={editable} /></TabsContent>
          <TabsContent value="performance" className="space-y-4">
            <ListingPerformancePanel ws={ws} propertyId={id} canManage={editable} />
            {/* What was actually posted about this listing (#378 N6). The link was always written,
                as a jsonb key nothing could join — which is why marketing ROI read as structurally
                unanswerable when the data was already there. */}
            <ListingSocialPostsCard propertyId={id} />
          </TabsContent>
          {isShortLet && <TabsContent value="shortlet"><ShortLetTab ws={ws} propertyId={id} icalToken={property.ical_token ?? null} canManage={editable} onChanged={load} /></TabsContent>}
        </Tabs>
      </div>
      {ws && <CmaReportDialog ws={ws} propertyId={id} open={cmaOpen} onOpenChange={setCmaOpen} />}
      <SaveAsTemplateDialog
        entityType="property_listing"
        sourceId={id}
        open={saveTemplateOpen}
        onOpenChange={setSaveTemplateOpen}
        defaultTitle={property.title || undefined}
      />

      <Dialog open={delOpen} onOpenChange={setDelOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete This Listing?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">This permanently removes “{property.title || 'this listing'}” and its offers, viewings, photos and related records. This cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDelOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={del} disabled={busy}>{busy ? 'Deleting…' : 'Delete listing'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const offerMoney = (n: number, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0, maxDecimals: 0 });

// ── Lettings / property management ──
const Stat: React.FC<{ label: string; value: string; help: string; accent?: boolean }> = ({ label, value, help, accent }) => (
  <div className={`dashboard-card p-3 ${accent ? 'ring-1 ring-primary/30' : ''}`}>
    <div className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground">{label}<InfoHint text={help} label={label} /></div>
    <div className={`mt-0.5 text-base font-semibold ${accent ? 'text-primary' : ''}`}>{value}</div>
  </div>
);

const LettingsTab: React.FC<{ ws: string | null; propertyId: string; canManage: boolean }> = ({ ws, propertyId, canManage }) => {
  const uid = useId();
  const { toast } = useToast();
  const [tenancy, setTenancy] = useState<Tenancy | null | undefined>(undefined); // undefined = loading
  const [charges, setCharges] = useState<RentCharge[]>([]);
  const [wos, setWos] = useState<MaintenanceWorkOrder[]>([]);
  const [stmt, setStmt] = useState<LandlordStatement | null>(null);
  const [loadFailed, setLoadFailed] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<Record<string, any>>({ currency: 'EUR', rent_frequency: 'monthly', status: 'active' });
  const [busy, setBusy] = useState(false);
  const [woAdding, setWoAdding] = useState(false);
  const [wf, setWf] = useState<Record<string, any>>({ priority: 'normal' });
  const [inspections, setInspections] = useState<TenancyInspection[]>([]);
  const [inspAdding, setInspAdding] = useState(false);
  const [inspF, setInspF] = useState<Record<string, any>>({ inspection_type: 'routine' });

  const load = useCallback(async () => {
    if (!ws) return;
    const failed: string[] = [];
    const list = await realEstateService.listTenancies(ws, propertyId).catch(() => null);
    if (list === null) {
      // Unknown, not "no tenancy": showing the create form here invites a duplicate tenancy.
      setLoadFailed(['tenancy']);
      setTenancy(null);
      setStmt(null);
      return;
    }
    const t = list[0] ?? null;
    setTenancy(t);
    if (t) {
      setF({ tenant_contact_id: t.tenant_contact_id, tenant_company_id: t.tenant_company_id, landlord_contact_id: t.landlord_contact_id, landlord_company_id: t.landlord_company_id, rent_amount: t.rent_amount, currency: t.currency, rent_frequency: t.rent_frequency, deposit: t.deposit, start_date: t.start_date, end_date: t.end_date, status: t.status, notes: t.notes });
      const [c, s, insp] = await Promise.all([
        realEstateService.listRentCharges(ws, t.id).catch(() => []),
        realEstateService.landlordStatement(ws, t.id).catch(() => { failed.push('landlord statement'); return null; }),
        realEstateService.listInspections(ws, t.id).catch(() => []),
      ]);
      setCharges(c); setStmt(s); setInspections(insp);
    } else {
      setInspections([]);
    }
    setWos(await realEstateService.listMaintenance(ws, { property_id: propertyId }).catch(() => []));
    setLoadFailed(failed);
  }, [ws, propertyId]);
  useEffect(() => { void load(); }, [load]);

  const saveTenancy = async () => {
    if (!ws || !f.rent_amount || !f.start_date) { toast({ title: 'Rent amount and start date are required', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      await realEstateService.upsertTenancy(ws, { tenancy_id: tenancy?.id, property_id: propertyId, tenant_contact_id: f.tenant_contact_id || null, tenant_company_id: f.tenant_company_id || null, landlord_contact_id: f.landlord_contact_id || null, landlord_company_id: f.landlord_company_id || null, rent_amount: Number(f.rent_amount), currency: f.currency || 'EUR', rent_frequency: f.rent_frequency, deposit: f.deposit != null && f.deposit !== '' ? Number(f.deposit) : null, start_date: f.start_date, end_date: f.end_date || null, status: f.status, notes: f.notes });
      setEditing(false); await load(); toast({ title: 'Tenancy saved' });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const genSchedule = async () => {
    if (!ws || !tenancy) return;
    setBusy(true);
    try { const r = await realEstateService.generateRentSchedule(ws, tenancy.id, 12); toast({ title: `Added ${r.created} rent charge(s)`, description: r.skipped ? `${r.skipped} already scheduled` : undefined }); await load(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const markPaid = async (id: string, status: 'paid' | 'waived') => {
    if (!ws) return;
    try { await realEstateService.markRentPaid(ws, id, { status }); await load(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const invoiceRent = async (id: string) => {
    if (!ws) return;
    try { const r = await realEstateService.invoiceRentCharge(ws, id); await load(); toast({ title: r.already ? 'Already invoiced' : 'Draft rent invoice created', description: 'Review VAT & issue it in Finance.' }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const renew = async () => {
    if (!ws || !tenancy) return;
    const newEnd = window.prompt('Renew tenancy — new end date (YYYY-MM-DD), leave blank to keep:', tenancy.end_date ?? '');
    if (newEnd === null) return;
    const newRent = window.prompt('New monthly rent (leave blank to keep current):', String(tenancy.rent_amount));
    if (newRent === null) return;
    try { await realEstateService.renewTenancy(ws, tenancy.id, { new_end_date: newEnd || undefined, new_rent: newRent ? Number(newRent) : undefined }); await load(); toast({ title: 'Tenancy renewed' }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const saveLifecycle = async (fields: Record<string, unknown>) => {
    if (!ws || !tenancy) return;
    try { await realEstateService.updateTenancyLifecycle(ws, tenancy.id, fields); await load(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const serveNotice = async (by: 'landlord' | 'tenant') => {
    const days = window.prompt('Notice period in days (the termination date is calculated from today):', '30');
    if (days === null) return;
    // notice_given_at is stamped SERVER-side — it is the one field in a termination someone would
    // be tempted to backdate, and a notice date is what a dispute turns on.
    await saveLifecycle({ notice_given_by: by, notice_period_days: Number(days) || 30 });
  };
  const rotateTenantLink = async (revoke: boolean) => {
    if (!ws || !tenancy) return;
    try { await realEstateService.rotateTenantPortalToken(ws, tenancy.id, revoke); await load(); toast({ title: revoke ? 'Tenant link revoked' : 'Tenant link ready' }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const addWo = async () => {
    if (!ws || !wf.title) return;
    setBusy(true);
    try { await realEstateService.upsertMaintenance(ws, { property_id: propertyId, tenancy_id: tenancy?.id ?? null, title: wf.title, description: wf.description, priority: wf.priority, contractor_name: wf.contractor_name, cost: wf.cost != null && wf.cost !== '' ? Number(wf.cost) : null }); setWf({ priority: 'normal' }); setWoAdding(false); await load(); toast({ title: 'Work order added' }); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  // Inspections. `list-inspections` / `upsert-inspection` and the whole
  // `property_tenancy_inspections` table shipped with #281 and had no surface at all, so the
  // check-in / check-out condition record — the evidence a deposit deduction rests on — could be
  // written by the API and by nothing a person could click.
  const addInspection = async () => {
    if (!ws || !tenancy) return;
    setBusy(true);
    try {
      await realEstateService.upsertInspection(ws, {
        tenancy_id: tenancy.id,
        inspection_type: inspF.inspection_type,
        scheduled_for: inspF.scheduled_for || null,
        findings: inspF.findings || null,
      });
      setInspF({ inspection_type: 'routine' });
      setInspAdding(false);
      await load();
    } catch (e) { toast({ title: 'Could not save the inspection', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const completeInspection = async (i: TenancyInspection, rating: string) => {
    if (!ws) return;
    setBusy(true);
    try { await realEstateService.upsertInspection(ws, { inspection_id: i.id, completed: true, condition_rating: rating }); await load(); }
    catch (e) { toast({ title: 'Could not complete the inspection', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  // `delete-maintenance` shipped in real-estate-api and in the service, and nothing ever called
  // it — a work order raised by mistake could only be closed, never removed.
  const removeWo = async (id: string) => {
    if (!ws) return;
    if (!confirm('Delete this work order? The maintenance record and its cost are removed.')) return;
    setBusy(true);
    try { await realEstateService.deleteMaintenance(ws, id); await load(); }
    catch (e) { toast({ title: 'Could not delete the work order', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const setWoStatus = async (id: string, status: string) => {
    if (!ws) return;
    try { await realEstateService.upsertMaintenance(ws, { work_order_id: id, status }); await load(); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (tenancy === undefined) return <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">Loading…</div>;
  if (loadFailed.includes('tenancy')) {
    return (
      <div className="dashboard-card p-8 text-center text-sm text-amber-800 dark:text-amber-400">
        The tenancy could not be loaded, so whether this property is let is unknown.{' '}
        <Button size="sm" variant="outline" className="ml-2" onClick={() => void load()}>Retry</Button>
      </div>
    );
  }
  const ccy = tenancy?.currency || f.currency || 'EUR';

  return (
    <div className="space-y-6">
      <HubSubViews
        aria-label="Letting sections"
        className="space-y-6"
        views={[
          { id: 'tenancy', label: 'Tenancy', icon: KeyRound, content: (<>
      {(!tenancy || editing) ? (
        <Card><CardContent className="space-y-3 p-4">
          <div className="text-sm font-semibold">{tenancy ? 'Edit tenancy' : 'Set up tenancy'}</div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div><Label htmlFor={`${uid}-tenant`} className="text-xs">Tenant</Label><PartySearchDropdown id={`${uid}-tenant`}
              value={partyRefOf(f.tenant_company_id, f.tenant_contact_id)}
              onSelect={(party) => setF((p) => ({ ...p, ...partyColumns('tenant_company_id', 'tenant_contact_id', party) }))}
              placeholder="Link tenant — a company or a person…" /></div>
            <div><Label htmlFor={`${uid}-landlord`} className="text-xs">Landlord</Label><PartySearchDropdown id={`${uid}-landlord`}
              value={partyRefOf(f.landlord_company_id, f.landlord_contact_id)}
              onSelect={(party) => setF((p) => ({ ...p, ...partyColumns('landlord_company_id', 'landlord_contact_id', party) }))}
              placeholder="Link landlord — a company or a person…" /></div>
            <div><Label htmlFor={`${uid}-rent`} className="text-xs">Rent</Label><NumInput id={`${uid}-rent`} v={f.rent_amount} on={(x) => setF((p) => ({ ...p, rent_amount: x }))} /></div>
            <div><Label htmlFor={`${uid}-rent-frequency`} className="text-xs">Frequency</Label><Sel id={`${uid}-rent-frequency`} value={f.rent_frequency} opts={['weekly', 'monthly', 'quarterly', 'yearly']} onChange={(v) => setF((p) => ({ ...p, rent_frequency: v }))} /></div>
            <div><Label htmlFor={`${uid}-deposit`} className="text-xs">Deposit</Label><NumInput id={`${uid}-deposit`} v={f.deposit} on={(x) => setF((p) => ({ ...p, deposit: x }))} /></div>
            <div><Label htmlFor={`${uid}-status`} className="text-xs">Status</Label><Sel id={`${uid}-status`} value={f.status} opts={['pending', 'active', 'ended', 'terminated']} onChange={(v) => setF((p) => ({ ...p, status: v }))} /></div>
            <div><Label htmlFor={`${uid}-start-date`} className="text-xs">Start date</Label><Input id={`${uid}-start-date`} type="date" value={f.start_date ?? ''} onChange={(e) => setF((p) => ({ ...p, start_date: e.target.value }))} /></div>
            <div><Label htmlFor={`${uid}-end-date`} className="text-xs">End Date</Label><Input id={`${uid}-end-date`} type="date" value={f.end_date ?? ''} onChange={(e) => setF((p) => ({ ...p, end_date: e.target.value }))} /></div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={saveTenancy} disabled={busy}>Save tenancy</Button>
            {tenancy && <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
          </div>
        </CardContent></Card>
      ) : (
        <Card><CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4">
          <div>
            <div className="text-lg font-semibold">{offerMoney(tenancy.rent_amount, ccy)}<span className="text-xs font-normal text-muted-foreground"> / {tenancy.rent_frequency}</span></div>
            <div className="text-xs text-muted-foreground">{tenancy.tenant?.name || 'No tenant set'} · from {formatDate(tenancy.start_date)}</div>
          </div>
          <Badge className="border-0 bg-primary/15 text-[11px] capitalize">{tenancy.status}</Badge>
          {tenancy.deposit != null && <div className="text-xs text-muted-foreground">Deposit {offerMoney(tenancy.deposit, ccy)}</div>}
          {tenancy.end_date && <div className="text-xs text-muted-foreground">Ends {formatDate(tenancy.end_date)}</div>}
          {canManage && (
            <div className="ml-auto flex gap-1.5">
              <Button size="sm" variant="ghost" onClick={renew}><RotateCw className="mr-1 h-3.5 w-3.5" /> Renew</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
            </div>
          )}
        </CardContent></Card>
      )}

      {/* Lifecycle: the things that happen to a tenancy that are not "collect the rent". Deposit
          protection first because holding a deposit outside a scheme carries a statutory penalty —
          it is the one here with a legal deadline attached. */}
      {tenancy && canManage && (
        <Card><CardContent className="space-y-3 p-4">
          <div className="text-sm font-semibold">Tenancy lifecycle</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor={`${uid}-deposit-scheme`} className="text-xs">Deposit Scheme</Label>
              <Input id={`${uid}-deposit-scheme`} className="h-9" defaultValue={tenancy.deposit_scheme ?? ''} placeholder="e.g. TDS, DPS"
                onBlur={(e) => void saveLifecycle({ deposit_scheme: e.target.value || null })} />
            </div>
            <div>
              <Label htmlFor={`${uid}-deposit-reference`} className="text-xs">Scheme Reference</Label>
              <Input id={`${uid}-deposit-reference`} className="h-9" defaultValue={tenancy.deposit_reference ?? ''}
                onBlur={(e) => void saveLifecycle({ deposit_reference: e.target.value || null })} />
            </div>
            <div>
              <Label htmlFor={`${uid}-deposit-protected-at`} className="text-xs">Protected On</Label>
              <Input id={`${uid}-deposit-protected-at`} className="h-9" type="date" defaultValue={tenancy.deposit_protected_at ?? ''}
                onBlur={(e) => void saveLifecycle({ deposit_protected_at: e.target.value || null })} />
            </div>
            <div>
              <Label htmlFor={`${uid}-rent-vat-exemption`} className="text-xs">Rent VAT Exemption</Label>
              <Select value={tenancy.vat_exemption_category != null ? String(tenancy.vat_exemption_category) : '__none'}
                onValueChange={(v) => void saveLifecycle({ vat_exemption_category: v === '__none' ? null : Number(v) })}>
                <SelectTrigger id={`${uid}-rent-vat-exemption`} className="h-9"><SelectValue placeholder="Not stated" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Not stated</SelectItem>
                  {MYDATA_EXEMPTION_CATEGORIES.map((c) => <SelectItem key={c.code} value={String(c.code)}>{c.code} — {c.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor={`${uid}-next-rent-review-date`} className="text-xs">Next Rent Review</Label>
              <Input id={`${uid}-next-rent-review-date`} className="h-9" type="date" defaultValue={tenancy.next_rent_review_date ?? ''}
                onBlur={(e) => void saveLifecycle({ next_rent_review_date: e.target.value || null })} />
            </div>
            <div className="sm:col-span-2">
              <span className="font-semibold text-foreground text-xs">Notice</span>
              {tenancy.notice_given_at ? (
                <div className="flex h-9 items-center gap-2 text-sm">
                  <span className="capitalize">{tenancy.notice_given_by} gave notice {formatDate(tenancy.notice_given_at)}</span>
                  {tenancy.termination_date && <span className="text-muted-foreground">· ends {formatDate(tenancy.termination_date)}</span>}
                  <Button size="sm" variant="ghost" className="ml-auto h-7 px-2 text-xs" onClick={() => void saveLifecycle({ notice_given_by: null })}>Withdraw</Button>
                </div>
              ) : (
                <div className="flex h-9 items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => void serveNotice('landlord')}>Landlord serves notice</Button>
                  <Button size="sm" variant="outline" onClick={() => void serveNotice('tenant')}>Tenant gave notice</Button>
                </div>
              )}
            </div>
          </div>

          {/* The tenant's own link. Generated on demand rather than always — a tenancy with no
              tenant contact has nobody to send it to. */}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <span className="text-xs text-muted-foreground">Tenant portal</span>
            <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 text-[11px]">
              {tenancy.portal_token ? `${window.location.origin}/tenant/${tenancy.portal_token}` : 'Not shared yet'}
            </code>
            {tenancy.portal_token && (
              <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(`${window.location.origin}/tenant/${tenancy.portal_token}`); toast({ title: 'Tenant link copied' }); }}>Copy</Button>
            )}
            <Button size="sm" variant="outline" onClick={() => void rotateTenantLink(false)}>{tenancy.portal_token ? 'Rotate' : 'Create link'}</Button>
            {tenancy.portal_token && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void rotateTenantLink(true)}>Revoke</Button>}
          </div>
        </CardContent></Card>
      )}
          </>) },
          { id: 'rent', label: 'Rent', icon: Receipt, hidden: !tenancy, content: (<>
        {loadFailed.includes('landlord statement') && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {['Rent Received', 'Outstanding', 'Maintenance', 'Net to Landlord'].map((l) => (
              <Stat key={l} label={l} value="—" help="The landlord statement could not be loaded, so this figure is unknown." />
            ))}
          </div>
        )}
        {stmt && (() => {
          const sc = stmt.currency || ccy;
          const s = stmt.summary;
          return (
          <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Rent Received" value={offerMoney(s.rent_received, sc)} help={`Rent paid against this tenancy's rent charges in ${sc}, including rent the tenant paid through an invoice in Finance. Charges in another currency are listed separately below.`} />
            <Stat label="Outstanding" value={offerMoney(s.rent_outstanding, sc)} help={`Rent charged on this tenancy in ${sc} and not yet paid. Waived charges are not counted.`} />
            <Stat label="Maintenance" value={offerMoney(s.maintenance_spend, sc)} help={`Cost of this tenancy's COMPLETED maintenance jobs. Open and in-progress jobs (${offerMoney(s.maintenance_committed ?? 0, sc)}) are committed but not yet spent; cancelled jobs are not counted.`} />
            <Stat label="Net to Landlord" value={offerMoney(s.net_to_landlord, sc)} accent help={`Rent received in ${sc} minus completed maintenance cost on this tenancy. No management fee is deducted.`} />
          </div>
          {(stmt.other_currencies ?? []).length > 0 && (
            <p className="text-xs text-amber-800 dark:text-amber-400">
              Also charged in another currency, not included above:{' '}
              {stmt.other_currencies.map((o) => `${o.currency}: ${offerMoney(o.rent_received, o.currency)} received, ${offerMoney(o.rent_outstanding, o.currency)} outstanding`).join(' · ')}
            </p>
          )}
          </>
          );
        })()}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-sm font-semibold"><Receipt className="h-4 w-4" /> Rent ledger</div>
            {canManage && <Button size="sm" variant="outline" onClick={genSchedule} disabled={busy}>Generate 12 periods</Button>}
          </div>
          {charges.length === 0 ? (
            <div className="dashboard-card">
              <HubEmptyState
                icon={Receipt}
                title="No rent charges yet"
                description="The ledger is materialised from the tenancy: generate the schedule and each period becomes a charge you can mark paid or invoice."
                action={canManage ? (
                  <Button size="sm" onClick={genSchedule} disabled={busy}>Generate 12 periods</Button>
                ) : undefined}
              />
            </div>
          ) : (
            <Card><CardContent className="p-0"><div className="divide-y divide-border">
              {charges.map((c) => (
                <div key={c.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="w-24 shrink-0 text-muted-foreground">{formatDate(c.due_date)}</span>
                  <span className="font-medium">{offerMoney(c.amount, c.currency)}</span>
                  {/* The DERIVED status, not the stored flag: an invoiced charge settles in Finance and
                      `status` on this row never moves when the tenant pays. */}
                  <span className={`text-[10px] capitalize ${statusTone(c.payment_status)}`}>{c.payment_status}</span>
                  {c.payment_status === 'partial' && <span className="text-[10px] text-muted-foreground">{offerMoney(c.settled, c.currency)} of {offerMoney(c.amount, c.currency)}</span>}
                  <div className="ml-auto flex items-center gap-1.5">
                    {c.invoice_id
                      ? <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary"><Link to={`/finance/invoices/${c.invoice_id}`}><FileText className="mr-1 h-3 w-3" /> Invoice</Link></Button>
                      : canManage && c.payment_status !== 'waived' && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => invoiceRent(c.id)}><FileText className="mr-1 h-3 w-3" /> Invoice</Button>}
                    {/* Manual settlement is offered ONLY while the charge is uninvoiced. Once it is
                        invoiced the ledger owns it — the API rejects the hand-set with a 409, so
                        offering the button here would just be a button that always fails. */}
                    {canManage && !c.invoice_id && c.payment_status !== 'paid' && c.payment_status !== 'waived' && (
                      <>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => markPaid(c.id, 'paid')}><Check className="mr-1 h-3 w-3" /> Paid</Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => markPaid(c.id, 'waived')}>Waive</Button>
                      </>
                    )}
                    {c.payment_status === 'paid' && c.paid_at && <span className="text-xs text-muted-foreground">Paid {formatDate(c.paid_at)}</span>}
                  </div>
                </div>
              ))}
            </div></CardContent></Card>
          )}
        </div>
          </>) },
          { id: 'maintenance', label: 'Maintenance', icon: Wrench, count: wos.length, content: (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-semibold"><Wrench className="h-4 w-4" /> Maintenance</div>
          {canManage && !woAdding && <Button size="sm" variant="outline" onClick={() => setWoAdding(true)}>Add work order</Button>}
        </div>
        {woAdding && (
          <Card className="mb-3"><CardContent className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4">
            <Input placeholder="Title" className="sm:col-span-2" value={wf.title ?? ''} onChange={(e) => setWf((p) => ({ ...p, title: e.target.value }))} />
            <Input placeholder="Contractor" value={wf.contractor_name ?? ''} onChange={(e) => setWf((p) => ({ ...p, contractor_name: e.target.value }))} />
            <NumInput v={wf.cost} on={(x) => setWf((p) => ({ ...p, cost: x }))} />
            <div className="sm:col-span-1"><Sel value={wf.priority} opts={['low', 'normal', 'high', 'urgent']} onChange={(v) => setWf((p) => ({ ...p, priority: v }))} /></div>
            <Textarea placeholder="Description" className="sm:col-span-3" value={wf.description ?? ''} onChange={(e) => setWf((p) => ({ ...p, description: e.target.value }))} />
            <div className="col-span-full flex gap-2"><Button size="sm" onClick={addWo} disabled={busy || !wf.title}>Add</Button><Button size="sm" variant="ghost" onClick={() => setWoAdding(false)}>Cancel</Button></div>
          </CardContent></Card>
        )}
        {wos.length === 0 ? <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">No maintenance work orders.</div> : (
          <Card><CardContent className="p-0"><div className="divide-y divide-border">
            {wos.map((w) => (
              <div key={w.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className="font-medium">{w.title}</span><span className={`text-[10px] capitalize ${statusTone(w.status)}`}>{w.status.replace('_', ' ')}</span>{w.priority !== 'normal' && <span className="text-[10px] capitalize text-muted-foreground">{w.priority}</span>}</div>
                  {w.description && <div className="mt-0.5 text-xs text-muted-foreground">{w.description}</div>}
                  <div className="mt-0.5 text-xs text-muted-foreground">{[w.contractor_name, w.cost != null ? offerMoney(w.cost, ccy) : null, formatDate(w.reported_at)].filter(Boolean).join(' · ')}</div>
                </div>
                {canManage && (
                  <div className="flex shrink-0 gap-1.5">
                    {w.status === 'open' && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setWoStatus(w.id, 'in_progress')}>Start</Button>}
                    {w.status !== 'completed' && w.status !== 'cancelled' && (
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setWoStatus(w.id, 'completed')}><Check className="mr-1 h-3 w-3" /> Done</Button>
                    )}
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" title="Delete work order" disabled={busy} onClick={() => removeWo(w.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                )}
              </div>
            ))}
          </div></CardContent></Card>
        )}
      </div>
          ) },
          { id: 'inspections', label: 'Inspections', icon: ClipboardCheck, hidden: !tenancy, content: (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-sm font-semibold"><ListChecks className="h-4 w-4" /> Inspections</div>
            {canManage && !inspAdding && <Button size="sm" variant="outline" onClick={() => setInspAdding(true)}>Schedule inspection</Button>}
          </div>
          {inspAdding && (
            <Card className="mb-3"><CardContent className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4">
              <Sel value={inspF.inspection_type} opts={[...INSPECTION_TYPES]} onChange={(v) => setInspF((p) => ({ ...p, inspection_type: v }))} />
              <Input type="date" value={inspF.scheduled_for ?? ''} onChange={(e) => setInspF((p) => ({ ...p, scheduled_for: e.target.value }))} />
              <Textarea placeholder="Findings (optional)" className="sm:col-span-4" value={inspF.findings ?? ''} onChange={(e) => setInspF((p) => ({ ...p, findings: e.target.value }))} />
              <div className="col-span-full flex gap-2"><Button size="sm" onClick={addInspection} disabled={busy}>Save</Button><Button size="sm" variant="ghost" onClick={() => setInspAdding(false)}>Cancel</Button></div>
            </CardContent></Card>
          )}
          {inspections.length === 0 ? (
            <div className="dashboard-card">
              <HubEmptyState
                icon={ListChecks}
                title="No inspections yet"
                description="Check-in and check-out records are the evidence a deposit deduction rests on — schedule one, and record the condition when it is done."
                action={canManage && !inspAdding ? (
                  <Button size="sm" onClick={() => setInspAdding(true)}>Schedule inspection</Button>
                ) : undefined}
              />
            </div>
          ) : (
            <Card><CardContent className="p-0"><div className="divide-y divide-border">
              {inspections.map((i) => (
                <div key={i.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium capitalize">{i.inspection_type.replace('_', ' ')}</span>
                      <span className={`text-[10px] ${statusTone(i.completed_at ? 'completed' : 'scheduled')}`}>
                        {i.completed_at ? `completed ${formatDate(i.completed_at)}` : i.scheduled_for ? `due ${formatDate(i.scheduled_for)}` : 'unscheduled'}
                      </span>
                      {i.condition_rating && (
                        <span className={`text-[10px] capitalize ${statusTone(i.condition_rating === 'good' ? 'passed' : i.condition_rating === 'poor' ? 'failed' : 'pending')}`}>
                          {i.condition_rating}
                        </span>
                      )}
                    </div>
                    {i.findings && <div className="mt-0.5 text-xs text-muted-foreground">{i.findings}</div>}
                  </div>
                  {canManage && !i.completed_at && (
                    <div className="flex shrink-0 items-center gap-1">
                      {/* The rating IS the completion. Closing one with no condition on it records
                          that somebody visited and nothing about what they found. */}
                      {INSPECTION_CONDITIONS.map((r) => (
                        <Button key={r} size="sm" variant="ghost" className="h-7 px-2 text-xs capitalize" disabled={busy} onClick={() => completeInspection(i, r)}>{r}</Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div></CardContent></Card>
          )}
        </div>
          ) },
        ]}
      />
    </div>
  );
};

// Offer ledger for a property — competing bids with qualification + accept/reject/counter cascade.
// ── Investments add-on — per-property analysis ──
const INVEST_FIELDS: [string, string, string?][] = [
  ['purchase_price', 'Purchase price'], ['acquisition_costs', 'Acquisition costs', 'transfer tax, legal, fees'],
  ['renovation_costs', 'Renovation'], ['loan_amount', 'Loan amount'],
  ['interest_rate_pct', 'Interest rate %'], ['loan_term_years', 'Loan term (yrs)'],
  ['monthly_rent', 'Monthly rent'], ['other_monthly_income', 'Other income /mo'],
  ['monthly_opex', 'Operating costs /mo', 'mgmt, insurance, reserve'], ['vacancy_pct', 'Vacancy %'],
];
const InvestmentTab: React.FC<{ ws: string | null; propertyId: string; canManage: boolean }> = ({ ws, propertyId, canManage }) => {
  const { toast } = useToast();
  const [loaded, setLoaded] = useState(false);
  const [f, setF] = useState<Record<string, any>>({ currency: 'EUR' });
  const [metrics, setMetrics] = useState<InvestmentMetrics | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!ws) return;
    const r = await realEstateService.getInvestment(ws, propertyId).catch(() => ({ investment: null, metrics: null }));
    if (r.investment) setF({ ...r.investment });
    setMetrics(r.metrics);
    setLoaded(true);
  }, [ws, propertyId]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!ws) return;
    setBusy(true);
    try {
      const num = (k: string) => (f[k] === '' || f[k] == null ? 0 : Number(f[k]));
      const r = await realEstateService.upsertInvestment(ws, propertyId, {
        purchase_price: num('purchase_price'), acquisition_costs: num('acquisition_costs'), renovation_costs: num('renovation_costs'),
        loan_amount: num('loan_amount'), interest_rate_pct: num('interest_rate_pct'), loan_term_years: num('loan_term_years'),
        monthly_rent: num('monthly_rent'), other_monthly_income: num('other_monthly_income'), monthly_opex: num('monthly_opex'),
        vacancy_pct: num('vacancy_pct'), currency: f.currency || 'EUR', notes: f.notes ?? null,
      });
      setMetrics(r.metrics); toast({ title: 'Investment analysis saved' });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  if (!loaded) return <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">Loading…</div>;
  const ccy = f.currency || 'EUR';
  const cf = metrics?.monthly_cash_flow ?? 0;
  return (
    <div className="space-y-5">
      {metrics && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <InvStat label="Total In" value={offerMoney(metrics.total_investment, ccy)} help="Purchase price plus acquisition and renovation costs, from the deal inputs below. The loan is not subtracted." />
          <InvStat label="Gross Yield" value={`${metrics.gross_yield_pct}%`} help="A year of rent and other income, before vacancy and costs, divided by the purchase price." />
          <InvStat label="Net Yield" value={`${metrics.net_yield_pct}%`} accent help="A year of income after vacancy and operating costs, divided by the total put in (purchase, acquisition and renovation). Loan payments are not deducted." />
          <InvStat label="Cap Rate" value={`${metrics.cap_rate_pct}%`} help="A year of income after vacancy and operating costs, divided by the purchase price alone. Loan payments are not deducted." />
          <InvStat label="Cash-on-cash" value={`${metrics.cash_on_cash_pct}%`} accent help="A year of cash flow after operating costs and loan payments, divided by your own cash in (total put in minus the loan)." />
          <InvStat label="Cash Flow /Mo" value={offerMoney(cf, ccy)} tone={cf >= 0 ? 'pos' : 'neg'} help="Monthly income after vacancy, minus operating costs and the loan repayment (a fixed-rate annuity over the loan term)." />
        </div>
      )}
      <Card><CardContent className="space-y-3 p-4">
        <div className="text-sm font-semibold">Deal inputs</div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {INVEST_FIELDS.map(([k, label, hint]) => (
            <div key={k}>
              <Label className="text-xs">{label}</Label>
              <NumInput v={f[k]} on={(x) => setF((p) => ({ ...p, [k]: x }))} />
              {hint && <div className="mt-0.5 text-[10px] text-muted-foreground">{hint}</div>}
            </div>
          ))}
        </div>
        {canManage && <Button size="sm" onClick={save} disabled={busy}>Save &amp; recalculate</Button>}
      </CardContent></Card>
      {metrics && (
        <Card><CardContent className="grid grid-cols-2 gap-x-6 gap-y-1.5 p-4 text-sm sm:grid-cols-4">
          <Detail label="NOI (annual)" value={offerMoney(metrics.noi, ccy)} />
          <Detail label="Effective Rent (Yr)" value={offerMoney(metrics.effective_annual_rent, ccy)} />
          <Detail label="Debt Service /Mo" value={offerMoney(metrics.monthly_debt_service, ccy)} />
          <Detail label="Cash Invested" value={offerMoney(metrics.cash_invested, ccy)} />
        </CardContent></Card>
      )}
    </div>
  );
};
const InvStat: React.FC<{ label: string; value: string; help: string; accent?: boolean; tone?: 'pos' | 'neg' }> = ({ label, value, help, accent, tone }) => (
  <div className={`dashboard-card p-3 ${accent ? 'ring-1 ring-primary/30' : ''}`}>
    <div className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground">{label}<InfoHint text={help} label={label} /></div>
    <div className={`mt-0.5 text-base font-semibold ${tone === 'pos' ? 'text-emerald-700 dark:text-emerald-500' : tone === 'neg' ? 'text-red-700 dark:text-red-400' : accent ? 'text-primary' : ''}`}>{value}</div>
  </div>
);
const Detail: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">{label}</span><span className="font-medium">{value}</span></div>
);

// ── Sale completion + commission ──
const CommissionPanel: React.FC<{ ws: string | null; propertyId: string; property: Property | null; canManage: boolean; onCompleted: () => void }> = ({ ws, propertyId, property, canManage, onCompleted }) => {
  const uid = useId();
  const { toast } = useToast();
  const [sale, setSale] = useState<PropertySale | null | undefined>(undefined); // undefined = loading
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Record<string, any>>({});
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  const load = useCallback(async () => {
    if (!ws) return;
    const rows = await realEstateService.listSales(ws, propertyId).catch(() => []);
    setSale(rows[0] ?? null);
  }, [ws, propertyId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (property) setF((p) => ({ sale_price: p.sale_price ?? property.price ?? '', commission_pct: p.commission_pct ?? property.commission_pct ?? '', commission_fixed: p.commission_fixed ?? '' }));
  }, [property]);

  const complete = async () => {
    if (!ws || !f.sale_price) { toast({ title: 'Sale price is required', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      await realEstateService.completeSale(ws, { property_id: propertyId, sale_price: Number(f.sale_price), commission_pct: f.commission_pct !== '' ? Number(f.commission_pct) : undefined, commission_fixed: f.commission_fixed !== '' ? Number(f.commission_fixed) : undefined, completed_at: todayLocalISO() });
      await load(); onCompleted(); toast({ title: 'Sale completed', description: 'Listing marked sold; commission calculated.' });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const onInvoiceCreated = async (invoiceId: string) => {
    setInvoiceOpen(false);
    if (!ws || !sale) return;
    try { await realEstateService.linkSaleInvoice(ws, sale.id, invoiceId); await load(); toast({ title: 'Commission invoice created', description: 'Linked to this sale.' }); }
    catch (e) { toast({ title: 'Invoice created but linking failed', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (sale === undefined) return null;
  const ccy = sale?.currency || property?.currency || 'EUR';

  // Not sold yet → offer to complete the sale.
  if (!sale) {
    if (!canManage) return null;
    return (
      <Card className="border-primary/20"><CardContent className="space-y-3 p-4">
        <div className="flex items-center gap-1.5 text-sm font-semibold"><Tag className="h-4 w-4" /> Complete sale &amp; commission</div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div><Label htmlFor={`${uid}-final-sale-price`} className="text-xs">Final Sale Price</Label><NumInput id={`${uid}-final-sale-price`} v={f.sale_price} on={(x) => setF((p) => ({ ...p, sale_price: x }))} /></div>
          <div><Label htmlFor={`${uid}-commission`} className="text-xs">Commission %</Label><NumInput id={`${uid}-commission`} v={f.commission_pct} on={(x) => setF((p) => ({ ...p, commission_pct: x }))} /></div>
          <div><Label htmlFor={`${uid}-fixed-fee-optional`} className="text-xs">Fixed Fee (optional)</Label><NumInput id={`${uid}-fixed-fee-optional`} v={f.commission_fixed} on={(x) => setF((p) => ({ ...p, commission_fixed: x }))} /></div>
        </div>
        <div className="flex items-center gap-3">
          <Button size="sm" onClick={complete} disabled={busy || !f.sale_price}>Mark sold &amp; calculate</Button>
          {f.sale_price && (Number(f.commission_pct) || Number(f.commission_fixed)) ? (
            <span className="text-xs text-muted-foreground">≈ {offerMoney(Number(f.sale_price) * (Number(f.commission_pct) || 0) / 100 + (Number(f.commission_fixed) || 0), ccy)} commission (+ VAT at invoice)</span>
          ) : null}
        </div>
      </CardContent></Card>
    );
  }

  // Sold → show the commission + issue/track the Finance invoice.
  const sellerName = sale.seller?.name || null;
  const commissionLine = `Sales commission — ${property?.title || 'property'}${sale.commission_pct ? ` (${sale.commission_pct}% of ${offerMoney(sale.sale_price, ccy)})` : ''}`;
  return (
    <Card className="border-emerald-500/25"><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <div>
          <div className="text-xs text-muted-foreground">Sold for</div>
          <div className="text-lg font-semibold">{offerMoney(sale.sale_price, ccy)}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Commission {sale.commission_pct ? `(${sale.commission_pct}%${sale.commission_fixed ? ` + ${offerMoney(sale.commission_fixed, ccy)}` : ''})` : ''}</div>
          <div className="text-lg font-semibold text-emerald-700 dark:text-emerald-500">{offerMoney(sale.commission_base, ccy)}<span className="text-xs font-normal text-muted-foreground"> + VAT</span></div>
        </div>
        <Badge className="border-0 bg-emerald-500/15 text-[11px] text-emerald-700 dark:text-emerald-500">Sold {formatDate(sale.completed_at)}</Badge>
      </div>
      {canManage && (
        <div className="flex items-center gap-3">
          {sale.invoice_id ? (
            <>
              <Badge className="border-0 bg-primary/15 text-[11px] capitalize">Invoice {sale.invoice_status || 'issued'}</Badge>
              <Button asChild size="sm" variant="ghost"><Link to={`/finance/invoices/${sale.invoice_id}`}><ExternalLink className="mr-1 h-3.5 w-3.5" /> Open invoice</Link></Button>
            </>
          ) : sale.seller_contact_id ? (
            <Button size="sm" onClick={() => setInvoiceOpen(true)}><FileText className="mr-1.5 h-4 w-4" /> Issue commission invoice</Button>
          ) : (
            <span className="text-xs text-muted-foreground">Set the vendor/seller contact in <b>Basics</b> to invoice the commission.</span>
          )}
        </div>
      )}
      {ws && sale.seller_contact_id && (
        <NewInvoiceDialog
          workspaceId={ws}
          open={invoiceOpen}
          onOpenChange={setInvoiceOpen}
          onCreated={onInvoiceCreated}
          initialCustomer={{ type: 'contact', id: sale.seller_contact_id, label: sellerName || 'Seller' }}
          initialDocType="2.1"
          initialNotes={commissionLine}
          initialItems={[{ description: commissionLine, quantity: '1', unit_price: String(sale.commission_base) }]}
        />
      )}
    </CardContent></Card>
  );
};

const OffersTab: React.FC<{ ws: string | null; propertyId: string; canManage: boolean; onAccepted: () => void }> = ({ ws, propertyId, canManage, onAccepted }) => {
  const { toast } = useToast();
  const [offers, setOffers] = useState<PropertyOffer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState<Record<string, any>>({ currency: 'EUR' });
  const load = useCallback(async () => { if (ws) setOffers(await realEstateService.listOffers(ws, propertyId).catch(() => [])); }, [ws, propertyId]);
  useEffect(() => { void load(); }, [load]);

  const setStatus = async (id: string, status: string) => {
    if (!ws) return;
    setBusy(true);
    try {
      if (status === 'accepted') { const r = await realEstateService.acceptOffer(ws, id); toast({ title: 'Offer accepted', description: `Listing → under offer${r.cancelled_viewings ? `, ${r.cancelled_viewings} viewing(s) cancelled` : ''}.` }); onAccepted(); }
      else await realEstateService.updateOffer(ws, id, { status });
      await load();
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    if (!ws) return;
    if (!confirm('Delete this offer? The bid and its qualification flags are removed from the ledger.')) return;
    setBusy(true);
    try { await realEstateService.deleteOffer(ws, id); await load(); }
    catch (e) { toast({ title: 'Could not delete the offer', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const add = async () => {
    if (!ws || !f.amount) return;
    setBusy(true);
    try {
      await realEstateService.createOffer(ws, { property_id: propertyId, amount: Number(f.amount), currency: f.currency || 'EUR',
        // The buyer was a typed STRING and nothing else (#376): `buyer_contact_id` existed and no
        // surface ever set it, so an accepted offer produced a sale whose buyer was nobody —
        // `property_sales.buyer_contact_id` reads it from the offer. Now it can be a real party,
        // company or person, and the free-text name stays for a buyer not in the CRM yet.
        buyer_contact_id: f.buyer_party?.kind === 'contact' ? f.buyer_party.id : undefined,
        buyer_company_id: f.buyer_party?.kind === 'company' ? f.buyer_party.id : undefined,
        buyer_name: f.buyer_name || undefined, terms: f.terms || undefined, proof_of_funds: !!f.proof_of_funds, mortgage_in_principle: !!f.mortgage_in_principle, chain_free: !!f.chain_free });
      setF({ currency: 'EUR' }); setAdding(false); await load(); toast({ title: 'Offer recorded' });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  if (offers === null) return <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">Loading…</div>;
  return (
    <div className="space-y-4">
      {canManage && (adding ? (
        <Card><CardContent className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4">
          <NumInput v={f.amount} on={(x) => setF((p) => ({ ...p, amount: x }))} />
          <PartySearchDropdown
            value={f.buyer_party ?? null}
            onSelect={(party) => setF((p) => ({ ...p, buyer_party: party }))}
            placeholder="Buyer in CRM (optional)…"
          />
          <Input placeholder="Buyer name (if not in CRM)" value={f.buyer_name ?? ''} onChange={(e) => setF((p) => ({ ...p, buyer_name: e.target.value }))} />
          <Input placeholder="Terms (optional)" className="sm:col-span-2" value={f.terms ?? ''} onChange={(e) => setF((p) => ({ ...p, terms: e.target.value }))} />
          <ChkGrid items={[['proof_of_funds', 'Proof of funds'], ['mortgage_in_principle', 'Mortgage in principle'], ['chain_free', 'Chain-free']]} form={f} set={(k, v) => setF((p) => ({ ...p, [k]: v }))} />
          <div className="col-span-full flex gap-2"><Button size="sm" onClick={add} disabled={busy || !f.amount}>Record offer</Button><Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></div>
        </CardContent></Card>
      ) : <Button variant="outline" size="sm" onClick={() => setAdding(true)}><Gavel className="mr-1.5 h-4 w-4" /> Record an offer</Button>)}

      {offers.length === 0 ? (
        <div className="dashboard-card">
          <HubEmptyState
            icon={Gavel}
            title="No offers yet"
            description="Record what a buyer has offered and on what terms — accepting one moves the listing to under offer and cancels the remaining viewings."
            action={canManage && !adding ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Gavel className="mr-1 h-4 w-4" /> Record an offer
              </Button>
            ) : undefined}
          />
        </div>
      ) : (
        <Card><CardContent className="p-0"><div className="divide-y divide-border">
          {offers.map((o) => (
            <div key={o.id} className="flex items-start gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="font-semibold">{offerMoney(o.amount, o.currency)}</span><span className={`text-[11px] capitalize ${statusTone(o.status)}`}>{o.status.replace('_', ' ')}</span></div>
                <div className="mt-0.5 text-xs text-muted-foreground">{o.buyer?.name || o.buyer_name || 'Buyer'} · {formatDate(o.created_at)}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {o.proof_of_funds && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-500">Proof of funds</span>}
                  {o.mortgage_in_principle && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-500">MIP</span>}
                  {o.chain_free && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-500">Chain-free</span>}
                </div>
                {o.terms && <div className="mt-1 text-xs text-muted-foreground">{o.terms}</div>}
              </div>
              {canManage && (
                <div className="flex shrink-0 gap-1">
                  {['offered', 'countered'].includes(o.status) && (<>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-emerald-700 dark:text-emerald-500" title="Accept" disabled={busy} onClick={() => setStatus(o.id, 'accepted')}><Check className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" title="Reject" disabled={busy} onClick={() => setStatus(o.id, 'rejected')}><X className="h-4 w-4" /></Button>
                  </>)}
                  {/* `delete-offer` existed on both sides and had no caller. An offer recorded
                      against the wrong listing could be rejected but not withdrawn. */}
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" title="Delete offer" disabled={busy} onClick={() => remove(o.id)}><Trash2 className="h-4 w-4" /></Button>
                </div>
              )}
            </div>
          ))}
        </div></CardContent></Card>
      )}
    </div>
  );
};

/** Transaction documents — Memorandum of Sale, agency and reservation agreements. */
const TransactionTab: React.FC<{ ws: string | null; propertyId: string; canEdit: boolean }> = ({ ws, propertyId, canEdit }) => {
  if (!ws) return null;
  return (
    <ContractsSection
      workspaceId={ws}
      context="realestate"
      subject={{ property_id: propertyId }}
      heading="Transaction documents"
      readOnly={!canEdit}
    />
  );
};

// Buyers whose saved searches match this listing (inverse auto-match).
const BuyersForListing: React.FC<{ ws: string | null; propertyId: string }> = ({ ws, propertyId }) => {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { if (ws) realEstateService.buyersForProperty(ws, propertyId).then(setRows).catch(() => setRows([])); }, [ws, propertyId]);
  if (!rows || rows.length === 0) return null;
  return (
    <Card><CardContent className="p-3">
      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Contact className="h-3.5 w-3.5" /> Matching buyers ({rows.length})</div>
      <div className="flex flex-wrap gap-2">
        {rows.slice(0, 12).map((r) => (
          <Link key={r.id} to={`/crm/contacts/${r.crm_contact_id}`} className="rounded-full bg-muted px-3 py-1 text-xs hover:bg-muted/70">
            {r.contact?.name || r.contact?.email || 'Buyer'} · <span className="text-muted-foreground">{r.label || 'search'}</span>
          </Link>
        ))}
      </div>
    </CardContent></Card>
  );
};

// ── small form primitives ──
/**
 * A titled group of form fields.
 *
 * The title is a real `CardTitle` in a real `CardHeader`. It used to be an uppercase 12px
 * micro-heading floating inside a header-less card — the same shape the CRM's "Main address"
 * panel had, and uppercase on top of it, which destroys the word shape a reader scans a long
 * form by. `action` is for a control that belongs to the whole group (the Location section's
 * map link), not to any one field in it.
 */
const FormSection: React.FC<{
  title: string; icon?: LucideIcon; action?: React.ReactNode; children: React.ReactNode;
}> = ({ title, icon: Icon, action, children }) => (
  <Card>
    <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
      <CardTitle className="flex items-center gap-2">
        {Icon && <Icon className="h-4 w-4 text-muted-foreground" />}{title}
      </CardTitle>
      {action}
    </CardHeader>
    <CardContent>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </CardContent>
  </Card>
);
const F: React.FC<{ label: string; wide?: boolean; children: React.ReactNode }> = ({ label, wide, children }) => (
  <div className={wide ? 'sm:col-span-2 lg:col-span-3' : ''}><Label className="mb-1 block text-xs text-muted-foreground">{label}</Label>{children}</div>
);
// `readonly string[]`, because the vocabularies these options come from are declared
// `as const` (#391 — one source per value set) and a mutable `string[]` parameter
// rejects a readonly tuple. `Sel` only ever reads them.
const Sel: React.FC<{ value: any; opts: readonly string[]; onChange: (v: string) => void; id?: string }> = ({ value, opts, onChange, id }) => (
  <select id={id} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
    {opts.map((o) => <option key={o} value={o}>{o === '' ? '—' : o.replace('_', ' ')}</option>)}
  </select>
);
const Chk: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void }> = ({ label, checked, onChange }) => (
  <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-sm">
    <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} /> {label}
  </label>
);
// A grid of boolean checkboxes spanning the section width.
const ChkGrid: React.FC<{ items: readonly (readonly [string, string])[]; form: Record<string, any>; set: (k: string, v: any) => void }> = ({ items, form, set }) => (
  <div className="grid grid-cols-2 gap-2 sm:col-span-2 sm:grid-cols-3 lg:col-span-3">
    {items.map(([k, label]) => (
      <label key={k} className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={!!form[k]} onCheckedChange={(v) => set(k, v === true)} /> {label}</label>
    ))}
  </div>
);
// Numeric input that emits number | '' (so a cleared field saves as null).
// MoneyInput rather than `type="number"`: it holds the typed text while focused, so a decimal
// survives being typed. Latitude and every m² field come through here — with a number-backed
// `type="number"` the browser hands back "" for the half-typed "37.", which cleared the box on
// the keystroke, and a coordinate could not be entered at all.
const NumInput: React.FC<{ v: any; on: (x: number | '') => void; id?: string }> = ({ v, on, id }) => (
  <MoneyInput id={id} displayDecimals={null} value={v ?? null} onValueChange={(x) => on(x ?? '')} />
);

const PhotoCard: React.FC<{
  photo: PropertyPhoto; ws: string; canManage: boolean;
  onCover: () => void; onDelete: () => void;
  /** Null at the ends of the gallery — a move that cannot happen shows no handle. */
  onMove: ((delta: -1 | 1) => void) | null;
  canMoveBack: boolean; canMoveForward: boolean;
}> = ({ photo, canManage, onCover, onDelete, onMove, canMoveBack, canMoveForward }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    import('@/integrations/supabase/client').then(({ supabase }) =>
      supabase.storage.from('property-media').createSignedUrl(photo.storage_path, 3600).then(({ data }) => { if (alive) setUrl(data?.signedUrl ?? null); }));
    return () => { alive = false; };
  }, [photo.storage_path]);
  return (
    <div className="group relative overflow-hidden rounded-lg border bg-muted">
      <div className="aspect-[4/3] w-full">{url ? <img src={url} alt={photo.caption ?? ''} className="h-full w-full object-cover" /> : <Skeleton className="h-full w-full" />}</div>
      {photo.is_cover && <Badge className="absolute left-2 top-2 border-0 bg-emerald-700 text-[10px] text-white">Cover</Badge>}
      {canManage && (
        <div className="absolute inset-x-0 bottom-0 flex justify-end gap-1 bg-gradient-to-t from-black/60 to-transparent p-1.5 opacity-0 transition-opacity group-hover:opacity-100">
          {/* Gallery ORDER is what the public page and the portal feed publish, and
              `reorder-photos` had been live on both sides with no caller — so the order was
              whatever order the files happened to upload in, permanently. */}
          {onMove && canMoveBack && <Button size="icon" variant="ghost" className="h-7 w-7 text-white hover:bg-white/20" onClick={() => onMove(-1)} title="Move earlier"><ChevronLeft className="h-3.5 w-3.5" /></Button>}
          {onMove && canMoveForward && <Button size="icon" variant="ghost" className="h-7 w-7 text-white hover:bg-white/20" onClick={() => onMove(1)} title="Move later"><ChevronRight className="h-3.5 w-3.5" /></Button>}
          {!photo.is_cover && <Button size="icon" variant="ghost" className="h-7 w-7 text-white hover:bg-white/20" onClick={onCover} title="Set as cover"><Star className="h-3.5 w-3.5" /></Button>}
          <Button size="icon" variant="ghost" className="h-7 w-7 text-white hover:bg-white/20" onClick={onDelete} title="Delete"><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      )}
    </div>
  );
};
