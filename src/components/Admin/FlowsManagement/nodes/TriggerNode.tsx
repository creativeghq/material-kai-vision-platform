import React, { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Zap, Globe, UserPlus, Clock, FileText, Hand, Tag, BellRing,
  LogIn, CheckCircle2, XCircle, Clapperboard, ClipboardCheck, Image, FileCheck, Package,
  MessageSquarePlus, MessageSquareReply,
  Search, Box,
  SearchCheck, ScanEye, PackagePlus, Sunrise,
  LayoutGrid, ImagePlus, Share2, Inbox, Send, MailCheck,
  CalendarOff, CalendarCheck, ShoppingCart, Star, BookOpen, FilePlus2, Boxes, DollarSign, Factory,
  Megaphone, Mail, MailX, MailWarning,
  Building2, MailOpen, MousePointerClick, TrendingDown, AtSign, Briefcase,
  Ship, Truck,
  Home,
  Undo2,
  Landmark,
  CreditCard,
  ShieldAlert,
  BatteryLow,
  UserMinus,
  Timer,
  Wrench, AlarmClock, ShieldCheck, Coins, ReceiptText, MessagesSquare, PhoneOff, Link2, Unlink, FolderKanban, FolderPlus, Flag, AlertTriangle, BadgeCheck, CalendarClock, FileMinus, ClipboardList} from 'lucide-react';
import type { TriggerNodeData, TriggerType } from '@/services/flows/types';
import { useFlowBuilder } from '../hooks/useFlowBuilder';
import { flowInWords } from '../utils/flowInWords';
import { nodeDescription } from '../utils/paletteItems';

export const triggerIcons: Record<TriggerType, React.ElementType> = {
  manual: Hand,
  scheduled: Clock,
  webhook: Globe,
  user_signup: UserPlus,
  user_login: LogIn,
  quote_requested: FileText,
  quote_approved: CheckCircle2,
  deal_stage_changed: CheckCircle2,
  custom_field_changed: Tag,
  deal_won: CheckCircle2,
  deal_lost: CheckCircle2,
  quote_rejected: XCircle,
  contract_signed: ClipboardCheck,
  search_executed: Search,
  model_3d_created: Box,
  agent_search_completed: SearchCheck,
  daily_brief: Sunrise,
  product_added_to_quote: PackagePlus,
  moodboard_created: LayoutGrid,
  moodboard_item_added: ImagePlus,
  moodboard_shared: Share2,
  moodboard_commented: ImagePlus,
  moodboard_quote_requested: FileText,
  moodboard_dormancy_warning: Clock,
  moodboard_dormancy_reminder: Clock,
  hire_me_received: UserPlus,
  profile_followed: UserPlus,
  profile_published: UserPlus,
  material_reviewed: CheckCircle2,
  review_submitted: CheckCircle2,
  preferred_factory_added: Package,
  quote_pdf_generated: FileCheck,
  factory_approved: CheckCircle2,
  factory_rejected: XCircle,
  appointment_booked: Clock,
  appointment_confirmed: CheckCircle2,
  appointment_cancelled: XCircle,
  svbrdf_extraction_complete: ScanEye,
  virtual_staging_completed: Image,
  video_generation_completed: CheckCircle2,
  video_generation_failed: XCircle,
  background_agent_failed: XCircle,
  role_upgrade_request_submitted: UserPlus,
  role_upgrade_approved: CheckCircle2,
  role_upgrade_rejected: XCircle,
  stripe_payment_succeeded: CheckCircle2,
  stripe_payment_failed: XCircle,
  project_invitation_sent: Share2,
  project_invitation_resent: Share2,
  workspace_invitation_sent: UserPlus,
  inventory_low_stock: Package,
  freight_quote_requested: Ship,
  order_dispatched: Truck,
  'inbox.message_received': Inbox,
  'inbox.thread_assigned': UserPlus,
  'inbox.thread_labeled': Tag,
  'inbox.follow_up_due': BellRing,
  'crm.lead_follow_up_due': BellRing,
  'mail.received': Mail,
  'mail.arrived': Mail,
  'inbox.order_intake_ready': ShoppingCart,
  review_received: Star,
  marketplace_want_match: Package,
  expense_card_submitted: ClipboardCheck,
  finance_document_requested: ClipboardCheck,
  invoice_issued: FileText,
  receipt_issued: FileCheck,
  credit_note_issued: FileMinus,
  delivery_note_issued: Truck,
  delivery_movement_attention: Truck,
  channel_order_cancelled_after_issue: Undo2,
  sales_order_confirmed: ClipboardCheck,
  purchase_order_confirmed: ClipboardList,
  payment_received: CheckCircle2,
  payment_reversed: Undo2,
  payment_sent: CheckCircle2,
  ingestion_audit_failed: ShieldAlert,
  ingestion_review_waiting: ShieldAlert,
  field_registry_review_due: ShieldAlert,
  agent_lesson_learned: ShieldAlert,
  'expense.booked': ReceiptText,
  'expense.settled_outside': BadgeCheck,
  'credit_note.received': Undo2,
  'plan.due_tomorrow': CalendarClock,
  'vat.return_ready': Landmark,
  'purchase_order.sent': Send,
  'purchase_order.received': Package,
  material_alert: Zap,
  finance_follow_up: Zap,
  invoice_paid: CheckCircle2,
  fiscal_document_rejected: ShieldAlert,
  fiscal_credits_low: BatteryLow,
  server_maintenance_completed: ShieldCheck,
  website_update_ready: ShieldCheck,
  bank_payment_unmatched: Landmark,
  card_spend_threshold: CreditCard,
  module_access_requested: LayoutGrid,
  workspace_access_requested: LayoutGrid,
  self_hosting_requested: LayoutGrid,
  expense_card_reviewed: CheckCircle2,
  expense_card_requested: FileText,
  pricing_change_requested: ClipboardCheck,
  pricing_change_decided: CheckCircle2,
  hr_late_checkin: Clock,
  'hr.applicant_stage_changed': UserPlus,
  'hr.employee_added': UserPlus,
  'hr.absence_requested': CalendarOff,
  'hr.absence_reviewed': CalendarCheck,
  'hr.departure_recorded': UserMinus,
  'hr.overtime_recorded': Timer,
  'hr.ergani_filing_failed': Landmark,
  order_created: ShoppingCart,
  order_status_changed: Package,
  payment_proof_submitted: Landmark,
  customer_credit_releasable: Coins,
  order_awaiting_invoice: ReceiptText,
  document_published: BookOpen,
  doc_suggestion_submitted: FilePlus2,
  campaign_sent: Megaphone,
  email_sender_not_configured: MailWarning,
  email_bounced: MailX,
  email_complained: MailWarning,
  social_post_published: Share2,
  social_comment_received: MessagesSquare,
  whatsapp_number_status_changed: PhoneOff,
  whatsapp_template_status_changed: FileCheck,
  social_account_connected: Link2,
  social_account_disconnected: Unlink,
  social_post_failed: XCircle,
  'creative.video_suggested': Clapperboard,
  client_view_feedback_received: ClipboardCheck,
  project_task_overdue: CalendarClock,
  project_created: FolderPlus,
  project_task_completed: CheckCircle2,
  project_member_added: UserPlus,
  project_task_commented: MessageSquareReply,
  project_milestone_reached: Flag,
  project_snag_raised: AlertTriangle,
  project_expense_approved: BadgeCheck,
  project_delivery_issued: Truck,
  project_asset_registered: Wrench,
  project_status_changed: FolderKanban,
  project_request_raised: MessageSquarePlus,
  project_request_answered: MessageSquareReply,
  crm_contact_created: UserPlus,
  inquiry_received: UserPlus,
  crm_company_created: Building2,
  email_opened: MailOpen,
  email_clicked: MousePointerClick,
  catalog_sent_to_customers: Send,
  quote_sent: Send,
  quote_acceptance_confirmed: MailCheck,
  client_view_sent: Send,
  price_alert_triggered: TrendingDown,
  mention_alert_triggered: AtSign,
  job_alert_triggered: Briefcase,
  rfq_lines_requested: Send,
  rfq_lines_priced: CheckCircle2,
  upstream_order_created: ShoppingCart,
  supplier_po_received: ShoppingCart,
  catalog_master_updated: Boxes,
  supplier_price_changed: DollarSign,
  supplier_claim_requested: Factory,
  marketplace_application_submitted: Factory,
  marketplace_application_reviewed: Factory,
  'realestate.buyer_matches_found': Home,
  'realestate.listing_published': Home,
  'realestate.new_listing_for_buyer': Home,
  'seo.ranking_movement': Search,
  'seo.backlink_movement': Search,
  'seo.site_health_changed': Search,
  'seo.report_ready': Search,
  'seo.article_refresh_due': Search,
  'seo.refresh_ready': Search,
  page_watch_changed: FileText,
  'asset.service_due': Wrench,
  'asset.service_overdue': AlarmClock,
  'asset.warranty_expiring': ShieldCheck,
  'asset.problem_reported': Wrench,
  'signal.matched': Briefcase,
};

function TriggerNodeComponent({ data, selected }: NodeProps) {
  const nodeData = data as unknown as TriggerNodeData;
  const Icon = triggerIcons[nodeData.triggerType] || Zap;
  const mailboxes = useFlowBuilder((s) => s.mailboxes);
  const mail = nodeData.triggerType === 'mail.arrived' ? flowInWords([{ type: 'triggerNode', data }], mailboxes) : null;

  return (
    <div
      className={`min-w-[200px] max-w-[320px] rounded-lg border-2 bg-background shadow-sm transition-colors ${
        selected ? 'border-primary' : 'border-hairline'
      }`}
    >
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2 bg-surface-sunken rounded-t-lg border-b border-hairline">
        <Icon className="h-4 w-4 text-foreground" />
        <span className="text-sm font-medium text-foreground truncate">
          {nodeData.label}
        </span>
      </div>

      {/* Body */}
      <div className="px-3 py-2 space-y-1 text-xs text-muted-foreground">
        {(nodeData.description || !mail) && <p>{nodeData.description || nodeDescription(nodeData.triggerType)}</p>}
        {mail && (
          <>
            <p className="text-foreground">{mail.when}</p>
            <p className="break-words">In: {mail.where}</p>
            {mail.asksFirst && <p>Waits for your approval each time</p>}
          </>
        )}
      </div>

      {/* Output handle */}
      <Handle
        type="source"
        position={Position.Bottom}
        id="output"
        className="!w-3 !h-3 !bg-foreground !border-2 !border-background"
      />
    </div>
  );
}

export const TriggerNode = memo(TriggerNodeComponent);
