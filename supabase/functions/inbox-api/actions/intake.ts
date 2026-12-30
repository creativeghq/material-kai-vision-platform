import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { emitFlowEventToWorkspaceRoles } from '../../_shared/flow-events.ts';
import type { InboxCardKind } from '../../_shared/inbox-cards.ts';
import { isInboxCardKind } from '../../_shared/inboxCardKinds.generated.ts';
import { safeImageSrc } from '../../_shared/safeUrl.generated.ts';
import { imageFromMetadata } from '../../_shared/product-media.ts';
import { intakeDisplayTotal, writeIntake, type IntakeItem, type OrderIntake } from '../../_shared/order-intake/index.ts';
import { matchByText, postgrestSafeIlikeTerm } from '../../_shared/order-intake/match.ts';
import { resolveLinePrice } from '../../_shared/order-intake/price.ts';
import { callerRoleInWorkspace, resolveThreadAccess, assertThreadVisible, getThreadOrThrow } from '../lib/access.ts';
import { insertMessageAndNotify } from '../lib/delivery.ts';
import { loadIntake, intakeContext, assertOwnedByWorkspace, repriceItems, sendOrderConfirmation } from '../lib/intake.ts';
import type { InboxCall } from './call.ts';

export async function intakeActions({ db, userId, action, payload, asUser, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    // ── Order intake (#342 §4) ────────────────────────────────────────────────────────────
    //
    // Every action derives its workspace from the THREAD and requires the caller to be a member
    // of it (invariant 1). None of them touches `orders` — only `approve_intake` does, and it
    // does so through the RPC, under the caller's own JWT.

    case 'get_thread_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      const callerRole = await callerRoleInWorkspace(db, userId, String(thread.workspace_id));
      return json({
        intake,
        totals: intake ? intakeDisplayTotal(intake.items) : null,
        // Hidden, not merely disabled, for roles the RPC would refuse — an Approve button that
        // always throws is worse than no button.
        can_approve: operator || ['owner', 'admin', 'sales', 'sales_manager'].includes(callerRole || ''),
      });
    }

    case 'update_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to edit');
      if (intake.status !== 'pending_review') throw new HttpError(409, `This order has already been ${intake.status}`);
      const workspaceId = String(thread.workspace_id);

      const next: OrderIntake = { ...intake, updated_at: new Date().toISOString() };

      // The party is re-validated here AND again in the RPC. Belt and braces on purpose: this
      // check gives the reviewer a real error message, the RPC's is the one that is load-bearing.
      if ('customer_contact_id' in payload) {
        const id = payload.customer_contact_id ? String(payload.customer_contact_id) : null;
        if (id) await assertOwnedByWorkspace(db, 'crm_contacts', id, workspaceId, 'customer');
        next.customer_contact_id = id;
      }
      if ('customer_company_id' in payload) {
        const id = payload.customer_company_id ? String(payload.customer_company_id) : null;
        if (id) await assertOwnedByWorkspace(db, 'crm_companies', id, workspaceId, 'company');
        next.customer_company_id = id;
      }
      if (typeof payload.currency === 'string') next.currency = payload.currency.slice(0, 8);
      if ('notes' in payload) next.notes = payload.notes ? String(payload.notes).slice(0, 2000) : null;
      if ('requested_delivery_date' in payload) {
        next.requested_delivery_date = payload.requested_delivery_date
          ? String(payload.requested_delivery_date).slice(0, 10) : null;
      }

      // Changing the party changes the price: the resolver folds in that customer's discount and
      // pricing layer. Re-resolving here is what stops an intake being approved at the price of
      // whoever the thread happened to be attributed to when the model first read it.
      const partyChanged = 'customer_contact_id' in payload || 'customer_company_id' in payload;
      if (partyChanged) {
        next.items = await repriceItems(db, workspaceId, next);
      }

      await writeIntake(db, String(thread.id), next);
      return json({ intake: next, totals: intakeDisplayTotal(next.items) });
    }

    case 'update_intake_items': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to edit');
      if (intake.status !== 'pending_review') throw new HttpError(409, `This order has already been ${intake.status}`);
      const workspaceId = String(thread.workspace_id);

      const incoming = Array.isArray(payload.items) ? payload.items as Array<Record<string, unknown>> : null;
      if (!incoming) throw new HttpError(400, 'items must be an array');
      if (incoming.length > 100) throw new HttpError(400, 'An order may not have more than 100 lines');

      const items: IntakeItem[] = [];
      for (const [i, raw] of incoming.entries()) {
        const prev = intake.items.find((it) => it.line_no === Number(raw.line_no));
        const productId = raw.product_id ? String(raw.product_id) : null;
        if (productId) await assertOwnedByWorkspace(db, 'products', productId, workspaceId, 'product');

        const quantity = Number(raw.quantity);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          throw new HttpError(400, `Line ${i + 1}: quantity must be a positive number`);
        }

        // An explicitly supplied price is the member's own decision and is recorded as such.
        // Otherwise the resolver answers — the model never gets a say either way.
        const manualPrice = raw.unit_price === null || raw.unit_price === undefined
          ? undefined : Number(raw.unit_price);
        let unitPrice = manualPrice;
        let unitCost = prev?.unit_cost ?? null;
        let unit = prev?.measurement_unit_code ?? null;
        let source: IntakeItem['unit_price_source'] = manualPrice === undefined ? 'resolver' : 'manual';

        const productChanged = productId !== (prev?.product_id ?? null);
        if (manualPrice === undefined && productId && (productChanged || prev?.unit_price == null)) {
          const priced = await resolveLinePrice(db, {
            workspaceId, productId,
            companyId: intake.customer_company_id, contactId: intake.customer_contact_id,
            // The edited quantity, so changing it re-crosses (or un-crosses) a break threshold.
            quantity, unit,
          });
          unitPrice = priced.unit_price ?? undefined;
          unitCost = priced.unit_cost;
          unit = priced.measurement_unit_code ?? unit;
          source = 'resolver';
        } else if (manualPrice === undefined) {
          unitPrice = prev?.unit_price ?? undefined;
        }

        items.push({
          line_no: i,
          raw_text: String(raw.raw_text ?? prev?.raw_text ?? ''),
          product_id: productId,
          match_method: productChanged && productId ? 'manual' : (prev?.match_method ?? 'none'),
          match_confidence: productChanged ? null : (prev?.match_confidence ?? null),
          candidates: prev?.candidates,
          description: String(raw.description ?? prev?.description ?? '').slice(0, 500) || 'Item',
          quantity,
          unit_price: unitPrice === undefined || Number.isNaN(unitPrice) ? null : unitPrice,
          unit_cost: unitCost,
          measurement_unit_code: unit,
          vat_percent: prev?.vat_percent ?? null,
          unit_price_source: source,
          // A line a human has just set is reviewed by definition, unless it still has no price.
          needs_review: unitPrice === undefined || unitPrice === null,
        });
      }

      const next: OrderIntake = { ...intake, items, updated_at: new Date().toISOString() };
      await writeIntake(db, String(thread.id), next);
      return json({ intake: next, totals: intakeDisplayTotal(next.items) });
    }

    case 'search_intake_products': {
      const { thread } = await intakeContext(db, userId, payload, operator);
      const query = String(payload.query || '').trim();
      if (query.length < 2) return json({ candidates: [] });
      const match = await matchByText(db, String(thread.workspace_id), query);
      return json({ candidates: match.candidates });
    }

    /*
     * search_catalog — the `/product` and `/service` pickers in the composer.
     *
     * Workspace-scoped through the THREAD, so the picker offers the catalog of the workspace the
     * conversation belongs to and nothing else. The list price shown here is orientation for the
     * member; the card that goes out is re-priced for the customer by `resolveInboxCards`, which
     * is why nothing from this response is trusted back on `send_message` except the id.
     */
    case 'search_catalog': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may browse the catalog');
      const workspaceId = String(thread.workspace_id);
      const kind: InboxCardKind = isInboxCardKind(payload.kind) ? payload.kind : 'product';
      // The query reaches a PostgREST filter grammar: the ONE sanitizer the intake matcher uses
      // (operator characters become wildcards, so `28.145` still finds `OAK-28.145`).
      const q = postgrestSafeIlikeTerm(String(payload.query || ''));

      let query = db.from('products')
        .select('id, name, sku, description, metadata, item_type')
        .eq('workspace_id', workspaceId);
      query = kind === 'service' ? query.eq('item_type', 'service') : query.neq('item_type', 'service');
      if (q.replace(/%/g, '').length) query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%`);
      const { data: rows, error: qErr } = await query.order('updated_at', { ascending: false }).limit(12);
      if (qErr) throw new HttpError(500, `catalog search failed: ${qErr.message}`);

      const ids = ((rows || []) as Array<{ id: string }>).map((r) => r.id);
      // The base price row only: `product_prices` is unique per (product, variant_key), and a
      // variant's price is not the product's list price.
      const { data: prices } = ids.length
        ? await db.from('product_prices').select('product_id, list_price, currency, unit')
          .eq('workspace_id', workspaceId).is('variant_key', null).in('product_id', ids)
        : { data: [] as Array<Record<string, unknown>> };
      const priceById = new Map(
        ((prices || []) as Array<{ product_id: string; list_price: number | null; currency: string | null; unit: string | null }>)
          .map((p) => [p.product_id, p]),
      );
      const items = ((rows || []) as Array<{ id: string; name: string; sku: string | null; description: string | null; metadata: unknown; item_type: string | null }>)
        .map((r) => {
          const pr = priceById.get(r.id);
          return {
            kind: r.item_type === 'service' ? 'service' : 'product',
            product_id: r.id,
            name: r.name,
            sku: r.sku,
            description: r.description ? String(r.description).slice(0, 160) : null,
            image_url: safeImageSrc(imageFromMetadata(r.metadata)),
            list_price: pr?.list_price ?? null,
            currency: pr?.currency ?? null,
            unit: pr?.unit ?? null,
          };
        });
      return json({ items });
    }

    case 'approve_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to approve');
      if (!asUser) throw new HttpError(401, 'Unauthorized');

      // The RPC decides. It runs under the caller's own identity, so our service-role client
      // cannot widen who may approve — the guard lives in one place, in SQL.
      const { data, error } = await asUser.rpc('create_order_from_thread_intake', {
        p_thread_id: String(thread.id),
      });
      if (error) {
        const code = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 400;
        throw new HttpError(code, error.message);
      }
      const orderId = String(data);

      // Re-read: the RPC stamped status/order_id/reviewed_* into the metadata.
      const fresh = await loadIntake(db, String(thread.id));

      // Tell the customer (#342 §4a). Best-effort and REPORTED — approval never rolls back
      // because a message failed, and "approved but never told" must be visible rather than
      // silently successful.
      const confirmation = await sendOrderConfirmation(db, thread, fresh ?? intake, orderId);
      if (fresh) {
        await writeIntake(db, String(thread.id), { ...fresh, confirmation });
      }

      const { data: orderRow } = await db.from('orders')
        .select('order_number, total, currency').eq('id', orderId).maybeSingle();
      const orderNumber = (orderRow as { order_number?: string } | null)?.order_number ?? null;

      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: null,
        body: `Order ${orderNumber || ''} created from this conversation.`.replace(/\s+/g, ' ').trim(),
        attachments: [],
        messageType: 'system',
        senderUserId: null,
        senderLabel: 'Order created',
      });

      await emitFlowEventToWorkspaceRoles(
        String(thread.workspace_id), ['owner', 'admin'], 'order_created',
        (uid: string) => ({
          type: 'order_created', user_id: uid, workspace_id: String(thread.workspace_id),
          order_id: orderId, order_number: orderNumber, order_type: 'sales', status: 'draft',
          total: (orderRow as { total?: number } | null)?.total ?? 0,
          currency: (orderRow as { currency?: string } | null)?.currency ?? 'EUR',
          title: `Order created from the Inbox${orderNumber ? ` #${orderNumber}` : ''}`,
          body: 'Approved from a customer conversation. It is a pre-order until confirmed.',
          action_url: `/finance/orders/${orderId}`,
        }),
      ).catch(() => {});

      return json({
        order_id: orderId,
        order_number: orderNumber,
        confirmation,
        intake: fresh ? { ...fresh, confirmation } : null,
      });
    }

    case 'reject_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to reject');
      if (intake.status !== 'pending_review') throw new HttpError(409, `This order has already been ${intake.status}`);
      const reason = payload.reason ? String(payload.reason).slice(0, 500) : null;
      const next: OrderIntake = {
        ...intake,
        status: 'rejected',
        notes: reason ?? intake.notes,
        reviewed_by: userId,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      await writeIntake(db, String(thread.id), next);
      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: null,
        body: reason
          ? `The order read from this conversation was dismissed: ${reason}`
          : 'The order read from this conversation was dismissed.',
        attachments: [],
        messageType: 'system',
        senderUserId: null,
        senderLabel: 'Order dismissed',
      });
      return json({ intake: next });
    }

    default:
      return null;
  }
}
