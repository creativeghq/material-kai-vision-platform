import React, { useId, useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { inboxComposeEmailUrl } from '@/pages/Inbox/composeLink';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { CompanySignalsPanel } from '@/components/signals/CompanySignalsPanel';
import { ArrowLeft, Building2, MapPin, Globe, Save, Users, Trash2, Plus, Receipt, Percent, Package, Tag, Tags, Send, ShieldCheck, Loader2, Wallet, MessageSquare, Phone, ChevronDown, Clock, TrendingUp, RefreshCw, FolderKanban, Layers , Wrench, Kanban, PackageOpen, Radar, ListPlus, Merge, Gift, Landmark } from 'lucide-react';
import { MergeRecordsDialog } from '@/components/business/crm/MergeRecordsDialog';
import { crmMergeService } from '@/services/crmMergeService';
import { CustomFieldTabContents, CustomFieldTabTriggers, CustomFieldsPanel, useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import { PartyProjectsCard } from '@/modules/projects/components/PartyProjectsCard';
import { PartyWorkTab } from '@/modules/crm/components/PartyWorkTab';
import { WarrantiesTab } from '@/components/business/crm/WarrantiesTab';
import { SampleLoansCard } from '@/modules/crm/components/SampleLoansCard';
import { SupplierEprCard } from '@/modules/crm/components/SupplierEprCard';
import { WorkPanelHeader } from '@/modules/crm/components/WorkPanelHeader';
import { WarrantyClaimsCard } from '@/modules/crm/components/WarrantyClaimsCard';
import { TradePortalCard } from '@/modules/crm/components/TradePortalCard';
import { CompanyLogo } from '@/modules/crm/components/CompanyLogo';
import { CompanyWarrantyPanel } from '@/modules/crm/components/CompanyWarrantyPanel';
import { companyLogoService } from '@/services/companyLogoService';
import { CompanyWorkspaceCard } from '@/modules/crm/components/CompanyWorkspaceCard';
import { resolveRecordTab } from '@/modules/crm/recordTabs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/core/ui/collapsible';
import { PartyAccountTabs } from '@/modules/finance/components/PartyAccountTabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { crmCategoriesService } from '@/services/crmCategoriesService';
import { getErrorMessage } from '@/core/errors/utils';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { companiesAPI, type CreateCompanyError } from '@/services/crm.service';
// The duplicate toast offers the existing row (#353 CRM-3).
import { ToastAction } from '@/components/core/ui/toast';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { PartyDealsCard } from '@/components/business/crm/PartyDealsCard';
import { financeService } from '@/modules/finance/services/financeService';
import { flowEventService } from '@/services/flows/flowEventService';
import { validateVatViaVies } from '@/services/viesService';
import { researchCompany, summarizeResearch, missingSoftIdentity } from '@/modules/crm/services/companyResearch';
import { CompanyRegistryDetails, type KadEntry } from '@/modules/crm/components/CompanyRegistryDetails';
import { CustomerHealthStrip } from '../components/CustomerHealthStrip';
import { crmActivitiesService } from '@/services/crmActivitiesService';
import { CategoryAssignmentPicker } from '@/components/business/catalogs/CategoryAssignmentPicker';
import { CollapsibleCard } from '@/components/business/crm/CollapsibleCard';
import { ContactSearchDropdown } from '@/components/business/crm/ContactSearchDropdown';
import { SupplierProductsTab } from '@/components/business/crm/SupplierProductsTab';
import { CompanyMarketTab } from '@/modules/crm/components/market/CompanyMarketTab';
import { type TimelinePerson } from '@/components/business/crm/CrmActivityTimeline';
import { CrmRecordActivity, type CrmRecordActivityHandle } from '@/components/business/crm/CrmRecordActivity';
import { CrmBankAccountsCard } from '@/components/business/crm/CrmBankAccountsCard';
import { CrmPhonesCard } from '@/components/business/crm/CrmPhonesCard';
import { AddressUnitsManager } from '@/modules/crm/components/AddressUnitsManager';
import { GoogleBusinessCard } from '@/modules/crm/components/GoogleBusinessCard';
import { AddressMapLink } from '@/components/business/crm/AddressMapLink';
import { FactoryLinkCard } from '@/modules/crm/components/FactoryLinkCard';
import { usePermissions } from '@/hooks/usePermissions';
import { FactoryPricePanel } from '@/components/features/pricing/FactoryPricePanel';
import { MerchandiseCard } from '@/modules/crm/components/MerchandiseCard';
import { CustomerPriceTermsCard } from '@/components/features/pricing/CustomerPriceTermsCard';
import { SupplierProfileCard, type SupplierProfile } from '@/modules/crm/components/SupplierProfileCard';
import { CompanyRepresentationsCard, useRepresentationContactIds } from '@/modules/crm/components/CompanyRepresentationsCard';
import { SupplyCategorySelect } from '@/components/business/crm/SupplyCategorySelect';
import { Switch } from '@/components/core/ui/switch';
import { Checkbox } from '@/components/core/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/core/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/core/ui/dialog';
import { VAT_COUNTRY_OPTIONS } from '@/lib/vatCountries';
import { MYDATA_EXEMPTION_CATEGORIES } from '@/lib/mydataExemptionCategories';
import { InlineText, InlineSelect } from '@/components/business/crm/inline/InlineFields';
import { formatDate } from '@/utils/datetime';
import { formatAddressOneLine } from '@/utils/address';
import {
  HubCellEmpty, HubCellLink, HubEmptyState, HubSortButton, HubSubViews, HubToolbar, useHubTable, type HubTableField,
} from '@/components/core/hub';

interface AttachedContactRow {
  relationship_id: string;
  contact_id: string;
  contact_name?: string | null;
  contact_position?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  is_primary?: boolean | null;
}

const CONTACT_FIELDS: HubTableField<AttachedContactRow>[] = [
  {
    id: 'name', sortValue: (c) => c.contact_name,
    searchText: (c) => [c.contact_name, c.contact_position, c.contact_email, c.contact_phone].filter(Boolean).join(' '),
  },
  { id: 'position', sortValue: (c) => c.contact_position },
  { id: 'email', sortValue: (c) => c.contact_email },
];
const NO_CONTACTS: AttachedContactRow[] = [];

interface Company {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  website?: string;
  industry?: string;
  employee_count?: string; // TEXT in database - can be ranges like "1-10", "50-100", "500+"
  annual_revenue?: string;
  address?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
  description?: string;
  linkedin?: string;
  twitter?: string;
  facebook?: string;
  discount_percent?: number | null;
  discount_notes?: string | null;
  credit_limit?: number | null;
  user_level_key?: string | null; // Pricing level
  prices_vat_inclusive?: boolean | null; // Gross display for this customer
  is_supplier?: boolean | null;
  is_customer?: boolean | null;
  factory_names?: string[] | null; // supplier↔factory pin (ingested metadata.factory_name values)
  logo_path?: string | null;
  logo_origin?: string | null;
  logo_checked_at?: string | null;
  warranty_months?: number | null;
  supplier_type?: string | null;
  seve_slug?: string | null;
  is_manufacturer?: boolean | null;
  own_brands?: string[] | null;
  brands_carried?: string[] | null;
  field_sources?: SupplierProfile['field_sources'];
  // Commercial depth
  contact_group?: string | null;
  is_government_body?: boolean | null;
  include_in_myf?: boolean | null;
  vat_exemption_reason?: string | null;
  billing_name?: string | null;
  billing_vat?: string | null;
  billing_tax_office?: string | null;
  billing_street?: string | null;
  billing_street_number?: string | null;
  billing_postal_code?: string | null;
  billing_city?: string | null;
  billing_country_code?: string | null;
  vat_number?: string | null;
  country_code?: string | null;
  tax_office?: string | null;
  vat_validated?: boolean | null;
  vat_validated_at?: string | null;
  peppol_participant_id?: string | null;
  peppol_accepts_invoices?: boolean | null;
  peppol_checked_at?: string | null;
  vat_validated_name?: string | null;
  vat_validated_address?: string | null;
  /** Derived Latin transliteration; only set when the register answered in a non-Latin script. */
  vat_validated_name_latin?: string | null;
  vat_validated_address_latin?: string | null;
  vat_validation_source?: string | null;
  // ΑΑΔΕ enrichment (Greek businesses) — mirrors the columns the myaade-rgwspublic2 fn writes
  commercial_title?: string | null;
  legal_status?: string | null;
  kad_primary?: string | null;
  kad_primary_description?: string | null;
  kad_secondary?: any;
  business_start_date?: string | null;
  profession?: string | null;
  street?: string | null;
  street_number?: string | null;
  aade_data?: any;
  aade_data_at?: string | null;
  // ΓΕΜΗ enrichment (Greek Commercial Registry) — mirrors columns the mygemi-opendata fn writes
  gemi_number?: string | null;
  gemi_legal_form?: string | null;
  gemi_status?: string | null;
  gemi_data?: any;
  gemi_data_at?: string | null;
  // Normalized queryable ΚΑΔ (merged ΑΑΔΕ + ΓΕΜΗ) — [{code, description, source, primary}]
  kad_all?: any;
  kad_codes?: string[] | null;
  created_at: string;
  updated_at?: string;
  created_by?: string;
  contacts?: any[];
}

export const CompanyDetailPage: React.FC = () => {
  const fieldUid = useId();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const { can } = usePermissions();
  const [pricingLevels, setPricingLevels] = useState<Array<{ level_key: string; label: string }>>([]);
  const isNew = id === 'new';
  // The role-first Add Company modal hands off a prefill (chosen role + any VIES/ΑΑΔΕ lookup)
  // via router state so the create form opens pre-populated for review before saving.
  const prefill = (location.state as { prefill?: Partial<Company> } | null)?.prefill;
  const scopedState = location.state as { categoryId?: string; categoryIds?: string[] } | null;
  const scopedCategoryIds = [...new Set([...(scopedState?.categoryIds ?? []), scopedState?.categoryId].filter((c): c is string => !!c))];
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viesBusy, setViesBusy] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [peppolBusy, setPeppolBusy] = useState(false);
  const [aadeBusy, setAadeBusy] = useState(false);
  // Sub-phase label while the research chain runs ("Checking ΓΕΜΗ registry…").
  const [researchStatus, setResearchStatus] = useState<string | null>(null);
  /** Outcome of the last research run, kept visible after the toast is gone. */
  const [researchSummary, setResearchSummary] = useState<string | null>(null);
  // Which top-level record tab is showing (activity-first record layout, 2026-07).
  // Companies open on Activity — the unified feed (notes/calls/meetings/tracked actions),
  // aligned with the contact record.
  // `?tab=` so a notification can deep-link straight to the right tab (see ContactDetailPage).
  const [searchParams] = useSearchParams();
  const [mainTab, setMainTab] = useState(resolveRecordTab(searchParams.get('tab')));
  const [detailsTab, setDetailsTab] = useState('address');
  const [nameDuplicate, setNameDuplicate] = useState<{ id: string; name: string } | null>(null);
  // Bump to force the Activity timeline to reload after the PAGE logs something
  // (registry enrichment, etc). Email logging is owned by CrmRecordActivity itself.
  const [activityRefresh, setActivityRefresh] = useState(0);
  // Imperative handle to open the shared Activity email composer from the sidebar /
  // Details quick-actions (works from any tab — the tab is force-mounted).
  const activityRef = useRef<CrmRecordActivityHandle>(null);
  const [termsPickerOpen, setTermsPickerOpen] = useState(false);
  const [saveTermsOpen, setSaveTermsOpen] = useState(false);
  const [company, setCompany] = useState<Company | null>(isNew ? {
    id: '',
    name: '',
    email: '',
    phone: '',
    website: '',
    industry: '',
    employee_count: '',
    annual_revenue: '',
    address: '',
    city: '',
    state: '',
    postal_code: '',
    country: '',
    description: '',
    linkedin: '',
    twitter: '',
    facebook: '',
    discount_percent: null,
    discount_notes: '',
    credit_limit: null,
    is_supplier: false,
    is_customer: false,
    factory_names: [],
    created_at: new Date().toISOString(),
    contacts: [],
    ...prefill,
  } : null);
  const [showAddContactDialog, setShowAddContactDialog] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<string>('');

  const [isPrimaryContact, setIsPrimaryContact] = useState(false);
  const [contactNotes, setContactNotes] = useState<string>('');
  const [attachingContact, setAttachingContact] = useState(false);
  // Add-contact dialog can either link an existing contact or create a brand-new one
  // (created then attached in one step). New-contact fields:
  const [contactMode, setContactMode] = useState<'existing' | 'new'>('existing');
  const [newContactName, setNewContactName] = useState<string>('');
  const [newContactEmail, setNewContactEmail] = useState<string>('');
  const [newContactPhone, setNewContactPhone] = useState<string>('');
  // One field for both tabs: a person's title is the person's, not the attachment's.
  const [contactPosition, setContactPosition] = useState<string>('');

  useEffect(() => {
    if (id && !isNew) {
      loadCompany();
    }
  }, [id, isNew]);

  const loadCompany = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const response = await companiesAPI.getCompany(id);
      setCompany(response.data);
    } catch (error) {
      const survivor = await crmMergeService.survivorOf('company', id).catch(() => null);
      if (survivor) {
        toast({ title: 'This company was merged', description: 'Showing the record it was merged into.' });
        navigate(`/crm/companies/${survivor}`, { replace: true });
        return;
      }
      console.error('Error loading company:', error);
      toast({
        title: 'Error',
        description: 'Failed to load company details',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  // Create-new only. Existing companies self-save per field (view-first inline edit).
  const newCustomFields = useCreateFormCustomFields('company', company as unknown as Record<string, unknown> | null);
  const handleSave = async (allowDuplicate = false) => {
    if (!company) return;
    if (!company.name || company.name.trim() === '') {
      toast({ title: 'Validation Error', description: 'Company name is required', variant: 'destructive' });
      return;
    }
    const missingCf = newCustomFields.missing();
    if (missingCf.length) {
      toast({ title: 'Fill in the required fields', description: missingCf.join(', '), variant: 'destructive' });
      return;
    }
    try {
      setSaving(true);
      setNameDuplicate(null);
      // Name the workspace. crm-api used to default to `scope.workspaceIds[0]` when a create
      // omitted it, which filed the company in whichever workspace sorted first (#366 BU-10).
      const response = await companiesAPI.createCompany({
        ...company, workspace_id: activeWorkspaceId, custom_fields: newCustomFields.value, ...(allowDuplicate ? { allow_duplicate: true } : {}),
      });
      if (scopedCategoryIds.length) {
        await crmCategoriesService.setCompanyMembershipsWithinScope(response.data.id, scopedCategoryIds, scopedCategoryIds).catch((e) => {
          toast({ title: 'Saved, but not added to the category', description: getErrorMessage(e), variant: 'destructive' });
        });
      }
      toast({ title: 'Success', description: 'Company created successfully' });
      navigate(`/crm/companies/${response.data.id}`, { replace: true });
    } catch (error) {
      console.error('Error creating company:', error);
      /** A DUPLICATE IS NOT A FAILURE — offer the row we found (#353 CRM-3). */
      const dup = error as CreateCompanyError;
      if (dup?.code === 'duplicate_company' && dup.existing) {
        const existing = dup.existing;
        if (dup.allowOverride) setNameDuplicate(existing);
        toast({
          title: 'That business is already in your CRM',
          description: dup.allowOverride
            ? `"${existing.name}" has the same name. Open it, or use Create anyway if this is a different business.`
            : `"${existing.name}" already has this VAT number. Open it instead of creating a second record — duplicates are what make spend-per-supplier and AP aging wrong later.`,
          action: (
            <ToastAction altText="Open the existing business" onClick={() => navigate(`/crm/companies/${existing.id}`)}>
              Open it
            </ToastAction>
          ),
        });
        return;
      }
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to create company',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  /** Pricing level/discount route through the approval RPC, not patchInline. */
  const savePricing = async (updates: { user_level_key?: string | null; discount_percent?: number | null }) => {
    if (!company) return;
    const next = { ...company, ...updates };
    setCompany(next);
    if (isNew || !id) return;
    try {
      const res = await financeService.proposeOrApplyCustomerPricing({
        subjectType: 'company', subjectId: id,
        userLevelKey: next.user_level_key ?? null,
        discountPercent: next.discount_percent ?? null,
      });
      if (res.status === 'pending') {
        const approvers = await financeService.listWorkspaceApproverIds(activeWorkspaceId!).catch(() => null);
        if (!approvers?.length) {
          toast({
            title: approvers ? 'Nobody here can approve this change' : 'Could not reach the approvers',
            description: 'The change is recorded as pending, but no approver was notified. Ask a workspace owner to review it in Finance → Settings.',
            variant: 'destructive',
          });
          return;
        }
        for (const uid of approvers) {
          flowEventService.emit('pricing_change_requested', {
            workspace_id: activeWorkspaceId, request_id: res.request_id, user_id: uid,
            subject_type: 'company', subject_id: id,
            title: 'Discount change needs approval',
            body: 'A sales team member proposed a customer discount/level change.',
            action_url: financeTabUrl(FINANCE_TAB.settings),
          });
        }
        toast({ title: 'Discount change sent for approval' });
      }
    } catch (e: any) {
      toast({ title: 'Pricing change failed', description: e?.message, variant: 'destructive' });
      await loadCompany();
    }
  };

  // Load this workspace's pricing levels for the customer-level dropdown.
  useEffect(() => {
    if (!activeWorkspaceId) return;
    financeService.listUserLevels(activeWorkspaceId)
      .then((rows) => setPricingLevels(rows.map((r) => ({ level_key: r.level_key, label: r.label }))))
      .catch(() => { /* non-fatal — dropdown just shows Default */ });
  }, [activeWorkspaceId]);

  /**
   * Validate the company's EU VAT number against VIES (reuses the existing
   * `vies-validate` edge function via viesService). On success the edge function
   * persists vat_validated* back onto crm_companies, so we reload to pick up the
   * authoritative snapshot. Greek ΑΦΜ numbers carry an "EL" prefix in VIES.
   */
  const handlePeppol = async () => {
    if (!id || isNew) return;
    setPeppolBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke(`crm-api/companies/${id}/peppol-lookup`, { method: 'POST' });
      if (error) throw error;
      const r = (data as { data?: { participant: string | null } }).data;
      toast(r?.participant
        ? { title: 'Listed on Peppol', description: r.participant }
        : { title: 'Not listed on Peppol', description: 'The Peppol Directory has no participant for this VAT number.' });
      await loadCompany();
    } catch (err) {
      toast({ title: 'Peppol check failed', description: err instanceof Error ? err.message : undefined, variant: 'destructive' });
    } finally {
      setPeppolBusy(false);
    }
  };

  const handleVies = async () => {
    if (!company || !company.vat_number?.trim() || !company.country_code?.trim()) {
      toast({ title: 'VAT number required', description: 'Enter a country code and VAT number first.', variant: 'destructive' });
      return;
    }
    if (isNew || !id) {
      toast({ title: 'Save first', description: 'Create the company before validating its VAT number.', variant: 'destructive' });
      return;
    }
    setViesBusy(true);
    try {
      const result = await validateVatViaVies({
        countryCode: company.country_code,
        vatNumber: company.vat_number,
        companyId: id,
        workspaceId: activeWorkspaceId,
      });
      if (result.skipped_reason === 'non_eu') {
        toast({ title: 'VIES skipped', description: result.message || 'VIES only validates EU VAT numbers.' });
      } else if (result.skipped_reason === 'vies_unreachable') {
        toast({ title: 'VIES unavailable', description: result.message || 'Could not reach the VIES service. Try again later.', variant: 'destructive' });
      } else if (result.valid === true) {
        // BG/EL/CY registers answer in Cyrillic/Greek — show the Latin rendering alongside so the
        // toast is readable, without displacing the authoritative registered name.
        toast({
          title: 'VAT verified',
          description: result.name
            ? `Registered as ${result.name}${result.legal_name_latin ? ` (${result.legal_name_latin})` : ''}`
            : 'Number is valid.',
        });
        await loadCompany();
      } else if (result.valid === false) {
        toast({ title: 'VAT not valid', description: 'VIES does not recognise this VAT number for the given country.', variant: 'destructive' });
        await loadCompany();
      } else {
        toast({ title: 'VIES unavailable', description: result.message || 'Could not reach the VIES service. Try again later.', variant: 'destructive' });
      }
    } catch (err) {
      toast({ title: 'Validation failed', description: err instanceof Error ? err.message : 'VIES request failed', variant: 'destructive' });
    } finally {
      setViesBusy(false);
    }
  };

  /**
   * Full research pass for this company — ΑΑΔΕ (Greek registry) → ΓΕΜΗ (Γ.Ε.ΜΗ. number, legal
   * form, status) → web/Apollo business research (website, phone, socials, industry). One shared
   * routine ([[researchCompany]]) drives every surface that researches a party, so the Tax-tab
   * buttons, the header refresh, Add Company and the Expenses inbox all produce the same result.
   * @param opts.silentSkip suppress the "needs a VAT number" error — used by the header refresh,
   *   which falls back to name-only web research when there is no Greek ΑΦΜ.
   */
  const runResearch = async (opts?: { silentSkip?: boolean }) => {
    if (!company) return;
    const rawAfm = (company.vat_number || '').replace(/[^0-9]/g, '');
    const hasAfm = rawAfm.length === 9;
    if (!hasAfm && !opts?.silentSkip) {
      toast({ title: 'Need a 9-digit VAT number', description: 'Type the Greek VAT number (9 digits) in the VAT field first.', variant: 'destructive' });
      return;
    }
    if (!hasAfm && !company.name?.trim()) {
      toast({ title: 'Nothing to research', description: 'Add a VAT number or a company name first.', variant: 'destructive' });
      return;
    }
    setAadeBusy(true);
    try {
      const res = await researchCompany({
        vatNumber: company.vat_number,
        countryCode: company.country_code,
        name: company.name,
        countryName: company.country,
        companyId: isNew ? undefined : id,
        workspaceId: activeWorkspaceId ?? undefined,
        reason: 'crm_enrichment',
        existing: company as unknown as Record<string, unknown>,
        onProgress: setResearchStatus,
      });
      if (Object.keys(res.fields).length > 0) {
        await patchInline({ ...res.fields, _sources: res.sourceHints } as Partial<Company>);
      }
      const site = res.fields.website ?? company.website;
      // A changed website is searched by the database; this covers one that was already there.
      if (!isNew && id && site && site === company.website && !company.logo_path && !company.logo_origin) {
        void companyLogoService.find(id).then(() => companyLogoService.read(id))
          .then((row) => { if (row) setCompany((prev) => (prev ? { ...prev, ...row } : prev)); })
          .catch((e) => console.warn('Logo search failed:', e));
      }
      const failed = res.steps.filter((s) => s.status === 'failed');
      const summary = summarizeResearch(res.steps);
      toast({
        title: res.ok ? 'Company refreshed' : 'Nothing new found',
        description: summary,
        variant: res.ok ? undefined : (failed.length ? 'destructive' : undefined),
      });
      // Keep the outcome on the record, not just in a toast that vanishes. A run where the
      // registries answered but the web pass found no phone/industry is a PARTIAL success, and
      // the operator has to be able to see that after the toast is gone.
      const stillMissing = missingSoftIdentity({ ...(company as any), ...res.fields });
      setResearchSummary(
        stillMissing.length ? `${summary} Still missing: ${stillMissing.join(', ')}.` : summary,
      );

      // Log a CRM activity so the enrichment shows up in the company timeline (fire-and-forget).
      if (res.ok && !isNew && id) {
        const sources = res.steps.filter((s) => s.status === 'ok').map((s) => ({ aade: 'ΑΑΔΕ', gemi: 'ΓΕΜΗ', enrich: 'business research' } as const)[s.step]);
        crmActivitiesService.log({ kind: 'company', id }, {
          activity_type: 'registry_enrichment',
          title: `Refreshed from ${sources.join(' + ')}`,
          description: `Updated ${Object.keys(res.fields).length} field${Object.keys(res.fields).length === 1 ? '' : 's'}${res.resolvedName ? ` for ${res.resolvedName}` : ''}.`,
          workspace_id: activeWorkspaceId ?? null,
        }).then(bumpActivity);
      }
    } finally {
      setAadeBusy(false);
      setResearchStatus(null);
    }
  };

  /** Tax-tab lookup — VAT is required there. */
  const lookupAade = () => runResearch();

  /**
   * Inline patch for fields that should save on change without entering the
   * page's "Edit" mode (admin role flags, etc). Optimistic update + revert on
   * failure. Skipped on the create-new flow (no id yet).
   */
  const patchInline = async (updates: Partial<Company>) => {
    if (!company || !id || isNew) {
      if (company) setCompany((prev) => prev ? { ...prev, ...updates } : prev);
      return;
    }
    let snapshot: Company | null = null;
    setCompany((prev) => { snapshot = prev; return prev ? { ...prev, ...updates } : prev; });
    try {
      const saved = await companiesAPI.updateCompany(id, updates);
      // The DB normalizes country/country_code/state on write (crm_normalize_country) — typing
      // "Greece" fills the VAT country as EL, and a Greek postal code fills State with the region.
      // Merge those three back so the derived value shows immediately instead of only after a
      // reload. postal_code is in the trigger list because it is an INPUT to the state derivation:
      // editing the ΤΚ alone changes State. Deliberately NOT a whole-row overwrite: another field
      // may have been edited optimistically while this request was in flight.
      const row = (saved as { data?: Partial<Company> } | undefined)?.data;
      if (row && ('country' in updates || 'country_code' in updates || 'state' in updates || 'postal_code' in updates)) {
        setCompany((prev) => prev
          ? { ...prev, country: row.country ?? null, country_code: row.country_code ?? null, state: row.state ?? null }
          : prev);
      }
      if (row && 'vat_number' in updates) {
        setCompany((prev) => prev ? { ...prev, vat_validated: row.vat_validated, vat_validated_at: row.vat_validated_at, vat_validated_name: row.vat_validated_name, vat_validated_address: row.vat_validated_address } : prev);
      }
    } catch (error) {
      console.error('Inline patch failed:', error);
      if (snapshot) setCompany(snapshot);
      toast({
        title: 'Could not save',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    }
  };

  const bumpActivity = () => setActivityRefresh((n) => n + 1);

  /** Greek rows get their State/Province derived from the postal code by crm_normalize_country. */
  const isGreek = (company?.country_code || '').toUpperCase() === 'EL';

  /** One-line echo of the address in the panel header — the same derivation the map link uses. */
  const addressSummary = company ? formatAddressOneLine(company) : '';

  // Supplier↔factory pin. Persist the new pin list, then claim: re-point every matching
  // product's brand_company_id onto this company + fold in any duplicate auto-created brand
  // node. This makes the pin authoritative immediately (not just for future ingests) and keeps
  // the FK — read by SupplierProductsTab — as the single source of truth.
  const handleFactoryPinChange = async (names: string[]) => {
    await patchInline({ factory_names: names });
    if (isNew || !id || !activeWorkspaceId) return;
    try {
      const { data, error } = await supabase.rpc('claim_brand_for_company', {
        p_workspace_id: activeWorkspaceId, p_company_id: id, p_names: names,
      });
      if (error) throw error;
      const claimed = (data as any)?.claimed ?? 0;
      const merged = (data as any)?.merged ?? 0;
      if (claimed > 0 || merged > 0) {
        toast({ title: 'Products linked', description: `Claimed ${claimed} product${claimed === 1 ? '' : 's'}${merged ? `, merged ${merged} duplicate brand node${merged === 1 ? '' : 's'}` : ''}.` });
      }
      await loadCompany();
    } catch (e: any) {
      toast({ title: 'Could not link products', description: e?.message ?? 'Try again', variant: 'destructive' });
    }
  };

  const resetContactDialog = () => {
    setShowAddContactDialog(false);
    setContactMode('existing');
    setSelectedContactId('');
    setContactPosition('');
    setIsPrimaryContact(false);
    setContactNotes('');
    setNewContactName('');
    setNewContactEmail('');
    setNewContactPhone('');
  };

  const handleAttachContact = async () => {
    if (!id) return;
    // In "new" mode we create the contact first, then attach the resulting id.
    if (contactMode === 'new' && !newContactName.trim()) return;
    if (contactMode === 'existing' && !selectedContactId) return;
    try {
      setAttachingContact(true);
      if (contactMode === 'new') {
        // Single round trip: the server creates the contact in this company's workspace
        // and attaches it, rolling the contact back if the attach fails.
        await companiesAPI.createAndAttachContact(
          id,
          {
            name: newContactName.trim(),
            email: newContactEmail.trim() || undefined,
            phone: newContactPhone.trim() || undefined,
            position: contactPosition.trim() || undefined,
          },
          isPrimaryContact,
          contactNotes,
        );
      } else {
        await companiesAPI.attachContact(
          id,
          selectedContactId,
          contactPosition.trim(),
          isPrimaryContact,
          contactNotes,
        );
      }
      toast({
        title: 'Success',
        description: contactMode === 'new'
          ? 'Contact created and attached to company'
          : 'Contact attached to company successfully',
      });
      resetContactDialog();
      await loadCompany();
    } catch (error: any) {
      console.error('Error attaching contact:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to attach contact to company',
        variant: 'destructive',
      });
    } finally {
      setAttachingContact(false);
    }
  };

  const handleDetachContact = async (relationshipId: string) => {
    if (!id || !confirm('Are you sure you want to remove this contact from the company?')) return;
    try {
      await companiesAPI.detachContact(id, relationshipId);
      toast({
        title: 'Success',
        description: 'Contact removed from company successfully',
      });
      await loadCompany();
    } catch (error: any) {
      console.error('Error removing contact:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to remove contact from company',
        variant: 'destructive',
      });
    }
  };

  const contactTable = useHubTable((company?.contacts as AttachedContactRow[] | undefined) ?? NO_CONTACTS, CONTACT_FIELDS);
  const [repsVersion, setRepsVersion] = useState(0);
  const reps = useRepresentationContactIds(company?.id, repsVersion);
  const contactCount = new Set([
    ...((company?.contacts ?? []) as AttachedContactRow[]).map((c) => c.contact_id),
    ...reps.ids,
  ]).size;
  const contactSortHead = (id: string, label: string) => (
    <HubSortButton
      active={contactTable.sort?.columnId === id ? contactTable.sort.direction : undefined}
      onClick={() => contactTable.toggleSort(id)}
    >
      {label}
    </HubSortButton>
  );
  const contactAriaSort = (id: string) =>
    contactTable.sort?.columnId === id ? (contactTable.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined;

  if (loading) {
    return (
      <div className="min-h-screen p-3 sm:p-6">
        <div className="text-center py-12">Loading company details...</div>
      </div>
    );
  }

  if (!company) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={Building2}
          title="Company Not Found"
          description="The requested company could not be found"
          badge="CRM"
/>
        <div className="p-6">
          <Button variant="ghost" onClick={() => navigate('/crm')}>
            <ArrowLeft className="h-4 w-4 mr-2"/>
            Back to CRM
          </Button>
        </div>
      </div>
    );
  }

  // Role gating: a pure supplier (is_supplier && !is_customer) hides the whole
  // commercial schema (pricing, discounts, invoicing, customer finance tabs) — we
  // buy from them, we don't sell to them. Customers (or both, or legacy rows with
  // neither flag) keep the full commercial profile. Supplier features (Products tab,
  // factory link) show whenever is_supplier is set.
  const isPureSupplier = !!company.is_supplier && !company.is_customer;
  const showCommercial = !isPureSupplier;
  const showSupplierFeatures = !!company.is_supplier;
  const tradeName = (company.commercial_title || '').trim();
  const showTradeName = !!tradeName && tradeName.toLowerCase() !== (company.name || '').trim().toLowerCase();
  const initials = (company.name || '?').trim().split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
  // People the Activity composer can email / add as meeting attendees: the company's own
  // inbox (emailable only) + each attached contact.
  // A company's email goes to a real person in the Inbox, so the thread lands on a contact.
  const emailRep = (company.contacts ?? []).find((c: any) => (c.contact_email ?? '').trim());
  const timelinePeople: TimelinePerson[] = [
    ...(company.email ? [{ id: company.id || 'company', name: company.name || 'Company', email: company.email, kind: 'company' as const }] : []),
    ...((company.contacts ?? []).map((c: any) => ({ id: c.contact_id, name: c.contact_name, email: c.contact_email, kind: 'contact' as const }))),
  ];

  return (
    <div className="min-h-screen">
      <div className="p-3 sm:p-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Button variant="ghost" onClick={() => navigate('/crm')}>
            <ArrowLeft className="h-4 w-4 mr-2"/>
            Back to CRM
          </Button>
          {/* View-first: existing companies save per field inline. Only create needs Create/Cancel. */}
          {isNew ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => navigate('/crm')}>Cancel</Button>
              {nameDuplicate && (
                <Button variant="outline" onClick={() => void handleSave(true)} disabled={saving}
                  title={`A business named "${nameDuplicate.name}" already exists`}>
                  Create anyway
                </Button>
              )}
              <Button onClick={() => void handleSave()} disabled={saving}>
                <Save className="h-4 w-4 mr-2"/>
                {saving ? 'Saving...' : 'Create Company'}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-end gap-1">
              <div className="flex items-center gap-2">
                {researchStatus && <span className="text-xs text-muted-foreground">{researchStatus}</span>}
                <Button
                  variant="outline"
                  onClick={() => runResearch({ silentSkip: true })}
                  disabled={aadeBusy}
                  title="Refresh from ΑΑΔΕ + ΓΕΜΗ registries and re-run business research (website, phone, socials)"
                >
                  {aadeBusy ? <Loader2 className="h-4 w-4 mr-2 animate-spin"/> : <RefreshCw className="h-4 w-4 mr-2"/>}
                  {aadeBusy ? 'Researching…' : 'Refresh research'}
                </Button>
                <Button variant="outline" onClick={() => setShowMerge(true)} title="Merge a duplicate of this company into one record">
                  <Merge className="h-4 w-4 mr-2"/>
                  Merge
                </Button>
                <MergeRecordsDialog recordType="company" current={{ id: company.id, name: company.name || '' }}
                  open={showMerge} onOpenChange={setShowMerge} onMerged={(sid) => { if (sid !== company.id) { navigate(`/crm/companies/${sid}`, { replace: true }); return; } void loadCompany(); bumpActivity(); }} />
              </div>
              {researchSummary && !aadeBusy && (
                <p className="text-[11px] text-muted-foreground max-w-md text-right leading-snug">{researchSummary}</p>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
          {/* ── SIDEBAR: identity, quick actions, Company Details ── */}
          <aside className="space-y-3 lg:sticky lg:top-4">
            <Card>
              <CardContent className="p-4 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground text-lg font-medium">{initials}</div>
                  <div className="min-w-0">
                    <div className="text-lg font-medium leading-tight truncate">{company.name || 'Untitled Company'}</div>
                    {showTradeName && (<div className="text-sm text-foreground/80 truncate">Trading as {tradeName}</div>)}
                    <div className="text-sm text-muted-foreground truncate">{[company.city, company.country].filter(Boolean).join(', ') || 'Company'}</div>
                  </div>
                </div>
                {!isNew && company.id && (
                  <CompanyLogo key={company.id} companyId={company.id} name={company.name} website={company.website}
                    logo_path={company.logo_path} logo_origin={company.logo_origin} logo_checked_at={company.logo_checked_at}
                    onChange={(next) => setCompany((prev) => (prev ? { ...prev, ...next } : prev))} />
                )}
                {(company.is_customer || company.is_supplier) && (
                  <div className="flex flex-wrap gap-1.5">
                    {company.is_customer && <Badge variant="secondary">Customer</Badge>}
                    {company.is_supplier && <Badge variant="secondary">Supplier</Badge>}
                  </div>
                )}
                <div className="grid grid-cols-3 gap-1.5">
                  <button type="button" onClick={() => activityRef.current?.composeEmail()} disabled={!timelinePeople.some((p) => p.email)}
                    className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-40 disabled:pointer-events-none">
                    <Send className="h-4 w-4" /> Email
                  </button>
                  {company.phone ? (
                    <a href={`tel:${company.phone}`}
                      className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                      <Phone className="h-4 w-4" /> Call
                    </a>
                  ) : (
                    <button type="button" disabled
                      className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground opacity-40 pointer-events-none">
                      <Phone className="h-4 w-4" /> Call
                    </button>
                  )}
                  <button type="button" onClick={() => setMainTab('activity')}
                    className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                    <MessageSquare className="h-4 w-4" /> Note
                  </button>
                </div>
              </CardContent>
            </Card>

            <CollapsibleCard title="Company Details" icon={Building2} defaultOpen contentClassName="space-y-4">
                <div className="grid grid-cols-1 gap-y-2">
                  <div>
                    <InlineText alwaysEdit={isNew} label="Company Name *" value={company.name} onSave={(v) => patchInline({ name: (v as string) ?? '' })} placeholder="Acme LLC" copy={false} />
                  </div>
                  <div>
                    <InlineText alwaysEdit={isNew} label="Trading Name (Διακριτικός Τίτλος)" value={company.commercial_title} onSave={(v) => patchInline({ commercial_title: v })} placeholder="e.g. Furnibath" copy={false} />
                  </div>
                  <div>
                    <div className="text-xs font-medium text-muted-foreground">Industry</div>
                    {isNew ? (
                      <p className="text-sm text-muted-foreground mt-0.5">Save the company first to assign industries.</p>
                    ) : (
                      <div className="mt-0.5 flex min-h-[28px] items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm">{company.industry || '—'}</span>
                        <Button type="button" size="sm" variant="ghost" className="shrink-0"
                          onClick={() => { setMainTab('details'); setDetailsTab('categories'); }}>
                          Edit
                        </Button>
                      </div>
                    )}
                  </div>
                  <div className="flex items-end">
                    <div className="flex-1">
                      <InlineText alwaysEdit={isNew} type="email" label="Email" value={company.email} onSave={(v) => patchInline({ email: v })} placeholder="contact@company.com" />
                    </div>
                    <Button type="button" size="icon" variant="ghost" onClick={() => activityRef.current?.composeEmail(company.email ? { email: company.email, name: company.name || null } : undefined)} disabled={!company.email}
                      title={company.email ? `Send email to ${company.email}` : 'No email on file'} className="shrink-0 h-7 w-7 ml-2 text-muted-foreground hover:bg-transparent hover:text-foreground">
                      <Send className="h-4 w-4"/>
                    </Button>
                  </div>
                  <InlineText alwaysEdit={isNew} type="tel" label="Phone" value={company.phone} onSave={(v) => patchInline({ phone: v })} placeholder="+1 (555) 123-4567" />
                  <InlineText alwaysEdit={isNew} type="url" label="Website" value={company.website} onSave={(v) => patchInline({ website: v })} placeholder="https://company.com" />
                  <InlineText alwaysEdit={isNew} label="Employee Count" value={company.employee_count} onSave={(v) => patchInline({ employee_count: v })} placeholder="e.g. 1-10, 50, 500+" copy={false} />
                  <InlineText alwaysEdit={isNew} label="Annual Revenue" value={company.annual_revenue} onSave={(v) => patchInline({ annual_revenue: v })} placeholder="e.g. $1M - $10M" copy={false} />
                  <div>
                    <InlineText alwaysEdit={isNew} multiline label="Description" value={company.description} onSave={(v) => patchInline({ description: v })} placeholder="Brief description of the company…" copy={false} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-3 mt-1 border-t">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Tag className="h-3.5 w-3.5"/>Role</span>
                    <label htmlFor="role_is_customer" className="flex items-center gap-2 text-sm cursor-pointer">
                      <Checkbox id="role_is_customer" checked={!!company.is_customer} onCheckedChange={(v) => patchInline({ is_customer: v === true })} />
                      Customer
                    </label>
                    <label htmlFor="role_is_supplier" className="flex items-center gap-2 text-sm cursor-pointer">
                      <Checkbox id="role_is_supplier" checked={!!company.is_supplier} onCheckedChange={(v) => patchInline({ is_supplier: v === true })} />
                      Supplier
                    </label>
                  </div>
                </div>
            </CollapsibleCard>

            <div className="px-1 text-xs text-muted-foreground">
              Created {formatDate(company.created_at)}{company.updated_at ? ` · Updated ${formatDate(company.updated_at)}` : ''}
            </div>
          </aside>

          {/* ── MAIN: activity-first tabs ── */}
          <div className="min-w-0">
            <Tabs value={mainTab} onValueChange={setMainTab} className="space-y-4">
              <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
                <TabsTrigger value="activity" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Clock className="h-4 w-4 mr-2"/>Activity</TabsTrigger>
                <TabsTrigger value="details" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Building2 className="h-4 w-4 mr-2"/>Details</TabsTrigger>
                {(showCommercial || showSupplierFeatures) && (
                  <TabsTrigger value="account" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Wallet className="h-4 w-4 mr-2"/>Account</TabsTrigger>
                )}
                <TabsTrigger value="contacts" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Users className="h-4 w-4 mr-2"/>Contacts ({contactCount})</TabsTrigger>
                <TabsTrigger value="work" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><FolderKanban className="h-4 w-4 mr-2"/>Work</TabsTrigger>
                {company.is_supplier && (
                  <TabsTrigger value="products" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Package className="h-4 w-4 mr-2"/>Products</TabsTrigger>
                )}
                {company.is_supplier && !isNew && (
                  <TabsTrigger value="market" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><TrendingUp className="h-4 w-4 mr-2"/>Market</TabsTrigger>
                )}
                <TabsTrigger value="social" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Globe className="h-4 w-4 mr-2"/>Social &amp; Web</TabsTrigger>
                {!isNew && (
                  <TabsTrigger value="signals" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Radar className="h-4 w-4 mr-2"/>Signals</TabsTrigger>
                )}
              </TabsList>

              {/* Details — section nav (left) + property panel (right). */}
              <TabsContent value="details">
                <Tabs value={detailsTab} onValueChange={setDetailsTab} orientation="vertical" className="flex flex-col gap-6 lg:flex-row lg:items-start">
                  <TabsList className="section-rail h-auto w-full shrink-0 flex-row justify-start gap-1 bg-transparent p-0 lg:w-52 lg:flex-col lg:flex-nowrap">
                    <TabsTrigger value="address" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><MapPin className="h-4 w-4 mr-2"/>Address &amp; Phone</TabsTrigger>
                    <TabsTrigger value="tax" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><ShieldCheck className="h-4 w-4 mr-2"/>Tax &amp; VAT</TabsTrigger>
                    {showCommercial && (
                      <TabsTrigger value="commercial" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Receipt className="h-4 w-4 mr-2"/>Commercial &amp; VAT</TabsTrigger>
                    )}
                    {company.id && (
                      <TabsTrigger value="categories" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Tags className="h-4 w-4 mr-2"/>Categories</TabsTrigger>
                    )}
                    {showSupplierFeatures && (
                      <TabsTrigger value="factory" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Package className="h-4 w-4 mr-2"/>Supplier profile</TabsTrigger>
                    )}
                    {showSupplierFeatures && !isNew && can('pricing.manage') && (
                      <TabsTrigger value="price_lists" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Percent className="h-4 w-4 mr-2"/>Price Lists</TabsTrigger>
                    )}
                    {showSupplierFeatures && !isNew && (
                      <TabsTrigger value="warranty" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><ShieldCheck className="h-4 w-4 mr-2"/>Warranty</TabsTrigger>
                    )}
                    {!isNew && company.id && <CustomFieldTabTriggers recordType="company" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground" icon={<ListPlus className="h-4 w-4 mr-2" />} />}
                  </TabsList>

                  <div className="min-w-0 w-full flex-1 space-y-4">
                    <TabsContent value="address" className="mt-0 space-y-4">
                      <HubSubViews
                        aria-label="Address sections"
                        views={[
                          { id: 'address', label: 'Address', icon: MapPin, content: (<>
                      <Card>
                        <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
                          <div className="min-w-0">
                            <CardTitle className="flex items-center gap-2"><MapPin className="h-4 w-4 text-muted-foreground"/>Main address</CardTitle>
                            <CardDescription className="truncate">
                              {addressSummary || 'The registered address every document is addressed to.'}
                            </CardDescription>
                          </div>
                          <AddressMapLink address={company} variant="button" label="Google Maps" className="shrink-0" />
                        </CardHeader>
                        <CardContent>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                          <InlineText alwaysEdit={isNew} label="Street Address" value={company.address} onSave={(v) => patchInline({ address: v })} placeholder="123 Main Street" />
                          <InlineText alwaysEdit={isNew} label="City" value={company.city} onSave={(v) => patchInline({ city: v })} placeholder="San Francisco" />
                          <InlineText
                            alwaysEdit={isNew}
                            label="State / Province"
                            value={company.state}
                            onSave={(v) => patchInline({ state: v })}
                            placeholder={isGreek ? 'Attica' : 'CA'}
                            hint={isGreek ? 'Derived from the ΤΚ (περιφέρεια) when left blank. Type a value to override.' : undefined}
                          />
                          <InlineText alwaysEdit={isNew} label="Postal Code" value={company.postal_code} onSave={(v) => patchInline({ postal_code: v })} placeholder="94102" />
                          <InlineText alwaysEdit={isNew} label="Country" value={company.country} onSave={(v) => patchInline({ country: v })} placeholder="United States" />
                        </div>
                        </CardContent>
                      </Card>
                      <AddressUnitsManager companyId={isNew ? undefined : id} />
                      {isNew && newCustomFields.section}
                      {!isNew && company.id && <CustomFieldsPanel recordType="company" recordId={company.id} record={company as unknown as Record<string, unknown>} placement="details" />}
                          </>) },
                          { id: 'phones', label: 'Phones', icon: Phone, hidden: !activeWorkspaceId, content: (
                        <CrmPhonesCard workspaceId={activeWorkspaceId} companyId={isNew ? undefined : id} />
                          ) },
                          { id: 'google', label: 'Google Profile', icon: Globe, hidden: !activeWorkspaceId || isNew || !id, content: (
                        <GoogleBusinessCard companyId={id} partyName={company.name} address={company} />
                          ) },
                        ]}
                      />
                    </TabsContent>

                    <TabsContent value="tax" className="mt-0 space-y-4">
                      <HubSubViews
                        aria-label="Tax sections"
                        views={[
                          { id: 'tax', label: 'Tax & VAT', icon: Receipt, content: (<>
                      {!company.aade_data_at && (
                      <Card className="border-primary/30 bg-primary/5">
                        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-end gap-3">
                          <div className="flex-1 space-y-1.5">
                            <Label htmlFor="aade-vat" className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" /> Import with myAADE</Label>
                            <p className="text-xs text-muted-foreground">Enter a Greek VAT number (ΑΦΜ) to pull the official business name, address, tax office (ΔΟΥ) and activity straight from the ΑΑΔΕ registry.</p>
                            <Input id="aade-vat" value={company.vat_number || ''} onChange={(e) => setCompany((prev) => prev ? { ...prev, vat_number: e.target.value } : prev)} onBlur={(e) => { if ((e.target.value || '') !== '') patchInline({ vat_number: e.target.value }); }} placeholder="9-digit ΑΦΜ" className="max-w-xs" />
                          </div>
                          <Button onClick={lookupAade} disabled={aadeBusy || (company.vat_number || '').replace(/[^0-9]/g, '').length !== 9}>
                            {aadeBusy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ShieldCheck className="h-4 w-4 mr-2" />}
                            Import with myAADE
                          </Button>
                        </CardContent>
                      </Card>
                      )}
                      <Card>
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-muted-foreground"/>Tax &amp; VAT</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-2">
                            <InlineSelect alwaysEdit={isNew} label="VAT Country" value={company.country_code ?? undefined} placeholder="Not set" options={VAT_COUNTRY_OPTIONS.map((o) => ({ value: o.code, searchText: `${o.code} ${o.name}`, label: <span className="flex items-center gap-2"><span className="font-mono text-[10px] w-7">{o.code}</span>{o.name}{o.eu && <Badge variant="outline" className="text-[9px] py-0">EU</Badge>}</span> }))} displayValue={company.country_code ? <span className="font-mono">{company.country_code}</span> : undefined} onSave={(v) => patchInline({ country_code: v })} />
                            <InlineText alwaysEdit={isNew} label="VAT Number" value={company.vat_number} onSave={(v) => patchInline({ vat_number: v })} placeholder="123456789" />
                            <InlineText alwaysEdit={isNew} label="Tax Office" value={company.tax_office} onSave={(v) => patchInline({ tax_office: v })} placeholder="Not set" />
                            <InlineText alwaysEdit={isNew} label="Γ.Ε.ΜΗ. (GEMI) Number" value={company.gemi_number} onSave={(v) => patchInline({ gemi_number: v })} placeholder="Auto-filled from ΓΕΜΗ" />
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            {(company.country_code || '').toUpperCase() === 'EL' && (company.vat_number || '').replace(/[^0-9]/g, '').length === 9 && (
                              <Button type="button" variant="outline" onClick={lookupAade} disabled={aadeBusy} title="Fetch full business details from AADE and pre-fill the form">
                                {aadeBusy ? <Loader2 className="h-4 w-4 animate-spin"/> : <Building2 className="h-4 w-4"/>}
                                Fetch from AADE + ΓΕΜΗ
                              </Button>
                            )}
                            <Button type="button" variant="outline" onClick={handleVies} disabled={viesBusy || !company.vat_number?.trim() || !company.country_code?.trim()}>
                              {viesBusy ? <Loader2 className="h-4 w-4 animate-spin"/> : <ShieldCheck className="h-4 w-4"/>}
                              Validate (VIES)
                            </Button>
                            <Button type="button" variant="outline" onClick={() => void handlePeppol()} disabled={peppolBusy || isNew || !company.vat_number?.trim()}>
                              {peppolBusy ? <Loader2 className="h-4 w-4 animate-spin"/> : <Send className="h-4 w-4"/>}
                              Check Peppol
                            </Button>
                            {company.peppol_participant_id ? (
                              <Badge variant={company.peppol_accepts_invoices ? 'success' : 'warning'} title={company.peppol_participant_id}>
                                {company.peppol_accepts_invoices ? 'Peppol: receives invoices' : 'Peppol: listed, no invoice type'}
                              </Badge>
                            ) : company.peppol_checked_at ? (
                              <Badge variant="neutral">Not on Peppol · {formatDate(company.peppol_checked_at)}</Badge>
                            ) : null}
                            {company.vat_validated === true && (
                              <Badge variant="secondary" className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">{company.vat_validation_source === 'aade' ? 'AADE Active' : 'VAT verified'}{company.vat_validated_at ? ` · ${formatDate(company.vat_validated_at)}` : ''}</Badge>
                            )}
                            {company.vat_validated === false && (
                              <Badge variant="destructive">{company.vat_validation_source === 'aade' ? 'AADE: business inactive' : 'VAT not recognised by VIES'}</Badge>
                            )}
                            {company.vat_validated_name && (<span className="text-sm text-muted-foreground">Registered as <span className="text-foreground">{company.vat_validated_name}</span></span>)}
                          </div>
                          {/* Only set when the register answered in Cyrillic/Greek — the registered
                              value above stays authoritative; this is a readability aid. */}
                          {company.vat_validated_name_latin && (<p className="text-xs text-muted-foreground">Latin: <span className="text-foreground/80">{company.vat_validated_name_latin}</span></p>)}
                          {company.vat_validated_address && (<p className="text-xs text-muted-foreground">{company.vat_validated_address}</p>)}
                          {company.vat_validated_address_latin && (<p className="text-xs text-muted-foreground">Latin: {company.vat_validated_address_latin}</p>)}
                          {(company.kad_primary || company.legal_status || company.commercial_title || (Array.isArray(company.kad_all) && company.kad_all.length > 0) || company.gemi_data) && (
                            <div className="rounded-md border border-primary/15 bg-primary/[0.03] p-3 space-y-1 text-xs">
                              {company.commercial_title && (<div><span className="text-muted-foreground">Commercial title: </span><span className="text-foreground">{company.commercial_title}</span></div>)}
                              {company.legal_status && (<div><span className="text-muted-foreground">Legal form: </span><span className="text-foreground">{company.legal_status}</span></div>)}
                              {company.kad_primary && (<div><span className="text-muted-foreground">Primary activity code (KAD): </span><span className="text-foreground">{company.kad_primary}{company.kad_primary_description ? ` — ${company.kad_primary_description}` : ''}</span></div>)}
                              {company.business_start_date && (<div><span className="text-muted-foreground">Operating since: </span><span className="text-foreground">{company.business_start_date}</span></div>)}
                              <CompanyRegistryDetails companyId={isNew ? undefined : id} kadAll={company.kad_all as KadEntry[] | null | undefined} gemiData={company.gemi_data} onContactAdded={() => loadCompany()} />
                            </div>
                          )}
                        </CardContent>
                      </Card>
                          </>) },
                          { id: 'bank', label: 'Bank Accounts', icon: Landmark, hidden: isNew || !id || !activeWorkspaceId, content: (
                        <CrmBankAccountsCard workspaceId={activeWorkspaceId} companyId={id} onPartyUpdated={() => void loadCompany()} />
                          ) },
                        ]}
                      />
                    </TabsContent>

                    {showCommercial && (
                      <TabsContent value="commercial" className="mt-0 space-y-4">
                        <Card>
                          <CardHeader className="flex flex-row items-start justify-between gap-2">
                            <CardTitle className="flex items-center gap-2"><Percent className="h-4 w-4"/>Pricing</CardTitle>
                            {/* Commercial terms as a reusable preset (#322) — the template updates
                                THIS company; a CRM party is never created from a template. */}
                            {!isNew && id && (
                              <div className="flex items-center gap-1">
                                <Button variant="outline" size="sm" onClick={() => setTermsPickerOpen(true)}>
                                  <Layers className="h-3.5 w-3.5 mr-1" /> Apply terms
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => setSaveTermsOpen(true)} title="Save these terms as a reusable preset">
                                  Save as preset
                                </Button>
                              </div>
                            )}
                          </CardHeader>
                          <CardContent>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                              <InlineSelect alwaysEdit={isNew} label="Pricing Level" value={company.user_level_key ?? undefined} unsetValue="__default__" placeholder="Standard" options={pricingLevels.map((l) => ({ value: l.level_key, label: l.label }))} onSave={(v) => savePricing({ user_level_key: v })} hint="Tier this customer buys at — discount applies off retail on quotes." />
                              <InlineText alwaysEdit={isNew} type="number" label="Customer Discount % (Override)" value={company.discount_percent ?? undefined} onSave={(v) => savePricing({ discount_percent: v })} placeholder="e.g. 50" copy={false} hint="Overrides the level's discount. Empty = use the level." />
                              <div className="md:col-span-2">
                                <InlineText alwaysEdit={isNew} multiline label="Discount Notes" value={company.discount_notes} onSave={(v) => patchInline({ discount_notes: v })} placeholder="e.g. Long-term partner — 50% per 2025 agreement." copy={false} />
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                        {!isNew && id && <CustomerPriceTermsCard subject="company" subjectId={id} />}
                        <Card>
                          <CardHeader><CardTitle className="flex items-center gap-2"><Receipt className="h-4 w-4"/>Invoicing &amp; VAT</CardTitle></CardHeader>
                          <CardContent className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                              <InlineSelect alwaysEdit={isNew} label="Segment" value={company.contact_group ?? undefined} unsetValue="none" placeholder="Unsegmented" options={[{ value: 'b2b', label: 'B2B' }, { value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'public_sector', label: 'Public Sector' }]} onSave={(v) => patchInline({ contact_group: v })} hint="Groups this party for filtering and statement batches." />
                              {/* #446: withholding is a SEPARATE fact from the segment. The
                                  segment drives B2G document type; this drives arthro 64 - 4% on
                                  goods, 8% on services - which is deducted from what they pay us.
                                  Without it a fully-paid public-sector sale reads part-unpaid. */}
                              <InlineSelect
                                alwaysEdit={isNew}
                                label="Withholds Tax (φορέας γενικής κυβέρνησης)"
                                value={company.is_government_body ? 'yes' : 'no'}
                                options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes — Withholds άρθρο 64' }]}
                                onSave={(v) => patchInline({ is_government_body: v === 'yes' })}
                                hint="A public body pays 96% of a goods invoice and remits 4% to the state. Recording it here is what stops the rest reading as debt."
                              />
                              <InlineSelect alwaysEdit={isNew} label="Default VAT-Exemption Category" value={company.vat_exemption_reason ?? undefined} unsetValue="__none" placeholder="None" options={MYDATA_EXEMPTION_CATEGORIES.map((c) => ({ value: String(c.code), searchText: `${c.code} ${c.label}`, label: <span><span className="font-mono text-[10px] mr-2">{c.code}</span>{c.label}</span> }))} displayValue={company.vat_exemption_reason ? <span><span className="font-mono text-[10px] mr-2">{company.vat_exemption_reason}</span>{MYDATA_EXEMPTION_CATEGORIES.find((c) => String(c.code) === company.vat_exemption_reason)?.label}</span> : undefined} onSave={(v) => patchInline({ vat_exemption_reason: v })} hint="Reason a line carries no separately-shown VAT (myDATA codes 1–31). The rate itself (24/13/6%) is set per product/line, not here." />
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <div className="space-y-1">
                                <Label htmlFor="include_in_myf" className="cursor-pointer">Include in MYF report</Label>
                                <p className="text-xs text-muted-foreground">Default for the “Include in MYF report” toggle when invoicing this party (the ΜΥΦ client/supplier ledger summary).</p>
                              </div>
                              <Switch id="include_in_myf" checked={company.include_in_myf !== false} onCheckedChange={(v) => patchInline({ include_in_myf: v })}/>
                            </div>
                            <Collapsible defaultOpen={!!(company.billing_name || company.billing_vat || company.billing_tax_office || company.billing_country_code || company.billing_street || company.billing_city || company.billing_postal_code)}>
                              <div className="rounded-md border border-border/60">
                                <CollapsibleTrigger className="group/bill flex w-full items-center justify-between gap-2 p-3 text-left">
                                  <span className="text-xs"><span className="text-foreground font-medium">Separate billing identity</span> <span className="text-muted-foreground">— only when invoices go to a different legal entity (different ΑΦΜ / name / address)</span></span>
                                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/bill:rotate-180" />
                                </CollapsibleTrigger>
                                <CollapsibleContent>
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 p-3 pt-0">
                                    <InlineText alwaysEdit={isNew} label="Billing Name" value={company.billing_name} onSave={(v) => patchInline({ billing_name: v })} placeholder="Legal entity name" />
                                    <InlineText alwaysEdit={isNew} label="Billing VAT (ΑΦΜ)" value={company.billing_vat} onSave={(v) => patchInline({ billing_vat: v })} placeholder="EL123456789" />
                                    <InlineText alwaysEdit={isNew} label="Tax Office (ΔΟΥ)" value={company.billing_tax_office} onSave={(v) => patchInline({ billing_tax_office: v })} />
                                    <InlineSelect alwaysEdit={isNew} label="VAT country" value={company.billing_country_code ?? undefined} placeholder="Not set" options={VAT_COUNTRY_OPTIONS.map((o) => ({ value: o.code, searchText: `${o.code} ${o.name}`, label: <span><span className="font-mono text-[10px] mr-2">{o.code}</span>{o.name}</span> }))} displayValue={company.billing_country_code ? <span className="font-mono">{company.billing_country_code}</span> : undefined} onSave={(v) => patchInline({ billing_country_code: v })} />
                                    <InlineText alwaysEdit={isNew} label="Street" value={company.billing_street} onSave={(v) => patchInline({ billing_street: v })} />
                                    <InlineText alwaysEdit={isNew} label="Number" value={company.billing_street_number} onSave={(v) => patchInline({ billing_street_number: v })} />
                                    <InlineText alwaysEdit={isNew} label="Postal Code" value={company.billing_postal_code} onSave={(v) => patchInline({ billing_postal_code: v })} />
                                    <InlineText alwaysEdit={isNew} label="City" value={company.billing_city} onSave={(v) => patchInline({ billing_city: v })} />
                                  </div>
                                </CollapsibleContent>
                              </div>
                            </Collapsible>
                          </CardContent>
                        </Card>
                      </TabsContent>
                    )}

                    {company.id && (
                      <TabsContent value="categories" className="mt-0">
                        <Card>
                          <CardHeader>
                            <CardTitle className="flex items-center gap-2"><Tags className="h-4 w-4 text-muted-foreground"/>Categories</CardTitle>
                            <CardDescription>How this company is filed — the lists it appears on across the CRM.</CardDescription>
                          </CardHeader>
                          <CardContent>
                            <CategoryAssignmentPicker bare target={{ kind: 'company', id: company.id }}/>
                          </CardContent>
                        </Card>

                        <Card className="mt-4">
                          <CardHeader>
                            <CardTitle className="flex items-center gap-2"><Package className="h-4 w-4 text-muted-foreground"/>What they deal in</CardTitle>
                            <CardDescription>
                              The product categories this company supplies — the same categories
                              products are filed under on import. Doubles as the Industry field.
                            </CardDescription>
                          </CardHeader>
                          <CardContent>
                            <SupplyCategorySelect
                              target={{ kind: 'company', id: company.id }}
                              onChange={(names) => patchInline({ industry: names.join(', ') })}
                            />
                          </CardContent>
                        </Card>
                      </TabsContent>
                    )}

                    {showSupplierFeatures && (
                      <TabsContent value="factory" className="mt-0 space-y-4">
                        <SupplierProfileCard value={company} filled={company as unknown as Record<string, unknown>} onSave={(patch) => patchInline(patch)} />
                        <FactoryLinkCard value={company.factory_names ?? []} supplierName={company.name} workspaceId={activeWorkspaceId ?? ''} onChange={handleFactoryPinChange} />
                      </TabsContent>
                    )}
                    {showSupplierFeatures && !isNew && id && activeWorkspaceId && can('pricing.manage') && (
                      <TabsContent value="price_lists" className="mt-0">
                        <FactoryPricePanel workspaceId={activeWorkspaceId} companyId={id} />
                      </TabsContent>
                    )}
                    {showSupplierFeatures && !isNew && activeWorkspaceId && (
                      <TabsContent value="warranty" className="mt-0">
                        <CompanyWarrantyPanel workspaceId={activeWorkspaceId} company={company} onSave={(warranty_months) => patchInline({ warranty_months })} />
                      </TabsContent>
                    )}
                    {!isNew && company.id && <CustomFieldTabContents recordType="company" recordId={company.id} record={company as unknown as Record<string, unknown>} contentClassName="mt-0" />}
                  </div>
                </Tabs>
              </TabsContent>

          {company.is_supplier && (
            <TabsContent value="products" className="space-y-4">
              <SupplierProductsTab workspaceId={activeWorkspaceId ?? ''} companyId={company.id}/>
            </TabsContent>
          )}

          {company.is_supplier && !isNew && (
            <TabsContent value="market" className="space-y-4">
              <CompanyMarketTab
                workspaceId={activeWorkspaceId ?? null}
                companyId={company.id}
                company={{
                  name: company.name,
                  industry: company.industry,
                  kad_codes: company.kad_codes,
                  city: company.city,
                  country: company.country,
                  vat_number: company.vat_number,
                  website: company.website,
                }}
              />
            </TabsContent>
          )}

          {!isNew && (
            <TabsContent value="signals" className="space-y-4">
              <CompanySignalsPanel website={company.website} />
            </TabsContent>
          )}

          <TabsContent value="contacts" className="space-y-4">
            <HubSubViews
              aria-label="Company people"
              views={[
                { id: 'people', label: 'People', icon: Users, content: (
            <Card>
              <CardHeader className="border-b border-border/60 px-5 py-3 flex-row items-center justify-between gap-3 flex-wrap space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2"><Users className="h-4 w-4"/> Attached Contacts</CardTitle>
                  <p className="text-xs text-muted-foreground pt-1">
                    People at this company. Role falls back to the person&apos;s own title when the attachment does not state one.
                  </p>
                </div>
                <Button onClick={() => setShowAddContactDialog(true)} size="sm">
                  <Plus className="h-4 w-4 mr-2"/>
                  Add contact
                </Button>
              </CardHeader>
              <CardContent className="p-0">
                {!company.contacts || company.contacts.length === 0 ? (
                  <div className="p-12 text-center text-sm text-muted-foreground">
                    {reps.representedBy > 0
                      ? 'Nobody at the factory itself yet. Orders go through the agency above.'
                      : 'No contacts attached to this company yet.'}
                    <div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-4"
                        onClick={() => setShowAddContactDialog(true)}
>
                        <Plus className="h-4 w-4 mr-2"/>
                        Add first contact
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                  {company.contacts.length > 8 && (
                    <HubToolbar
                      search={contactTable.search}
                      onSearchChange={contactTable.setSearch}
                      searchPlaceholder="Search contacts"
                    />
                  )}
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead aria-sort={contactAriaSort('name')}>{contactSortHead('name', 'Name')}</TableHead>
                        <TableHead aria-sort={contactAriaSort('position')} className="hidden md:table-cell">
                          {contactSortHead('position', 'Position / Title')}
                        </TableHead>
                        <TableHead aria-sort={contactAriaSort('email')} className="hidden sm:table-cell">
                          {contactSortHead('email', 'Email')}
                        </TableHead>
                        <TableHead className="hidden lg:table-cell">Phone</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {contactTable.rows.length === 0 && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={5} className="p-0">
                            <HubEmptyState
                              variant="filtered"
                              title="No contacts match"
                              action={<Button size="sm" variant="outline" onClick={contactTable.reset}>Clear filters</Button>}
                            />
                          </TableCell>
                        </TableRow>
                      )}
                      {contactTable.rows.map((contact) => (
                        <TableRow key={contact.relationship_id}>
                          <TableCell className="max-w-[18rem] break-words font-medium">
                            {contact.contact_name ? (
                              <HubCellLink to={`/crm/contacts/${contact.contact_id}`}>{contact.contact_name}</HubCellLink>
                            ) : (
                              <HubCellEmpty />
                            )}
                            {/* Primary reads as a plain coloured word, never a pill. */}
                            {contact.is_primary && (
                              <span className="ml-2 text-[10px] text-emerald-600 dark:text-emerald-400">Primary</span>
                            )}
                          </TableCell>
                          <TableCell className="hidden max-w-[16rem] break-words md:table-cell">
                            {contact.contact_position || <HubCellEmpty />}
                          </TableCell>
                          <TableCell className="hidden max-w-[18rem] break-all sm:table-cell">
                            {contact.contact_email ? (
                              <HubCellLink to={inboxComposeEmailUrl({ to: contact.contact_email, contactId: contact.contact_id })}>
                                {contact.contact_email}
                              </HubCellLink>
                            ) : (
                              <HubCellEmpty />
                            )}
                          </TableCell>
                          <TableCell className="hidden whitespace-nowrap lg:table-cell">
                            {contact.contact_phone ? (
                              <a href={`tel:${contact.contact_phone}`} className="text-primary hover:underline">
                                {contact.contact_phone}
                              </a>
                            ) : (
                              <HubCellEmpty />
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              title="Detach contact"
                              aria-label="Detach contact"
                              onClick={() => handleDetachContact(contact.relationship_id)}
>
                              <Trash2 className="h-3.5 w-3.5 text-destructive"/>
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  </>
                )}
              </CardContent>
            </Card>
                ) },
                { id: 'representation', label: 'Representation', icon: Building2, hidden: !(company?.id && activeWorkspaceId && showSupplierFeatures), content: (
              <CompanyRepresentationsCard companyId={company.id} workspaceId={activeWorkspaceId} isAgency={company.supplier_type === 'agent'} onChange={() => setRepsVersion((v) => v + 1)} />
                ) },
              ]}
            />
          </TabsContent>

          {/* Social & Web Tab */}
          <TabsContent value="social" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Social Media & Web Presence</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                  <InlineText alwaysEdit={isNew} type="url" label="LinkedIn" value={company.linkedin} onSave={(v) => patchInline({ linkedin: v })} placeholder="https://linkedin.com/company/…" />
                  <InlineText alwaysEdit={isNew} type="url" label="Twitter / X" value={company.twitter} onSave={(v) => patchInline({ twitter: v })} placeholder="https://twitter.com/…" />
                  <InlineText alwaysEdit={isNew} type="url" label="Facebook" value={company.facebook} onSave={(v) => patchInline({ facebook: v })} placeholder="https://facebook.com/…" />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Activity Tab — the shared record-activity element (identical to the
              contact record). forceMount keeps it (and its portalled email dialog)
              reachable from the sidebar / Details quick-actions on any tab. */}
          <TabsContent value="activity" forceMount className="space-y-4 data-[state=inactive]:hidden">
            {company.id && showCommercial && <CustomerHealthStrip companyId={company.id} />}
            {company.id ? (
              <CrmRecordActivity
                ref={activityRef}
                target={{ kind: 'company', id: company.id }}
                workspaceId={activeWorkspaceId}
                people={timelinePeople}
                recordLabel={company.name}
                refreshKey={activityRefresh}
                onComposeEmail={emailRep
                  ? () => navigate(inboxComposeEmailUrl({ to: emailRep.contact_email, contactId: emailRep.contact_id }))
                  : undefined}
              />
            ) : (
              <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Create this company to start logging activity.</CardContent></Card>
            )}
          </TabsContent>

          {/* Account = one flow: the money summary up top (orders, owed, paid, net + AR aging),
              then the Orders list itself as the working surface. An order tracks real cash only
              (open an order → Received / money in-out / Invoices / Payments); the per-order
              "virtual receivable/payable" concept was removed. Shown for customers AND suppliers
              — for a supplier the overview flips to "we owe them" + their bills & money-out, and
              the customer-only cards (repeat-buy, pricing rules) are hidden. */}
          {/* Projects — the same shared element the contact record mounts. Includes projects
              booked against this company's people, since that's still the company's work. */}
          {/*
            Work (#376) — one tab for "what is going on with this company?". It replaced Projects
            and absorbed Warranties, which were two tabs answering the same question about the
            same record.

            The roll-up is READ-ONLY and derived by `get_party_work`; the panels below it are the
            surfaces that CREATE things. Equipment is excluded from the roll-up precisely because
            `WarrantiesTab` owns it — listing it in both would show the same rows twice.
          */}
          <TabsContent value="work" className="space-y-4">
            {company.id ? (
              <PartyWorkTab
                partyKind="company"
                partyId={company.id}
                excludeKinds={['project', 'asset', 'deal']}
                panels={[
                  ...(activeWorkspaceId ? [{
                    id: 'deals', label: 'Deals', icon: Kanban, group: 'Commercial',
                    node: (
                      <Card>
                        <WorkPanelHeader icon={Kanban} title="Deals" description="Pipeline deals where this company is the customer." />
                        <CardContent className="p-0">
                          <PartyDealsCard workspaceId={activeWorkspaceId} companyId={company.id} headless />
                        </CardContent>
                      </Card>
                    ),
                  }] : []),
                  {
                    id: 'projects', label: 'Projects', icon: FolderKanban, group: 'Delivery',
                    node: (
                      <PartyProjectsCard
                        companyId={company.id}
                        partyName={company.name}
                        memberContactIds={(company.contacts ?? []).map((c: any) => c.id).filter(Boolean)}
                      />
                    ),
                  },
                  {
                    id: 'equipment', label: 'Equipment', icon: Wrench, group: 'After sale',
                    node: <WarrantiesTab companyId={company.id} />,
                  },
                  /* #427 -- a borrowed sample with a follow-up date is a warm lead; one nobody
                     wrote down is missing inventory. It belongs on the customer's record. */
                  ...(activeWorkspaceId ? [{
                    id: 'samples', label: 'Samples', icon: PackageOpen, group: 'Showroom',
                    node: <SampleLoansCard workspaceId={activeWorkspaceId} companyId={company.id} />,
                  }] : []),
                  ...(activeWorkspaceId ? [{
                    id: 'merchandise', label: 'Merchandise', icon: Gift, group: 'Showroom',
                    node: (
                      <MerchandiseCard workspaceId={activeWorkspaceId} companyId={company.id}
                        isFactory={!!company.is_supplier && !company.is_customer} />
                    ),
                  }] : []),
                  /* #454 -- PPWR art. 19(2)(a) makes verifying their producer registration a
                     precondition to selling their packaging on, not an audit finding. */
                  ...(activeWorkspaceId && company.is_supplier ? [{
                    id: 'epr', label: 'Packaging EPR', icon: PackageOpen, group: 'After sale',
                    node: <SupplierEprCard workspaceId={activeWorkspaceId} companyId={company.id} />,
                  }] : []),
                  /* #437 -- our workmanship, a failed product, or a change of mind. Three money
                     outcomes that were all booked as "a job". */
                  ...(activeWorkspaceId ? [{
                    id: 'callbacks', label: 'Callbacks', icon: Wrench, group: 'After sale',
                    node: <WarrantyClaimsCard workspaceId={activeWorkspaceId} companyId={company.id} />,
                  }] : []),
                  /* #441 -- their statement, their prices, their stock, and a delegated admin who
                     caps her own foremen without phoning us. */
                  ...(activeWorkspaceId ? [{
                    id: 'portal', label: 'Trade Portal', icon: Users, group: 'Commercial',
                    node: <TradePortalCard workspaceId={activeWorkspaceId} companyId={company.id} />,
                  }] : []),
                  /* Their own tenant, not a login into ours — the trade portal above is the other answer. */
                  ...(activeWorkspaceId ? [{
                    id: 'workspace', label: 'Platform Access', icon: Building2, group: 'Commercial',
                    node: (
                      <CompanyWorkspaceCard
                        workspaceId={activeWorkspaceId}
                        workspaceName={activeWorkspace?.name || 'your workspace'}
                        companyId={company.id}
                        companyName={company.name}
                        defaultEmail={company.email || (company.contacts ?? [])[0]?.email || null}
                        defaultContactId={(company.contacts ?? [])[0]?.id || null}
                        defaultContactName={(company.contacts ?? [])[0]?.name || null}
                      />
                    ),
                  }] : []),
                ]}
              />
            ) : (
              <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Save this company first to attach work to it.</CardContent></Card>
            )}
          </TabsContent>

          {(showCommercial || showSupplierFeatures) && (
          <TabsContent value="account" className="space-y-4">
            <ModuleTabGate moduleSlug="sales-finance" moduleName="Sales & Finance"
              blurb="Track this company's orders, invoices, payments and balance.">
              {company.id ? (
                /* The money summary stays pinned; Orders / Payments / Invoices (the supplier's
                   myDATA filings) / Top items / Payment rules are sections of one tab strip —
                   they were five stacked tables, so reading the second meant scrolling past all
                   of the first. Shared with the contact record so the two cannot drift. */
                <PartyAccountTabs
                  workspaceId={activeWorkspaceId ?? ''}
                  companyId={company.id}
                  partyName={company.name}
                  roles={{ customer: !!company.is_customer, supplier: !!company.is_supplier }}
                  showCommercial={showCommercial}
                  ledgerHref={`/finance?tab=parties&party=company:${company.id}`}
                  vatNumber={company.vat_number}
                />
              ) : (
                <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Save this company first to see its account &amp; orders.</CardContent></Card>
              )}
            </ModuleTabGate>
          </TabsContent>
          )}
            </Tabs>
          </div>
        </div>
      </div>

      {/* Add Contact Dialog */}
      <Dialog open={showAddContactDialog} onOpenChange={(o) => { if (!o) resetContactDialog(); else setShowAddContactDialog(true); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Contact to Company</DialogTitle>
            <DialogDescription>
              Link an existing contact or create a new one, then set their role
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {/* Existing vs New toggle */}
            <Tabs value={contactMode} onValueChange={(v) => setContactMode(v as 'existing' | 'new')}>
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="existing">Existing Contact</TabsTrigger>
                <TabsTrigger value="new">New Contact</TabsTrigger>
              </TabsList>
              <TabsContent value="existing" className="mt-4 space-y-2">
                <Label htmlFor={`${fieldUid}-contact`}>Contact *</Label>
                <ContactSearchDropdown id={`${fieldUid}-contact`}
                  onSelect={(contactId, contact) => {
                    setSelectedContactId(contactId);
                    setContactPosition(contact?.position ?? '');
                  }}
                  excludeContactIds={company?.contacts?.map((c: any) => c.contact_id) || []}
                  placeholder="Search contacts..."
                  selectedContactId={selectedContactId || null}
                  // Create the person you just searched for, from the search that did not find
                  // them (#378 F2). Without it a name that is not in the CRM yet is a dead end on
                  // this tab, and the way out is the New Contact tab beside it — a create path
                  // that never ran a search. Both are duplicate-guarded server-side now; this one
                  // additionally shows the misses first, which is the point of the rule.
                  allowCreate
/>
              </TabsContent>
              <TabsContent value="new" className="mt-4 space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="new-contact-name">Name *</Label>
                  <Input
                    id="new-contact-name"
                    value={newContactName}
                    onChange={(e) => setNewContactName(e.target.value)}
                    placeholder="Jane Doe"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="new-contact-email">Email</Label>
                    <Input
                      id="new-contact-email"
                      type="email"
                      value={newContactEmail}
                      onChange={(e) => setNewContactEmail(e.target.value)}
                      placeholder="jane@company.com"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="new-contact-phone">Phone</Label>
                    <Input
                      id="new-contact-phone"
                      type="tel"
                      value={newContactPhone}
                      onChange={(e) => setNewContactPhone(e.target.value)}
                      placeholder="+1 (555) 123-4567"
                    />
                  </div>
                </div>
              </TabsContent>
            </Tabs>

            <div className="space-y-2">
              <Label htmlFor="contact-position">Position / Title</Label>
              <Input
                id="contact-position"
                value={contactPosition}
                onChange={(e) => setContactPosition(e.target.value)}
                placeholder="e.g. CEO, Sales Manager, Procurement"
/>
              <p className="text-xs text-muted-foreground">Saved on the person, so it reads the same everywhere.</p>
            </div>

            {/* Primary Contact */}
            <div className="flex items-center space-x-2">
              <Checkbox
                id="is-primary-contact"
                checked={isPrimaryContact}
                onCheckedChange={(checked) => setIsPrimaryContact(checked === true)}
              />
              <Label htmlFor="is-primary-contact" className="cursor-pointer">
                Mark as primary contact for this company
              </Label>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label htmlFor="contact-notes">Notes</Label>
              <Textarea
                id="contact-notes"
                value={contactNotes}
                onChange={(e) => setContactNotes(e.target.value)}
                placeholder="Additional notes about this relationship..."
                rows={3}
/>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={resetContactDialog}>
              Cancel
            </Button>
            <Button
              onClick={handleAttachContact}
              disabled={
                attachingContact ||
                (contactMode === 'existing' ? !selectedContactId : !newContactName.trim())
              }
>
              {attachingContact
                ? (contactMode === 'new' ? 'Creating...' : 'Attaching...')
                : (contactMode === 'new' ? 'Create & Attach' : 'Attach Contact')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Commercial-terms presets (#322). Applying one UPDATES this company — no CRM party is
          ever created from a template. */}
      {!isNew && id && (
        <>
          <TemplatePickerDialog
            entityType="crm_company"
            open={termsPickerOpen}
            onOpenChange={(v) => { setTermsPickerOpen(v); if (!v) void loadCompany(); }}
            customer={{ companyId: id }}
          />
          <SaveAsTemplateDialog
            entityType="crm_company"
            sourceId={id}
            open={saveTermsOpen}
            onOpenChange={setSaveTermsOpen}
            defaultTitle={company?.name ? `${company.name} terms` : undefined}
          />
        </>
      )}
    </div>
  );
};

