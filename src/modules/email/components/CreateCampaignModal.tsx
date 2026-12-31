/**
 * Create Campaign Modal
 * Form to create a new email campaign.
 */

import React, { useId, useState, useEffect } from 'react';
import { X, Users, Calendar, Search, UserPlus, Mail } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { Badge } from '@/components/core/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { marketingService, summarizeAudienceConsent, type CampaignAudience, type AudienceRecipient } from '@/modules/email-marketing/services/marketingService';
import { AudienceConsentNotice } from '@/modules/email-marketing/components/AudienceConsentNotice';
import { useToast } from '@/hooks/use-toast';
import { RadioGroup, RadioGroupItem } from '@/components/core/ui/radio-group';

import { onEnterOrSpace } from '@/utils/a11y';
import { getErrorMessage } from '@/utils/errorText';

/** The two radio lists, as data — six near-identical option blocks were copied out by hand,
 *  which is how one of them ended up with no handler at all (the disabled "filtered" row). */
const AUDIENCE_OPTIONS: Array<{ value: string; title: string; hint: string; disabled?: boolean }> = [
  { value: 'all_users', title: 'All Users', hint: 'Send to all registered users' },
  { value: 'all_contacts', title: 'All contacts', hint: 'Send to all email contacts' },
  { value: 'both', title: 'Users + contacts', hint: 'Send to both users and contacts' },
  { value: 'selected', title: 'Select recipients', hint: 'Search and select specific users/contacts' },
  { value: 'specific', title: 'Specific emails', hint: 'Enter email addresses manually' },
  { value: 'filtered', title: 'Filtered audience (coming soon)', hint: 'Filter by role, subscription, tags, etc.', disabled: true },
];

const SCHEDULE_OPTIONS: Array<{ value: string; title: string; hint: string }> = [
  { value: 'now', title: 'Save as draft', hint: 'Create campaign and send manually later' },
  { value: 'later', title: 'Schedule for later', hint: 'Set a specific date and time' },
];

interface CreateCampaignModalProps {
  onClose: () => void;
  onSuccess: () => void;
}

interface EmailTemplate {
  id: string;
  name: string;
  slug: string;
}

interface Recipient {
  id: string;
  email: string;
  name?: string;
  type: 'user' | 'contact';
}

export const CreateCampaignModal: React.FC<CreateCampaignModalProps> = ({
  onClose,
  onSuccess,
}) => {
  const uid = useId();
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [resolvedAudience, setResolvedAudience] = useState<AudienceRecipient[]>([]);
  /** MAILABLE rows only — see AudienceConsentNotice. Counting resolved rows would let a campaign
   *  whose whole audience is withheld pass validation and then email nobody. */
  const estimatedRecipients = summarizeAudienceConsent(resolvedAudience).mailable;
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    template_id: '',
    subject_line: '',
    preview_text: '',
    from_name: '',
    from_email: '',
    reply_to: '',
    audience_type: 'all_users', // 'all_users', 'all_contacts', 'both', 'specific', 'selected', 'filtered'
    specific_emails: '',
    audience_filter: {},
    schedule_type: 'now', // 'now', 'later'
    scheduled_at: '',
  });

  // Recipient selection state
  const [searchQuery, setSearchQuery] = useState('');
  const [availableRecipients, setAvailableRecipients] = useState<Recipient[]>([]);
  const [selectedRecipients, setSelectedRecipients] = useState<Recipient[]>([]);
  const [loadingRecipients, setLoadingRecipients] = useState(false);

  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();

  useEffect(() => {
    loadTemplates();
  }, []);

  useEffect(() => {
    estimateAudience();
  }, [formData.audience_type, formData.specific_emails, formData.audience_filter, selectedRecipients]);

  useEffect(() => {
    if (formData.audience_type === 'selected') {
      loadRecipients();
    }
  }, [formData.audience_type, searchQuery]);

  const loadRecipients = async () => {
    try {
      setLoadingRecipients(true);

      // Load users
      const { data: users, error: usersError } = await supabase
        .from('user_profiles')
        .select('user_id, email, full_name')
        .ilike('email', `%${searchQuery}%`)
        .limit(50);

      if (usersError) throw usersError;

      // Load contacts.
      // `contacts` does not exist — it is `crm_contacts`. PostgREST rejected every call and the
      // error was thrown, so the whole recipient picker failed rather than half-loading; the
      // users half above never rendered either. (audit #270)
      const { data: contacts, error: contactsError } = await supabase
        .from('crm_contacts')
        .select('id, email, name')
        .ilike('email', `%${searchQuery}%`)
        .limit(50);

      if (contactsError) throw contactsError;

      const userRecipients: Recipient[] = (users || []).map(u => ({
        id: u.user_id,
        email: u.email,
        name: u.full_name,
        type: 'user' as const,
      }));

      const contactRecipients: Recipient[] = (contacts || []).map(c => ({
        id: c.id,
        email: c.email,
        name: c.name,
        type: 'contact' as const,
      }));

      setAvailableRecipients([...userRecipients, ...contactRecipients]);
    } catch (error) {
      console.error('Error loading recipients:', error);
    } finally {
      setLoadingRecipients(false);
    }
  };

  /** The audience radio, expressed as the one canonical shape the resolver reads. */
  const buildAudience = (): CampaignAudience => {
    const t = formData.audience_type;
    return {
      category_ids: [],
      manual_emails: t === 'specific'
        ? formData.specific_emails.split('\n').map(e => e.trim()).filter(Boolean)
        : [],
      contact_ids: t === 'selected'
        ? selectedRecipients.filter(r => r.type === 'contact').map(r => r.id)
        : [],
      member_user_ids: t === 'selected'
        ? selectedRecipients.filter(r => r.type === 'user').map(r => r.id)
        : [],
      include_all_contacts: t === 'all_contacts' || t === 'both',
      include_all_members: t === 'all_users' || t === 'both',
    };
  };

  /** Estimate = the real resolve. Counting the source tables by hand is how the estimate came to
   *  disagree with the send: it double-counted an address held by both a user and a contact, never
   *  dropped unsubscribes, and counted every tenant's users rather than this workspace's. */
  const estimateAudience = async () => {
    if (!activeWorkspaceId) { setResolvedAudience([]); return; }
    try {
      setResolvedAudience(await marketingService.resolveAudience(activeWorkspaceId, buildAudience()));
    } catch (error) {
      console.error('Error estimating audience:', error);
      setResolvedAudience([]);
    }
  };

  const loadTemplates = async () => {
    try {
      const { data, error } = await supabase
        .from('email_templates')
        .select('id, name, slug')
        .eq('is_active', true)
        .order('name', { ascending: true });

      if (error) throw error;
      setTemplates(data || []);
    } catch (error) {
      console.error('Error loading templates:', error);
      toast({
        title: 'Could not load templates',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    }
  };

  /** Synchronous in-flight latch (#357 AE-17). */
  const submitting = React.useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;

    if (!formData.name.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Campaign name is required',
        variant: 'destructive',
      });
      return;
    }

    if (!formData.template_id) {
      toast({
        title: 'Validation Error',
        description: 'Please select a template',
        variant: 'destructive',
      });
      return;
    }

    if (estimatedRecipients === 0) {
      toast({
        title: 'Validation Error',
        description: resolvedAudience.length === 0
          ? 'Please select at least one recipient'
          : 'Every address in this audience is held back for want of a lawful basis — see the Audience tab.',
        variant: 'destructive',
      });
      return;
    }

    // Latched after validation and before the first await: latching earlier would strand the
    // form on a validation bounce, later would let the queued submit past.
    submitting.current = true;
    try {
      setLoading(true);

      const { data: { user } } = await supabase.auth.getUser();

      // Determine status based on schedule
      const status = formData.schedule_type === 'now' ? 'draft' : 'scheduled';
      const scheduledAt = formData.schedule_type === 'later' ? formData.scheduled_at : null;

      const { data: campaign, error: campaignError } = await supabase
        .from('campaigns')
        .insert({
          workspace_id: activeWorkspaceId,
          name: formData.name,
          description: formData.description || null,
          template_id: formData.template_id,
          subject_line: formData.subject_line || null,
          preview_text: formData.preview_text || null,
          from_name: formData.from_name || null,
          from_email: formData.from_email || null,
          reply_to: formData.reply_to || null,
          audience_filter: buildAudience() as unknown as never,
          status: status,
          scheduled_at: scheduledAt,
          created_by: user?.id,
        })
        .select()
        .single();

      if (campaignError) throw campaignError;

      // Materialize through the shared derivation — the same rows the estimate showed.
      await marketingService.ensureRecipients(campaign.id);

      toast({
        title: 'Success',
        description: 'Campaign created successfully',
      });

      onSuccess();
    } catch (error) {
      console.error('Error creating campaign:', error);
      toast({
        title: 'Could not create campaign',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <span>Create New Campaign</span>
            <Button aria-label="Close" variant="ghost" size="sm" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Tabs defaultValue="details" className="w-full">
            <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
              <TabsTrigger value="details">Details</TabsTrigger>
              <TabsTrigger value="audience">
                <Users className="h-4 w-4 mr-2" />
                Audience ({estimatedRecipients})
              </TabsTrigger>
              <TabsTrigger value="schedule">
                <Calendar className="h-4 w-4 mr-2" />
                Schedule
              </TabsTrigger>
            </TabsList>

            {/* Details Tab */}
            <TabsContent value="details" className="space-y-5">
          <FormSection title="Campaign">
            <FormGrid cols={1}>
              <FormField label="Campaign Name" htmlFor="name">
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g., Summer Sale 2025"
                  required
                />
              </FormField>
              <FormField label="Description" htmlFor="description" optional>
                <Textarea
                  id="description"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Brief description of this campaign"
                  rows={3}
                />
              </FormField>
            </FormGrid>
          </FormSection>

          <FormSection title="Message">
            <FormGrid cols={1}>
              <FormField label="Email Template" htmlFor="template">
                <Select value={formData.template_id || undefined} onValueChange={(v) => setFormData({ ...formData, template_id: v })}>
                  <SelectTrigger id="template"><SelectValue placeholder="Select a template" /></SelectTrigger>
                  <SelectContent>
                    {templates.map((template) => (
                      <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Subject Line" htmlFor="subject" optional>
                <Input
                  id="subject"
                  value={formData.subject_line}
                  onChange={(e) => setFormData({ ...formData, subject_line: e.target.value })}
                  placeholder="Email subject line"
                />
              </FormField>
              <FormField label="Preview Text" htmlFor="preview" optional>
                <Input
                  id="preview"
                  value={formData.preview_text}
                  onChange={(e) => setFormData({ ...formData, preview_text: e.target.value })}
                  placeholder="Preview text shown in inbox"
                />
              </FormField>
            </FormGrid>
          </FormSection>

          <FormSection title="Sender">
            <FormGrid>
              <FormField label="From Name" htmlFor="from_name" optional>
                <Input
                  id="from_name"
                  value={formData.from_name}
                  onChange={(e) => setFormData({ ...formData, from_name: e.target.value })}
                  placeholder="Materials Hub"
                />
              </FormField>
              <FormField label="From Email" htmlFor="from_email" optional>
                <Input
                  id="from_email"
                  type="email"
                  value={formData.from_email}
                  onChange={(e) => setFormData({ ...formData, from_email: e.target.value })}
                  placeholder="noreply@example.com"
                />
              </FormField>
              <FormField label="Reply to" htmlFor="reply_to" optional className="sm:col-span-2">
                <Input
                  id="reply_to"
                  type="email"
                  value={formData.reply_to}
                  onChange={(e) => setFormData({ ...formData, reply_to: e.target.value })}
                  placeholder="support@example.com"
                />
              </FormField>
            </FormGrid>
          </FormSection>
        </TabsContent>

        {/* Audience Tab */}
        <TabsContent value="audience" className="space-y-4">
          <div className="space-y-4">
            <AudienceConsentNotice rows={resolvedAudience} />

            {/* Audience Type Selection */}
            <div className="space-y-2">
              <span id={`${uid}-audience-type`} className="text-sm font-semibold leading-none text-foreground">Audience Type</span>
              <RadioGroup aria-labelledby={`${uid}-audience-type`}
                value={formData.audience_type}
                onValueChange={(v) => setFormData({ ...formData, audience_type: v })}
              >
                {AUDIENCE_OPTIONS.map((o) => (
                  <label
                    key={o.value}
                    htmlFor={`audience-${o.value}`}
                    className={`flex items-center gap-2 p-3 border rounded-lg cursor-pointer hover:bg-muted/50${o.disabled ? ' opacity-50' : ''}`}
                  >
                    <RadioGroupItem id={`audience-${o.value}`} value={o.value} disabled={o.disabled} />
                    <div>
                      <p className="font-medium">{o.title}</p>
                      <p className="text-xs text-muted-foreground">{o.hint}</p>
                    </div>
                  </label>
                ))}
              </RadioGroup>
            </div>

            {/* Recipient Selector */}
            {formData.audience_type === 'selected' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor={`${uid}-search-query`}>Search Recipients</Label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input id={`${uid}-search-query`}
                      placeholder="Search by email..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                </div>

                {/* Selected Recipients */}
                {selectedRecipients.length > 0 && (
                  <div className="space-y-2">
                    <Label>Selected ({selectedRecipients.length})</Label>
                    <div className="flex flex-wrap gap-2 p-3 border rounded-lg max-h-32 overflow-y-auto">
                      {selectedRecipients.map((recipient) => (
                        <Badge
                          key={recipient.id}
                          variant="secondary"
                          className="flex items-center gap-1"
                        >
                          {recipient.type === 'user' ? <Users className="h-3 w-3" /> : <Mail className="h-3 w-3" />}
                          {recipient.email}
                          <X
                            className="h-3 w-3 cursor-pointer hover:text-destructive"
                            onClick={() => setSelectedRecipients(selectedRecipients.filter(r => r.id !== recipient.id))}
                          />
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {/* Available Recipients */}
                <div className="space-y-2">
                  <span className="text-sm font-semibold leading-none text-foreground">Available Recipients</span>
                  <div className="border rounded-lg max-h-64 overflow-y-auto">
                    {loadingRecipients ? (
                      <div className="p-4 text-center text-sm text-muted-foreground">
                        Loading...
                      </div>
                    ) : availableRecipients.length === 0 ? (
                      <div className="p-4 text-center text-sm text-muted-foreground">
                        No recipients found. Try a different search.
                      </div>
                    ) : (
                      <div className="divide-y">
                        {availableRecipients
                          .filter(r => !selectedRecipients.find(sr => sr.id === r.id))
                          .map((recipient) => (
                            <div
                              role="button"
                              tabIndex={0}
                              onKeyDown={onEnterOrSpace(() => setSelectedRecipients([...selectedRecipients, recipient]))}
                              key={recipient.id}
                              className="p-3 hover:bg-muted/50 cursor-pointer flex items-center justify-between"
                              onClick={() => setSelectedRecipients([...selectedRecipients, recipient])}
                            >
                              <div className="flex items-center gap-2">
                                {recipient.type === 'user' ? (
                                  <Users className="h-4 w-4 text-muted-foreground" />
                                ) : (
                                  <Mail className="h-4 w-4 text-muted-foreground" />
                                )}
                                <div>
                                  <p className="text-sm font-medium">{recipient.email}</p>
                                  {recipient.name && (
                                    <p className="text-xs text-muted-foreground">{recipient.name}</p>
                                  )}
                                </div>
                              </div>
                              <UserPlus className="h-4 w-4 text-muted-foreground" />
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Specific Emails Input */}
            {formData.audience_type === 'specific' && (
              <div className="space-y-2">
                <Label htmlFor="specific_emails">Email Addresses (One per Line)</Label>
                <Textarea
                  id="specific_emails"
                  value={formData.specific_emails}
                  onChange={(e) => setFormData({ ...formData, specific_emails: e.target.value })}
                  placeholder="user1@example.com&#10;user2@example.com&#10;user3@example.com"
                  rows={8}
                />
                <p className="text-xs text-muted-foreground">
                  Enter one email address per line
                </p>
              </div>
            )}
          </div>
        </TabsContent>

        {/* Schedule Tab */}
        <TabsContent value="schedule" className="space-y-4">
          <div className="space-y-4">
            {/* Schedule Type Selection */}
            <div className="space-y-2">
              <span id={`${uid}-schedule-type`} className="text-sm font-semibold leading-none text-foreground">When to send</span>
              <RadioGroup aria-labelledby={`${uid}-schedule-type`}
                value={formData.schedule_type}
                onValueChange={(v) => setFormData({ ...formData, schedule_type: v })}
              >
                {SCHEDULE_OPTIONS.map((o) => (
                  <label
                    key={o.value}
                    htmlFor={`schedule-${o.value}`}
                    className="flex items-center gap-2 p-3 border rounded-lg cursor-pointer hover:bg-muted/50"
                  >
                    <RadioGroupItem id={`schedule-${o.value}`} value={o.value} />
                    <div>
                      <p className="font-medium">{o.title}</p>
                      <p className="text-xs text-muted-foreground">{o.hint}</p>
                    </div>
                  </label>
                ))}
              </RadioGroup>
            </div>

            {/* Schedule Date/Time Input */}
            {formData.schedule_type === 'later' && (
              <div className="space-y-2">
                <Label htmlFor="scheduled_at">Schedule Date & Time</Label>
                <Input
                  id="scheduled_at"
                  type="datetime-local"
                  value={formData.scheduled_at}
                  onChange={(e) => setFormData({ ...formData, scheduled_at: e.target.value })}
                  min={new Date().toISOString().slice(0, 16)}
                />
                <p className="text-xs text-muted-foreground">
                  Campaign will be sent automatically at the scheduled time
                </p>
              </div>
            )}

            {/* Send Rate Info */}
            <div className="p-4 rounded-lg border bg-muted/50">
              <h4 className="font-medium mb-2">Sending Information</h4>
              <div className="space-y-1 text-sm text-muted-foreground">
                <p>• Emails will be sent at a rate of ~500 per hour</p>
                <p>• Estimated time: {Math.ceil(estimatedRecipients / 500)} {(Math.ceil(estimatedRecipients / 500)) === 1 ? 'hour' : 'hours'}</p>
                <p>• You can pause or cancel the campaign at any time</p>
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
              <X />Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? 'Creating...' : 'Create Campaign'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default CreateCampaignModal;

