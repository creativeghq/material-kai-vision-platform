import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Building2, Inbox, ArrowRightCircle, FileText, Link2, Loader2, Mail, MessagesSquare, Pencil, Phone, Plus, Trash2, Unlink, UserPlus, Package, ListChecks, RefreshCw, X } from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { CustomFieldsPanel } from '@/components/business/custom-fields/CustomFieldsPanel';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import {
  HubEmptyState, HubPanel, HubProperty, HubPropertyList } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { formatDate, fromLocalISODate } from '@/utils/datetime';
import { humanizeLabel } from '@/utils/humanize';
import { LEAD_SOURCE_LABEL, LEAD_STATUS_LABEL, LEAD_STATUS_VARIANT } from '@/modules/crm/leadVocabulary';
import { CRM_BASE, CRM_TAB, crmTabUrl } from '@/modules/crm/routes';
import { quoteUrl } from '@/modules/quotes/routes';
import { crmLeadsService, type Lead, type LeadQuote } from '@/services/crmLeadsService';
import {
  EDITABLE_LEAD_STATUSES, LeadFormFields, formToLeadInput, leadToForm, type EditableLeadStatus, type LeadFormState,
} from '../components/LeadFormFields';
import { ConvertLeadDialog } from '../components/ConvertLeadDialog';
import { LeadSuggestedProducts } from '../components/LeadSuggestedProducts';
import { LostReasonDialog } from '@/components/business/crm/LostReasonDialog';
import { CrmRecordActivity } from '@/components/business/crm/CrmRecordActivity';
import { inboxComposeEmailUrl } from '@/pages/Inbox/composeLink';
import { CustomFieldsGateNotice } from '@/components/business/custom-fields/CustomFieldsGateNotice';
import { FollowUpsCard } from '@/components/business/crm/FollowUpsCard';
import { FollowUpButton } from '@/pages/Inbox/components/FollowUpButton';
import { useTeammates } from '@/pages/Inbox/components/AssigneePicker';
import { inboxApi, type InboxThread } from '@/services/inboxApi';
import { LeadFollowUpControl } from '../components/LeadFollowUp';
import { LeadTasksPanel } from '../components/LeadTasksPanel';
import { Badge } from '@/components/core/ui/badge';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { CrmRecordPage } from '../components/CrmRecordPage';
import { RecordSections } from '../components/RecordSections';

const quoteLabel = (q: LeadQuote) => [q.quote_number, q.name].filter(Boolean).join(' · ') || 'Quote';

export const LeadDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [lead, setLead] = useState<Lead | null | 'missing'>(null);
  const [quotes, setQuotes] = useState<LeadQuote[]>([]);
  const [editForm, setEditForm] = useState<LeadFormState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState<Lead | null>(null);
  const [picking, setPicking] = useState(false);
  const [linkable, setLinkable] = useState<LeadQuote[] | null>(null);
  const [pickSearch, setPickSearch] = useState('');
  const [losing, setLosing] = useState<'mark' | 'edit' | null>(null);
  const [thread, setThread] = useState<InboxThread | null>(null);
  const [followUpsKey, setFollowUpsKey] = useState(0);
  const teammates = useTeammates(lead && lead !== 'missing' ? lead.workspace_id : null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [l, q] = await Promise.all([crmLeadsService.get(id), crmLeadsService.quotes(id)]);
      if (!l) { setLead('missing'); return; }
      setLead(l);
      setQuotes(q);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
      toast({ title: 'Could not load this lead', description: (e as Error).message, variant: 'destructive' });
    }
  }, [id, toast]);

  useEffect(() => { void load(); }, [load]);

  const leadRef = lead && lead !== 'missing' ? { id: lead.id, source_ref: lead.source_ref } : null;
  const leadRefId = leadRef?.id;
  const leadRefSource = leadRef?.source_ref ?? null;
  const loadThread = useCallback(async () => {
    if (!leadRefId) return;
    try {
      const threadId = await crmLeadsService.conversationThreadId({ id: leadRefId, source_ref: leadRefSource });
      setThread(threadId ? (await inboxApi.peekThread(threadId)).thread : null);
    } catch {
      setThread(null);
    }
    setFollowUpsKey((k) => k + 1);
  }, [leadRefId, leadRefSource]);
  useEffect(() => { void loadThread(); }, [loadThread]);

  const pickable = useMemo(() => {
    const q = pickSearch.trim().toLowerCase();
    return (linkable ?? []).filter((x) => !q || quoteLabel(x).toLowerCase().includes(q));
  }, [linkable, pickSearch]);

  if (lead === null && loadError) {
    return (
      <HubEmptyState
        variant="error"
        title="Could not load this lead"
        description={loadError}
        action={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />Retry</Button>}
      />
    );
  }

  if (lead === null) return <div className="flex justify-center py-24"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  if (lead === 'missing') {
    return (
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="font-sans text-lg">Lead not found</h1>
        <p className="mt-1 text-sm text-muted-foreground">It may have been deleted.</p>
        <Button variant="ghost" className="mt-4" onClick={() => navigate(crmTabUrl(CRM_TAB.leads))}>Back to leads</Button>
      </div>
    );
  }

  const converted = lead.status === 'converted';
  const emailInInbox = lead.email ? () => navigate(inboxComposeEmailUrl({ to: lead.email!, leadId: lead.id })) : undefined;
  const whatsappThread = lead.source_ref?.startsWith('whatsapp:') ? lead.source_ref.slice('whatsapp:'.length) : null;
  const gmailThread = lead.source_ref?.startsWith('gmail:') ? lead.source_ref.slice('gmail:'.length) : null;
  const synced = !!(whatsappThread || gmailThread);
  const isOpen = !converted && lead.status !== 'lost' && lead.status !== 'won';

  const run = async (fn: () => Promise<unknown>, failTitle: string) => {
    setBusy(true);
    try { await fn(); await load(); }
    catch (e) { toast({ title: failTitle, description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const saveEdit = async () => {
    if (!editForm || !editForm.name.trim() || saving) return;
    setSaving(true);
    try {
      setLead(await crmLeadsService.update(lead.id, formToLeadInput(editForm)));
      setEditForm(null);
    } catch (e) {
      toast({ title: 'Could not save lead', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const createQuote = async (productIds: string[] = []) => {
    setBusy(true);
    try {
      const { quoteId, linesNotAdded } = await crmLeadsService.createQuote(lead, productIds);
      if (linesNotAdded > 0) {
        toast({ title: 'Quote created, but some products were not added', description: `${linesNotAdded} of ${productIds.length} could not be added. Add them from the quote.`, variant: 'destructive' });
      }
      navigate(quoteUrl(quoteId));
    } catch (e) {
      toast({ title: 'Could not create quote', description: (e as Error).message, variant: 'destructive' });
      setBusy(false);
    }
  };

  const openPicker = async () => {
    setPickSearch('');
    setLinkable(null);
    setPicking(true);
    try {
      setLinkable(await crmLeadsService.linkableQuotes(lead.workspace_id));
    } catch (e) {
      setPicking(false);
      toast({ title: 'Could not load quotes', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete the lead "${lead.name}"? Linked quotes are kept.`)) return;
    try {
      await crmLeadsService.remove(lead.id);
      navigate(crmTabUrl(CRM_TAB.leads));
    } catch (e) {
      toast({ title: 'Could not delete lead', description: (e as Error).message, variant: 'destructive' });
    }
  };

  return (
    <CrmRecordPage
      icon={UserPlus}
      title={lead.name}
      subtitle={lead.title ?? undefined}
      badges={<Badge variant={LEAD_STATUS_VARIANT[lead.status]}>{LEAD_STATUS_LABEL[lead.status]}</Badge>}
      facts={[
        { icon: Building2, text: lead.company_name },
        { icon: Mail, text: lead.email },
        { icon: Phone, text: lead.phone, href: lead.phone ? `tel:${lead.phone}` : undefined },
        { icon: Inbox, text: LEAD_SOURCE_LABEL[lead.source] },
      ]}
      figures={[
        { label: 'Estimated Value', value: lead.estimated_value == null ? '—' : formatMoney(lead.estimated_value, lead.currency, { decimals: 0, maxDecimals: 0 }) },
        { label: 'Quotes', value: quotes.length },
        { label: 'Follow-Up', value: lead.follow_up_on ? formatDate(fromLocalISODate(lead.follow_up_on)) : '—', note: lead.follow_up_note ?? undefined },
        { label: 'Received', value: formatDate(lead.created_at) },
      ]}
      breadcrumbs={[{ label: 'CRM', to: CRM_BASE }, { label: 'Leads', to: crmTabUrl(CRM_TAB.leads) }, { label: lead.name }]}
      actions={
        <>
          {!converted && (
            <Button size="sm" onClick={() => setConverting(lead)}><ArrowRightCircle className="mr-1.5 h-4 w-4" />Convert to contact</Button>
          )}
          {emailInInbox && (
            <Button size="sm" variant="outline" onClick={emailInInbox}><Mail className="h-4 w-4" />Email</Button>
          )}
          {lead.phone && (
            <Button asChild size="sm" variant="outline"><a href={`tel:${lead.phone}`}><Phone className="h-4 w-4" />Call</a></Button>
          )}
          <HubMoreMenu>
            {!converted && <DropdownMenuItem onSelect={() => setEditForm(leadToForm(lead))}><Pencil />Edit</DropdownMenuItem>}
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void remove()}><Trash2 />Delete lead</DropdownMenuItem>
          </HubMoreMenu>
        </>
      }
      overlays={
        <>
          <Dialog open={editForm !== null} onOpenChange={(o) => { if (!o && !saving) setEditForm(null); }}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Edit lead</DialogTitle>
                <DialogDescription>Changes stay on the lead until you convert it.</DialogDescription>
              </DialogHeader>
              {editForm && <LeadFormFields form={editForm} onChange={setEditForm} />}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditForm(null)} disabled={saving}><X />Cancel</Button>
                <Button onClick={() => void saveEdit()} disabled={saving || !editForm?.name.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={picking} onOpenChange={(o) => { if (!o) setPicking(false); }}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Link an existing quote</DialogTitle>
                <DialogDescription>Quotes not linked to any lead yet.</DialogDescription>
              </DialogHeader>
              <Input value={pickSearch} onChange={(e) => setPickSearch(e.target.value)} placeholder="Search by number or name…" />
              <div className="max-h-[50vh] overflow-y-auto">
                {linkable === null ? (
                  <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
                ) : pickable.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground"><NoneYet>No quotes to link.</NoneYet></p>
                ) : (
                  <ul className="divide-y divide-hairline">
                    {pickable.map((q) => (
                      <li key={q.id}>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-1 py-2 text-left hover:bg-surface-sunken"
                          onClick={() => { setPicking(false); void run(() => crmLeadsService.linkQuote(q.id, lead), 'Could not link quote'); }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{quoteLabel(q)}</div>
                            <div className="text-[11px] text-muted-foreground">{humanizeLabel(q.status ?? 'draft')} · {formatDate(q.created_at)}</div>
                          </div>
                          <span className="text-sm tabular-nums">{formatMoney(q.grand_total, q.currency ?? 'EUR')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </DialogContent>
          </Dialog>

          <ConvertLeadDialog lead={converting} onClose={() => { setConverting(null); void load(); }} />

          {losing && (
            <LostReasonDialog
              subject="lead"
              initialReason={losing === 'edit' ? lead.lost_reason : undefined}
              onClose={() => setLosing(null)}
              onConfirm={(reason) => {
                setLosing(null);
                void run(async () => {
                  await crmLeadsService.setStatus(lead.id, 'lost', reason);
                  toast({ title: losing === 'edit' ? 'Lost reason saved' : 'Lead marked lost' });
                }, 'Could not mark the lead lost');
              }}
            />
          )}
        </>
      }
    >
      <div className="space-y-7">
      {converted && (
        <div className="rounded-md border border-hairline bg-surface-sunken px-4 py-3 text-sm">
          Converted {formatDate(lead.converted_at)}.{' '}
          {lead.converted_contact_id && <Link className="text-primary hover:underline" to={`/crm/contacts/${lead.converted_contact_id}`}>{lead.converted_contact?.name || 'Open contact'}</Link>}
          {lead.converted_deal_id && <> · <Link className="text-primary hover:underline" to={`/crm/deals/${lead.converted_deal_id}`}>{lead.converted_deal?.title || 'Open deal'}</Link></>}
        </div>
      )}

      <Card>
        <CardHeader><CardTitle>Request</CardTitle></CardHeader>
        <CardContent>
          {lead.request
            ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{lead.request}</p>
            : lead.title ? (
              <div className="space-y-1">
                <p className="text-sm leading-relaxed">{lead.title}</p>
                <p className="text-[11px] text-muted-foreground">They sent no message. This is the subject they wrote, which is all they asked.</p>
              </div>
            )
            : <HubEmptyState icon={FileText} title="No request recorded" description="Add what they asked for." action={!converted ? <Button size="sm" variant="outline" onClick={() => setEditForm(leadToForm(lead))}>Edit lead</Button> : undefined} />}
        </CardContent>
      </Card>

      <CustomFieldsGateNotice recordType="lead" recordId={lead.id} watch={[lead.status, lead.converted_at]} />

      <RecordSections
        aria-label="Lead sections"
        aside={<>
          <HubPanel title="Details">
            <HubPropertyList>
              <HubProperty label="Status">
                {converted ? LEAD_STATUS_LABEL.converted : (
                  <Select
                    value={lead.status}
                    disabled={busy}
                    onValueChange={(v) => (v === 'lost'
                      ? setLosing('mark')
                      : void run(() => crmLeadsService.setStatus(lead.id, v as EditableLeadStatus), 'Could not change status'))}
                  >
                    <SelectTrigger className="mt-1 h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {EDITABLE_LEAD_STATUSES.map((s) => <SelectItem key={s} value={s}>{LEAD_STATUS_LABEL[s]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </HubProperty>
              {lead.status === 'lost' && (
                <HubProperty label="Lost Reason">
                  <span className="inline-flex items-center gap-2">
                    {lead.lost_reason ?? <span className="text-muted-foreground">—</span>}
                    <button type="button" className="text-xs text-primary hover:underline" disabled={busy} onClick={() => setLosing('edit')}>
                      {lead.lost_reason ? 'Change' : 'Add reason'}
                    </button>
                  </span>
                </HubProperty>
              )}
              <HubProperty label="Email">{lead.email}</HubProperty>
              <HubProperty label="Phone">{lead.phone}</HubProperty>
              <HubProperty label="Company">{lead.company_name}</HubProperty>
              <HubProperty label="Estimated Value">
                {lead.estimated_value == null ? null : <span className="tabular-nums">{formatMoney(lead.estimated_value, lead.currency)}</span>}
              </HubProperty>
              <HubProperty label="Follow-Up">
                <LeadFollowUpControl
                  on={lead.follow_up_on}
                  note={lead.follow_up_note}
                  open={isOpen}
                  disabled={converted || busy}
                  onSave={async (on, note) => {
                    try {
                      await crmLeadsService.setFollowUp([lead.id], on, note);
                      await load();
                      toast({ title: on ? 'Follow-up set' : 'Follow-up cleared' });
                    } catch (e) {
                      toast({ title: 'Could not set the follow-up', description: (e as Error).message, variant: 'destructive' });
                      throw e;
                    }
                  }}
                />
                {lead.follow_up_on && lead.follow_up_note && (
                  <div className="mt-0.5 whitespace-pre-wrap text-xs text-muted-foreground">{lead.follow_up_note}</div>
                )}
              </HubProperty>
              <HubProperty label="Owner">
                <Select
                  value={lead.owner_user_id ?? '__none'}
                  disabled={busy}
                  onValueChange={(v) => void run(() => crmLeadsService.setOwner([lead.id], v === '__none' ? null : v), 'Could not change the owner')}
                >
                  <SelectTrigger className="mt-1 h-8"><SelectValue placeholder="Unassigned" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Unassigned</SelectItem>
                    {teammates.map((t) => <SelectItem key={t.user_id} value={t.user_id}>{t.label}</SelectItem>)}
                    {lead.owner_user_id && !teammates.some((t) => t.user_id === lead.owner_user_id) && (
                      <SelectItem value={lead.owner_user_id}>Former Member</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </HubProperty>
              <HubProperty label="Received">{formatDate(lead.created_at)}</HubProperty>
              {lead.source_ref && !synced && <HubProperty label="Source Reference">{lead.source_ref}</HubProperty>}
            </HubPropertyList>
          </HubPanel>
        <HubPanel title="Quotes">
          {quotes.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground"><NoneYet>No quote yet. Start a new one, or link a quote you already made.</NoneYet></p>
          ) : (
            <ul className="divide-y divide-hairline">
              {quotes.map((q) => (
                <li key={q.id} className="flex items-center gap-2 py-2">
                  <Link to={quoteUrl(q.id)} className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium hover:underline">{quoteLabel(q)}</div>
                    <div className="text-[11px] text-muted-foreground">{humanizeLabel(q.status ?? 'draft')} · {formatDate(q.created_at)}</div>
                  </Link>
                  <span className="text-sm tabular-nums">{formatMoney(q.grand_total, q.currency ?? 'EUR')}</span>
                  {!converted && (
                    <Button
                      size="icon" variant="ghost" className="h-7 w-7" aria-label="Unlink quote" disabled={busy}
                      onClick={() => void run(() => crmLeadsService.linkQuote(q.id, null), 'Could not unlink quote')}
                    >
                      <Unlink className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!converted && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button size="sm" onClick={() => void createQuote()} disabled={busy}>
                <Plus className="mr-1.5 h-4 w-4" />New quote
              </Button>
              <Button size="sm" variant="outline" onClick={() => void openPicker()} disabled={busy}>
                <Link2 className="mr-1.5 h-4 w-4" />Link existing
              </Button>
            </div>
          )}
        </HubPanel>
        {(synced || thread) && (
          <HubPanel
            title="Conversation"
            action={!converted && synced ? (
              <Button size="sm" variant="ghost" disabled={busy}
                onClick={() => void run(() => crmLeadsService.setAutoTracking(lead.id, !lead.auto_tracking), 'Could not change syncing')}>
                {lead.auto_tracking ? 'Stop syncing' : 'Resume syncing'}
              </Button>
            ) : undefined}
          >
            <div className="flex items-center gap-2">
              {thread
                ? <Button asChild size="sm" variant="outline" className="flex-1"><Link to={`/inbox?thread=${thread.id}`}><MessagesSquare className="mr-1.5 h-4 w-4" />Open in Inbox</Link></Button>
                : whatsappThread
                  ? <Button asChild size="sm" variant="outline" className="flex-1"><Link to={`/inbox?thread=${whatsappThread}`}><MessagesSquare className="mr-1.5 h-4 w-4" />Open in Inbox</Link></Button>
                  : <Button asChild size="sm" variant="outline" className="flex-1"><a href={`https://mail.google.com/mail/u/0/#all/${gmailThread}`} target="_blank" rel="noopener noreferrer"><MessagesSquare className="mr-1.5 h-4 w-4" />Open in Gmail</a></Button>}
              {thread && !converted && <FollowUpButton thread={thread} recipient={{ name: lead.name, email: lead.email }} onChanged={() => void loadThread()} />}
            </div>
            {thread && !converted && (
              <p className="mt-2 text-xs text-muted-foreground">The clock chases this conversation: bring it back on a date, or send up to five follow-ups that stop when they reply.</p>
            )}
            {synced && <p className="mt-2 text-xs text-muted-foreground">
              {lead.auto_tracking && !converted
                ? 'Each new exchange is added to the activity below, and status and follow-up follow the conversation.'
                : 'Not synced: the status was set by hand. Resume to let the conversation update it again.'}
              {lead.conversation_synced_at ? ` Last read ${formatDate(lead.conversation_synced_at)}.` : ''}
            </p>}
          </HubPanel>
        )}
        <LeadTasksPanel lead={lead} canEdit={!converted} />
        <FollowUpsCard key={followUpsKey} leadId={lead.id} />
        </>}
        views={[
          { id: 'activity', label: 'Activity', icon: MessagesSquare, content: (
            <CrmRecordActivity
              target={{ kind: 'lead', id: lead.id }}
              workspaceId={lead.workspace_id}
              people={[{ id: lead.id, name: lead.name, email: lead.email, kind: 'lead' }]}
              recordLabel={lead.name}
              onComposeEmail={emailInInbox}
            />
          ) },
          { id: 'products', label: 'Suggested Products', icon: Package, content: (
            <LeadSuggestedProducts leadId={lead.id} canQuote={!converted} busy={busy} onCreateQuote={(ids) => void createQuote(ids)} />
          ) },
          { id: 'fields', label: 'Fields', icon: ListChecks, content: (
            <CustomFieldsPanel recordType="lead" recordId={lead.id} record={lead as unknown as Record<string, unknown>} placement="all" asCard canEdit={!converted} />
          ) },
        ]}
      />
      </div>
    </CrmRecordPage>
  );
};
