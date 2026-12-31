/** Events that state a fact (paid, approved, finished). A signed-in person may never raise one with their own data. */
export const SERVER_ONLY_EVENTS = new Set<string>([
  'invoice_paid', 'invoice_issued', 'receipt_issued',
  'credit_note_issued', 'delivery_note_issued', 'sales_order_confirmed', 'purchase_order_confirmed',
  'stripe_payment_succeeded', 'stripe_payment_failed',
  'role_upgrade_approved', 'role_upgrade_rejected', 'role_upgrade_request_submitted',
  'finance_follow_up', 'finance_document_requested', 'module_access_requested', 'workspace_access_requested',
  // A self-hosting enquiry emails the platform operator. Server-only, or any authenticated
  // user could POST a forged one and put attacker-chosen text in that mailbox.
  'self_hosting_requested',
  'marketplace_application_submitted', 'marketplace_application_reviewed',
  // #462 — asserts the corpus matched a saved signal; only evaluate_signals (SQL) may say so.
  'signal.matched',
  // #193 — both assert a fact about a LEGAL document / the operator's provider account.
  'fiscal_document_rejected', 'fiscal_credits_low',
  'server_maintenance_completed', 'website_update_ready',
  // Their payload carries a whole pre-built email body and its recipient.
  'moodboard_dormancy_warning', 'moodboard_dormancy_reminder',
  'hr_late_checkin', 'hr.applicant_stage_changed', 'background_agent_failed',
  'material_alert', 'inventory_low_stock', 'freight_quote_requested', 'order_dispatched', 'marketplace_want_match',
  'purchase_order.sent', 'quote_pdf_generated', 'quote_acceptance_confirmed',
  'video_generation_completed', 'video_generation_failed',
  'virtual_staging_completed', 'svbrdf_extraction_complete',
  'agent_search_completed', 'daily_brief', 'inbox.message_received', 'inbox.thread_assigned',
  'inbox.thread_labeled', 'inbox.follow_up_due', 'inquiry_received', 'crm.lead_follow_up_due',
  'seo.ranking_movement', 'seo.backlink_movement', 'seo.site_health_changed',
  'seo.article_refresh_due', 'seo.refresh_ready',
  // It points the mail actions at a message, so only the code that received the email may raise it.
  'mail.arrived',
]);
