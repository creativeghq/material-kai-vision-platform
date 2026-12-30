import type { DbClient } from '../_shared/supabase-client.ts';
import { HttpError } from '../_shared/api-logger.ts';
import type { Json } from './lib/config.ts';
import { isOperator } from './lib/access.ts';
import type { InboxCall } from './actions/call.ts';
import { participantActions } from './actions/participant.ts';
import { messageActions } from './actions/message.ts';
import { managementActions } from './actions/management.ts';
import { readingActions } from './actions/reading.ts';
import { marketplaceActions } from './actions/marketplace.ts';
import { contextActions } from './actions/context.ts';
import { organisingActions } from './actions/organising.ts';
import { whatsappActions } from './actions/whatsapp.ts';
import { emailActions } from './actions/email.ts';
import { intakeActions } from './actions/intake.ts';
import { lifecycleActions } from './actions/lifecycle.ts';

const ACTION_GROUPS = [
  participantActions, messageActions, managementActions, readingActions,
  marketplaceActions, contextActions, organisingActions, whatsappActions,
  emailActions, intakeActions, lifecycleActions,
];

// ──────────────────────────────────────────────────────────────────────────
// JWT actions
// ──────────────────────────────────────────────────────────────────────────

export async function handleJwtAction(
  db: DbClient,
  userId: string,
  action: string,
  payload: Json,
  /**
   * The same connection with RLS ENFORCED as the caller (#197 item 4). Used only by
   * `approve_intake`, which must call `create_order_from_thread_intake` under the member's own
   * identity so the RPC's `auth.uid()` guard is what decides — not our service-role bypass.
   */
  asUser?: DbClient | null,
): Promise<Response> {
  const operator = await isOperator(db, userId);
  const call: InboxCall = { db, userId, action, payload, asUser, operator };
  for (const group of ACTION_GROUPS) {
    const answer = await group(call);
    if (answer) return answer;
  }
  throw new HttpError(400, `Unknown action: ${action}`);
}
