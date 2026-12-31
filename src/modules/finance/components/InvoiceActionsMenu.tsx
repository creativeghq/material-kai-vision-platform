/**
 * per-document action menu (the timologisi-style 3-dots). Reuses the actions that
 * already have implementations; the detail page hosts the heavier dialogs (payment /
 * credit note) so those entries deep-link there. myDATA submit + Copy MARK act inline.
 *
 * Self-contained "Tools" + "myDATA" sub-actions (Change description / Change category /
 * History / myDATA details + characterizations) load what they need by invoiceId, so the
 * menu drops into any list row without extra props.
 */
import { getErrorMessage } from '@/utils/errorText';
import React, { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { peppolService } from '@/modules/finance/services/peppolService';
import { edgeErrorMessage } from '@/utils/edgeError';
import { saveTextFile } from '@/utils/saveTextFile';
import { MoreVertical, MoreHorizontal, Eye, CreditCard, Send, Copy, ExternalLink, MessageCircle, Hash, Loader2, RefreshCw, Files, Mail, Pencil, Tag, History, Info, Download, Layers, Briefcase, EyeOff, Trash2, BellRing, Network } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter , DialogDescription } from '@/components/core/ui/dialog';
import { Textarea } from '@/components/core/ui/textarea';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { editBuyerToastAction } from './editBuyerToastAction';
import { fiscalConnectorService } from '@/services/fiscalConnectorService';
import { financeService, formatMoney, type InvoiceWithItems } from '@/modules/finance/services/financeService';
import { financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { usePermissions } from '@/hooks/usePermissions';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useConnectEmailGate } from '@/modules/email/hooks/useConnectEmailGate';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { formatDate } from '@/utils/datetime';
import { OrderLinkPicker } from '@/modules/finance/components/OrderLinkPicker';
import { CardTerminalPaymentDialog } from '@/modules/finance/components/CardTerminalPaymentDialog';
import { type OrderLinkTarget } from '@/modules/finance/services/ordersService';
import { customerLinkHandlers } from '@/modules/finance/services/customerLinks';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { NoneYet } from '@/components/core/hub/NoneYet';

interface Props {
  invoiceId: string;
  financeBase: string;          // always FINANCE_BASE — '/finance'
  fiscalStatus?: string | null; // when known by the caller (skips a fetch)
  fiscalMark?: string | null;
  status?: string | null;
  onChanged?: () => void;
  /** Set on the invoice's own page: no "Open", and payment / credit note open there instead of deep-linking. */
  record?: { leadingItems?: React.ReactNode; onRecordPayment?: () => void; onIssueCreditNote?: () => void };
}

export const InvoiceActionsMenu: React.FC<Props> = ({ invoiceId, financeBase, fiscalStatus, fiscalMark, status, onChanged, record }) => {
  const uid = useId();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { isAccountant, canOperateFinance } = usePermissions();
  const { activeWorkspaceId } = useWorkspace();
  const { handleEmailSendError, connectEmailGate } = useConnectEmailGate();
  // Accountant: may record payments, submit to myDATA, PDF — but not edit/create
  // documents (new invoice, credit note, template, change description/category).
  const [mark, setMark] = useState<string | null>(fiscalMark ?? null);
  const [fStatus, setFStatus] = useState<string | null>(fiscalStatus ?? null);
  const [submitting, setSubmitting] = useState(false);

  /**
   * The job this invoice is for (#378 L2).
   *
   * `invoices.project_id` was written only from INSIDE a project — the invoice itself, and
   * `NewInvoiceDialog`, mentioned no project at all. So an invoice raised before the job existed,
   * which is the normal order of events, could never join it, and `get_project_pnl` reads a job's
   * revenue off exactly this column. The number was not wrong; the revenue was simply absent, and
   * an absent revenue on a job that has costs reads as a loss.
   */
  const [jobOpen, setJobOpen] = useState(false);
  const [jobLink, setJobLink] = useState<OrderLinkTarget>({ kind: 'none' });
  const [jobWorkspaceId, setJobWorkspaceId] = useState<string | null>(null);

  // Lazily-loaded full invoice (powers details / history / characterizations).
  const [detail, setDetail] = useState<InvoiceWithItems | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  // Dialog open flags + edit state
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [descValue, setDescValue] = useState('');
  const [catOpen, setCatOpen] = useState(false);
  const [catValue, setCatValue] = useState<string>('none');
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Lazy-load the fiscal fields the caller didn't pass (e.g. aging rows lack them).
  const [loadedStatus, setLoadedStatus] = useState<string | null>(null);
  const hydrate = async () => {
    if (activeWorkspaceId) void peppolService.connection(activeWorkspaceId).then((c) => setPeppolReady(!!c?.enabled)).catch(() => setPeppolReady(false));
    if (fiscalMark !== undefined && fiscalStatus !== undefined && status !== undefined) return;
    const { data } = await supabase.from('invoices').select('fiscal_mark, fiscal_status, status').eq('id', invoiceId).maybeSingle();
    if (data) { setMark((data as any).fiscal_mark ?? null); setFStatus((data as any).fiscal_status ?? null); setLoadedStatus((data as any).status ?? null); }
  };

  const loadDetail = async (): Promise<InvoiceWithItems | null> => {
    setDetailBusy(true);
    try {
      const inv = await financeService.getInvoice(invoiceId);
      setDetail(inv);
      return inv;
    } catch (err: any) {
      toast({ title: 'Failed to load document', description: err?.message, variant: 'destructive' });
      return null;
    } finally { setDetailBusy(false); }
  };

  const go = (suffix = '') => navigate(`${financeBase}/invoices/${invoiceId}${suffix}`);

  const openEdit = async () => {
    const { data, error } = await supabase.rpc('get_invoice_edit_verdict' as never, { p_invoice_id: invoiceId } as never);
    const verdict = data as { editable: boolean; reason: string | null } | null;
    if (verdict?.editable) { go('?action=edit'); return; }
    toast({ title: 'This invoice cannot be edited', description: verdict?.reason ?? error?.message, variant: 'destructive' });
  };

  const copyMark = async () => {
    let m = mark;
    if (!m) { const { data } = await supabase.from('invoices').select('fiscal_mark').eq('id', invoiceId).maybeSingle(); m = (data as any)?.fiscal_mark ?? null; }
    if (!m) { toast({ title: 'No MARK yet', description: 'This invoice has not been transmitted to myDATA.', variant: 'destructive' }); return; }
    await navigator.clipboard.writeText(m);
    toast({ title: 'MARK copied' });
  };

  const customerLink = customerLinkHandlers('invoice', invoiceId, 'Invoice', toast);

  /** One-shot copy of THIS document into a fresh draft. Distinct from "Save as template", which
   *  stores a reusable named shape in the library (#322) rather than another invoice. */
  const duplicateAsDraft = async () => {
    try {
      const newId = await financeService.duplicateInvoice(invoiceId);
      toast({ title: 'Draft created from this invoice' });
      navigate(`${financeBase}/invoices/${newId}`);
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  // One-click download of the document PDF (invoice / receipt / credit note all render via the
  // same finance-invoice-pdf edge function). Fetches the signed URL and saves the blob.
  const downloadPdf = async () => {
    try {
      const { pdf_url } = await financeService.generateInvoicePdf(invoiceId, true);
      if (!pdf_url) { toast({ title: 'PDF not available', variant: 'destructive' }); return; }
      const blob = await (await fetch(pdf_url)).blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `document-${invoiceId.slice(0, 8)}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast({ title: 'Failed to download', description: err?.message, variant: 'destructive' });
    }
  };

  const downloadEn16931 = async () => {
    try {
      const { file_name, xml, warnings } = await financeService.fetchInvoiceEn16931(invoiceId);
      saveTextFile(file_name, xml);
      if (warnings.length) toast({ title: 'Downloaded with notes', description: warnings.join(' ') });
    } catch (err: any) {
      toast({ title: 'EN 16931 file not available', description: await edgeErrorMessage(err), variant: 'destructive' });
    }
  };

  const sendEmail = async () => {
    try {
      const { data, error } = await financeService.sendInvoiceEmail(invoiceId);
      if (error || data?.ok === false) {
        const description = data?.error ?? (error ? await edgeErrorMessage(error) : 'Email not sent');
        toast({ title: 'Email not sent', description, variant: 'destructive' });
        return;
      }
      toast({ title: 'Email sent', description: `To ${data?.sent_to}` });
    } catch (err: any) {
      if (await handleEmailSendError(err, { workspaceId: activeWorkspaceId, feature: 'invoice' })) return;
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  const [peppolReady, setPeppolReady] = useState(false);
  const sendPeppol = async () => {
    if (!activeWorkspaceId) return;
    try {
      const { transmission: t, check_error } = await peppolService.status(activeWorkspaceId, invoiceId);
      if (t && (t.status === 'submitted' || t.status === 'delivered')) {
        toast({
          title: t.status === 'delivered' ? 'Delivered through Peppol' : 'Sent through Peppol',
          description: check_error ? `To ${t.receiver}. Delivery could not be checked: ${check_error}` : t.status === 'delivered' ? `To ${t.receiver}` : `To ${t.receiver}. Not confirmed as delivered yet.`,
        });
        return;
      }
      const out = await peppolService.send(activeWorkspaceId, invoiceId);
      if (out.ok) { toast({ title: 'Sent through Peppol', description: `To ${out.receiver}` }); return; }
      if (out.not_listed) {
        toast({ title: 'Not on Peppol, sending the PDF by email', description: out.error });
        await sendEmail();
        return;
      }
      toast({ title: 'Not sent', description: out.error, variant: 'destructive' });
    } catch (err) {
      toast({ title: 'Not sent', description: getErrorMessage(err), variant: 'destructive' });
    }
  };

  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminding, setReminding] = useState(false);
  const sendReminder = async () => {
    setReminding(true);
    try {
      const { sent_to } = await financeService.sendInvoiceReminder(invoiceId);
      toast({ title: 'Reminder sent', description: `To ${sent_to}` });
      setReminderOpen(false);
    } catch (err: any) {
      if (await handleEmailSendError(err, { workspaceId: activeWorkspaceId, feature: 'invoice' })) { setReminderOpen(false); return; }
      toast({ title: 'Reminder not sent', description: err?.message, variant: 'destructive' });
    } finally { setReminding(false); }
  };

  // ---- Tools: change description (notes) ----
  const openDesc = async () => {
    const inv = detail ?? await loadDetail();
    setDescValue(inv?.notes ?? '');
    setDescOpen(true);
  };
  const saveDesc = async () => {
    setSaving(true);
    try {
      await financeService.updateInvoice(invoiceId, { notes: descValue } as any);
      toast({ title: 'Description updated' });
      setDescOpen(false);
      setDetail((d) => d ? { ...d, notes: descValue } : d);
      onChanged?.();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  // ---- Tools: change category ----
  const openCat = async () => {
    const inv = detail ?? await loadDetail();
    if (inv?.workspace_id) {
      try { setCategories(await financeCategoriesService.list(inv.workspace_id)); } catch { /* non-blocking */ }
    }
    setCatValue((inv as any)?.category_id ?? 'none');
    setCatOpen(true);
  };
  const openJob = async () => {
    const inv = detail ?? await loadDetail();
    const projectId = (inv as { project_id?: string | null } | null)?.project_id ?? null;
    setJobWorkspaceId((inv as { workspace_id?: string } | null)?.workspace_id ?? activeWorkspaceId ?? null);
    // Seeded from what is stored, so the dialog opens showing the current answer rather than an
    // empty picker over a field that is set.
    setJobLink(projectId ? { kind: 'project', projectId, label: '' } : { kind: 'none' });
    setJobOpen(true);
  };

  const saveJob = async () => {
    setSaving(true);
    try {
      // Only the project arm is offered, so this is the only shape that can arrive. Clearing is
      // legitimate — an invoice attached to the wrong job has to be detachable.
      const projectId = jobLink.kind === 'project' ? jobLink.projectId : null;
      await financeService.updateInvoice(invoiceId, { project_id: projectId } as never);
      toast({ title: projectId ? 'Invoice linked to the project' : 'Invoice unlinked from the project' });
      setJobOpen(false);
      onChanged?.();
    } catch (e) {
      toast({ title: 'Could not attach', description: (e as Error).message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  /** Whether the invoice is left out of the P&L — read when the menu opens, so the item can say
   *  what pressing it does («Exclude from P&L» / «Include in P&L») instead of naming both. */
  const [pnlExcluded, setPnlExcluded] = useState<boolean | null>(null);
  const loadPnlExclusion = async () => {
    const { data } = await supabase.from('invoices').select('exclude_from_pnl').eq('id', invoiceId).maybeSingle();
    setPnlExcluded((data as any)?.exclude_from_pnl === true);
  };

  const togglePnlExclusion = async () => {
    if (pnlExcluded === null) return;
    try {
      const next = !pnlExcluded;
      await financeService.setDocumentPnlExclusion('invoice', invoiceId, next);
      setPnlExcluded(next);
      toast({ title: next ? 'Excluded from P&L' : 'Included in P&L', description: next ? 'Left out of every total. VAT and myDATA still count it.' : undefined });
      onChanged?.();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    }
  };

  const saveCat = async () => {
    setSaving(true);
    try {
      await financeService.updateInvoice(invoiceId, { category_id: catValue === 'none' ? null : catValue } as any);
      toast({ title: 'Category updated' });
      setCatOpen(false);
      onChanged?.();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const openDetails = async () => { if (!detail) await loadDetail(); setDetailsOpen(true); };
  const openHistory = async () => { if (!detail) await loadDetail(); setHistoryOpen(true); };

  const submitFiscal = async () => {
    setSubmitting(true);
    try {
      const res = await fiscalConnectorService.submitInvoice(invoiceId);
      const f: any = res?.fiscal;
      if (!f || f.ok === false) { toast({ title: 'Not submitted', description: f?.error, variant: 'destructive' }); }
      else if (f.skipped) { toast({ title: 'Already transmitted' }); }
      else if (f.status === 'accepted') { toast({ title: 'Transmitted to myDATA', description: `MARK ${f.mark}` }); }
      else if (f.status === 'offline') { toast({ title: 'Accepted — AADE offline', description: 'Final MARK assigned shortly.' }); }
      else if (f.status === 'rejected') { toast({ title: 'Rejected by myDATA', description: f.errorMessage ?? f.errorCode, variant: 'destructive' }); }
      else { toast({ title: 'Submitted', description: String(f.status ?? 'done') }); }
      onChanged?.();
    } catch (err: any) {
      toast({ title: 'Submit failed', description: err?.message, variant: 'destructive', action: editBuyerToastAction(err) });
    } finally { setSubmitting(false); }
  };

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteDraft = async () => {
    setDeleting(true);
    try {
      await financeService.deleteDraftInvoice(invoiceId);
      toast({ title: 'Draft deleted' });
      setDeleteOpen(false);
      if (record) navigate(financeTabUrl(FINANCE_TAB.invoices));
      else onChanged?.();
    } catch (err: any) {
      toast({ title: 'Could not delete the draft', description: err?.message, variant: 'destructive' });
    } finally { setDeleting(false); }
  };

  const [cardPay, setCardPay] = useState<{ amount: number; currency: string; label: string } | null>(null);
  const openCardPay = async () => {
    const { data, error } = await supabase.from('invoices')
      .select('amount_due, total, currency, display_number, internal_number').eq('id', invoiceId).maybeSingle();
    if (!data) {
      toast({ title: 'Could not open the card payment', description: error ? getErrorMessage(error) : 'This invoice no longer exists.', variant: 'destructive' });
      return;
    }
    const due = Number(data.amount_due ?? data.total ?? 0);
    if (!(due > 0)) { toast({ title: 'Nothing left to pay on this invoice' }); return; }
    setCardPay({ amount: due, currency: data.currency ?? 'EUR', label: invoiceDisplayNumber(data) || 'Invoice' });
  };

  const accepted = fStatus === 'accepted' || fStatus === 'offline';
  const canSubmit = status !== 'draft' && status !== 'void' && !accepted;
  const settleable = status !== 'draft' && status !== 'void' && status !== 'credit_noted';
  const showPayment = canOperateFinance && (record ? !!record.onRecordPayment : settleable);
  const canDeleteDraft = canOperateFinance && !isAccountant && status === 'draft' && !mark;
  const docStatus = status ?? loadedStatus;
  const canRemind = canOperateFinance && !isAccountant && (docStatus === 'issued' || docStatus === 'overdue' || docStatus === 'partially_paid');
  const showCreditNote = canOperateFinance && !isAccountant && (record ? !!record.onIssueCreditNote : settleable);

  return (
    <>
    <DropdownMenu onOpenChange={(o) => { if (o) { void hydrate(); void loadPnlExclusion(); } }}>
      <DropdownMenuTrigger asChild>
        {record ? (
          <Button variant="outline" size="sm" aria-label="More actions">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
          </Button>
        ) : (
          <button aria-label="More actions" type="button" className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={(e) => e.stopPropagation()}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreVertical className="h-4 w-4" />}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" onClick={(e) => e.stopPropagation()}>
        {/* "View", "Record payment", "View / print" and "Issue credit note" all ran the identical
            go() — four advertised capabilities, one behaviour, and picking "Record payment" landed
            on a page with nothing open. They deep-link now; InvoiceDetailPage reads ?action= and
            opens the matching dialog. "View / print" is gone: it was a third label for the same
            navigation, and printing is what "Download PDF" below does. */}
        {record?.leadingItems}
        {!record && <DropdownMenuItem onClick={() => go()}><Eye className="h-4 w-4 mr-2" /> Open</DropdownMenuItem>}
        {!record && canOperateFinance && !isAccountant && <DropdownMenuItem onClick={() => void openEdit()}><Pencil className="h-4 w-4 mr-2" /> Edit Invoice</DropdownMenuItem>}
        {showPayment && <DropdownMenuItem onClick={() => (record?.onRecordPayment ? record.onRecordPayment() : go('?action=payment'))}><CreditCard className="h-4 w-4 mr-2" /> Record Payment</DropdownMenuItem>}
        <DropdownMenuItem onClick={downloadPdf}><Download className="h-4 w-4 mr-2" /> Download PDF</DropdownMenuItem>
        <DropdownMenuItem onClick={downloadEn16931}><Download className="h-4 w-4 mr-2" /> Download EN 16931 XML</DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase text-muted-foreground">myDATA</DropdownMenuLabel>
        {canSubmit && canOperateFinance && <DropdownMenuItem onClick={submitFiscal}><Send className="h-4 w-4 mr-2" /> Submit to myDATA</DropdownMenuItem>}
        {mark && canOperateFinance && activeWorkspaceId && (
          <DropdownMenuItem onClick={() => void openCardPay()}><CreditCard className="h-4 w-4 mr-2" /> Card Payment on Terminal</DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={openDetails}><Info className="h-4 w-4 mr-2" /> myDATA Details</DropdownMenuItem>
        <DropdownMenuItem onClick={copyMark}><Hash className="h-4 w-4 mr-2" /> Copy MARK</DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs uppercase text-muted-foreground">Tools</DropdownMenuLabel>
        <DropdownMenuItem onClick={openHistory}><History className="h-4 w-4 mr-2" /> History</DropdownMenuItem>
        {!isAccountant && <DropdownMenuItem onClick={openDesc}><Pencil className="h-4 w-4 mr-2" /> Change Description</DropdownMenuItem>}
        {!isAccountant && <DropdownMenuItem onClick={openCat}><Tag className="h-4 w-4 mr-2" /> Change Category</DropdownMenuItem>}
        {!isAccountant && <DropdownMenuItem onClick={openJob}><Briefcase className="h-4 w-4 mr-2" /> Link to a Project</DropdownMenuItem>}
        {!isAccountant && (
          <DropdownMenuItem disabled={pnlExcluded === null} onClick={() => void togglePnlExclusion()}>
            {pnlExcluded ? <Eye className="h-4 w-4 mr-2" /> : <EyeOff className="h-4 w-4 mr-2" />}
            {pnlExcluded ? 'Include in P&L' : 'Exclude from P&L'}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => void customerLink.copy()}><Copy className="h-4 w-4 mr-2" /> Copy Customer Link</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void customerLink.open()}><ExternalLink className="h-4 w-4 mr-2" /> Open Customer View</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void customerLink.whatsapp()}><MessageCircle className="h-4 w-4 mr-2" /> Send via WhatsApp</DropdownMenuItem>

        <DropdownMenuSeparator />
        {showCreditNote && <DropdownMenuItem onClick={() => (record?.onIssueCreditNote ? record.onIssueCreditNote() : go('?action=credit_note'))}><RefreshCw className="h-4 w-4 mr-2" /> Issue Credit Note</DropdownMenuItem>}
        {!isAccountant && <DropdownMenuItem onClick={duplicateAsDraft}><Files className="h-4 w-4 mr-2" /> Duplicate as Draft</DropdownMenuItem>}
        {!isAccountant && <DropdownMenuItem onClick={() => setSaveTemplateOpen(true)}><Layers className="h-4 w-4 mr-2" /> Save as Template</DropdownMenuItem>}
        {!isAccountant && <DropdownMenuItem onClick={sendEmail}><Mail className="h-4 w-4 mr-2" /> Send Email</DropdownMenuItem>}
        {!isAccountant && peppolReady && mark && <DropdownMenuItem onClick={() => void sendPeppol()}><Network className="h-4 w-4 mr-2" /> Send by Peppol</DropdownMenuItem>}
        {canRemind && <DropdownMenuItem onSelect={() => setReminderOpen(true)}><BellRing className="h-4 w-4 mr-2" /> Email Reminder</DropdownMenuItem>}
        {canDeleteDraft && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
              <Trash2 className="h-4 w-4 mr-2" /> Delete Draft
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>

    <AlertDialog open={deleteOpen} onOpenChange={(o) => { if (!deleting) setDeleteOpen(o); }}>
      <AlertDialogContent onClick={(e) => e.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
          <AlertDialogDescription>
            The draft and its lines are removed for good. It was never issued, so no number or myDATA record is affected.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={deleting}
            onClick={(e) => { e.preventDefault(); void deleteDraft(); }}
          >
            {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Delete Draft'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <AlertDialog open={reminderOpen} onOpenChange={(o) => { if (!reminding) setReminderOpen(o); }}>
      <AlertDialogContent onClick={(e) => e.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Send a payment reminder?</AlertDialogTitle>
          <AlertDialogDescription>
            The customer gets an email with the amount still owed, the due date, the invoice PDF and
            every way they can pay: card online, RF code and bank transfer, as set up in Finance → Settings.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={reminding}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={reminding} onClick={(e) => { e.preventDefault(); void sendReminder(); }}>
            {reminding ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send Reminder'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    {cardPay && activeWorkspaceId && (
      <CardTerminalPaymentDialog
        open={!!cardPay}
        onOpenChange={(o) => { if (!o) setCardPay(null); }}
        workspaceId={activeWorkspaceId}
        target={{ kind: 'invoice_payment', invoiceId }}
        amount={cardPay.amount}
        currency={cardPay.currency}
        label={cardPay.label}
        onDone={onChanged}
      />
    )}

    {/* Save as template (#322) — stores the reusable shape, not another invoice. */}
    <SaveAsTemplateDialog
      entityType="invoice"
      sourceId={invoiceId}
      open={saveTemplateOpen}
      onOpenChange={setSaveTemplateOpen}
    />

    {/* Change description */}
    <Dialog open={descOpen} onOpenChange={setDescOpen}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>Change Description</DialogTitle><DialogDescription className="sr-only">Confirm this invoice action.</DialogDescription></DialogHeader>
        <Textarea value={descValue} onChange={(e) => setDescValue(e.target.value)} rows={4} placeholder="Internal note / Description for this document…" />
        <DialogFooter>
          <Button variant="outline" onClick={() => setDescOpen(false)}>Cancel</Button>
          <Button onClick={saveDesc} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Change category */}
    <Dialog open={catOpen} onOpenChange={setCatOpen}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>Change Category</DialogTitle><DialogDescription className="sr-only">Confirm this invoice action.</DialogDescription></DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={`${uid}-cat-value`}>Category</Label>
          <Select value={catValue} onValueChange={setCatValue}>
            <SelectTrigger id={`${uid}-cat-value`}><SelectValue placeholder="Select a category" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— No category —</SelectItem>
              {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setCatOpen(false)}>Cancel</Button>
          <Button onClick={saveCat} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* The job (#378 L2). Only the project arm: an invoice already knows its customer, and
        offering merge or "cost of" here would answer a question this document does not ask. */}
    <Dialog open={jobOpen} onOpenChange={setJobOpen}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Link to a project</DialogTitle>
          <DialogDescription className="sr-only">Choose the project this invoice belongs to.</DialogDescription>
        </DialogHeader>
        {jobWorkspaceId ? (
          <OrderLinkPicker
            workspaceId={jobWorkspaceId}
            value={jobLink}
            onChange={setJobLink}
            allowCustomer={false}
            allowMerge={false}
            allowRaiseCustomerOrder={false}
            hint={
              <p className="text-xs text-muted-foreground">
                The job&apos;s P&amp;L reads its revenue off the invoices attached to it. Clearing
                this leaves the invoice out of every job.
              </p>
            }
          />
        ) : (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setJobOpen(false)}>Cancel</Button>
          <Button onClick={saveJob} disabled={saving || !jobWorkspaceId}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* myDATA details + characterizations */}
    <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
      <DialogContent className="sm:max-w-lg" onClick={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>myDATA Details</DialogTitle><DialogDescription className="sr-only">Confirm this invoice action.</DialogDescription></DialogHeader>
        {detailBusy && !detail ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : detail ? (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
              <dt className="text-muted-foreground">Status</dt>
              <dd className="col-span-2"><Badge variant="outline" className="text-xs">{(detail as any).fiscal_status ?? 'not transmitted'}</Badge></dd>
              <dt className="text-muted-foreground">MARK</dt>
              <dd className="col-span-2 font-mono text-xs break-all">{(detail as any).fiscal_mark ?? '—'}</dd>
              <dt className="text-muted-foreground">UID</dt>
              <dd className="col-span-2 font-mono text-xs break-all">{(detail as any).fiscal_uid ?? '—'}</dd>
              <dt className="text-muted-foreground">Number</dt>
              <dd className="col-span-2 font-mono text-xs">{invoiceDisplayNumber(detail as any) || '—'}</dd>
              <dt className="text-muted-foreground">Submitted</dt>
              <dd className="col-span-2">{(detail as any).fiscal_submitted_at ? formatDate((detail as any).fiscal_submitted_at, { withTime: true }) : '—'}</dd>
              <dt className="text-muted-foreground">Connector</dt>
              <dd className="col-span-2">{(detail as any).fiscal_connector_slug ?? '—'}</dd>
            </dl>
            {/* AADE's validation URL. This printed the PROVIDER's link, which is their copy of
                the document — never shown, here or anywhere else. */}
            {(detail as any).fiscal_aade_qr_url && (
              <a href={(detail as any).fiscal_aade_qr_url} target="_blank" rel="noreferrer" className="text-primary hover:underline text-xs break-all">{(detail as any).fiscal_aade_qr_url}</a>
            )}
            <div>
              <div className="text-xs uppercase text-muted-foreground mb-1">Characterizations (income classification)</div>
              <div className="rounded border border-hairline divide-y divide-hairline">
                {detail.items.length === 0 && <div className="px-3 py-2 text-muted-foreground"><NoneYet>No lines.</NoneYet></div>}
                {detail.items.map((it) => (
                  <div key={it.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="truncate">{it.description ?? 'Item'}</span>
                    <span className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {((it as any).income_classification_type || (it as any).income_classification_category)
                        ? `${(it as any).income_classification_type ?? '—'} / ${(it as any).income_classification_category ?? '—'}`
                        : '— not characterized —'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        <DialogFooter>
          {(detail as any)?.fiscal_mark && <Button variant="outline" onClick={copyMark}><Hash className="h-4 w-4 mr-2" /> Copy MARK</Button>}
          <Button onClick={() => setDetailsOpen(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* History — derived timeline from the document's own lifecycle + payments + credit notes */}
    <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>History</DialogTitle><DialogDescription className="sr-only">Confirm this invoice action.</DialogDescription></DialogHeader>
        {detailBusy && !detail ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : detail ? (
          <ol className="relative border-l border-hairline ml-2 space-y-3 text-sm">
            {buildHistory(detail).map((e, idx) => (
              <li key={idx} className="ml-4">
                <span className="absolute -left-[5px] mt-1.5 h-2 w-2 rounded-full bg-[hsl(var(--accent-text))]" />
                <div className="flex items-center justify-between gap-2">
                  <span>{e.label}</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{e.when ? formatDate(e.when, { withTime: true }) : ''}</span>
                </div>
              </li>
            ))}
          </ol>
        ) : null}
        <DialogFooter><Button onClick={() => setHistoryOpen(false)}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    {connectEmailGate}
    </>
  );
};

/** Build an honest event timeline from the invoice's own lifecycle fields + children. */
function buildHistory(inv: InvoiceWithItems): { label: string; when: string | null }[] {
  const out: { label: string; when: string | null }[] = [];
  out.push({ label: 'Created', when: inv.created_at });
  const docNo = invoiceDisplayNumber(inv as any);
  if (inv.issued_at) out.push({ label: `Issued${docNo ? ` · ${docNo}` : ''}`, when: inv.issued_at });
  const submittedAt = (inv as any).fiscal_submitted_at as string | null;
  if (submittedAt) out.push({ label: `Transmitted to myDATA${(inv as any).fiscal_mark ? ` · MARK ${(inv as any).fiscal_mark}` : ''}`, when: submittedAt });
  for (const p of inv.payments ?? []) {
    // Named by the ACCOUNT it moved through, not the method derived from that account.
    out.push({ label: `Payment ${formatMoney(p.amount, p.currency)}${p.bank_account_name ? ` (${p.bank_account_name})` : ''}`, when: p.paid_at });
  }
  for (const cn of inv.credit_notes ?? []) {
    out.push({ label: `Credit note ${(cn as any).credit_note_number ?? ''} ${formatMoney((cn as any).total ?? (cn as any).amount, cn.currency)}`, when: (cn as any).issued_at });
  }
  return out.sort((a, b) => (a.when ?? '').localeCompare(b.when ?? ''));
}
