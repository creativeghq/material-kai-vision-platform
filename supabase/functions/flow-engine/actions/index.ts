import { resolveAllTemplates } from '../lib/templates.ts';
import { skip, type ExecutionContext, type Fields, type FlowAction, type FlowNode, type FlowScope } from '../lib/types.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import {
  apolloEnrich, firecrawlScrape, httpRequest, hunterFindContacts, logEvent, runEdgeFunction, webSearch, zerobounceValidate,
} from './external.ts';
import { commentReply, fileSupplierDocument, forwardMessage, gmailModify, labelMessage } from './mailbox.ts';
import { createNotification, sendAgentMessage, sendPriceAlert, sendPush } from './notify.ts';
import {
  addNote, addTag, addToMoodboard, advanceDealStage, approveQuote, assignUser, buildQuote, createLead, createMoodboard,
  createPlannedPayment, createTask, linkDocument, updateContact, updateProduct,
} from './records.ts';
import { sendCampaign, sendEmail, sendQuote, sendWhatsapp } from './send.ts';

const FLOW_ACTIONS: Record<string, FlowAction> = {
  'send_whatsapp': sendWhatsapp,
  'send_sms': sendWhatsapp, // stored flows still use the old name
  'send_email': sendEmail,
  'send_campaign': sendCampaign,
  'send_quote': sendQuote,
  'create_notification': createNotification,
  'send_push': sendPush,
  'send_price_alert': sendPriceAlert,
  'send_agent_message': sendAgentMessage,
  'http_request': httpRequest,
  'web_search': webSearch,
  'perplexity_search': webSearch, // stored flows still use the old name
  'firecrawl_scrape': firecrawlScrape,
  'apollo_enrich': apolloEnrich,
  'hunter_find_contacts': hunterFindContacts,
  'zerobounce_validate': zerobounceValidate,
  'run_edge_function': runEdgeFunction,
  'log_event': logEvent,
  'build_quote': buildQuote,
  'approve_quote': approveQuote,
  'create_moodboard': createMoodboard,
  'add_to_moodboard': addToMoodboard,
  'assign_user': assignUser,
  'add_tag': addTag,
  'add_note': addNote,
  'create_lead': createLead,
  'update_contact': updateContact,
  'update_product': updateProduct,
  'create_task': createTask,
  'advance_deal_stage': advanceDealStage,
  'create_planned_payment': createPlannedPayment,
  'link_document': linkDocument,
  'forward_message': forwardMessage,
  'label_message': labelMessage,
  'file_supplier_document': fileSupplierDocument,
  'gmail_modify': gmailModify,
  'comment_reply': commentReply,
  'comment_private_reply': commentReply,
};

/** The one door every action goes through, a looped one included, so a muted channel is stopped here. */
export async function executeAction(
  supabase: DbClient, node: FlowNode, context: ExecutionContext, isTestRun: boolean, userId?: string, scope?: FlowScope,
): Promise<Fields> {
  const { config } = node.data;
  const actionType = node.data.actionType ?? '';
  if (scope?.mutedActions?.has(actionType)) return skip('muted_by_workspace', { action: actionType });
  const resolved = resolveAllTemplates(config, context);
  if (isTestRun) return { test_mode: true, action: actionType, resolved_config: resolved };
  if (!Object.hasOwn(FLOW_ACTIONS, actionType)) return skip(`Unknown action type: ${actionType}`);
  return await FLOW_ACTIONS[actionType]({
    supabase, actionType, config: config ?? {}, resolved, context, event: context.trigger?.data ?? {}, userId, scope,
  });
}
