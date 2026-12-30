import { countOf } from '../../_shared/countOf.generated.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { sendWhatsAppReply, sendWhatsAppMessage } from '../../_shared/zernio.ts';
import {
  intakeDisplayTotal, readIntake, type IntakeConfirmation, type IntakeItem, type OrderIntake,
} from '../../_shared/order-intake/index.ts';
import { resolveLinePrice } from '../../_shared/order-intake/price.ts';
import { resolveSecret } from '../../_shared/secrets.ts';
import type { Json } from './config.ts';
import { resolveThreadAccess, assertThreadVisible, whatsappWindow, getThreadOrThrow } from './access.ts';
import { insertMessageAndNotify } from './delivery.ts';

// ──────────────────────────────────────────────────────────────────────────
// Order intake helpers (#342 §4)
// ──────────────────────────────────────────────────────────────────────────

/** The intake currently stored on a thread. */
export async function loadIntake(db: DbClient, threadId: string): Promise<OrderIntake | null> {
  const { data } = await db.from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
  return readIntake((data as { metadata?: unknown } | null)?.metadata);
}

/**
 * Resolve `{thread, intake}` for an intake action, enforcing membership first. 404 (not 403) on a
 * thread the caller cannot see, so thread ids stay un-enumerable.
 */
export async function intakeContext(
  db: DbClient,
  userId: string,
  payload: Json,
  operator: boolean,
): Promise<{ thread: Record<string, unknown>; intake: OrderIntake | null }> {
  const threadId = String(payload.thread_id || '');
  if (!threadId) throw new HttpError(400, 'thread_id is required');
  const thread = await getThreadOrThrow(db, threadId);
  const access = await resolveThreadAccess(db, userId, thread, operator);
  assertThreadVisible(access);
  // Intake is a business surface: members only. A customer participant must never see the
  // proposal, the matched cost, or the margin implied by it — and 404 rather than 403 here too,
  // because "you may not see the intake" would confirm there is one.
  if (!access.isMember && !operator) throw new HttpError(404, 'Conversation not found');
  return { thread, intake: await loadIntake(db, threadId) };
}

/** A row must belong to the thread's workspace. Returns 404, never "wrong workspace". */
export async function assertOwnedByWorkspace(
  db: DbClient,
  table: 'crm_contacts' | 'crm_companies' | 'products',
  id: string,
  workspaceId: string,
  label: string,
): Promise<void> {
  const { data } = await db.from(table).select('id').eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
  if (!(data as { id?: string } | null)?.id) throw new HttpError(404, `That ${label} was not found`);
}

/** Re-run the resolver for every catalog line — used when the customer (and so the price) changes. */
export async function repriceItems(
  db: DbClient,
  workspaceId: string,
  intake: OrderIntake,
): Promise<IntakeItem[]> {
  const out: IntakeItem[] = [];
  for (const item of intake.items) {
    // A price a member typed is theirs to keep; only resolver-priced lines are recomputed.
    if (!item.product_id || item.unit_price_source === 'manual') { out.push(item); continue; }
    const priced = await resolveLinePrice(db, {
      workspaceId,
      productId: item.product_id,
      companyId: intake.customer_company_id,
      contactId: intake.customer_contact_id,
      // Re-pricing when the reviewer assigns the customer must also re-apply the volume break,
      // or assigning a customer would silently drop a discount the draft already had.
      quantity: item.quantity,
      unit: item.measurement_unit_code,
    });
    out.push({
      ...item,
      unit_price: priced.unit_price,
      unit_cost: priced.unit_cost,
      measurement_unit_code: priced.measurement_unit_code ?? item.measurement_unit_code,
      needs_review: priced.unit_price == null,
    });
  }
  return out;
}

/** Plain-text read-back of an approved order. Used for every confirmation channel. */
function orderConfirmationText(intake: OrderIntake, orderNumber: string | null): string {
  const lines = intake.items.map((it) => {
    const price = it.unit_price == null ? '' : ` @ ${it.unit_price.toFixed(2)} ${intake.currency}`;
    return `• ${it.quantity} × ${it.description}${price}`;
  });
  const totals = intakeDisplayTotal(intake.items);
  const head = orderNumber ? `Your order ${orderNumber} is confirmed.` : 'Your order is confirmed.';
  const tail = totals.unpriced > 0
    ? `\n\nTotal so far: ${totals.net.toFixed(2)} ${intake.currency} (${countOf(totals.unpriced, 'item')} still to be priced — we will follow up).`
    : `\n\nTotal: ${totals.net.toFixed(2)} ${intake.currency} (excl. VAT).`;
  return `${head}\n\n${lines.join('\n')}${tail}`;
}

/** Tell the customer their order was accepted (#342 §4a) — and REPORT which channel did it. */
export async function sendOrderConfirmation(
  db: DbClient,
  thread: Record<string, unknown>,
  intake: OrderIntake,
  orderId: string,
): Promise<IntakeConfirmation> {
  const at = new Date().toISOString();
  const { data: orderRow } = await db.from('orders').select('order_number').eq('id', orderId).maybeSingle();
  const body = orderConfirmationText(intake, (orderRow as { order_number?: string } | null)?.order_number ?? null);
  const channel = String(thread.channel);

  try {
    if (channel === 'whatsapp') {
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      const accountId = meta.zernio_account_id as string | undefined;
      const conversationId = meta.zernio_conversation_id as string | undefined;
      const phone = meta.contact_phone as string | undefined;
      if (!accountId) return { channel: 'none', status: 'unavailable', at, detail: 'no WhatsApp binding' };

      const win = await whatsappWindow(db, String(thread.id), thread);
      if (win?.open && conversationId) {
        // Both Zernio helpers RESOLVE with { success:false } instead of throwing, so a bare
        // `await` reads as success on every failure. Checking the result is the whole point of
        // this function — reporting "sent" for a message that never left is the silent zero.
        const res = await sendWhatsAppReply({ accountId, conversationId, message: body });
        return res.success
          ? { channel: 'whatsapp', status: 'sent', at }
          : { channel: 'whatsapp', status: 'failed', at, detail: res.error ?? 'relay refused' };
      }

      // Window shut → an approved template is the only way back in. This is #209's last open
      // lever, built for exactly one template rather than as a general picker.
      const templateName = (await resolveSecret(db, 'WHATSAPP_ORDER_CONFIRMATION_TEMPLATE')).value;
      if (!templateName || !phone) {
        return {
          channel: 'none', status: 'unavailable', at,
          detail: 'the 24-hour window is closed and no approved order_confirmation template is configured',
        };
      }
      const sent = await sendWhatsAppMessage({
        accountId,
        to: phone,
        message: body,
        templateName,
        templateLanguage: (await resolveSecret(db, 'WHATSAPP_ORDER_CONFIRMATION_TEMPLATE_LANG')).value || 'en',
        templateParams: [
          (orderRow as { order_number?: string } | null)?.order_number ?? '',
          intakeDisplayTotal(intake.items).net.toFixed(2),
          intake.currency,
        ],
      });
      return sent.success
        ? { channel: 'whatsapp_template', status: 'sent', at }
        : { channel: 'whatsapp_template', status: 'failed', at, detail: sent.error ?? 'template send refused' };
    }

    if (channel === 'social') {
      // An order confirmation names what someone bought and what they paid. On a COMMENTS
      // thread the relay posts publicly under our own post, so this would broadcast a
      // customer's order to the account's whole audience. Refuse, and record that it was not
      // sent — the order still stands, and "approved but never told" stays queryable.
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      if (meta.social_kind === 'comments') {
        return { channel: 'none', status: 'unavailable', at, detail: 'public comment thread — confirmation withheld' };
      }
      // A social DM is private; the send-router relays it and throws on a failed relay.
      await insertMessageAndNotify(db, {
        thread, senderParticipantId: null, body, attachments: [],
        messageType: 'text', senderUserId: null, senderLabel: 'Order Confirmation',
      });
      return { channel: 'social', status: 'sent', at };
    }

    if (channel === 'email') {
      // insertMessageAndNotify's email branch actually sends (and throws on a failed send), so
      // the catch below turns a delivery failure into status:'failed' rather than a false 'sent'.
      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: null,
        body,
        attachments: [],
        messageType: 'text',
        senderUserId: null,
        senderLabel: 'Order Confirmation',
      });
      return { channel: 'email', status: 'sent', at };
    }

    await insertMessageAndNotify(db, {
      thread,
      senderParticipantId: null,
      body,
      attachments: [],
      messageType: 'text',
      senderUserId: null,
      senderLabel: 'Order Confirmation',
    });
    return { channel: 'none', status: 'sent', at };
  } catch (e) {
    // `channel` is the thread's own channel string; narrow it to the confirmation vocabulary so
    // a future inbox_channel value cannot widen this record without the compiler noticing.
    const failedOn: IntakeConfirmation['channel'] =
      channel === 'whatsapp' || channel === 'email' || channel === 'social' ? channel : 'none';
    return { channel: failedOn, status: 'failed', at, detail: e instanceof Error ? e.message : String(e) };
  }
}
