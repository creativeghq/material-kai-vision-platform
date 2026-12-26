import React, { useId, useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { inboxComposeEmailUrl } from '@/pages/Inbox/composeLink';
import { ArrowLeft, Mail, Phone, Building2, MapPin, Calendar, User, FileText, Save, Link as LinkIcon, Unlink, UserPlus, Receipt, Percent, Tag, Tags, Send, Wallet, Clock, MessageSquare, MessageCircle, X, ChevronDown, Sparkles, Loader2, RefreshCw, FolderKanban , Wrench, Merge, Home, Package, ListPlus, LifeBuoy, Gift, Globe, Landmark } from 'lucide-react';
import { HubSubViews } from '@/components/core/hub';
import { CustomFieldTabContents, CustomFieldTabTriggers, CustomFieldsPanel, useCreateFormCustomFields } from '@/components/business/custom-fields/CustomFieldsPanel';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/core/ui/collapsible';
import { PartyAccountTabs } from '@/modules/finance/components/PartyAccountTabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { crmCategoriesService } from '@/services/crmCategoriesService';
import { getErrorMessage } from '@/core/errors/utils';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { contactsAPI, usersAPI, companiesAPI, type CreatePartyError } from '@/services/crm.service';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { messagingService } from '@/modules/messaging/services/messagingService';
import { CategoryAssignmentPicker } from '@/components/business/catalogs/CategoryAssignmentPicker';
import { SupplyCategorySelect } from '@/components/business/crm/SupplyCategorySelect';
import { UserSearchDropdown } from '@/components/business/crm/UserSearchDropdown';
import { CompanySearchDropdown } from '@/components/business/crm/CompanySearchDropdown';
import { type TimelinePerson } from '@/components/business/crm/CrmActivityTimeline';
import { CrmRecordActivity, type CrmRecordActivityHandle } from '@/components/business/crm/CrmRecordActivity';
import { CollapsibleCard } from '@/components/business/crm/CollapsibleCard';
import { UserAvatar } from '@/components/core/ui/UserAvatar';
import { crmActivitiesService } from '@/services/crmActivitiesService';
import { ContactTaxVatCard } from '@/components/business/crm/ContactTaxVatCard';
import { CrmBankAccountsCard } from '@/components/business/crm/CrmBankAccountsCard';
import { CrmPhonesCard } from '@/components/business/crm/CrmPhonesCard';
import { AddressUnitsManager } from '@/modules/crm/components/AddressUnitsManager';
import { CONTACT_TYPE_OPTIONS } from '@/modules/crm/contactType';
import { humanizeLabel } from '@/utils/humanize';
import { GoogleBusinessCard } from '@/modules/crm/components/GoogleBusinessCard';
import { AddressMapLink } from '@/components/business/crm/AddressMapLink';
import { formatAddressOneLine } from '@/utils/address';
import { Switch } from '@/components/core/ui/switch';
import { Checkbox } from '@/components/core/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import { VAT_COUNTRY_OPTIONS } from '@/lib/vatCountries';
import { MYDATA_EXEMPTION_CATEGORIES } from '@/lib/mydataExemptionCategories';
import { InlineText, InlineSelect } from '@/components/business/crm/inline/InlineFields';
import { LeadFieldSelect } from '@/components/business/crm/LeadFieldSelect';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { MerchandiseCard } from '@/modules/crm/components/MerchandiseCard';
import { CustomerPriceTermsCard } from '@/components/features/pricing/CustomerPriceTermsCard';
import { useCanInvite } from '@/components/core/Team/useOfferableInviteRoles';
import { InvitePartyDialog } from '@/modules/crm/components/InvitePartyDialog';
import { useModule } from '@/modules/_core';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { PropertyBuyerPanel } from '@/modules/real-estate/components/PropertyBuyerPanel';
import { PartyProjectsCard } from '@/modules/projects/components/PartyProjectsCard';
import { PartyWorkTab } from '@/modules/crm/components/PartyWorkTab';
import { WarrantiesTab } from '@/components/business/crm/WarrantiesTab';
import { WarrantyClaimsCard } from '@/modules/crm/components/WarrantyClaimsCard';
import { resolveRecordTab } from '@/modules/crm/recordTabs';
import { scoreLead, leadScoreTint } from '@/modules/crm/services/leadScoring';
import { financeService } from '@/modules/finance/services/financeService';
import { researchCompany, summarizeResearch, greekAfm } from '@/modules/crm/services/companyResearch';
import { flowEventService } from '@/services/flows/flowEventService';
import { formatDate } from '@/utils/datetime';
import { LIFECYCLE_STAGE_OPTIONS } from '@/modules/crm/crmConstants';
import { MergeRecordsDialog } from '@/components/business/crm/MergeRecordsDialog';
import { crmMergeService } from '@/services/crmMergeService';
import { PartyDealsCard } from '@/components/business/crm/PartyDealsCard';
import { FollowUpsCard } from '@/components/business/crm/FollowUpsCard';

/** Radix <Select> forbids an empty-string item value, so "not set" needs a sentinel. */
const UNSET = '__unset__';

/** The Company tab is a signpost, not a second copy: a business-linked contact's orders, invoices,
 *  VAT and balance live on the company. Every `tab` is one the company page renders. */
const COMPANY_RECORD_LINKS: { tab: string; label: string; hint: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { tab: 'account', label: 'Account', hint: 'Orders, invoices & balance', icon: Wallet },
  { tab: 'details', label: 'Details', hint: 'Address, tax & VAT', icon: Receipt },
  { tab: 'contacts', label: 'Contacts', hint: 'Everyone at this company', icon: User },
  { tab: 'projects', label: 'Projects', hint: 'All company projects', icon: FolderKanban },
];

interface Contact {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  mobile?: string;
  company?: string;
  position?: string;
  department?: string;
  website?: string;
  address?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
  linkedin?: string;
  twitter?: string;
  facebook?: string;
  lead_source?: string | null;
  lead_status?: string | null;
  lead_score?: number | null;
  lifecycle_stage?: string | null;
  health_score?: number | null;
  marketing_consent?: boolean;
  industry?: string;
  annual_revenue?: string;
  employee_count?: string;
  tags?: string[];
  discount_percent?: number | null;
  discount_notes?: string | null;
  credit_limit?: number | null;
  user_level_key?: string | null; // Pricing level
  prices_vat_inclusive?: boolean | null; // Gross display for this customer
  is_supplier?: boolean | null;
  is_client?: boolean | null;
  contact_type?: string | null;
  // Commercial depth
  contact_group?: string | null;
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
  date_of_birth?: string | null; // birthday — for greetings / birthday messages
  created_at: string;
  updated_at?: string;
  created_by?: string;
  user_id?: string;
  linked_at?: string;
  linked_by?: string;
  companies?: any[];
}

/**
 * Contact Detail Page
 * Full page view for a single CRM contact with comprehensive information
 * Supports creating new contacts when id is "new"
 */
export const ContactDetailPage: React.FC = () => {
  const fieldUid = useId();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [openingWhatsApp, setOpeningWhatsApp] = useState(false);
  const { toast } = useToast();
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const canInvite = useCanInvite(activeWorkspaceId);
  const { enabled: realEstateEnabled } = useModule('real-estate'); // Property tab when module on
  const [pricingLevels, setPricingLevels] = useState<Array<{ level_key: string; label: string }>>([]);
  const isNew = id === 'new';
  // What AddPartyModal picked. Absent is legitimate — a bookmark on /crm/contacts/new.
  const location = useLocation();
  const prefill = (location.state as { prefill?: Partial<Contact> } | null)?.prefill;
  const scopedCategoryId = (location.state as { categoryId?: string } | null)?.categoryId;
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [duplicateOf, setDuplicateOf] = useState<{ id: string; name: string; allowOverride: boolean } | null>(null);
  const [contact, setContact] = useState<Contact | null>(isNew ? {
    id: '',
    name: '',
    email: '',
    phone: '',
    mobile: '',
    company: '',
    position: '',
    department: '',
    website: '',
    address: '',
    city: '',
    state: '',
    postal_code: '',
    country: '',
    linkedin: '',
    twitter: '',
    facebook: '',
    lead_source: '',
    lead_status: '',
    industry: '',
    annual_revenue: '',
    employee_count: '',
    tags: [],
    discount_percent: null,
    discount_notes: '',
    credit_limit: null,
    is_supplier: false,
    is_client: false,
    contact_type: null,
    vat_number: '',
    country_code: '',
    tax_office: '',
    created_at: new Date().toISOString(),
    ...prefill,
  } : null);
  const [linkedUser, setLinkedUser] = useState<any>(null);
  // items 6/7/8 — the contact's primary company (full row), used to display the
  // inherited Pricing / Invoicing / Tax & VAT values when overrides are off.
  const [primaryCompany, setPrimaryCompany] = useState<any>(null);
  const [linking, setLinking] = useState(false);
  const [showInviteDialog, setShowInviteDialog] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  // item 5 — company chosen while creating a brand-new contact, attached right after create.
  const [pendingCompanyId, setPendingCompanyId] = useState<string>(
    () => (location.state as { companyId?: string } | null)?.companyId ?? '',
  );
  const [creatingBusiness, setCreatingBusiness] = useState(false);
  // Business-research pass (ΑΑΔΕ → ΓΕΜΗ → web) driven from the header refresh button.
  const [researchBusy, setResearchBusy] = useState(false);
  const [researchStatus, setResearchStatus] = useState<string | null>(null);
  // Bump to force the Activity timeline to reload after we log a new activity.
  const [activityRefresh, setActivityRefresh] = useState(0);
  // Which top-level record tab is showing (activity-first record layout, 2026-07).
  // `?tab=` so a notification can deep-link straight to the right tab — the reminder emails
  // from the installed base land on Warranties, not on Activity with nothing to see.
  const [searchParams] = useSearchParams();
  const [mainTab, setMainTab] = useState(resolveRecordTab(searchParams.get('tab')));
  // Opens the shared Activity email composer from the sidebar / Details quick-actions.
  const activityRef = useRef<CrmRecordActivityHandle>(null);
  const bumpActivity = () => setActivityRefresh((n) => n + 1);
  /** Greek rows get their State/Province derived from the postal code by crm_normalize_country. */
  const isGreek = (contact?.country_code || '').toUpperCase() === 'EL';
  /** One-line echo of the address in the panel header — the same derivation the map link uses. */
  const addressSummary = contact ? formatAddressOneLine(contact) : '';
  const logActivity =(activity_type: string, title: string, description?: string, metadata?: Record<string, unknown>) => {
    if (!id || isNew) return;
    crmActivitiesService
      .log({ kind: 'contact', id }, { activity_type, title, description, metadata })
      .then(bumpActivity);
  };

  useEffect(() => {
    if (id && !isNew) {
      loadContact();
    }
  }, [id, isNew]);

  useEffect(() => {
    if (contact?.user_id) {
      loadLinkedUser(contact.user_id);
    } else {
      setLinkedUser(null);
    }
  }, [contact?.user_id]);

  // Resolve the contact's primary company (is_primary, else first attached) so the
  // Pricing / Invoicing / Tax & VAT cards can show inherited values when overrides are off.
  useEffect(() => {
    const companies = contact?.companies ?? [];
    const primary = companies.find((c: any) => c.is_primary) ?? companies[0] ?? null;
    if (!primary?.company_id) { setPrimaryCompany(null); return; }
    let cancelled = false;
    companiesAPI.getCompany(primary.company_id)
      .then((res: any) => { if (!cancelled) setPrimaryCompany(res?.data ?? res ?? null); })
      .catch(() => { if (!cancelled) setPrimaryCompany(null); });
    return () => { cancelled = true; };
  }, [contact?.companies]);

  const loadContact = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const response = await contactsAPI.getContact(id);
      setContact(response.data);
    } catch (error) {
      const survivor = await crmMergeService.survivorOf('contact', id).catch(() => null);
      if (survivor) {
        toast({ title: 'This contact was merged', description: 'Showing the record it was merged into.' });
        navigate(`/crm/contacts/${survivor}`, { replace: true });
        return;
      }
      console.error('Error loading contact:', error);
      toast({
        title: 'Error',
        description: 'Failed to load contact details',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  // Create-new only. Existing contacts self-save per field (view-first inline edit).
  const newCustomFields = useCreateFormCustomFields('contact', contact as unknown as Record<string, unknown> | null);
  const handleSave = async (allowDuplicate = false) => {
    if (!contact) return;
    if (!activeWorkspaceId) {
      toast({ title: 'Pick a workspace first', description: 'A contact is filed in the workspace you are working in.', variant: 'destructive' });
      return;
    }
    if (!contact.name || contact.name.trim() === '') {
      toast({ title: 'Validation Error', description: 'Contact name is required', variant: 'destructive' });
      return;
    }
    const missingCf = newCustomFields.missing();
    if (missingCf.length) {
      toast({ title: 'Fill in the required fields', description: missingCf.join(', '), variant: 'destructive' });
      return;
    }
    try {
      setSaving(true);
      const response = await contactsAPI.createContact({
        ...contact, custom_fields: newCustomFields.value, workspace_id: activeWorkspaceId,
        ...(allowDuplicate ? { allow_duplicate: true } : {}),
      } as typeof contact);
      setDuplicateOf(null);
      if (pendingCompanyId) {
        await companiesAPI.attachContact(pendingCompanyId, response.data.id, undefined, true, '').catch((e) => {
          toast({ title: 'Saved, but the company was not attached', description: getErrorMessage(e), variant: 'destructive' });
        });
      }
      if (scopedCategoryId) {
        await crmCategoriesService.setContactMembershipsWithinScope(response.data.id, [scopedCategoryId], [scopedCategoryId]).catch((e) => {
          toast({ title: 'Saved, but not added to the category', description: getErrorMessage(e), variant: 'destructive' });
        });
      }
      toast({ title: 'Success', description: 'Contact created successfully' });
      navigate(`/crm/contacts/${response.data.id}`, { replace: true });
    } catch (error) {
      const dup = error as CreatePartyError;
      if (dup.code === 'duplicate_contact' && dup.existing) {
        setDuplicateOf({ ...dup.existing, allowOverride: dup.allowOverride === true });
        return;
      }
      toast({ title: 'Could not create the contact', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  /**
   * Pricing level/discount must NOT be patched directly: route through the
   * approval RPC (sales → pending approval, others → applied immediately). Optimistic
   * local update; on a pending verdict, fan out a notify event to finance approvers.
   */
  const savePricing = async (updates: { user_level_key?: string | null; discount_percent?: number | null }) => {
    if (!contact) return;
    const next = { ...contact, ...updates };
    setContact(next);
    if (isNew || !id) return; // create flow persists everything via handleSave
    try {
      const res = await financeService.proposeOrApplyCustomerPricing({
        subjectType: 'contact', subjectId: id,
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
            subject_type: 'contact', subject_id: id,
            title: 'Discount change needs approval',
            body: 'A sales team member proposed a customer discount/level change.',
            action_url: financeTabUrl(FINANCE_TAB.settings),
          });
        }
        toast({ title: 'Discount change sent for approval' });
      }
    } catch (e: any) {
      toast({ title: 'Pricing change failed', description: e?.message, variant: 'destructive' });
      await loadContact();
    }
  };


  // Load this workspace's pricing levels for the customer-level dropdown.
  useEffect(() => {
    if (!activeWorkspaceId) return;
    financeService.listUserLevels(activeWorkspaceId)
      .then((rows) => setPricingLevels(rows.map((r) => ({ level_key: r.level_key, label: r.label }))))
      .catch(() => { /* non-fatal — dropdown just shows Standard */ });
  }, [activeWorkspaceId]);

  /**
   * Inline patch for fields that should save on change without entering the
   * page's "Edit" mode (admin role flags, contact type). Optimistic update +
   * revert on failure. Skipped on the create-new flow (handleSave persists
   * the whole row there).
   */
  const [scoringLead, setScoringLead] = useState(false);
  const runLeadScore = async () => {
    if (!contact || !id || isNew || !activeWorkspaceId) return;
    setScoringLead(true);
    try {
      const s = await scoreLead(activeWorkspaceId, id);
      setContact((prev) => prev ? { ...prev, lead_score: s.lead_score, health_score: s.health_score } : prev);
      toast({ title: `Lead scored ${s.lead_score}/100`, description: `${s.rationale ?? ''} · ${s.credits} credit(s)` });
    } catch (e) { toast({ title: 'Scoring failed', description: e instanceof Error ? e.message : 'Try again', variant: 'destructive' }); }
    finally { setScoringLead(false); }
  };

  /**
   * Refresh this person's business data — the same ΑΑΔΕ → ΓΕΜΗ → web-research chain the company
   * record uses ([[researchCompany]]), routed to whichever identity actually carries a business:
   */
  const runResearch = async () => {
    if (!contact || isNew || !id) return;
    const ownAfm = greekAfm(contact.vat_number, contact.country_code);
    const linkedCompanyId: string | undefined = primaryCompany?.id;

    if (!ownAfm && !linkedCompanyId && !(contact.company || '').trim()) {
      toast({
        title: 'Nothing to research',
        description: 'Add a VAT number, attach a company, or type the employer name first.',
        variant: 'destructive',
      });
      return;
    }

    setResearchBusy(true);
    try {
      if (!ownAfm && linkedCompanyId) {
        // The business identity lives on the company — research there, not here.
        const res = await researchCompany({
          vatNumber: primaryCompany?.vat_number,
          countryCode: primaryCompany?.country_code,
          name: primaryCompany?.name,
          countryName: primaryCompany?.country,
          companyId: linkedCompanyId,
          workspaceId: activeWorkspaceId ?? undefined,
          reason: 'crm_enrichment',
          existing: primaryCompany as Record<string, unknown>,
          onProgress: setResearchStatus,
        });
        if (Object.keys(res.fields).length > 0) {
          await companiesAPI.updateCompany(linkedCompanyId, { ...res.fields, _sources: res.sourceHints });
          const fresh = await companiesAPI.getCompany(linkedCompanyId).catch(() => null);
          if (fresh) setPrimaryCompany((fresh as any)?.data ?? fresh);
        }
        toast({
          title: res.ok ? `Refreshed ${primaryCompany?.name ?? 'company'}` : 'Nothing new found',
          description: summarizeResearch(res.steps),
        });
        if (res.ok) {
          logActivity('registry_enrichment', 'Refreshed company research', `Updated ${primaryCompany?.name ?? 'the linked company'} from ΑΑΔΕ / ΓΕΜΗ / business research.`);
        }
        return;
      }

      // Own identity (sole trader with an ΑΦΜ, or a name-only web lookup).
      const res = await researchCompany({
        vatNumber: contact.vat_number,
        countryCode: contact.country_code,
        name: (contact.company || '').trim() || contact.name,
        countryName: contact.country,
        workspaceId: activeWorkspaceId ?? undefined,
        reason: 'crm_enrichment',
        target: 'contact',
        existing: contact as unknown as Record<string, unknown>,
        onProgress: setResearchStatus,
      });
      if (Object.keys(res.fields).length > 0) {
        await patchInline(res.fields as Partial<Contact>);
      }
      toast({
        title: res.ok ? 'Contact refreshed' : 'Nothing new found',
        description: summarizeResearch(res.steps),
      });
      if (res.ok) {
        const sources = res.steps.filter((s) => s.status === 'ok').map((s) => ({ aade: 'ΑΑΔΕ', gemi: 'ΓΕΜΗ', enrich: 'business research' } as const)[s.step]);
        logActivity('registry_enrichment', `Refreshed from ${sources.join(' + ')}`, `Updated ${Object.keys(res.fields).length} field${Object.keys(res.fields).length === 1 ? '' : 's'}.`);
      }
    } finally {
      setResearchBusy(false);
      setResearchStatus(null);
    }
  };

  const patchInline = async (updates: Partial<Contact>) => {
    if (!contact || !id || isNew) {
      if (contact) setContact((prev) => prev ? { ...prev, ...updates } : prev);
      return;
    }
    let snapshot: Contact | null = null;
    setContact((prev) => { snapshot = prev; return prev ? { ...prev, ...updates } : prev; });
    try {
      const saved = await contactsAPI.updateContact(id, updates);
      // The DB normalizes country/country_code/state on write (crm_normalize_country) — typing
      // "Greece" fills the VAT country as EL, and a Greek postal code fills State with the region.
      // Merge those three back so the derived value shows immediately instead of only after a
      // reload. postal_code is in the trigger list because it is an INPUT to the state derivation:
      // editing the ΤΚ alone changes State. Deliberately NOT a whole-row overwrite: another field
      // may have been edited optimistically mid-flight.
      const row = (saved as { data?: Partial<Contact> } | undefined)?.data;
      if (row && ('country' in updates || 'country_code' in updates || 'state' in updates || 'postal_code' in updates)) {
        setContact((prev) => prev
          ? { ...prev, country: row.country ?? null, country_code: row.country_code ?? null, state: row.state ?? null }
          : prev);
      }
    } catch (error) {
      console.error('Inline patch failed:', error);
      if (snapshot) setContact(snapshot);
      toast({
        title: 'Could not save',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    }
  };

  const loadLinkedUser = async (userId: string) => {
    try {
      const response = await usersAPI.getUser(userId);
      setLinkedUser(response.data);
    } catch (error) {
      console.error('Error loading linked user:', error);
      setLinkedUser(null);
    }
  };

  const handleLinkUser = async (userId: string) => {
    if (!id) return;
    try {
      setLinking(true);
      await contactsAPI.linkUserToContact(id, userId);
      toast({
        title: 'Success',
        description: 'User linked to contact successfully',
      });
      await loadContact();
    } catch (error: any) {
      console.error('Error linking user:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to link user to contact',
        variant: 'destructive',
      });
    } finally {
      setLinking(false);
    }
  };

  const handleUnlinkUser = async () => {
    if (!id) return;
    try {
      setLinking(true);
      await contactsAPI.unlinkUserFromContact(id);
      toast({
        title: 'Success',
        description: 'User unlinked from contact successfully',
      });
      await loadContact();
    } catch (error: any) {
      console.error('Error unlinking user:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to unlink user from contact',
        variant: 'destructive',
      });
    } finally {
      setLinking(false);
    }
  };

  // item 5 — attach a company straight from the Lead Information picker (no dialog).
  // New contacts: stash the choice and attach it right after the contact is created.
  const attachCompanyById = async (companyId: string) => {
    if (!companyId) return;
    if (isNew || !id) { setPendingCompanyId(companyId); return; }
    if ((contact?.companies ?? []).some((c: any) => c.company_id === companyId)) return;
    try {
      const isFirst = (contact?.companies ?? []).length === 0;
      await companiesAPI.attachContact(companyId, id, undefined, isFirst, '');
      await loadContact();
      logActivity('company_attached', 'Company attached', undefined, { company_id: companyId });
    } catch (error: any) {
      toast({ title: 'Error', description: error.message || 'Failed to attach company', variant: 'destructive' });
    }
  };

  // Solopreneur → business: create a company prefilled from this contact and attach
  // it as primary. The reassign-financials trigger then rolls the contact's existing
  // quotes/invoices up to the new business automatically.
  const createBusinessFromContact = async () => {
    if (!id || isNew || !contact) return;
    setCreatingBusiness(true);
    try {
      const res = await companiesAPI.createCompany({
        // The new business belongs to the workspace being viewed — never "whichever sorts
        // first", which is what crm-api defaulted to before #366 BU-10.
        workspace_id: activeWorkspaceId,
        name: contact.billing_name || contact.company || contact.name,
        email: contact.email ?? null,
        phone: contact.phone ?? null,
        vat_number: contact.vat_number ?? null,
        country_code: contact.country_code ?? null,
        tax_office: contact.tax_office ?? null,
        address: contact.address ?? null,
        city: contact.city ?? null,
        state: contact.state ?? null,
        postal_code: contact.postal_code ?? null,
        country: contact.country ?? null,
        is_customer: !!contact.is_client,
        is_supplier: !!contact.is_supplier,
      });
      const companyId = res?.data?.id ?? res?.id;
      if (!companyId) throw new Error('Company was not created');
      await companiesAPI.attachContact(companyId, id, undefined, true, '');
      await loadContact();
      logActivity('company_attached', 'Business created from contact', undefined, { company_id: companyId });
      toast({ title: 'Business created', description: 'The contact is now attached; their quotes & invoices moved to the business.' });
    } catch (error: any) {
      toast({ title: 'Could not create business', description: error?.message, variant: 'destructive' });
    } finally {
      setCreatingBusiness(false);
    }
  };

  // (legacy multi-field attach dialog removed in item 5 — Lead Information now
  // attaches a company inline via attachCompanyById.)
  const handleDetachCompany = async (relationshipId: string) => {
    if (!confirm('Are you sure you want to remove this company from the contact?')) return;
    try {
      // We need to find the company ID from the relationship
      const companyRelationship = contact?.companies?.find(
        (c: any) => c.relationship_id === relationshipId,
      );
      if (!companyRelationship) return;

      await companiesAPI.detachContact(companyRelationship.company_id, relationshipId);
      toast({
        title: 'Success',
        description: 'Company removed from contact successfully',
      });
      await loadContact();
      logActivity('company_detached', 'Company removed', companyRelationship.company_name ?? undefined, { company_id: companyRelationship.company_id });
    } catch (error: any) {
      console.error('Error removing company:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to remove company from contact',
        variant: 'destructive',
      });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen p-3 sm:p-6">
        <div className="text-center py-12">Loading contact details...</div>
      </div>
    );
  }

  if (!contact) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={User}
          title="Contact Not Found"
          description="The requested contact could not be found"
          badge="CRM"
        />
        <div className="p-6">
          <Button variant="ghost" onClick={() => navigate('/crm')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to CRM
          </Button>
        </div>
      </div>
    );
  }

  // A contact attached to a business has no separate commercial identity — the
  // business owns pricing / VAT / tax, so those sections are hidden when attached.
  const hasCompany = !!primaryCompany;
  // Registry facts worth showing on the Company tab so it identifies the business
  // rather than just naming it. ΑΦΜ only when the number really is a Greek one.
  const companyAfm = greekAfm(primaryCompany?.vat_number, primaryCompany?.country_code);
  const companyMeta: string[] = [
    companyAfm ? `ΑΦΜ ${companyAfm}` : (primaryCompany?.vat_number ? `VAT ${primaryCompany.vat_number}` : ''),
    [primaryCompany?.city, primaryCompany?.country].filter(Boolean).join(', '),
    [primaryCompany?.is_customer ? 'Customer' : '', primaryCompany?.is_supplier ? 'Supplier' : ''].filter(Boolean).join(' & '),
  ].filter(Boolean);
  const initials = (contact.name || '?').trim().split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
  // The differentiator for the shared Activity element: a contact's only person is itself.
  const timelinePeople: TimelinePerson[] = contact.id
    ? [{ id: contact.id, name: contact.name || 'Contact', email: contact.email ?? null, kind: 'contact' }]
    : [];

  return (
    <div className="min-h-screen">
      <div className="p-3 sm:p-6 space-y-5">
        {/* Header Actions */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Button variant="ghost" onClick={() => navigate('/crm')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to CRM
          </Button>
          {/* View-first: existing contacts save per field inline. Only the create
              flow needs an explicit Create/Cancel. */}
          {isNew ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => navigate('/crm')}>Cancel</Button>
              <Button onClick={() => void handleSave()} disabled={saving}>
                <Save className="h-4 w-4 mr-2" />
                {saving ? 'Saving...' : 'Create Contact'}
              </Button>
            </div>
          ) : (
            /* Refresh = re-run the research chain. Own ΑΦΜ → registries onto this contact;
               otherwise the linked company is refreshed (that is where a business identity lives). */
            <div className="flex items-center gap-2">
              {researchStatus && <span className="text-xs text-muted-foreground">{researchStatus}</span>}
              <Button
                variant="outline"
                onClick={runResearch}
                disabled={researchBusy}
                title={primaryCompany?.id && !greekAfm(contact.vat_number, contact.country_code)
                  ? `Refresh ${primaryCompany.name} from ΑΑΔΕ + ΓΕΜΗ and re-run business research`
                  : 'Refresh from ΑΑΔΕ + ΓΕΜΗ registries and re-run business research (website, phone, socials)'}
              >
                {researchBusy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                {researchBusy ? 'Researching…' : 'Refresh research'}
              </Button>
              <Button variant="outline" onClick={() => setShowMerge(true)} title="Merge a duplicate of this contact into one record">
                <Merge className="h-4 w-4 mr-2" />
                Merge
              </Button>
              <MergeRecordsDialog recordType="contact" current={{ id: contact.id, name: contact.name || '' }}
                open={showMerge} onOpenChange={setShowMerge} onMerged={(sid) => { if (sid !== contact.id) { navigate(`/crm/contacts/${sid}`, { replace: true }); return; } void loadContact(); bumpActivity(); }} />
            </div>
          )}
        </div>

        {/* Record layout: identity + Contact Details anchored on the left; activity-first
            tabbed main (Activity · Details · Account/Company) on the right. */}
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
          {/* ── SIDEBAR: identity, quick actions, Contact Details ── */}
          <aside className="space-y-3 lg:sticky lg:top-4">
            <Card>
              <CardContent className="p-4 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground text-lg font-medium">{initials}</div>
                  <div className="min-w-0">
                    <div className="text-lg font-medium leading-tight truncate">{contact.name || 'Untitled Contact'}</div>
                    <div className="text-sm text-muted-foreground truncate">{[contact.position, primaryCompany?.name].filter(Boolean).join(' · ') || 'Contact'}</div>
                  </div>
                </div>
                {(contact.lead_status || (!hasCompany && (contact.is_client || contact.is_supplier))) && (
                  <div className="flex flex-wrap gap-1.5">
                    {contact.lead_status && <Badge variant="secondary" className="capitalize">{contact.lead_status}</Badge>}
                    {!hasCompany && contact.is_client && <Badge variant="secondary">Customer</Badge>}
                    {!hasCompany && contact.is_supplier && <Badge variant="secondary">Supplier</Badge>}
                  </div>
                )}
                <div className="grid grid-cols-5 gap-1.5">
                  <button type="button" onClick={() => activityRef.current?.composeEmail(contact.email ? { email: contact.email, name: contact.name || null } : undefined)} disabled={!contact.email}
                    className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-40 disabled:pointer-events-none">
                    <Mail className="h-4 w-4" /> Email
                  </button>
                  {contact.phone ? (
                    <a href={`tel:${contact.phone}`}
                      className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                      <Phone className="h-4 w-4" /> Call
                    </a>
                  ) : (
                    <button type="button" disabled
                      className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground opacity-40 pointer-events-none">
                      <Phone className="h-4 w-4" /> Call
                    </button>
                  )}
                  {/* WhatsApp. There is deliberately no "has WhatsApp?" indicator: Meta withdrew the
                      contact-validation endpoint and nothing replaces it, so a green tick here would
                      be a claim we cannot back. This opens (or finds) the conversation and drops you
                      in the Inbox — where the 24-hour-window rules already live — and sends nothing. */}
                  <button type="button" disabled={!contact.phone || openingWhatsApp}
                    onClick={async () => {
                      if (!contact.phone) return;
                      setOpeningWhatsApp(true);
                      try {
                        const r = await messagingService.openWhatsAppThread({
                          phone: contact.phone, name: contact.name || undefined,
                        });
                        navigate(`/inbox?thread=${r.thread_id}`);
                      } catch (e) {
                        toast({
                          title: 'Could not open WhatsApp',
                          description: (e as Error).message, variant: 'destructive',
                        });
                      } finally { setOpeningWhatsApp(false); }
                    }}
                    className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-40 disabled:pointer-events-none">
                    {openingWhatsApp
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : <MessageCircle className="h-4 w-4" />} WhatsApp
                  </button>
                  <button type="button" onClick={() => setMainTab('activity')}
                    className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                    <MessageSquare className="h-4 w-4" /> Note
                  </button>
                  <button type="button" onClick={() => setMainTab('activity')}
                    className="flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                    <Calendar className="h-4 w-4" /> Meeting
                  </button>
                </div>
              </CardContent>
            </Card>

            {/* When attached to a business, financials live there — surface the company. */}
            {hasCompany && primaryCompany?.id && (
              <button type="button" onClick={() => navigate(`/crm/companies/${primaryCompany.id}`)}
                className="w-full flex items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/50">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Building2 className="h-4.5 w-4.5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium truncate">{primaryCompany.name}</span>
                  <span className="block text-xs text-muted-foreground">Orders, invoices &amp; balance</span>
                </span>
                <ArrowLeft className="h-4 w-4 rotate-180 text-muted-foreground" />
              </button>
            )}

            {/* Contact Details — the anchor of the record. */}
            <CollapsibleCard title="Contact Details" icon={User} defaultOpen contentClassName="space-y-4">
                  <div className="grid grid-cols-1 gap-x-6 gap-y-2">
                    <div>
                      <InlineText alwaysEdit={isNew} label="Full Name *" value={contact.name} onSave={(v) => patchInline({ name: (v as string) ?? '' })} placeholder="Jane Smith" copy={false} />
                    </div>
                    <div className="flex items-end gap-2">
                      <div className="flex-1">
                        <InlineText alwaysEdit={isNew} type="email" label="Email" value={contact.email} onSave={(v) => patchInline({ email: v })} placeholder="jane@example.com" />
                      </div>
                      <Button type="button" size="icon" variant="ghost" onClick={() => activityRef.current?.composeEmail(contact.email ? { email: contact.email, name: contact.name || null } : undefined)} disabled={!contact.email}
                        title={contact.email ? `Send email to ${contact.email}` : 'No email on file'} className="shrink-0 mb-0.5 text-muted-foreground hover:bg-transparent hover:text-foreground">
                        <Send className="h-4 w-4" />
                      </Button>
                    </div>
                    <InlineText alwaysEdit={isNew} type="tel" label="Phone" value={contact.phone} onSave={(v) => patchInline({ phone: v })} placeholder="+44 7445 264362" />
                    <InlineText alwaysEdit={isNew} type="tel" label="Mobile" value={contact.mobile} onSave={(v) => patchInline({ mobile: v })} placeholder="+44 7445 264362" />
                    <InlineText alwaysEdit={isNew} label="Position / Title" value={contact.position} onSave={(v) => patchInline({ position: v })} placeholder="e.g. Procurement Manager" copy={false} />
                    <InlineText alwaysEdit={isNew} label="Department" value={contact.department} onSave={(v) => patchInline({ department: v })} placeholder="e.g. Operations" copy={false} />
                    <InlineText alwaysEdit={isNew} type="date" label="Birthday" value={contact.date_of_birth} onSave={(v) => patchInline({ date_of_birth: v })} placeholder="" copy={false} />
                  </div>

                  {/* Role / pricing / VAT / billing moved to the Details → Commercial &amp; VAT tab. */}
            </CollapsibleCard>

            <div className="px-1 text-xs text-muted-foreground">
              Created {formatDate(contact.created_at)}{contact.updated_at ? ` · Updated ${formatDate(contact.updated_at)}` : ''}
            </div>
          </aside>

          {/* ── MAIN: activity-first tabs ── */}
          <div className="min-w-0">
            <Tabs value={mainTab} onValueChange={setMainTab} className="space-y-4">
              <TabsList className="h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
                <TabsTrigger value="activity" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Clock className="h-4 w-4 mr-2" />Activity</TabsTrigger>
                <TabsTrigger value="details" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><User className="h-4 w-4 mr-2" />Details</TabsTrigger>
                {!hasCompany && (
                  <TabsTrigger value="account" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Wallet className="h-4 w-4 mr-2" />Account</TabsTrigger>
                )}
                {hasCompany && (
                  <TabsTrigger value="company" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Building2 className="h-4 w-4 mr-2" />Company</TabsTrigger>
                )}
                <TabsTrigger value="work" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><FolderKanban className="h-4 w-4 mr-2" />Work</TabsTrigger>
              </TabsList>

              {/* Activity — the shared record-activity element (identical to the company
                  record). forceMount keeps its portalled email dialog reachable from the
                  sidebar / Details quick-actions on any tab. */}
              <TabsContent value="activity" forceMount className="space-y-4 data-[state=inactive]:hidden">
                {contact.id ? <FollowUpsCard contactId={contact.id} /> : (
                  <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Create this contact to start logging activity.</CardContent></Card>
                )}
                {contact.id ? (
                  <CrmRecordActivity
                    ref={activityRef}
                    target={{ kind: 'contact', id: contact.id }}
                    workspaceId={activeWorkspaceId}
                    people={timelinePeople}
                    recordLabel={contact.name}
                    refreshKey={activityRefresh}
                    onComposeEmail={contact.email
                      ? () => navigate(inboxComposeEmailUrl({ to: contact.email!, contactId: contact.id }))
                      : undefined}
                  />
                ) : null}
              </TabsContent>

              {/* Details — section nav (left) + property panel (right). */}
              <TabsContent value="details">
                <Tabs defaultValue="lead" orientation="vertical" className="flex flex-col gap-6 lg:flex-row lg:items-start">
                  <TabsList className="section-rail h-auto w-full shrink-0 flex-row justify-start gap-1 bg-transparent p-0 lg:w-52 lg:flex-col lg:flex-nowrap">
                    <TabsTrigger value="lead" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><FileText className="h-4 w-4 mr-2" />Lead</TabsTrigger>
                    <TabsTrigger value="address" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><MapPin className="h-4 w-4 mr-2" />Address &amp; Phone</TabsTrigger>
                    {contact.id && (
                      <TabsTrigger value="categories" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Tags className="h-4 w-4 mr-2" />Categories</TabsTrigger>
                    )}
                    <TabsTrigger value="linked" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><LinkIcon className="h-4 w-4 mr-2" />Linked Account</TabsTrigger>
                    {!hasCompany && (
                      <TabsTrigger value="commercial" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"><Receipt className="h-4 w-4 mr-2" />Commercial &amp; VAT</TabsTrigger>
                    )}
                    {!isNew && contact.id && <CustomFieldTabTriggers recordType="contact" className="w-full justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground" icon={<ListPlus className="h-4 w-4 mr-2" />} />}
                  </TabsList>

                  <div className="min-w-0 w-full flex-1 space-y-4">
                    <TabsContent value="lead" className="mt-0">
                      <Card>
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-muted-foreground"/>Lead &amp; qualification</CardTitle>
                          <CardDescription>Who they work for, how warm they are, and where they came from.</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                        <div>
                          <Label htmlFor={`${fieldUid}-company`} className="flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" /> Company</Label>
                          <div className="mt-1.5 space-y-2">
                            {(contact.companies ?? []).length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {(contact.companies ?? []).map((c: any) => (
                                  <Badge key={c.relationship_id} variant="secondary" className="gap-1.5 py-1 pl-2.5 pr-1.5">
                                    <button type="button" onClick={() => navigate(`/crm/companies/${c.company_id}`)} className="hover:underline">
                                      {c.company_name}
                                    </button>
                                    {c.is_primary && <span className="text-[9px] uppercase opacity-70">primary</span>}
                                    <button type="button" onClick={() => handleDetachCompany(c.relationship_id)} aria-label="Remove company" className="rounded-full p-0.5 opacity-70 hover:bg-muted hover:opacity-100">
                                      <X className="h-3 w-3" />
                                    </button>
                                  </Badge>
                                ))}
                              </div>
                            ) : (
                              <>
                                <CompanySearchDropdown id={`${fieldUid}-company`}
                                  onSelect={attachCompanyById}
                                  excludeCompanyIds={(contact.companies ?? []).map((c: any) => c.company_id)}
                                  placeholder="Search & attach a company…"
                                  selectedCompanyId={isNew ? (pendingCompanyId || null) : null}
                                  // The employer that is not in the CRM yet (#378 F2). The link
                                  // below creates a business FROM this contact — same name, same
                                  // VAT — which is a different act and cannot stand in for
                                  // "the company she actually works for".
                                  allowCreate
                                />
                                {!isNew && (
                                  <button type="button" onClick={createBusinessFromContact} disabled={creatingBusiness} className="text-xs text-primary hover:underline disabled:opacity-50">
                                    {creatingBusiness ? 'Creating business…' : '+ Open a business from this contact'}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        {/* Platform lead score (shared crm_contacts columns; scored generically + property-enriched) */}
                        {!isNew && (
                          <div className="mb-3 flex flex-wrap items-center gap-2">
                            <span className="text-xs text-muted-foreground">Lead score</span>
                            {contact.lead_score != null
                              ? <Badge className={`${leadScoreTint(contact.lead_score)} border-0`}>{contact.lead_score}/100</Badge>
                              : <span className="text-xs text-muted-foreground">Not scored</span>}
                            {contact.health_score != null && <Badge className={`${leadScoreTint(contact.health_score)} border-0`} title="Relationship health">Health {contact.health_score}</Badge>}
                            <Button variant="ghost" size="sm" className="ml-auto" disabled={scoringLead} onClick={runLeadScore}>
                              <Sparkles className="mr-1 h-3.5 w-3.5" /> {scoringLead ? 'Scoring…' : 'AI score'}
                            </Button>
                          </div>
                        )}
                        {!isNew && (
                          <label className="mb-3 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                            <Checkbox checked={!!contact.marketing_consent} onCheckedChange={(v) => patchInline({ marketing_consent: v === true })} />
                            Marketing consent — may receive property/match alerts by email &amp; WhatsApp
                          </label>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                          <div>
                            <Label htmlFor={`${fieldUid}-lifecycle-stage`} className="text-xs text-muted-foreground">Lifecycle Stage</Label>
                            <Select
                              value={contact.lifecycle_stage ?? UNSET}
                              onValueChange={(v) => {
                                const next = v === UNSET ? null : v;
                                patchInline({ lifecycle_stage: next });
                                if (next) logActivity('lifecycle_stage_changed', `Lifecycle stage set to "${next}"`);
                              }}
                            >
                              <SelectTrigger id={`${fieldUid}-lifecycle-stage`} className="mt-1 h-8 text-sm"><SelectValue placeholder="Not set" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value={UNSET} className="text-sm">Not set</SelectItem>
                                {LIFECYCLE_STAGE_OPTIONS.map((o) => (
                                  <SelectItem key={o.value} value={o.value} className="text-sm">{o.label}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <LeadFieldSelect alwaysEdit={isNew} kind="lead_status" label="Lead Status" value={contact.lead_status} onSave={(v) => { patchInline({ lead_status: v }); if (v) logActivity('lead_status_changed', `Lead status set to "${v}"`); }} placeholder="Not set" />
                          <LeadFieldSelect alwaysEdit={isNew} kind="lead_source" label="Lead Source" value={contact.lead_source} onSave={(v) => patchInline({ lead_source: v })} placeholder="Not set" />
                        </div>
                        {!isNew && contact.id && activeWorkspaceId && (
                          <div className="border-t border-border/60 pt-3">
                            <PartyDealsCard workspaceId={activeWorkspaceId} contactId={contact.id} />
                          </div>
                        )}
                        </CardContent>
                      </Card>
                      {isNew && <div className="mt-4">{newCustomFields.section}</div>}
                      {!isNew && contact.id && <CustomFieldsPanel recordType="contact" recordId={contact.id} record={contact as unknown as Record<string, unknown>} placement="details" className="mt-4" />}
                    </TabsContent>

                    {!isNew && contact.id && <CustomFieldTabContents recordType="contact" recordId={contact.id} record={contact as unknown as Record<string, unknown>} contentClassName="mt-0" />}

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
                              {addressSummary || 'The address every document for this contact is addressed to.'}
                            </CardDescription>
                          </div>
                          <AddressMapLink address={contact} variant="button" label="Google Maps" className="shrink-0" />
                        </CardHeader>
                        <CardContent>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                          <div className="sm:col-span-2">
                            <InlineText alwaysEdit={isNew} label="Street Address" value={contact.address} onSave={(v) => patchInline({ address: v })} placeholder="123 Main Street" />
                          </div>
                          <InlineText alwaysEdit={isNew} label="City" value={contact.city} onSave={(v) => patchInline({ city: v })} placeholder="London" />
                          <InlineText alwaysEdit={isNew} label="Postal Code" value={contact.postal_code} onSave={(v) => patchInline({ postal_code: v })} placeholder="N21 1QP" />
                          <InlineText
                            alwaysEdit={isNew}
                            label="State / Province"
                            value={contact.state}
                            onSave={(v) => patchInline({ state: v })}
                            placeholder={isGreek ? 'Attica' : 'Greater London'}
                            hint={isGreek ? 'Derived from the ΤΚ (περιφέρεια) when left blank. Type a value to override.' : undefined}
                          />
                          <InlineText alwaysEdit={isNew} label="Country" value={contact.country} onSave={(v) => patchInline({ country: v })} placeholder="United Kingdom" />
                        </div>
                        </CardContent>
                      </Card>
                      <AddressUnitsManager contactId={isNew ? undefined : contact.id} />
                          </>) },
                          { id: 'phones', label: 'Phones', icon: Phone, hidden: !activeWorkspaceId, content: (
                            <CrmPhonesCard workspaceId={activeWorkspaceId!} contactId={isNew ? undefined : contact.id} />
                          ) },
                          { id: 'google', label: 'Google Profile', icon: Globe, hidden: !activeWorkspaceId || isNew || !contact.id, content: (
                        <GoogleBusinessCard
                          contactId={contact.id}
                          partyName={contact.name || contact.company || ''}
                          address={contact}
                        />
                          ) },
                        ]}
                      />
                    </TabsContent>

                    {contact.id && (
                      <TabsContent value="categories" className="mt-0">
                        <Card>
                          <CardHeader>
                            <CardTitle className="flex items-center gap-2"><Tags className="h-4 w-4 text-muted-foreground"/>Categories</CardTitle>
                            <CardDescription>How this contact is filed — the lists they appear on across the CRM.</CardDescription>
                          </CardHeader>
                          <CardContent>
                            <CategoryAssignmentPicker bare target={{ kind: 'contact', id: contact.id }} />
                          </CardContent>
                        </Card>

                        <Card className="mt-4">
                          <CardHeader>
                            <CardTitle className="flex items-center gap-2"><Package className="h-4 w-4 text-muted-foreground"/>What they deal in</CardTitle>
                            <CardDescription>
                              The product categories this contact supplies or works with — the same
                              categories products are filed under on import.
                            </CardDescription>
                          </CardHeader>
                          <CardContent>
                            <SupplyCategorySelect target={{ kind: 'contact', id: contact.id }} />
                          </CardContent>
                        </Card>
                      </TabsContent>
                    )}

                    <TabsContent value="linked" className="mt-0">
                      <Card>
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2"><LinkIcon className="h-4 w-4 text-muted-foreground"/>Linked account</CardTitle>
                          <CardDescription>The platform login this contact signs in with, if they have one.</CardDescription>
                        </CardHeader>
                        <CardContent>
                        {linkedUser ? (
                          <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <UserAvatar
                                userId={linkedUser.user_id ?? contact?.user_id}
                                name={linkedUser.full_name || linkedUser.email}
                                className="h-6 w-6 shrink-0"
                                fallbackClassName="text-[10px]"
                                fallback={<User className="h-4 w-4 text-muted-foreground" />}
                              />
                              <span className="text-sm font-medium truncate">{linkedUser.email}</span>
                            </div>
                            <Button variant="ghost" size="icon" onClick={handleUnlinkUser} disabled={linking} title="Unlink user" className="h-7 w-7 shrink-0 text-muted-foreground hover:bg-transparent hover:text-foreground">
                              <Unlink className="h-4 w-4" />
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            {canInvite && (
                              <Button size="sm" onClick={() => setShowInviteDialog(true)} className="shrink-0" disabled={!contact.email && !isNew}>
                                <UserPlus className="h-3.5 w-3.5 mr-2" /> Invite
                              </Button>
                            )}
                            <div className="flex-1 min-w-0">
                              <UserSearchDropdown onSelect={handleLinkUser} placeholder="…or link an existing user" selectedUserId={null} />
                            </div>
                          </div>
                        )}
                        </CardContent>
                      </Card>
                    </TabsContent>

                    {!hasCompany && (
                      <TabsContent value="commercial" className="mt-0 space-y-4">
                        <HubSubViews
                          aria-label="Commercial sections"
                          views={[
                            { id: 'invoicing', label: 'Role & Invoicing', icon: Receipt, content: (<>
                        <Card>
                          <CardHeader>
                            <CardTitle className="flex items-center gap-2"><Tag className="h-4 w-4 text-muted-foreground"/>Role</CardTitle>
                            <CardDescription>Which side of the trade this contact is on, and the VAT treatment that follows.</CardDescription>
                          </CardHeader>
                          <CardContent className="space-y-3">
                          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                            <label htmlFor="is_client" className="flex items-center gap-2 text-sm cursor-pointer">
                              <Checkbox id="is_client" checked={!!contact.is_client} onCheckedChange={(v) => patchInline({ is_client: v === true })} />
                              Customer
                            </label>
                            <label htmlFor="is_supplier" className="flex items-center gap-2 text-sm cursor-pointer">
                              <Checkbox id="is_supplier" checked={!!contact.is_supplier} onCheckedChange={(v) => patchInline({ is_supplier: v === true })} />
                              Supplier
                            </label>
                          </div>
                          <div className="flex items-center justify-between gap-4 pt-2 border-t">
                            <div className="space-y-1">
                              <Label htmlFor="contact_type" className="cursor-pointer">Contact Type</Label>
                              <p className="text-xs text-muted-foreground">Drives B2C vs B2B VAT logic.</p>
                            </div>
                            <Select value={contact.contact_type ?? '__unset'} onValueChange={(v) => patchInline({ contact_type: v === '__unset' ? null : v })}>
                              <SelectTrigger id="contact_type" className="w-44"><SelectValue placeholder="Not set" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__unset">Not set</SelectItem>
                                {CONTACT_TYPE_OPTIONS.map((o) => (
                                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                                ))}
                                {/* A stored value we do not offer renders as the placeholder — a classified contact reading as unclassified. */}
                                {contact.contact_type && !CONTACT_TYPE_OPTIONS.some((o) => o.value === contact.contact_type) && (
                                  <SelectItem value={contact.contact_type}>{humanizeLabel(contact.contact_type)}</SelectItem>
                                )}
                              </SelectContent>
                            </Select>
                          </div>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardHeader><CardTitle className="flex items-center gap-2"><Receipt className="h-4 w-4 text-muted-foreground" />Invoicing &amp; VAT</CardTitle></CardHeader>
                          <CardContent className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                              <InlineSelect alwaysEdit={isNew} label="Segment" value={contact.contact_group ?? undefined} unsetValue="none" placeholder="Unsegmented" options={[{ value: 'b2b', label: 'B2B' }, { value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'public_sector', label: 'Public Sector' }]} onSave={(v) => patchInline({ contact_group: v })} hint="Groups this party for filtering and statement batches." />
                              <InlineSelect alwaysEdit={isNew} label="Default VAT-Exemption Category" value={contact.vat_exemption_reason ?? undefined} unsetValue="__none" placeholder="None" options={MYDATA_EXEMPTION_CATEGORIES.map((c) => ({ value: String(c.code), searchText: `${c.code} ${c.label}`, label: <span><span className="font-mono text-[10px] mr-2">{c.code}</span>{c.label}</span> }))} displayValue={contact.vat_exemption_reason ? <span><span className="font-mono text-[10px] mr-2">{contact.vat_exemption_reason}</span>{MYDATA_EXEMPTION_CATEGORIES.find((c) => String(c.code) === contact.vat_exemption_reason)?.label}</span> : undefined} onSave={(v) => patchInline({ vat_exemption_reason: v })} hint="Reason a line carries no separately-shown VAT (myDATA codes 1–31). The rate itself (24/13/6%) is set per product/line, not here." />
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <div className="space-y-1">
                                <Label htmlFor="include_in_myf" className="cursor-pointer">Include in MYF report</Label>
                                <p className="text-xs text-muted-foreground">Default for the “Include in MYF report” toggle when invoicing this party (the ΜΥΦ client/supplier ledger summary).</p>
                              </div>
                              <Switch id="include_in_myf" checked={contact.include_in_myf !== false} onCheckedChange={(v) => patchInline({ include_in_myf: v })} />
                            </div>
                            <Collapsible defaultOpen={!!(contact.billing_name || contact.billing_vat || contact.billing_tax_office || contact.billing_country_code || contact.billing_street || contact.billing_city || contact.billing_postal_code)}>
                              <div className="rounded-md border border-border/60">
                                <CollapsibleTrigger className="group/bill flex w-full items-center justify-between gap-2 p-3 text-left">
                                  <span className="text-xs"><span className="text-foreground font-medium">Separate billing identity</span> <span className="text-muted-foreground">— only when invoices go to a different legal entity (different ΑΦΜ / name / address)</span></span>
                                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/bill:rotate-180" />
                                </CollapsibleTrigger>
                                <CollapsibleContent>
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 p-3 pt-0">
                                    <InlineText alwaysEdit={isNew} label="Billing Name" value={contact.billing_name} onSave={(v) => patchInline({ billing_name: v })} placeholder="Legal entity name" />
                                    <InlineText alwaysEdit={isNew} label="Billing VAT (ΑΦΜ)" value={contact.billing_vat} onSave={(v) => patchInline({ billing_vat: v })} placeholder="EL123456789" />
                                    <InlineText alwaysEdit={isNew} label="Tax Office (ΔΟΥ)" value={contact.billing_tax_office} onSave={(v) => patchInline({ billing_tax_office: v })} placeholder="e.g. Tax Office Chalandriou" />
                                    <InlineSelect alwaysEdit={isNew} label="VAT country" value={contact.billing_country_code ?? undefined} placeholder="Not set" options={VAT_COUNTRY_OPTIONS.map((o) => ({ value: o.code, searchText: `${o.code} ${o.name}`, label: <span><span className="font-mono text-[10px] mr-2">{o.code}</span>{o.name}</span> }))} displayValue={contact.billing_country_code ? <span className="font-mono">{contact.billing_country_code}</span> : undefined} onSave={(v) => patchInline({ billing_country_code: v })} />
                                    <InlineText alwaysEdit={isNew} label="Street" value={contact.billing_street} onSave={(v) => patchInline({ billing_street: v })} />
                                    <InlineText alwaysEdit={isNew} label="Number" value={contact.billing_street_number} onSave={(v) => patchInline({ billing_street_number: v })} />
                                    <InlineText alwaysEdit={isNew} label="Postal Code" value={contact.billing_postal_code} onSave={(v) => patchInline({ billing_postal_code: v })} />
                                    <InlineText alwaysEdit={isNew} label="City" value={contact.billing_city} onSave={(v) => patchInline({ billing_city: v })} />
                                  </div>
                                </CollapsibleContent>
                              </div>
                            </Collapsible>
                          </CardContent>
                        </Card>
                        <ContactTaxVatCard vatNumber={contact.vat_number ?? null} countryCode={contact.country_code ?? null} taxOffice={contact.tax_office ?? null} onPatch={(updates) => patchInline(updates as Partial<Contact>)} />
                            </>) },
                            { id: 'pricing', label: 'Pricing', icon: Percent, content: (<>
                        <Card>
                          <CardHeader><CardTitle className="flex items-center gap-2"><Percent className="h-4 w-4 text-muted-foreground" />Pricing</CardTitle></CardHeader>
                          <CardContent className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                              <InlineSelect alwaysEdit={isNew} label="Pricing Level" value={contact.user_level_key ?? undefined} unsetValue="__default__" placeholder="Standard" options={pricingLevels.map((l) => ({ value: l.level_key, label: l.label }))} onSave={(v) => savePricing({ user_level_key: v })} hint="Tier this customer buys at — discount applies off retail on quotes." />
                              <InlineText alwaysEdit={isNew} type="number" label="Customer Discount % (Override)" value={contact.discount_percent ?? undefined} onSave={(v) => savePricing({ discount_percent: v })} placeholder="e.g. 30" copy={false} hint="Applied automatically by the AI price lookup. Empty = none." />
                              <div className="md:col-span-2">
                                <InlineText alwaysEdit={isNew} multiline label="Discount Notes" value={contact.discount_notes} onSave={(v) => patchInline({ discount_notes: v })} placeholder="e.g. Long-term partner — 30% per 2025 agreement." copy={false} />
                              </div>
                            </div>
                            <InlineText alwaysEdit={isNew} type="number" label="Credit Limit" value={contact.credit_limit ?? undefined} onSave={(v) => patchInline({ credit_limit: v })} placeholder="e.g. 5000" copy={false} hint="Max outstanding receivable; finance flags this customer when exceeded." />
                          </CardContent>
                        </Card>
                        {!isNew && id && <CustomerPriceTermsCard subject="contact" subjectId={id} />}
                            </>) },
                            { id: 'bank', label: 'Bank Accounts', icon: Landmark, hidden: isNew || !contact.id || !activeWorkspaceId, content: (
                              <CrmBankAccountsCard workspaceId={activeWorkspaceId!} contactId={contact.id} />
                            ) },
                          ]}
                        />
                      </TabsContent>
                    )}
                  </div>
                </Tabs>
              </TabsContent>

              {/* Account — standalone contacts only (business-linked financials live on the company). */}
              {!hasCompany && (
                <TabsContent value="account" className="space-y-4">
                  <ModuleTabGate moduleSlug="sales-finance" moduleName="Sales & Finance"
                    blurb="Track this customer's orders, invoices, payments and balance.">
                    {contact.id ? (
                      /* Same tab strip as the company record — see PartyAccountTabs. Mounted from
                         one component so the two record pages cannot drift on what an account
                         contains. No Invoices section: a myDATA received document names a
                         business, matched by ΑΦΜ. */
                      <PartyAccountTabs
                        workspaceId={activeWorkspaceId ?? ''}
                        contactId={contact.id}
                        partyName={contact.name}
                        roles={{ customer: !!contact.is_client, supplier: !!contact.is_supplier }}
                        ledgerHref={`/finance?tab=parties&party=contact:${contact.id}`}
                      />
                    ) : (
                      <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Save this contact first to see their account &amp; orders.</CardContent></Card>
                    )}
                  </ModuleTabGate>
                </TabsContent>
              )}

              {/* Company — business-linked: financials are managed on the company.
                  One card carries the whole handoff: who the company is, why the
                  money lives there and not here, and a way into each part of its
                  record. A bare sentence plus a floating button read as an error
                  state; this reads as the account it is. */}
              {hasCompany && primaryCompany?.id && (
                <TabsContent value="company" className="space-y-4">
                  <Card className="overflow-hidden">
                    <CardContent className="p-0">
                      {/* Identity — the company, its registry facts, and the way in. */}
                      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:gap-5 sm:p-6">
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                          <Building2 className="h-6 w-6" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Company Account</p>
                          <h3 className="text-xl leading-tight truncate">{primaryCompany.name}</h3>
                          {companyMeta.length > 0 && (
                            <p className="mt-1 text-xs text-muted-foreground truncate">{companyMeta.join(' · ')}</p>
                          )}
                        </div>
                        <Button className="w-full shrink-0 sm:w-auto" onClick={() => navigate(`/crm/companies/${primaryCompany.id}`)}>
                          Open company
                          <ArrowLeft className="ml-2 h-4 w-4 rotate-180" />
                        </Button>
                      </div>

                      {/* Why this tab is a signpost, and where each part of the record sits. */}
                      <div className="space-y-3 border-t bg-muted/20 p-5 sm:p-6">
                        <p className="text-sm text-muted-foreground">
                          {contact.name || 'This contact'} is a person on this company — orders, invoices, VAT &amp; balance are managed on the company record, not here.
                        </p>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          {COMPANY_RECORD_LINKS.map((link) => (
                            <button
                              key={link.tab}
                              type="button"
                              onClick={() => navigate(`/crm/companies/${primaryCompany.id}?tab=${link.tab}`)}
                              className="group flex items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/50"
                            >
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                <link.icon className="h-4 w-4" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm leading-tight truncate">{link.label}</span>
                                <span className="block text-[11px] text-muted-foreground truncate">{link.hint}</span>
                              </span>
                              <ArrowLeft className="h-3.5 w-3.5 shrink-0 rotate-180 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                            </button>
                          ))}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </TabsContent>
              )}
              {/*
                * Work (#376) — the same shared element the company record mounts, plus the two
                * management panels it absorbed. Projects, Warranties and Property were three tabs
                * answering one question about one person.
                */}
              <TabsContent value="work" className="space-y-4">
                {contact.id ? (
                  <PartyWorkTab
                    partyKind="contact"
                    partyId={contact.id}
                    excludeKinds={['project', 'asset']}
                    panels={[
                      {
                        id: 'projects', label: 'Projects', icon: FolderKanban, group: 'Delivery',
                        node: <PartyProjectsCard contactId={contact.id} partyName={contact.name} />,
                      },
                      {
                        id: 'equipment', label: 'Equipment', icon: Wrench, group: 'After sale',
                        node: <WarrantiesTab contactId={contact.id} />,
                      },
                      ...(activeWorkspaceId ? [{
                        id: 'callbacks', label: 'Callbacks', icon: LifeBuoy, group: 'After sale',
                        node: <WarrantyClaimsCard workspaceId={activeWorkspaceId} contactId={contact.id} />,
                      }] : []),
                      ...(activeWorkspaceId ? [{
                        id: 'merchandise', label: 'Merchandise', icon: Gift, group: 'Showroom',
                        node: <MerchandiseCard workspaceId={activeWorkspaceId} contactId={contact.id} />,
                      }] : []),
                      // Behind its module gate as before — the gate is what upsells a workspace
                      // that has not enabled Real Estate, so the section appears and explains
                      // itself rather than the surface silently not existing.
                      ...(realEstateEnabled ? [{
                        id: 'buyer-profile', label: 'Buyer Profile', icon: Home, group: 'Property',
                        node: (
                          <ModuleTabGate moduleSlug="real-estate" moduleName="Real Estate"
                            blurb="See this contact's property interests, viewings and buyer requirements.">
                            <PropertyBuyerPanel contactId={contact.id} workspaceId={activeWorkspaceId} />
                          </ModuleTabGate>
                        ),
                      }] : []),
                    ]}
                  />
                ) : (
                  <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Save this contact first to attach work to it.</CardContent></Card>
                )}
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>

      <Dialog open={!!duplicateOf} onOpenChange={(o) => { if (!o) setDuplicateOf(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>This Contact May Already Exist</DialogTitle>
            <DialogDescription>
              &ldquo;{duplicateOf?.name}&rdquo; is already in this workspace. Open it instead of making a second copy.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {duplicateOf?.allowOverride && (
              <Button variant="outline" disabled={saving} onClick={() => void handleSave(true)}>Create anyway</Button>
            )}
            <Button onClick={() => { const target = duplicateOf; setDuplicateOf(null); if (target) navigate(`/crm/contacts/${target.id}`); }}>
              Open existing contact
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {activeWorkspaceId && (
        <InvitePartyDialog
          open={showInviteDialog}
          onOpenChange={setShowInviteDialog}
          workspaceId={activeWorkspaceId}
          workspaceName={activeWorkspace?.name || 'your workspace'}
          party={{
            contactId: id,
            companyId: primaryCompany?.id ?? null,
            companyName: primaryCompany?.name ?? null,
            name: contact?.name ?? null,
            email: contact?.email ?? null,
            isClient: !!contact?.is_client,
          }}
          onDone={loadContact}
        />
      )}

    </div>
  );
};

export default ContactDetailPage;

